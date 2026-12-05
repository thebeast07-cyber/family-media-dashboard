const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  PathSecurityError,
  resolveSafeMediaPath,
  resolveUniqueFilePath,
} = require('./pathSecurity');

const DAY_MS = 24 * 60 * 60 * 1000;
const ID_RE = /^[a-z0-9]{6,12}-[a-f0-9]{8}$/;
const DATA_FILE = 'file';
const META_FILE = 'meta.json';

function isValidTrashId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

async function moveFile(src, dest) {
  try {
    await fs.promises.rename(src, dest);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      // Different filesystem: copy then unlink
      await fs.promises.copyFile(src, dest);
      await fs.promises.unlink(src);
      return;
    }
    throw err;
  }
}

/**
 * File-based recycle bin. Each trashed file lives in <trashDir>/<id>/{file,meta.json}.
 * The trash folder is outside ALLOWED_DIRS, so no other route can reach it.
 */
function createTrashStore({ trashDir, retentionDays = 30, onPurge } = {}) {
  const retentionMs = retentionDays * DAY_MS;

  function entryDir(id) {
    if (!isValidTrashId(id)) {
      throw new PathSecurityError('Invalid trash id', 400, 'INVALID_TRASH_ID');
    }
    return path.join(trashDir, id);
  }

  async function readMeta(id) {
    const dir = entryDir(id);
    let raw;
    try {
      raw = await fs.promises.readFile(path.join(dir, META_FILE), 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        throw new PathSecurityError('Item not found in trash', 404, 'TRASH_NOT_FOUND');
      }
      throw err;
    }
    const meta = JSON.parse(raw);
    return { ...meta, id };
  }

  function dataPath(id) {
    return path.join(entryDir(id), DATA_FILE);
  }

  async function moveToTrash({ absPath, relPath, size, mtimeMs, deletedBy }) {
    await fs.promises.mkdir(trashDir, { recursive: true });
    // Keep Android gallery apps from indexing trashed photos and videos
    await fs.promises.writeFile(path.join(trashDir, '.nomedia'), '', { flag: 'a' }).catch(() => {});
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
    const dir = entryDir(id);
    await fs.promises.mkdir(dir, { recursive: true });
    const meta = {
      originalPath: relPath,
      name: path.basename(relPath),
      size,
      mtimeMs,
      deletedAt: Date.now(),
      deletedBy: deletedBy || null,
    };
    try {
      await moveFile(absPath, path.join(dir, DATA_FILE));
      await fs.promises.writeFile(path.join(dir, META_FILE), JSON.stringify(meta));
    } catch (err) {
      await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
    return { id, ...meta };
  }

  async function list(now = Date.now()) {
    let names = [];
    try {
      names = await fs.promises.readdir(trashDir);
    } catch (err) {
      if (err && err.code === 'ENOENT') return [];
      throw err;
    }
    const items = [];
    for (const name of names) {
      if (!isValidTrashId(name)) continue;
      try {
        const meta = await readMeta(name);
        const expiresAt = meta.deletedAt + retentionMs;
        items.push({
          ...meta,
          expiresAt,
          daysLeft: Math.max(0, Math.ceil((expiresAt - now) / DAY_MS)),
        });
      } catch {
        // Skip broken entries
      }
    }
    items.sort((a, b) => b.deletedAt - a.deletedAt);
    return items;
  }

  async function purge(id) {
    const dir = entryDir(id);
    let meta = null;
    try {
      meta = await readMeta(id);
    } catch {
      // continue: still remove a half-written entry
    }
    await fs.promises.rm(dir, { recursive: true, force: true });
    if (meta && typeof onPurge === 'function') {
      try {
        await onPurge(meta);
      } catch {
        // best effort
      }
    }
    return meta;
  }

  async function purgeExpired(now = Date.now()) {
    const items = await list(now);
    const removed = [];
    for (const item of items) {
      if (item.deletedAt + retentionMs <= now) {
        await purge(item.id);
        removed.push(item.id);
      }
    }
    return removed;
  }

  async function purgeAll() {
    const items = await list();
    for (const item of items) {
      await purge(item.id);
    }
    return items.length;
  }

  /**
   * Restores to the original location (never overwrites: a name clash gets a "(1)" suffix).
   */
  async function restore(id, { mediaRoot, allowedDirs }) {
    const meta = await readMeta(id);

    // Validate the original path against the current config (traversal, allowed dirs, symlinks)
    const target = resolveSafeMediaPath(meta.originalPath, {
      mediaRoot,
      allowedDirs,
      mustExist: false,
    });

    const parentAbs = path.dirname(target.absPath);
    await fs.promises.mkdir(parentAbs, { recursive: true });
    // Re-check after mkdir so symlinks created along the way cannot redirect the restore
    resolveSafeMediaPath(path.relative(path.resolve(mediaRoot), parentAbs).split(path.sep).join('/'), {
      mediaRoot,
      allowedDirs,
      mustExist: true,
    });

    const unique = resolveUniqueFilePath(parentAbs, path.basename(target.absPath));
    await moveFile(dataPath(id), unique.absPath);
    await fs.promises.rm(entryDir(id), { recursive: true, force: true });

    const relPath = path.relative(path.resolve(mediaRoot), unique.absPath).split(path.sep).join('/');
    return { relPath, meta };
  }

  function startJanitor(intervalMs = 6 * 60 * 60 * 1000) {
    purgeExpired().catch(() => {});
    const timer = setInterval(() => {
      purgeExpired().catch(() => {});
    }, intervalMs);
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
  }

  return {
    trashDir,
    retentionDays,
    isValidTrashId,
    moveToTrash,
    list,
    readMeta,
    dataPath,
    purge,
    purgeExpired,
    purgeAll,
    restore,
    startJanitor,
  };
}

module.exports = { createTrashStore, isValidTrashId };

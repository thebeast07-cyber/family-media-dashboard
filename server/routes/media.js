const express = require('express');
const fs = require('fs');
const path = require('path');
const Busboy = require('busboy');
const archiver = require('archiver');
const config = require('../config');
const { requireAdmin } = require('../middleware/auth');
const {
  PathSecurityError,
  resolveSafeMediaPath,
  sanitizeFilename,
  resolveUniqueFilePath,
  toRelativePath,
  isWithinDir,
} = require('../utils/pathSecurity');
const {
  getMediaKind,
  isBrowserPlayableVideo,
  getMimeType,
  mustForceDownload,
} = require('../utils/mediaTypes');
const { createTrashStore } = require('../utils/trash');
const { checkUploadSpace } = require('../utils/storage');
const { createThumbnailManager, buildPlaceholderSvg } = require('../utils/thumbnails');

const router = express.Router();
const thumbManager = createThumbnailManager({
  cacheDir: config.cacheDir,
  concurrency: config.thumbConcurrency,
});

const trashStore = createTrashStore({
  trashDir: config.trashDir,
  retentionDays: config.trashRetentionDays,
  // Thumbnails stay cached while a file is in the trash; drop them once it is gone for good
  onPurge: (meta) => thumbManager.removeThumbnail(meta.originalPath, meta.mtimeMs, meta.size),
});

function handlePathError(res, err) {
  if (err instanceof PathSecurityError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  if (err && err.code === 'ENOENT') {
    return res.status(404).json({ error: 'File or folder not found' });
  }
  return res.status(500).json({ error: 'Internal server error' });
}

function buildBreadcrumbs(relPath) {
  if (!relPath) return [];
  const parts = relPath.split('/').filter(Boolean);
  const crumbs = [];
  let acc = '';
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    crumbs.push({ name: part, path: acc });
  }
  return crumbs;
}

function isSafeEntryTarget(entryAbs, allowedRootReal) {
  try {
    const real = fs.realpathSync(entryAbs);
    return isWithinDir(allowedRootReal, real);
  } catch {
    return false;
  }
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx;
      idx += 1;
      results[current] = await fn(items[current], current);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

// GET /api/storage
router.get('/storage', async (req, res) => {
  try {
    const [space, ffmpegAvailable] = await Promise.all([
      checkUploadSpace(config.mediaRoot, config.minFreeSpaceGb, 0),
      thumbManager.checkFfmpegAvailable(),
    ]);
    return res.json({
      ...space,
      minFreeGb: config.minFreeSpaceGb,
      maxUploadBytes: config.maxUploadBytes,
      ffmpegAvailable,
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to read disk storage info' });
  }
});

// GET /api/browse
router.get('/browse', async (req, res) => {
  try {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 60));
    const sort = ['date', 'name', 'size'].includes(req.query.sort) ? req.query.sort : 'date';
    const order = ['asc', 'desc'].includes(req.query.order)
      ? req.query.order
      : sort === 'name'
      ? 'asc'
      : 'desc';
    const typeFilter = ['all', 'image', 'video', 'document'].includes(req.query.type) ? req.query.type : 'all';
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const foldersOnly = req.query.foldersOnly === '1';

    const resolved = resolveSafeMediaPath(rawPath, {
      mediaRoot: config.mediaRoot,
      allowedDirs: config.effectiveAllowedDirs,
      allowRoot: true,
      mustExist: true,
    });

    if (resolved.isRoot) {
      const folders = [];
      for (const dirName of config.effectiveAllowedDirs) {
        const dirAbs = path.join(config.mediaRoot, dirName);
        if (!fs.existsSync(dirAbs)) continue;
        try {
          const stat = await fs.promises.stat(dirAbs);
          if (stat.isDirectory()) {
            const mediaRootReal = fs.realpathSync(config.mediaRoot);
            if (isSafeEntryTarget(dirAbs, mediaRootReal)) {
              folders.push({
                name: dirName,
                path: dirName,
                mtimeMs: stat.mtimeMs,
              });
            }
          }
        } catch {
          // Ignore inaccessible folder
        }
      }

      return res.json({
        path: '',
        breadcrumbs: [],
        folders,
        items: [],
        totalFiles: 0,
        page: 1,
        limit,
        hasMore: false,
      });
    }

    const dirStat = await fs.promises.stat(resolved.absPath);
    if (!dirStat.isDirectory()) {
      return res.status(400).json({ error: 'Target path is not a directory' });
    }

    const allowedRootAbs = path.resolve(config.mediaRoot, resolved.topDir);
    const allowedRootReal = fs.realpathSync(allowedRootAbs);

    const dirents = await fs.promises.readdir(resolved.absPath, { withFileTypes: true });
    const folders = [];
    const candidateFiles = [];

    for (const entry of dirents) {
      if (entry.name.startsWith('.')) continue;
      const entryAbs = path.join(resolved.absPath, entry.name);

      if (entry.isSymbolicLink() && !isSafeEntryTarget(entryAbs, allowedRootReal)) {
        continue;
      }

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const st = await fs.promises.stat(entryAbs);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isDir) {
        folders.push({
          name: entry.name,
          path: toRelativePath(entryAbs, config.mediaRoot),
        });
      } else if (isFile && !foldersOnly) {
        const kind = getMediaKind(entry.name);
        if (typeFilter === 'document') {
          if (kind !== 'document' && kind !== 'other') continue;
        } else if (typeFilter !== 'all' && kind !== typeFilter) {
          continue;
        }
        if (query && !entry.name.toLowerCase().includes(query)) continue;
        candidateFiles.push({
          name: entry.name,
          absPath: entryAbs,
          relPath: toRelativePath(entryAbs, config.mediaRoot),
          kind,
        });
      }
    }

    folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    if (foldersOnly) {
      return res.json({
        path: resolved.relPath,
        breadcrumbs: buildBreadcrumbs(resolved.relPath),
        folders,
        items: [],
        totalFiles: 0,
        page: 1,
        limit,
        hasMore: false,
      });
    }

    const statResults = await mapWithConcurrency(candidateFiles, 24, async (item) => {
      try {
        const st = await fs.promises.stat(item.absPath);
        return {
          name: item.name,
          path: item.relPath,
          kind: item.kind,
          playable: item.kind === 'video' ? isBrowserPlayableVideo(item.name) : true,
          mimeType: getMimeType(item.name),
          size: st.size,
          mtimeMs: st.mtimeMs,
        };
      } catch {
        return null;
      }
    });

    const files = statResults.filter(Boolean);

    const dir = order === 'asc' ? 1 : -1;
    files.sort((a, b) => {
      if (sort === 'name') {
        return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) * dir;
      }
      if (sort === 'size') {
        return (a.size - b.size) * dir || a.name.localeCompare(b.name);
      }
      return (a.mtimeMs - b.mtimeMs) * dir || a.name.localeCompare(b.name);
    });

    const totalFiles = files.length;
    const startIdx = (page - 1) * limit;
    const items = files.slice(startIdx, startIdx + limit);
    const hasMore = startIdx + items.length < totalFiles;

    return res.json({
      path: resolved.relPath,
      breadcrumbs: buildBreadcrumbs(resolved.relPath),
      folders: page === 1 ? folders : [],
      items,
      totalFiles,
      page,
      limit,
      hasMore,
    });
  } catch (err) {
    return handlePathError(res, err);
  }
});

// GET /api/upload-targets
router.get('/upload-targets', async (req, res) => {
  try {
    const defaultTarget = `${config.uploadRootDir}/${req.user.username}`;
    const targets = [{ path: defaultTarget, label: `${defaultTarget} (Default)`, isDefault: true }];
    const seen = new Set([defaultTarget]);

    const mediaRootReal = fs.existsSync(config.mediaRoot) ? fs.realpathSync(config.mediaRoot) : config.mediaRoot;

    for (const rootDir of config.effectiveAllowedDirs) {
      const rootAbs = path.join(config.mediaRoot, rootDir);
      if (!fs.existsSync(rootAbs)) continue;
      try {
        if (!isSafeEntryTarget(rootAbs, mediaRootReal)) continue;
        const st = await fs.promises.stat(rootAbs);
        if (!st.isDirectory()) continue;

        if (!seen.has(rootDir)) {
          targets.push({ path: rootDir, label: rootDir, isDefault: false });
          seen.add(rootDir);
        }

        const rootReal = fs.realpathSync(rootAbs);
        const entries = await fs.promises.readdir(rootAbs, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
          const subAbs = path.join(rootAbs, entry.name);
          if (!isSafeEntryTarget(subAbs, rootReal)) continue;
          const rel = `${rootDir}/${entry.name}`;
          if (!seen.has(rel)) {
            targets.push({ path: rel, label: rel, isDefault: false });
            seen.add(rel);
          }
        }
      } catch {
        // Skip unreadable directory
      }
    }

    return res.json({ defaultTarget, targets });
  } catch {
    return res.status(500).json({ error: 'Failed to load upload targets' });
  }
});

// GET /api/thumb
router.get('/thumb', async (req, res) => {
  try {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const resolved = resolveSafeMediaPath(rawPath, {
      mediaRoot: config.mediaRoot,
      allowedDirs: config.effectiveAllowedDirs,
      mustExist: true,
    });

    const stat = await fs.promises.stat(resolved.absPath);
    if (!stat.isFile()) {
      return res.status(400).json({ error: 'Not a file' });
    }

    const kind = getMediaKind(resolved.absPath);
    if (kind !== 'image' && kind !== 'video') {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(buildPlaceholderSvg(kind, path.extname(resolved.absPath)));
    }
    const cachePath = await thumbManager.generateThumbnail({
      absPath: resolved.absPath,
      relPath: resolved.relPath,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    });

    if (cachePath && fs.existsSync(cachePath)) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=86400');
      return res.sendFile(cachePath);
    }

    const svg = buildPlaceholderSvg(kind, path.extname(resolved.absPath));
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(svg);
  } catch (err) {
    return handlePathError(res, err);
  }
});

function formatContentDisposition(dispositionType, filename) {
  const safeAscii = filename.replace(/["\\\r\n]/g, '_');
  const encoded = encodeURIComponent(filename).replace(/['()]/g, escape).replace(/\*/g, '%2A');
  return `${dispositionType}; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

// GET /api/file (supports HTTP Range for video seeking + ?download=1)
router.get('/file', async (req, res) => {
  try {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const isDownload = req.query.download === '1' || req.query.download === 'true';

    const resolved = resolveSafeMediaPath(rawPath, {
      mediaRoot: config.mediaRoot,
      allowedDirs: config.effectiveAllowedDirs,
      mustExist: true,
    });

    const stat = await fs.promises.stat(resolved.absPath);
    if (!stat.isFile()) {
      return res.status(400).json({ error: 'Not a file' });
    }

    const filename = path.basename(resolved.absPath);
    const mimeType = getMimeType(filename);
    const totalSize = stat.size;

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    const asAttachment = isDownload || mustForceDownload(filename);
    res.setHeader(
      'Content-Disposition',
      formatContentDisposition(asAttachment ? 'attachment' : 'inline', filename)
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const rangeHeader = req.headers.range;
    if (rangeHeader && !asAttachment) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }

      let start = match[1] ? Number.parseInt(match[1], 10) : 0;
      let end = match[2] ? Number.parseInt(match[2], 10) : totalSize - 1;

      if (!match[1] && match[2]) {
        // Suffix byte range: bytes=-500
        const suffixLength = Number.parseInt(match[2], 10);
        start = Math.max(0, totalSize - suffixLength);
        end = totalSize - 1;
      }

      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= totalSize) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        return res.status(416).end();
      }

      end = Math.min(end, totalSize - 1);
      const chunkSize = end - start + 1;

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', chunkSize);

      const stream = fs.createReadStream(resolved.absPath, { start, end });
      res.on('close', () => stream.destroy());
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      return stream.pipe(res);
    }

    res.setHeader('Content-Length', totalSize);
    const stream = fs.createReadStream(resolved.absPath);
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.destroy();
    });
    return stream.pipe(res);
  } catch (err) {
    return handlePathError(res, err);
  }
});

// POST /api/download-zip (streams ZIP directly to HTTP response, level 0 STORE)
router.post('/download-zip', async (req, res) => {
  try {
    let body = req.body || {};
    if (typeof body.payload === 'string') {
      try {
        body = JSON.parse(body.payload);
      } catch {
        return res.status(400).json({ error: 'Invalid payload' });
      }
    }
    const paths = Array.isArray(body.paths) ? body.paths : [];
    if (paths.length === 0) {
      return res.status(400).json({ error: 'Select at least one file to download' });
    }
    if (paths.length > 500) {
      return res.status(400).json({ error: 'Maximum 500 files per ZIP download' });
    }

    const verifiedFiles = [];
    for (const rawPath of paths) {
      const resolved = resolveSafeMediaPath(rawPath, {
        mediaRoot: config.mediaRoot,
        allowedDirs: config.effectiveAllowedDirs,
        mustExist: true,
      });
      const st = await fs.promises.stat(resolved.absPath);
      if (!st.isFile()) {
        return res.status(400).json({ error: `Not a file: ${resolved.relPath}` });
      }
      verifiedFiles.push(resolved);
    }

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="family-media-${stamp}.zip"`);

    // STORE mode (level 0): photos/videos are already compressed; saves phone CPU/battery
    const archive = archiver('zip', { zlib: { level: 0 } });

    archive.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: 'ZIP streaming failed' });
      else res.destroy();
    });

    req.on('close', () => {
      if (!res.writableEnded) {
        archive.abort();
      }
    });

    archive.pipe(res);

    const usedEntryNames = new Set();
    for (const file of verifiedFiles) {
      let entryName = file.relPath;
      if (usedEntryNames.has(entryName)) {
        const parsed = path.parse(entryName);
        let n = 1;
        while (usedEntryNames.has(`${parsed.dir}/${parsed.name} (${n})${parsed.ext}`)) n += 1;
        entryName = `${parsed.dir}/${parsed.name} (${n})${parsed.ext}`;
      }
      usedEntryNames.add(entryName);
      archive.file(file.absPath, { name: entryName });
    }

    await archive.finalize();
  } catch (err) {
    return handlePathError(res, err);
  }
});

// POST /api/upload (streaming directly to disk via Busboy, cleans partial files on abort/error)
router.post('/upload', async (req, res) => {
  let targetResolved;
  try {
    const rawTarget =
      typeof req.query.targetDir === 'string' && req.query.targetDir.trim()
        ? req.query.targetDir.trim()
        : `${config.uploadRootDir}/${req.user.username}`;

    targetResolved = resolveSafeMediaPath(rawTarget, {
      mediaRoot: config.mediaRoot,
      allowedDirs: config.effectiveAllowedDirs,
      allowRoot: false,
      mustExist: false,
    });
  } catch (err) {
    return handlePathError(res, err);
  }

  // Reject immediately if Content-Length exceeds limit or free space is below minimum
  const contentLength = Number(req.headers['content-length']) || 0;
  if (contentLength > config.maxUploadBytes) {
    return res.status(413).json({
      error: `Upload terlalu besar. Maksimum ${(config.maxUploadBytes / (1024 * 1024 * 1024)).toFixed(1)} GB.`,
    });
  }

  try {
    const space = await checkUploadSpace(config.mediaRoot, config.minFreeSpaceGb, contentLength);
    if (!space.canAcceptUpload) {
      return res.status(507).json({
        error: `Sisa ruang penyimpanan di bawah batas minimum ${config.minFreeSpaceGb} GB. Upload ditolak.`,
      });
    }
  } catch {
    return res.status(500).json({ error: 'Gagal memeriksa sisa ruang penyimpanan' });
  }

  await fs.promises.mkdir(targetResolved.absPath, { recursive: true });

  // Re-verify target directory after creation (no symlink escape)
  try {
    targetResolved = resolveSafeMediaPath(targetResolved.relPath, {
      mediaRoot: config.mediaRoot,
      allowedDirs: config.effectiveAllowedDirs,
      mustExist: true,
    });
    const st = await fs.promises.stat(targetResolved.absPath);
    if (!st.isDirectory()) {
      return res.status(400).json({ error: 'Target upload bukan folder' });
    }
  } catch (err) {
    return handlePathError(res, err);
  }

  let busboy;
  try {
    busboy = Busboy({
      headers: req.headers,
      preservePath: true,
      limits: {
        fileSize: config.maxUploadBytes,
        files: 50,
      },
    });
  } catch {
    return res.status(400).json({ error: 'Invalid multipart upload request' });
  }

  const uploaded = [];
  const errors = [];
  const activeWrites = new Map(); // absPath -> writeStream
  const writtenPaths = new Set(); // all files created during this request
  const filePromises = [];
  let aborted = false;
  let totalBytesReceived = 0;

  async function cleanupPartialFile(filePath, writeStream) {
    if (writeStream && !writeStream.closed) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 250);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        writeStream.once('close', done);
        try {
          if (!writeStream.destroyed) writeStream.destroy();
        } catch {
          done();
        }
      });
    }
    for (let i = 0; i < 4; i += 1) {
      try {
        await fs.promises.rm(filePath, { force: true });
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  }

  async function abortAllPartial(reasonError) {
    if (aborted) return;
    aborted = true;
    const entries = Array.from(activeWrites.entries());
    activeWrites.clear();
    await Promise.all(entries.map(([partialPath, ws]) => cleanupPartialFile(partialPath, ws)));
    await Promise.all(
      Array.from(writtenPaths).map((p) => cleanupPartialFile(p, null))
    );
    if (reasonError && !res.headersSent) {
      res.status(reasonError.status || 400).json({ error: reasonError.message });
    }
  }

  req.on('aborted', () => {
    abortAllPartial(null);
  });

  req.on('error', () => {
    abortAllPartial(null);
  });

  req.on('close', () => {
    if (!req.complete) {
      abortAllPartial(null);
    }
  });

  res.on('close', () => {
    if (!res.writableEnded) {
      abortAllPartial(null);
    }
  });

  busboy.on('file', (fieldname, fileStream, info) => {
    if (aborted) {
      fileStream.resume();
      return;
    }

    let safeName;
    try {
      safeName = sanitizeFilename(info.filename || '');
    } catch (err) {
      fileStream.resume();
      errors.push({ filename: info.filename || 'unknown', error: err.message });
      return;
    }

    const work = (async () => {
      let chosen;
      let writeStream;
      let fileSize = 0;
      let lastSpaceCheckAt = 0;

      // Retry atomic file open if filename collides concurrently
      for (let attempt = 0; attempt < 10; attempt += 1) {
        chosen = resolveUniqueFilePath(targetResolved.absPath, safeName);
        try {
          const fd = await fs.promises.open(chosen.absPath, 'wx');
          await fd.close();
          writeStream = fs.createWriteStream(chosen.absPath, { flags: 'w' });
          break;
        } catch (err) {
          if (err && err.code === 'EEXIST') continue;
          throw err;
        }
      }

      if (!writeStream) {
        fileStream.resume();
        throw new Error('Could not allocate unique filename');
      }

      if (aborted) {
        fileStream.resume();
        await cleanupPartialFile(chosen.absPath, writeStream);
        return;
      }

      writtenPaths.add(chosen.absPath);
      activeWrites.set(chosen.absPath, writeStream);

      let truncated = false;
      fileStream.on('limit', () => {
        truncated = true;
        fileStream.unpipe(writeStream);
        fileStream.resume();
        cleanupPartialFile(chosen.absPath, writeStream);
        activeWrites.delete(chosen.absPath);
      });

      fileStream.on('data', (chunk) => {
        fileSize += chunk.length;
        totalBytesReceived += chunk.length;

        if (totalBytesReceived > config.maxUploadBytes) {
          truncated = true;
          fileStream.unpipe(writeStream);
          fileStream.resume();
          abortAllPartial({
            status: 413,
            message: 'Ukuran total upload melebihi batas maksimum',
          });
          return;
        }

        // Periodically verify free space every 16 MB while streaming
        if (fileSize - lastSpaceCheckAt >= 16 * 1024 * 1024) {
          lastSpaceCheckAt = fileSize;
          checkUploadSpace(config.mediaRoot, config.minFreeSpaceGb, 0)
            .then((sp) => {
              if (!sp.canAcceptUpload) {
                truncated = true;
                fileStream.unpipe(writeStream);
                fileStream.resume();
                abortAllPartial({
                  status: 507,
                  message: `Sisa ruang penyimpanan di bawah ${config.minFreeSpaceGb} GB. Upload dibatalkan.`,
                });
              }
            })
            .catch(() => {});
        }
      });

      await new Promise((resolve, reject) => {
        fileStream.on('error', (err) => reject(err));
        writeStream.on('error', (err) => reject(err));
        writeStream.on('finish', () => resolve());
        fileStream.pipe(writeStream);
      }).catch(async (err) => {
        activeWrites.delete(chosen.absPath);
        await cleanupPartialFile(chosen.absPath, writeStream);
        throw err;
      });

      activeWrites.delete(chosen.absPath);

      if (truncated || aborted) {
        await cleanupPartialFile(chosen.absPath, writeStream);
        errors.push({
          filename: safeName,
          error: 'Upload dibatalkan atau melebihi batas ukuran',
        });
        return;
      }

      const relPath = toRelativePath(chosen.absPath, config.mediaRoot);
      uploaded.push({
        name: chosen.filename,
        path: relPath,
        size: fileSize,
      });
    })().catch((err) => {
      errors.push({ filename: safeName, error: err.message || 'Upload gagal' });
    });

    filePromises.push(work);
  });

  busboy.on('error', async (err) => {
    await abortAllPartial({ status: 400, message: err.message || 'Upload stream error' });
  });

  busboy.on('finish', async () => {
    await Promise.all(filePromises);
    if (aborted || res.headersSent) return;
    if (uploaded.length === 0 && errors.length > 0) {
      return res.status(400).json({ error: errors[0].error, errors, uploaded: [] });
    }
    return res.status(201).json({
      targetDir: targetResolved.relPath,
      uploaded,
      errors,
    });
  });

  req.pipe(busboy);
});

// DELETE /api/file (ADMIN ONLY): moves files to the trash, reports per-file results
const MAX_DELETE_BATCH = 1000;

router.delete('/file', requireAdmin, async (req, res) => {
  const rawPaths = [];
  if (req.body && typeof req.body.path === 'string') rawPaths.push(req.body.path);
  if (req.body && Array.isArray(req.body.paths)) rawPaths.push(...req.body.paths);

  if (rawPaths.length === 0) {
    return res.status(400).json({ error: 'No file paths provided' });
  }
  if (rawPaths.length > MAX_DELETE_BATCH) {
    return res.status(400).json({ error: `Maximum ${MAX_DELETE_BATCH} files per request` });
  }

  const deleted = [];
  const trashed = [];
  const failed = [];

  for (const rawPath of rawPaths) {
    try {
      const resolved = resolveSafeMediaPath(rawPath, {
        mediaRoot: config.mediaRoot,
        allowedDirs: config.effectiveAllowedDirs,
        mustExist: true,
      });

      if (resolved.isAllowedRoot) {
        failed.push({ path: String(rawPath), error: 'Folder utama tidak bisa dihapus' });
        continue;
      }

      const st = await fs.promises.stat(resolved.absPath);
      if (!st.isFile()) {
        failed.push({ path: resolved.relPath, error: 'Hanya file yang bisa dihapus' });
        continue;
      }

      const entry = await trashStore.moveToTrash({
        absPath: resolved.absPath,
        relPath: resolved.relPath,
        size: st.size,
        mtimeMs: st.mtimeMs,
        deletedBy: req.user.username,
      });
      deleted.push(resolved.relPath);
      trashed.push({ path: resolved.relPath, id: entry.id });
    } catch (err) {
      let message = 'Gagal menghapus file';
      if (err instanceof PathSecurityError) message = err.message;
      else if (err && err.code === 'ENOENT') message = 'File tidak ditemukan';
      failed.push({ path: typeof rawPath === 'string' ? rawPath : '(invalid)', error: message });
    }
  }

  return res.json({ deleted, trashed, failed, retentionDays: trashStore.retentionDays });
});

// ---- Trash (ADMIN ONLY) ----

function pickIds(body) {
  const ids = [];
  if (body && typeof body.id === 'string') ids.push(body.id);
  if (body && Array.isArray(body.ids)) ids.push(...body.ids);
  return ids;
}

router.get('/trash', requireAdmin, async (req, res) => {
  try {
    await trashStore.purgeExpired().catch(() => {});
    const entries = await trashStore.list();
    const items = entries.map((e) => ({
      id: e.id,
      name: e.name,
      originalPath: e.originalPath,
      kind: getMediaKind(e.name),
      size: e.size,
      mtimeMs: e.mtimeMs,
      deletedAt: e.deletedAt,
      deletedBy: e.deletedBy,
      expiresAt: e.expiresAt,
      daysLeft: e.daysLeft,
    }));
    const totalBytes = items.reduce((sum, it) => sum + (it.size || 0), 0);
    return res.json({ items, totalBytes, retentionDays: trashStore.retentionDays });
  } catch {
    return res.status(500).json({ error: 'Gagal membaca tempat sampah' });
  }
});

router.get('/trash/thumb', requireAdmin, async (req, res) => {
  try {
    const id = typeof req.query.id === 'string' ? req.query.id : '';
    const meta = await trashStore.readMeta(id);
    const kind = getMediaKind(meta.name);
    if (kind === 'image' || kind === 'video') {
      // Same cache key as the original file (rename keeps mtime and size)
      const cachePath = await thumbManager.generateThumbnail({
        absPath: trashStore.dataPath(id),
        relPath: meta.originalPath,
        mtimeMs: meta.mtimeMs,
        size: meta.size,
      });
      if (cachePath && fs.existsSync(cachePath)) {
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'private, max-age=300');
        return res.sendFile(cachePath);
      }
    }
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.send(buildPlaceholderSvg(kind, path.extname(meta.name)));
  } catch (err) {
    return handlePathError(res, err);
  }
});

router.post('/trash/restore', requireAdmin, async (req, res) => {
  const ids = pickIds(req.body);
  if (ids.length === 0) return res.status(400).json({ error: 'No trash ids provided' });
  if (ids.length > MAX_DELETE_BATCH) {
    return res.status(400).json({ error: `Maximum ${MAX_DELETE_BATCH} items per request` });
  }

  const restored = [];
  const failed = [];
  for (const id of ids) {
    try {
      const out = await trashStore.restore(id, {
        mediaRoot: config.mediaRoot,
        allowedDirs: config.effectiveAllowedDirs,
      });
      restored.push({ id, path: out.relPath });
    } catch (err) {
      let message = 'Gagal memulihkan file';
      if (err instanceof PathSecurityError) {
        message =
          err.code === 'FORBIDDEN_DIR'
            ? 'Folder asal sudah tidak diizinkan di pengaturan'
            : err.message;
      }
      failed.push({ id: typeof id === 'string' ? id : '(invalid)', error: message });
    }
  }
  return res.json({ restored, failed });
});

router.post('/trash/purge', requireAdmin, async (req, res) => {
  const ids = pickIds(req.body);
  if (ids.length === 0) return res.status(400).json({ error: 'No trash ids provided' });
  if (ids.length > MAX_DELETE_BATCH) {
    return res.status(400).json({ error: `Maximum ${MAX_DELETE_BATCH} items per request` });
  }

  const purged = [];
  const failed = [];
  for (const id of ids) {
    try {
      if (!trashStore.isValidTrashId(id)) throw new PathSecurityError('Invalid trash id', 400);
      await trashStore.purge(id);
      purged.push(id);
    } catch (err) {
      failed.push({
        id: typeof id === 'string' ? id : '(invalid)',
        error: err instanceof PathSecurityError ? err.message : 'Gagal menghapus permanen',
      });
    }
  }
  return res.json({ purged, failed });
});

router.post('/trash/empty', requireAdmin, async (req, res) => {
  try {
    const count = await trashStore.purgeAll();
    return res.json({ purged: count });
  } catch {
    return res.status(500).json({ error: 'Gagal mengosongkan sampah' });
  }
});

router.trashStore = trashStore;

module.exports = router;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  PathSecurityError,
  resolveSafeMediaPath,
  sanitizeFilename,
  resolveUniqueFilePath,
  isWithinDir,
} = require('../utils/pathSecurity');

function setupTempTree() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'fmd-path-test-'));
  const mediaRoot = path.join(base, 'media');
  const outsideDir = path.join(base, 'outside-secret');

  fs.mkdirSync(path.join(mediaRoot, 'DCIM', 'Camera'), { recursive: true });
  fs.mkdirSync(path.join(mediaRoot, 'Movies'), { recursive: true });
  fs.mkdirSync(path.join(mediaRoot, 'Pictures'), { recursive: true });
  fs.mkdirSync(path.join(mediaRoot, 'PrivateNotAllowed'), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  fs.writeFileSync(path.join(mediaRoot, 'DCIM', 'Camera', 'photo.jpg'), 'img');
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'secret');

  return {
    base,
    mediaRoot,
    outsideDir,
    allowedDirs: ['DCIM', 'Movies', 'Pictures'],
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

test('resolves valid relative paths inside allowedDirs', () => {
  const env = setupTempTree();
  try {
    const res = resolveSafeMediaPath('DCIM/Camera/photo.jpg', {
      mediaRoot: env.mediaRoot,
      allowedDirs: env.allowedDirs,
      mustExist: true,
    });
    assert.equal(res.relPath, 'DCIM/Camera/photo.jpg');
    assert.equal(res.topDir, 'DCIM');
    assert.equal(res.absPath, path.join(env.mediaRoot, 'DCIM', 'Camera', 'photo.jpg'));
  } finally {
    env.cleanup();
  }
});

test('allows root only when allowRoot is true', () => {
  const env = setupTempTree();
  try {
    assert.throws(
      () =>
        resolveSafeMediaPath('', {
          mediaRoot: env.mediaRoot,
          allowedDirs: env.allowedDirs,
          allowRoot: false,
        }),
      PathSecurityError
    );

    const rootRes = resolveSafeMediaPath('', {
      mediaRoot: env.mediaRoot,
      allowedDirs: env.allowedDirs,
      allowRoot: true,
    });
    assert.equal(rootRes.isRoot, true);
    assert.equal(rootRes.relPath, '');
  } finally {
    env.cleanup();
  }
});

test('blocks ../ path traversal variants', () => {
  const env = setupTempTree();
  try {
    const payloads = [
      '../outside-secret/secret.txt',
      'DCIM/../../outside-secret/secret.txt',
      'DCIM/Camera/../../../etc/passwd',
      'DCIM/./../PrivateNotAllowed',
      'DCIM\\..\\..\\outside-secret',
      '..',
      '.',
    ];
    for (const p of payloads) {
      assert.throws(
        () =>
          resolveSafeMediaPath(p, {
            mediaRoot: env.mediaRoot,
            allowedDirs: env.allowedDirs,
          }),
        PathSecurityError,
        `Expected traversal rejection for: ${p}`
      );
    }
  } finally {
    env.cleanup();
  }
});

test('blocks URL-encoded %2e%2e traversal variants', () => {
  const env = setupTempTree();
  try {
    const payloads = [
      '%2e%2e/outside-secret',
      'DCIM/%2e%2e/%2e%2e/outside-secret',
      'DCIM/%2E%2E/PrivateNotAllowed',
      'DCIM/%252e%252e/outside-secret',
      'DCIM/Camera%2f..%2f..%2fsecret',
      'DCIM/Camera%5c..%5csecret',
    ];
    for (const p of payloads) {
      assert.throws(
        () =>
          resolveSafeMediaPath(p, {
            mediaRoot: env.mediaRoot,
            allowedDirs: env.allowedDirs,
          }),
        PathSecurityError,
        `Expected encoded traversal rejection for: ${p}`
      );
    }
  } finally {
    env.cleanup();
  }
});

test('blocks absolute paths and non-allowed directories', () => {
  const env = setupTempTree();
  try {
    const payloads = [
      '/etc/passwd',
      '/DCIM/Camera/photo.jpg',
      'C:\\Windows\\System32',
      'C:/DCIM/Camera/photo.jpg',
      path.join(env.mediaRoot, 'DCIM', 'Camera', 'photo.jpg'),
      'PrivateNotAllowed',
      'PrivateNotAllowed/file.jpg',
      'DCIM_evil/file.jpg', // prefix trap!
    ];
    for (const p of payloads) {
      assert.throws(
        () =>
          resolveSafeMediaPath(p, {
            mediaRoot: env.mediaRoot,
            allowedDirs: env.allowedDirs,
          }),
        PathSecurityError,
        `Expected rejection for: ${p}`
      );
    }
  } finally {
    env.cleanup();
  }
});

test('isWithinDir avoids prefix bug (DCIM vs DCIM_evil)', () => {
  const base = path.resolve('/tmp/media/DCIM');
  const evil = path.resolve('/tmp/media/DCIM_evil/a.jpg');
  assert.equal(isWithinDir(base, evil), false);
  assert.equal(isWithinDir(base, path.join(base, 'a.jpg')), true);
});

test('blocks symlinks/junctions escaping media root or allowed dir', (t) => {
  const env = setupTempTree();
  try {
    const escapeLink = path.join(env.mediaRoot, 'DCIM', 'escape-link');
    try {
      fs.symlinkSync(
        env.outsideDir,
        escapeLink,
        process.platform === 'win32' ? 'junction' : 'dir'
      );
    } catch (err) {
      if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
        t.skip('Symlink creation not permitted in this environment');
        return;
      }
      throw err;
    }

    assert.throws(
      () =>
        resolveSafeMediaPath('DCIM/escape-link/secret.txt', {
          mediaRoot: env.mediaRoot,
          allowedDirs: env.allowedDirs,
        }),
      (err) => err instanceof PathSecurityError && err.code === 'SYMLINK_ESCAPE'
    );
  } finally {
    env.cleanup();
  }
});

test('sanitizeFilename rejects traversal and control characters', () => {
  assert.equal(sanitizeFilename('IMG_2026_100%.jpg'), 'IMG_2026_100%.jpg');
  assert.throws(() => sanitizeFilename('../evil.jpg'), PathSecurityError);
  assert.throws(() => sanitizeFilename('sub/evil.jpg'), PathSecurityError);
  assert.throws(() => sanitizeFilename('sub\\evil.jpg'), PathSecurityError);
  assert.throws(() => sanitizeFilename('bad\x00name.jpg'), PathSecurityError);
  assert.throws(() => sanitizeFilename('bad\nname.jpg'), PathSecurityError);
  assert.throws(() => sanitizeFilename('..'), PathSecurityError);
  assert.throws(() => sanitizeFilename(''), PathSecurityError);
});

test('resolveUniqueFilePath appends suffix without overwriting', () => {
  const env = setupTempTree();
  try {
    const dir = path.join(env.mediaRoot, 'DCIM', 'Camera');
    const first = resolveUniqueFilePath(dir, 'photo.jpg');
    assert.equal(first.filename, 'photo (1).jpg');
    fs.writeFileSync(first.absPath, 'img2');
    const second = resolveUniqueFilePath(dir, 'photo.jpg');
    assert.equal(second.filename, 'photo (2).jpg');
  } finally {
    env.cleanup();
  }
});

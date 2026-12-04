const fs = require('fs');
const path = require('path');

class PathSecurityError extends Error {
  constructor(message, status = 400, code = 'INVALID_PATH') {
    super(message);
    this.name = 'PathSecurityError';
    this.status = status;
    this.code = code;
  }
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const ENCODED_TRAVERSAL_RE = /%(?:2e|2f|5c|00)/i;

/**
 * Returns true if candidateAbs is identical to or strictly inside baseAbs.
 * Uses path.relative rather than string prefix matching.
 */
function isWithinDir(baseAbs, candidateAbs) {
  const rel = path.relative(baseAbs, candidateAbs);
  if (rel === '') return true;
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  return true;
}

function hasTraversalToken(segment) {
  if (!segment || segment === '.' || segment === '..') return true;
  if (segment.includes('\\') || segment.includes('/')) return true;
  if (ENCODED_TRAVERSAL_RE.test(segment)) return true;

  // Check multi-layer URL decoding without breaking literal '%' in filenames like "100% fun.jpg"
  let current = segment;
  for (let i = 0; i < 3; i += 1) {
    let decoded;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      break;
    }
    if (decoded === current) break;
    if (
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('..') ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      CONTROL_CHAR_RE.test(decoded) ||
      ENCODED_TRAVERSAL_RE.test(decoded)
    ) {
      return true;
    }
    current = decoded;
  }

  return false;
}

/**
 * Resolves a client-supplied relative media path safely within mediaRoot and allowedDirs.
 * Prevents path traversal, encoded traversal, absolute path injection, and symlink escapes.
 */
function resolveSafeMediaPath(rawPath, options) {
  const {
    mediaRoot,
    allowedDirs,
    allowRoot = false,
    mustExist = false,
  } = options;

  if (!mediaRoot || !Array.isArray(allowedDirs) || allowedDirs.length === 0) {
    throw new PathSecurityError('Server media configuration is invalid', 500, 'CONFIG_ERROR');
  }

  if (rawPath !== undefined && rawPath !== null && typeof rawPath !== 'string') {
    throw new PathSecurityError('Path must be a string', 400, 'INVALID_PATH');
  }

  const input = (rawPath || '').trim();

  if (CONTROL_CHAR_RE.test(input)) {
    throw new PathSecurityError('Path contains invalid control characters', 400, 'INVALID_PATH');
  }

  if (input === '') {
    if (allowRoot) {
      return {
        isRoot: true,
        absPath: path.resolve(mediaRoot),
        relPath: '',
        topDir: '',
      };
    }
    throw new PathSecurityError('Path is required', 400, 'EMPTY_PATH');
  }

  // Reject any absolute path, UNC path, Windows drive path, or backslash
  if (
    input.startsWith('/') ||
    input.startsWith('\\') ||
    /^[a-zA-Z]:/.test(input) ||
    path.isAbsolute(input) ||
    input.includes('\\') ||
    ENCODED_TRAVERSAL_RE.test(input)
  ) {
    throw new PathSecurityError('Invalid or unsafe path', 403, 'FORBIDDEN_PATH');
  }

  const segments = input.split('/').filter((s, idx, arr) => {
    // Allow trailing slash only if not empty segment in middle (reject //)
    if (s === '' && idx === arr.length - 1) return false;
    return true;
  });

  if (segments.length === 0) {
    if (allowRoot) {
      return {
        isRoot: true,
        absPath: path.resolve(mediaRoot),
        relPath: '',
        topDir: '',
      };
    }
    throw new PathSecurityError('Invalid path', 400, 'INVALID_PATH');
  }

  for (const seg of segments) {
    if (hasTraversalToken(seg)) {
      throw new PathSecurityError('Path traversal detected', 403, 'PATH_TRAVERSAL');
    }
  }

  const topDir = segments[0];
  if (!allowedDirs.includes(topDir)) {
    throw new PathSecurityError('Access to directory is not allowed', 403, 'FORBIDDEN_DIR');
  }

  const absMediaRoot = path.resolve(mediaRoot);
  const absAllowedRoot = path.resolve(absMediaRoot, topDir);
  const absTarget = path.resolve(absMediaRoot, ...segments);

  if (!isWithinDir(absMediaRoot, absAllowedRoot) || !isWithinDir(absAllowedRoot, absTarget)) {
    throw new PathSecurityError('Resolved path escapes allowed directory', 403, 'PATH_TRAVERSAL');
  }

  // Verify symlinks along existing path components do not escape mediaRoot / allowedRoot
  let realMediaRoot = absMediaRoot;
  if (fs.existsSync(absMediaRoot)) {
    realMediaRoot = fs.realpathSync(absMediaRoot);
  }

  let currentAbs = absMediaRoot;
  let realAllowedRoot = absAllowedRoot;

  for (let i = 0; i < segments.length; i += 1) {
    currentAbs = path.join(currentAbs, segments[i]);
    let lstat;
    try {
      lstat = fs.lstatSync(currentAbs);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        if (mustExist) {
          throw new PathSecurityError('Path not found', 404, 'NOT_FOUND');
        }
        break;
      }
      throw new PathSecurityError('Cannot inspect path', 403, 'FORBIDDEN_PATH');
    }

    let realCurrent;
    try {
      realCurrent = fs.realpathSync(currentAbs);
    } catch {
      // Dangling symlink or unreadable target
      throw new PathSecurityError('Symlink target cannot be resolved', 403, 'SYMLINK_ESCAPE');
    }

    if (i === 0) {
      if (!isWithinDir(realMediaRoot, realCurrent)) {
        throw new PathSecurityError('Symlink escapes media root', 403, 'SYMLINK_ESCAPE');
      }
      realAllowedRoot = realCurrent;
    } else if (!isWithinDir(realAllowedRoot, realCurrent)) {
      throw new PathSecurityError('Symlink escapes allowed directory', 403, 'SYMLINK_ESCAPE');
    }

    // Also reject symlinks explicitly if pointing outside even when lstat was symlink
    if (lstat.isSymbolicLink() && !isWithinDir(realAllowedRoot, realCurrent)) {
      throw new PathSecurityError('Symlink escapes allowed directory', 403, 'SYMLINK_ESCAPE');
    }
  }

  return {
    isRoot: false,
    absPath: absTarget,
    relPath: segments.join('/'),
    topDir,
    isAllowedRoot: segments.length === 1,
  };
}

/**
 * Validates an uploaded filename. Rejects dangerous names (../, slashes, control chars).
 */
function sanitizeFilename(rawName) {
  if (typeof rawName !== 'string') {
    throw new PathSecurityError('Filename must be a string', 400, 'INVALID_FILENAME');
  }
  if (CONTROL_CHAR_RE.test(rawName)) {
    throw new PathSecurityError('Filename contains control characters', 400, 'INVALID_FILENAME');
  }
  const trimmed = rawName.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') {
    throw new PathSecurityError('Invalid filename', 400, 'INVALID_FILENAME');
  }
  if (trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..') || ENCODED_TRAVERSAL_RE.test(trimmed)) {
    throw new PathSecurityError('Filename contains forbidden path characters', 400, 'INVALID_FILENAME');
  }
  return trimmed;
}

/**
 * Generates a unique file path inside dirAbs without overwriting existing files.
 */
function resolveUniqueFilePath(dirAbs, safeFilename) {
  const parsed = path.parse(safeFilename);
  let candidate = path.join(dirAbs, safeFilename);
  if (!fs.existsSync(candidate)) {
    return { absPath: candidate, filename: safeFilename };
  }
  for (let i = 1; i <= 9999; i += 1) {
    const nextName = `${parsed.name} (${i})${parsed.ext}`;
    candidate = path.join(dirAbs, nextName);
    if (!fs.existsSync(candidate)) {
      return { absPath: candidate, filename: nextName };
    }
  }
  const fallbackName = `${parsed.name}-${Date.now()}${parsed.ext}`;
  return { absPath: path.join(dirAbs, fallbackName), filename: fallbackName };
}

/**
 * Converts an absolute path inside mediaRoot to a forward-slash relative path.
 */
function toRelativePath(absPath, mediaRoot) {
  const rel = path.relative(path.resolve(mediaRoot), path.resolve(absPath));
  return rel.split(path.sep).join('/');
}

module.exports = {
  PathSecurityError,
  isWithinDir,
  resolveSafeMediaPath,
  sanitizeFilename,
  resolveUniqueFilePath,
  toRelativePath,
};

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

const serverDir = __dirname;
const repoRoot = path.resolve(serverDir, '..');

// Load .env from server/.env first, then fallback to root .env
const serverEnvPath = path.join(serverDir, '.env');
const rootEnvPath = path.join(repoRoot, '.env');

let envBaseDir = process.cwd();
if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
  envBaseDir = serverDir;
} else if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
  envBaseDir = repoRoot;
}

function resolveEnvPath(value, fallbackAbs) {
  if (!value || !value.trim()) return fallbackAbs;
  const trimmed = value.trim();
  if (trimmed.startsWith('~/') || trimmed === '~') {
    const home = process.env.HOME || process.env.USERPROFILE || '';
    return path.resolve(home, trimmed.slice(2));
  }
  return path.isAbsolute(trimmed) ? path.normalize(trimmed) : path.resolve(envBaseDir, trimmed);
}

const defaultMediaRoot =
  process.platform === 'win32'
    ? path.join(repoRoot, 'sample-media')
    : '/storage/emulated/0';

const mediaRoot = resolveEnvPath(process.env.MEDIA_ROOT, defaultMediaRoot);
const cacheDir = resolveEnvPath(process.env.CACHE_DIR, path.join(repoRoot, '.cache', 'thumbnails'));
const trashDir = resolveEnvPath(process.env.TRASH_DIR, path.join(mediaRoot, '.omah-trash'));
const usersFile = resolveEnvPath(process.env.USERS_FILE, path.join(serverDir, 'users.json'));

const rawAllowedDirs = (process.env.ALLOWED_DIRS || 'DCIM,Movies,Pictures')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

// Uploads/<username> is always an upload destination; allow browsing Uploads as well
const effectiveAllowedDirs = Array.from(new Set([...rawAllowedDirs, 'Uploads']));

let sessionSecret = process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim();
let sessionSecretEphemeral = false;
if (!sessionSecret || sessionSecret === 'change-this-to-a-long-random-hex-secret') {
  sessionSecret = crypto.randomBytes(32).toString('hex');
  sessionSecretEphemeral = true;
}

function resolveStaticDistDir() {
  if (process.env.STATIC_DIR) {
    return resolveEnvPath(process.env.STATIC_DIR, path.join(repoRoot, 'web', 'dist'));
  }
  const localDist = path.join(serverDir, 'dist');
  if (fs.existsSync(localDist)) return localDist;
  return path.join(repoRoot, 'web', 'dist');
}

const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT) || 8080,
  mediaRoot,
  allowedDirs: rawAllowedDirs,
  effectiveAllowedDirs,
  uploadRootDir: 'Uploads',
  cacheDir,
  trashDir,
  trashRetentionDays: Math.max(1, Number(process.env.TRASH_RETENTION_DAYS) || 30),
  usersFile,
  staticDistDir: resolveStaticDistDir(),
  sessionSecret,
  sessionSecretEphemeral,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  cookieName: 'fmd_session',
  tokenTtlSeconds: 7 * 24 * 60 * 60, // 7 days
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES) || 5 * 1024 * 1024 * 1024, // 5 GB
  minFreeSpaceGb: process.env.MIN_FREE_SPACE_GB !== undefined ? Number(process.env.MIN_FREE_SPACE_GB) : 20,
  thumbConcurrency: Math.max(1, Math.min(4, Number(process.env.THUMB_CONCURRENCY) || 2)),
};

module.exports = config;

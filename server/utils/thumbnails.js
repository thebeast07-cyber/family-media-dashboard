const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { Jimp } = require('jimp');
const { getMediaKind } = require('./mediaTypes');

const execFileAsync = promisify(execFile);

const JIMP_SUPPORTED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.tiff', '.tif']);

let ffmpegAvailablePromise = null;

function checkFfmpegAvailable() {
  if (!ffmpegAvailablePromise) {
    ffmpegAvailablePromise = execFileAsync('ffmpeg', ['-version'], { timeout: 4000 })
      .then(() => true)
      .catch(() => false);
  }
  return ffmpegAvailablePromise;
}

function getThumbHash(relPath, mtimeMs, size) {
  return crypto
    .createHash('sha256')
    .update(`${relPath}|${Math.trunc(mtimeMs)}|${size}`)
    .digest('hex');
}

function getThumbCachePath(cacheDir, relPath, mtimeMs, size) {
  const hash = getThumbHash(relPath, mtimeMs, size);
  return path.join(cacheDir, `${hash}.jpg`);
}

class ConcurrencyQueue {
  constructor(maxConcurrent = 2) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.active = 0;
    this.queue = [];
  }

  run(taskFn) {
    return new Promise((resolve, reject) => {
      this.queue.push({ taskFn, resolve, reject });
      this._drain();
    });
  }

  _drain() {
    while (this.active < this.maxConcurrent && this.queue.length > 0) {
      const { taskFn, resolve, reject } = this.queue.shift();
      this.active += 1;
      Promise.resolve()
        .then(taskFn)
        .then(resolve, reject)
        .finally(() => {
          this.active -= 1;
          this._drain();
        });
    }
  }
}

async function generateWithFfmpeg(args, tmpPath) {
  await execFileAsync('ffmpeg', args, { timeout: 25000, windowsHide: true });
  const st = await fs.promises.stat(tmpPath);
  if (!st.size) {
    throw new Error('ffmpeg produced empty thumbnail');
  }
}

async function generateImageWithJimp(absPath, tmpPath) {
  const image = await Jimp.read(absPath);
  image.scaleToFit({ w: 360, h: 360 });
  const buffer = await image.getBuffer('image/jpeg', { quality: 80 });
  await fs.promises.writeFile(tmpPath, buffer);
}

function createThumbnailManager({ cacheDir, concurrency = 2 }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const queue = new ConcurrencyQueue(concurrency);
  const inFlight = new Map();

  async function generateThumbnail({ absPath, relPath, mtimeMs, size }) {
    const cachePath = getThumbCachePath(cacheDir, relPath, mtimeMs, size);
    if (fs.existsSync(cachePath)) {
      return cachePath;
    }

    if (inFlight.has(cachePath)) {
      return inFlight.get(cachePath);
    }

    const jobPromise = queue
      .run(async () => {
        if (fs.existsSync(cachePath)) {
          return cachePath;
        }

        const kind = getMediaKind(relPath);
        const ext = path.extname(relPath).toLowerCase();
        const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp.jpg`;
        const hasFfmpeg = await checkFfmpegAvailable();

        try {
          if (kind === 'image') {
            if (ext === '.svg') {
              return null;
            }
            if (hasFfmpeg) {
              try {
                await generateWithFfmpeg(
                  [
                    '-y',
                    '-loglevel',
                    'error',
                    '-i',
                    absPath,
                    '-vf',
                    'scale=360:360:force_original_aspect_ratio=decrease',
                    '-q:v',
                    '4',
                    '-frames:v',
                    '1',
                    tmpPath,
                  ],
                  tmpPath
                );
                await fs.promises.rename(tmpPath, cachePath);
                return cachePath;
              } catch {
                await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
              }
            }

            if (JIMP_SUPPORTED_EXTS.has(ext)) {
              await generateImageWithJimp(absPath, tmpPath);
              await fs.promises.rename(tmpPath, cachePath);
              return cachePath;
            }
            return null;
          }

          if (kind === 'video') {
            if (!hasFfmpeg) {
              return null;
            }
            // Try seeking 1s in; if video is shorter, retry at 0s
            for (const seek of ['00:00:01', '00:00:00']) {
              try {
                await generateWithFfmpeg(
                  [
                    '-y',
                    '-loglevel',
                    'error',
                    '-ss',
                    seek,
                    '-i',
                    absPath,
                    '-frames:v',
                    '1',
                    '-vf',
                    'scale=360:360:force_original_aspect_ratio=decrease',
                    '-q:v',
                    '4',
                    tmpPath,
                  ],
                  tmpPath
                );
                await fs.promises.rename(tmpPath, cachePath);
                return cachePath;
              } catch {
                await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
              }
            }
            return null;
          }

          return null;
        } catch {
          await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
          return null;
        }
      })
      .finally(() => {
        inFlight.delete(cachePath);
      });

    inFlight.set(cachePath, jobPromise);
    return jobPromise;
  }

  async function removeThumbnail(relPath, mtimeMs, size) {
    const cachePath = getThumbCachePath(cacheDir, relPath, mtimeMs, size);
    await fs.promises.rm(cachePath, { force: true }).catch(() => {});
  }

  return {
    generateThumbnail,
    removeThumbnail,
    checkFfmpegAvailable,
  };
}

function buildPlaceholderSvg(kind, extLabel) {
  const label = (extLabel || kind || 'FILE').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'MEDIA';
  const bg = kind === 'video' ? '#1e293b' : '#334155';
  const accent = kind === 'video' ? '#f59e0b' : '#38bdf8';
  const icon =
    kind === 'video'
      ? '<polygon points="150,125 225,170 150,215" fill="' + accent + '"/>'
      : '<rect x="125" y="125" width="110" height="85" rx="10" fill="none" stroke="' + accent + '" stroke-width="8"/><circle cx="155" cy="155" r="10" fill="' + accent + '"/><polyline points="135,198 168,168 192,188 210,174 228,198" fill="none" stroke="' + accent + '" stroke-width="7" stroke-linejoin="round"/>';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 360" width="360" height="360">
  <rect width="360" height="360" fill="${bg}"/>
  ${icon}
  <text x="180" y="265" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="22" font-weight="600" fill="#cbd5e1">${label}</text>
</svg>`;
}

module.exports = {
  createThumbnailManager,
  buildPlaceholderSvg,
  checkFfmpegAvailable,
  getThumbCachePath,
};

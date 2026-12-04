const path = require('path');
const mime = require('mime-types');

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.bmp',
  '.avif',
  '.heic',
  '.heif',
  '.svg',
]);

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.3gp',
  '.wmv',
  '.flv',
  '.ts',
]);

// Formats reliably playable in modern HTML5 <video> (Safari/Chrome)
const BROWSER_PLAYABLE_VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.m4v',
  '.mov',
  '.webm',
]);

function getMediaKind(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  return 'other';
}

function isBrowserPlayableVideo(filename) {
  const ext = path.extname(filename).toLowerCase();
  return BROWSER_PLAYABLE_VIDEO_EXTENSIONS.has(ext);
}

function getMimeType(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.mkv') return 'video/x-matroska';
  if (ext === '.heic') return 'image/heic';
  if (ext === '.heif') return 'image/heif';
  if (ext === '.m4v') return 'video/mp4';
  return mime.lookup(ext) || 'application/octet-stream';
}

module.exports = {
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  BROWSER_PLAYABLE_VIDEO_EXTENSIONS,
  getMediaKind,
  isBrowserPlayableVideo,
  getMimeType,
};

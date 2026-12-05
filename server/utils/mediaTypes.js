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

// Known document / archive formats (shown as files with an extension tile, no thumbnail)
const DOCUMENT_EXTENSIONS = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.rtf',
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.zip',
  '.rar',
  '.7z',
  '.epub',
]);

// Extensions that must never render inline in the browser (same-origin script risk)
const FORCE_DOWNLOAD_EXTENSIONS = new Set(['.html', '.htm', '.xhtml', '.xml', '.js', '.mjs']);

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
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'document';
  return 'other';
}

function isBrowserPlayableVideo(filename) {
  const ext = path.extname(filename).toLowerCase();
  return BROWSER_PLAYABLE_VIDEO_EXTENSIONS.has(ext);
}

function mustForceDownload(filename) {
  return FORCE_DOWNLOAD_EXTENSIONS.has(path.extname(filename).toLowerCase());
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
  DOCUMENT_EXTENSIONS,
  getMediaKind,
  mustForceDownload,
  isBrowserPlayableVideo,
  getMimeType,
};

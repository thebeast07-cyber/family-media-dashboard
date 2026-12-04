const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

async function getDiskSpace(targetPath) {
  // Ensure we stat an existing directory (fallback to parent if targetPath doesn't exist yet)
  let probe = targetPath;
  while (probe && !fs.existsSync(probe)) {
    const parent = require('path').dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  if (typeof fs.promises.statfs === 'function') {
    const stats = await fs.promises.statfs(probe);
    const blockSize = Number(stats.bsize || stats.frsize || 4096);
    const totalBytes = Number(stats.blocks) * blockSize;
    const freeBytes = Number(stats.bfree) * blockSize;
    const availableBytes = Number(stats.bavail) * blockSize;
    return { totalBytes, freeBytes, availableBytes };
  }

  // Fallback for older Node versions on POSIX/Termux
  const { stdout } = await execFileAsync('df', ['-k', probe]);
  const lines = stdout.trim().split('\n');
  const last = lines[lines.length - 1].trim().split(/\s+/);
  const totalBytes = Number(last[1]) * 1024;
  const availableBytes = Number(last[3]) * 1024;
  return { totalBytes, freeBytes: availableBytes, availableBytes };
}

function gbToBytes(gb) {
  return Math.max(0, Number(gb) || 0) * 1024 * 1024 * 1024;
}

async function checkUploadSpace(targetPath, minFreeGb, incomingBytes = 0) {
  const space = await getDiskSpace(targetPath);
  const minFreeBytes = gbToBytes(minFreeGb);
  const projectedFree = space.availableBytes - Math.max(0, Number(incomingBytes) || 0);
  return {
    ...space,
    minFreeBytes,
    lowSpace: space.availableBytes < minFreeBytes,
    canAcceptUpload: projectedFree >= minFreeBytes,
  };
}

module.exports = {
  getDiskSpace,
  gbToBytes,
  checkUploadSpace,
};

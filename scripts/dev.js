const { spawn } = require('child_process');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const serverDir = path.join(repoRoot, 'server');
const webDir = path.join(repoRoot, 'web');
const isWin = process.platform === 'win32';

const serverProc = spawn(process.execPath, ['--watch', 'index.js'], {
  cwd: serverDir,
  stdio: 'inherit',
  env: { ...process.env },
});

const webCmd = isWin ? process.env.ComSpec || 'cmd.exe' : 'npm';
const webArgs = isWin ? ['/c', 'npm.cmd', 'run', 'dev'] : ['run', 'dev'];

const webProc = spawn(webCmd, webArgs, {
  cwd: webDir,
  stdio: 'inherit',
  env: { ...process.env },
});

function shutdown(code = 0) {
  if (!serverProc.killed) serverProc.kill();
  if (!webProc.killed) webProc.kill();
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

serverProc.on('exit', (code) => {
  if (code && code !== 0) shutdown(code);
});

webProc.on('exit', (code) => {
  if (code && code !== 0) shutdown(code);
});

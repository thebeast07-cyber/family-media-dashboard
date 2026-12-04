const { spawnSync } = require('child_process');
const path = require('path');

const webDir = path.resolve(__dirname, '..', 'web');
const isWin = process.platform === 'win32';
const cmd = isWin ? process.env.ComSpec || 'cmd.exe' : 'npm';
const args = isWin ? ['/c', 'npm.cmd', 'run', 'build'] : ['run', 'build'];

const res = spawnSync(cmd, args, {
  cwd: webDir,
  stdio: 'inherit',
});

if (res.status !== 0) {
  process.exit(res.status || 1);
}

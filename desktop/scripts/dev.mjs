import { spawn } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const child = spawn(npm, ['--prefix', '../frontend', 'run', 'dev'], { stdio: 'inherit' });

function stop() {
  child.kill('SIGTERM');
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
child.on('exit', (code) => {
  if (code) process.exitCode = code;
});

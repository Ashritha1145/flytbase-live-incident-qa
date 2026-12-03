import { spawn } from 'node:child_process';

const includeVideo = !process.argv.includes('--no-video');
const isWin = process.platform === 'win32';
const cmdExe = process.env.ComSpec || 'C:\\Windows\\System32\\cmd.exe';

const services = [
  ...(includeVideo ? [{ name: 'video', script: 'dev:video', color: '\x1b[33m' }] : []),
  { name: 'backend', script: 'dev:backend', color: '\x1b[34m' },
  { name: 'simulator', script: 'dev:simulator', color: '\x1b[32m' },
  { name: 'frontend', script: 'dev:frontend', color: '\x1b[35m' },
];

const reset = '\x1b[0m';
const env = {
  ...process.env,
  ...(isWin ? { ComSpec: cmdExe, COMSPEC: cmdExe } : {}),
};

const children = [];
let shuttingDown = false;

function killChild(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (isWin && child.pid) {
    spawn(cmdExe, ['/c', 'taskkill', '/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) killChild(child);
  setTimeout(() => process.exit(code), 300);
}

function pipePrefixed(stream, prefix, target) {
  let buf = '';
  stream.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length > 0) target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buf.length > 0) target.write(`${prefix} ${buf}\n`);
  });
}

for (const svc of services) {
  const child = isWin
    ? spawn(cmdExe, ['/d', '/s', '/c', 'npm', 'run', svc.script], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn('npm', ['run', svc.script], { env, stdio: ['ignore', 'pipe', 'pipe'] });

  children.push(child);
  const tag = `${svc.color}[${svc.name}]${reset}`;
  pipePrefixed(child.stdout, tag, process.stdout);
  pipePrefixed(child.stderr, tag, process.stderr);

  child.on('exit', (code) => {
    if (!shuttingDown) {
      console.error(`${tag} exited with code ${code ?? 0}; stopping all services.`);
      shutdown(code ?? 1);
    }
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

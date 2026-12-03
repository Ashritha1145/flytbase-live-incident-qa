import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const mediamtxExe = resolve(root, '.tools', 'mediamtx', process.platform === 'win32' ? 'mediamtx.exe' : 'mediamtx');
const toolsDir = resolve(root, '.tools');
const configPath = resolve(root, 'video', 'mediamtx.yml');

if (!existsSync(mediamtxExe)) {
  console.error(`[video] MediaMTX binary not found at ${mediamtxExe}`);
  process.exit(1);
}

const env = {
  ...process.env,
  PATH: `${toolsDir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`,
};

const child = spawn(mediamtxExe, [configPath], { stdio: 'inherit', env });
child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGINT', () => child.kill('SIGINT'));
process.on('SIGTERM', () => child.kill('SIGTERM'));

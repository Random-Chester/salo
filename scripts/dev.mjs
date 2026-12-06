import { spawn } from 'node:child_process';

const procs = [];
function run(label, cmd, args, color) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  const tag = `\x1b[${color}m[${label}]\x1b[0m `;
  const pipe = (stream) => {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? '';
      for (const line of lines) process.stdout.write(tag + line + '\n');
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => {
    process.stdout.write(tag + `exited (${code})\n`);
    shutdown();
  });
  procs.push(child);
  return child;
}

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  for (const p of procs) {
    try { p.kill(); } catch { /* already gone */ }
  }
  setTimeout(() => process.exit(0), 200);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

process.env.SALO_PUBLIC_URL = process.env.SALO_PUBLIC_URL || 'http://127.0.0.1:5173';
run('api', 'npx', ['tsx', 'watch', 'server/index.ts'], '36');
run('web', 'npx', ['vite'], '35');

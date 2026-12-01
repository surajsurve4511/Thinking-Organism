#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const config = `${homedir()}/.hermes/profiles/thinking-organism/config.yaml`;
if (!existsSync(config)) {
  console.error('Run npm run hermes:setup first.'); process.exit(1);
}
const url = 'http://127.0.0.1:3900/api/health';
let backend;
async function healthy() {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(700) });
    const health = await response.json();
    if (health.service !== 'thinking-organism' || !health.hermes) throw new Error('Port 3900 belongs to an incompatible service');
    return true;
  } catch (e) { if (e.message.includes('incompatible')) throw e; return false; }
}
try {
  if (!await healthy()) {
    backend = spawn(process.execPath, ['src/dashboard/server.js'], { cwd: root, stdio: ['ignore','ignore','inherit'] });
    for (let i = 0; i < 50 && !await healthy(); i++) {
      if (backend.exitCode !== null) throw new Error('Business service failed to start');
      await new Promise(r => setTimeout(r, 100));
    }
    if (!await healthy()) throw new Error('Business service did not become ready');
  }
  const args = process.argv.slice(2);
  const hermes = spawn('hermes', ['-p', 'thinking-organism', 'chat', '--cli', '--in', root,
    '-t', 'thinking-organism', ...args], { cwd: root, stdio: 'inherit' });
  const stop = () => { hermes.kill('SIGTERM'); backend?.kill('SIGTERM'); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  const code = await new Promise((resolve, reject) => { hermes.on('error', reject); hermes.on('exit', code => resolve(code ?? 1)); });
  process.exitCode = code;
} catch (e) { console.error(e.message); process.exitCode = 1; }
finally { backend?.kill('SIGTERM'); }

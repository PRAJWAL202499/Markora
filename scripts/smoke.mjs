import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const functionModule = await import('../api/index.mjs');
assert.equal(typeof functionModule.default, 'function');
const functionServer = createServer(functionModule.default);
await new Promise(resolve => functionServer.listen(0, '127.0.0.1', resolve));
try {
  const address = functionServer.address();
  const response = await fetch('http://127.0.0.1:' + address.port + '/api/v1/health/live');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.status, 'OK');
  console.log('PASS compiled Vercel Function export served the health contract');
} finally { await new Promise(resolve => functionServer.close(resolve)); }

const portProbe = createServer();
await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
const devPort = portProbe.address().port;
await new Promise(resolve => portProbe.close(resolve));
const development = spawn(process.execPath, ['apps/api/dist/dev.js'], {
  windowsHide: true,
  stdio: ['ignore', 'ignore', 'pipe'],
  // This smoke explicitly tests unconfigured readiness. Do not inherit private
  // dotenv credentials or a partially completed operator setup into the child.
  env: { ...process.env, NODE_ENV: 'development', DATABASE_MODE: 'supabase', DATABASE_URL: '', RETENTION_DATABASE_URL: '',
    JWT_SIGNING_KEY_BASE64: '', APP_ENCRYPTION_KEY_BASE64: '', AUTH_ISSUER: '',
    DROPBOX_APP_KEY: '', DROPBOX_APP_SECRET: '', DROPBOX_REFRESH_TOKEN: '', JOB_TOKEN: '', VERCEL: '',
    ALLOWED_WEB_ORIGINS: 'http://localhost:5173', PORT: String(devPort) }
});
try {
  let response;
  for (let attempt = 0; attempt < 50; attempt++) {
    try { response = await fetch('http://127.0.0.1:' + devPort + '/api/v1/health/live'); if (response.ok) break; } catch { /* wait for local startup */ }
    await delay(100);
  }
  assert.equal(response?.status, 200);
  const ready = await fetch('http://127.0.0.1:' + devPort + '/api/v1/health/ready');
  assert.equal(ready.status, 503);
  assert.equal((await ready.json()).error.code, 'DEPENDENCY_UNAVAILABLE');
  console.log('PASS compiled local development entry; live 200 and unconfigured readiness 503');
} finally {
  development.kill('SIGTERM');
  await new Promise(resolve => { if (development.exitCode !== null) resolve(); else development.once('exit', resolve); });
}

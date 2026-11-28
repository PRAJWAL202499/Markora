import { randomUUID } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import type { Express } from 'express';
import { createApp } from '../apps/api/src/app.js';
import { fixture, TEST_REASON } from '../tests/integration/p02-fixture.js';

// Disposable, loopback-only browser acceptance harness. Never a production
// server. All accounts are synthetic; no token/password is printed or filed.
if (process.env.INTEGRATION_TEST_ONLY !== 'true' || process.env.DATABASE_MODE !== 'test' || !process.env.P04_PREVIEW_STOP_FILE) throw new Error('Use the disposable PostgreSQL display preview harness');
const stopFile = resolve(process.env.P04_PREVIEW_STOP_FILE), testRoot = resolve('.test-postgres');
if (!stopFile.startsWith(testRoot + sep)) throw new Error('Preview stop file escaped the disposable directory');
const f = await fixture(), build = resolve('apps/web/dist');
let app: Express, origin = '';
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url ?? '/', origin).pathname;
    if (pathname.startsWith('/api/v1/')) { app(request, response); return; }
    const file = pathname.startsWith('/assets/') ? resolve(build, '.' + pathname) : resolve(build, 'index.html');
    if (!file.startsWith(build + sep)) { response.writeHead(404).end(); return; }
    response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
    response.setHeader('Cache-Control', 'no-store'); response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});
try {
  const admin = await f.superAdmin(), outletId = await f.outlet(admin.session, 'P04_BROWSER');
  await f.call('patch', '/super/outlets/' + outletId, admin.session, { policy_version: 0, name: 'Synthetic Markora outlet', reason: TEST_REASON }).expect(200);
  await f.call('post', '/super/displays', admin.session, { id: randomUUID(), outlet_id: outletId, label: 'Synthetic kiosk browser' }).expect(201);
  // Public deterministic MFA fixture for this disposable account only.
  const fixtureSeed = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  await f.migrator.query('UPDATE attendance_private.admin_mfa SET secret_encrypted=$2,last_used_step=-1 WHERE user_id=$1',
    [admin.session.userId, f.security.seal(fixtureSeed, 'mfa:' + admin.session.userId)]);
  await new Promise<void>(accept => server.listen(0, '127.0.0.1', accept));
  origin = 'http://127.0.0.1:' + (server.address() as { port: number }).port;
  app = createApp({ ...f.config, allowedWebOrigins: [...f.config.allowedWebOrigins, origin] }, f.db, f.logger);
  console.log('TEST ONLY P04 BROWSER ' + JSON.stringify({ display_url: origin + '/display', admin_url: origin + '/admin/login', stop_file: stopFile }));
  await new Promise<void>(accept => {
    const stop = () => { clearInterval(timer); accept(); };
    const timer = setInterval(() => { access(stopFile).then(stop).catch(() => undefined); }, 1000);
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
  });
} finally {
  server.closeAllConnections(); if (server.listening) await new Promise<void>(accept => server.close(() => accept()));
  await f.close(); console.log('PASS disposable display browser preview closed');
}

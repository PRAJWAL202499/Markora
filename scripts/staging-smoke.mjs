// Read-only HTTP checks; no deployment, login, employee writes or job invocation.
import assert from 'node:assert/strict';
const origin = process.argv.find(arg => arg.startsWith('--origin='))?.slice(9);
if (!origin) { console.error('BLOCKED: supply an authorized staging --origin=https://...'); process.exit(2); }
try {
  const parsed = new URL(origin);
  if (parsed.protocol !== 'https:' || parsed.origin !== origin || parsed.username || parsed.password) throw new Error();
} catch { console.error('BLOCKED: use an exact authorized HTTPS staging origin'); process.exit(2); }
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
async function call(path, options = {}) {
  return fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(15000), ...options,
    headers: { ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}), ...options.headers } });
}
try {
  let html;
  for (const path of ['/','/admin','/admin/login','/admin/status','/display']) {
    const r = await call(path); assert.equal(r.status, 200, 'SPA route failed');
    html = await r.text(); assert.match(html, /<title>Markora<\/title>/);
  }
  const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)"/g)].map(m => m[1]);
  assert.ok(assets.length >= 2);
  for (const asset of assets) {
    const r = await call(asset); assert.equal(r.status, 200);
    assert.doesNotMatch(await r.text(), /DATABASE_URL|JWT_SIGNING_KEY_BASE64|DROPBOX_REFRESH_TOKEN|BEGIN PRIVATE KEY/);
  }
  for (const path of ['/health/live','/health/ready']) {
    const r = await call('/api/v1' + path); assert.equal(r.status, 200);
    const body = await r.json(); assert.deepEqual(body.data, { status: 'OK' }); assert.ok(body.request_id);
  }
  assert.equal((await call('/api/v1/super/system-status')).status, 401);
  assert.equal((await call('/api/v1/me', { headers: { Authorization: 'Bearer invalid' } })).status, 401);
  assert.equal((await call('/api/v1/health/live', { headers: { Origin: 'https://forbidden.invalid' } })).status, 403);
  const missingOrigin = await call('/api/v1/auth/refresh', { method:'POST', headers: { 'Content-Type':'application/json' }, body:'{"channel":"BROWSER"}' });
  assert.equal(missingOrigin.status, 403);
  const unknown = await call('/api/v1/not-a-route'); assert.equal(unknown.status,404); assert.equal((await unknown.json()).error.code,'RESOURCE_NOT_FOUND');
  console.log('PASS authorized staging HTTP SPA/assets/API/readiness/Origin/anonymous gates. Login/cookie/CSRF/QR/Dropbox/job/restore/physical gates require separate authenticated evidence.');
} catch { console.error('FAIL staging HTTP smoke; inspect private deployment logs. No provider body or credential printed.'); process.exitCode = 1; }

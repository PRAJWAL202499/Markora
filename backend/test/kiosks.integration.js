import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { verifyQrToken } from '../src/qr-token.js';
import { a3Fixture, webOrigin } from './a3-fixture.js';

test('kiosk pairing is scoped, expiring and single-use, with revocable secure QR sessions', async (t) => {
  let time = new Date('2026-12-07T08:00:00Z');
  const qrSecret = randomBytes(32);
  const { organization, outlet, session, request, pool } = await a3Fixture(t, { qrSecret, now: () => time });
  const a = await organization();
  const b = await organization();
  const local = await outlet(a);
  const foreign = await outlet(b);
  const admin = await session(a.id, 'OUTLET_ADMIN', local.id);
  const register = (outletId, token = a.owner) =>
    request('/kiosks', token, 'POST', { outletId, name: 'Lobby kiosk' });
  assert.equal((await register(foreign.id)).status, 404);
  assert.equal((await request('/settings', admin)).status, 403);
  assert.deepEqual((await request('/settings', a.owner)).data, {
    qrIntervalSeconds: 30, lateAllowanceMinutes: 120, weeklyExportDay: null, weeklyExportTime: null,
  });

  const expired = (await register(local.id)).data;
  time = new Date(expired.expiresAt);
  const pair = (pairingCode, headers = { Origin: webOrigin }) =>
    request('/kiosks/pair', null, 'POST', { pairingCode }, headers);
  assert.equal((await pair(expired.pairingCode)).error.code, 'INVALID_PAIRING_CODE');
  const registration = await register(undefined, admin);
  assert.equal(registration.status, 201);
  const kiosk = registration.data;
  assert.equal((await pair(kiosk.pairingCode, {})).status, 403);
  const results = await Promise.all([pair(kiosk.pairingCode), pair(kiosk.pairingCode)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 400]);
  const paired = results.find(({ status }) => status === 200);
  assert.equal(paired.data.outletName, local.name);
  const setCookie = paired.headers.get('set-cookie');
  assert.match(setCookie, /^__Host-markora_kiosk=[A-Za-z0-9_-]{43};/);
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/']) assert.ok(setCookie.includes(attribute));
  assert.equal(setCookie.includes('Domain='), false);
  const Cookie = setCookie.split(';')[0];
  const { rows: [saved] } = await pool.query('SELECT * FROM markora.kiosks WHERE id = $1', [kiosk.kioskId]);
  assert.equal(saved.pairing_code_hash, null);
  assert.notEqual(saved.session_token_hash, Cookie.split('=')[1]);
  assert.deepEqual((await request('/kiosks', a.owner)).data.find(({ kioskId }) => kioskId === kiosk.kioskId),
    { kioskId: kiosk.kioskId, outletId: local.id, name: 'Lobby kiosk', active: true, paired: true });
  assert.equal((await request('/kiosks', b.owner)).data.length, 0);
  assert.equal((await request('/settings', null, 'GET', undefined, { Cookie })).status, 401);

  const qr = () => request('/kiosks/qr', null, 'GET', undefined, { Cookie });
  assert.equal((await request('/kiosks/qr', a.owner)).status, 401);
  const first = (await qr()).data;
  assert.equal(first.refreshIntervalSeconds, 30);
  assert.equal(Date.parse(first.expiresAt) - Date.parse(first.serverTime), 30_000);
  assert.notEqual((await qr()).data.qrToken, first.qrToken);
  const claims = verifyQrToken(qrSecret, first.qrToken, time);
  assert.deepEqual([claims.organizationId, claims.outletId, claims.kioskId], [a.id, local.id, kiosk.kioskId]);
  const change = (qrIntervalSeconds) => request('/settings', a.owner, 'PATCH', { qrIntervalSeconds });
  for (const value of [4, 31, 5.5, null]) assert.equal((await change(value)).status, 400);
  assert.equal((await change(5)).data.qrIntervalSeconds, 5);
  const short = (await qr()).data;
  assert.equal(Date.parse(short.expiresAt) - Date.parse(short.serverTime), 5_000);
  assert.throws(() => verifyQrToken(qrSecret, short.qrToken, new Date(short.expiresAt)), { code: 'QR_EXPIRED' });
  assert.equal((await request('/settings', b.owner)).data.qrIntervalSeconds, 30);
  const revoke = (token) => request('/kiosks/' + kiosk.kioskId + '/revoke', token, 'POST');
  assert.equal((await revoke(b.owner)).status, 404);
  assert.deepEqual((await revoke(admin)).data, { ok: true });
  assert.equal((await qr()).status, 401);
});

test('kiosk management uses the signed-in administrator’s organization and outlet', async (t) => {
  const { organization, outlet, session, request } = await a3Fixture(t);
  const org = await organization();
  const other = await organization();
  const local = await outlet(org, { name: 'Local' });
  const nearby = await outlet(org, { name: 'Nearby' });
  const remote = await outlet(other, { name: 'Remote' });
  const admin = await session(org.id, 'OUTLET_ADMIN', local.id);
  const employee = await session(org.id, 'EMPLOYEE', local.id);
  const pending = await session(org.id, 'OUTLET_ADMIN', local.id, undefined, true);
  const register = (token, outletId) => request('/kiosks', token, 'POST', { outletId, name: 'Lobby' });
  const list = (token, outletId) => request('/kiosks' + (outletId ? '?outletId=' + outletId : ''), token);
  const revoke = (token, kioskId) => request(`/kiosks/${kioskId}/revoke`, token, 'POST');

  assert.equal((await register(org.owner)).status, 400);
  const own = await register(admin, local.id);
  const sibling = await register(org.owner, nearby.id);
  const foreign = await register(other.owner, remote.id);
  for (const result of [own, sibling, foreign]) assert.equal(result.status, 201);
  const ids = (result) => result.data.map(({ kioskId }) => kioskId).sort();
  assert.deepEqual(ids(await list(admin)), [own.data.kioskId]);
  assert.deepEqual(ids(await list(admin, local.id)), [own.data.kioskId]);
  assert.deepEqual(ids(await list(org.owner)), [own.data.kioskId, sibling.data.kioskId].sort());
  assert.deepEqual(ids(await list(org.owner, nearby.id)), [sibling.data.kioskId]);
  assert.equal((await list(org.owner, remote.id)).status, 404);

  for (const target of [nearby.id, remote.id]) {
    assert.equal((await register(admin, target)).status, 404);
    assert.equal((await list(admin, target)).status, 404);
  }
  for (const { data } of [sibling, foreign]) assert.equal((await revoke(admin, data.kioskId)).status, 404);
  for (const [token, status] of [[employee, 403], [pending, 403], [undefined, 401]]) {
    assert.equal((await register(token, local.id)).status, status);
    assert.equal((await list(token)).status, status);
    assert.equal((await revoke(token, own.data.kioskId)).status, status);
  }
  for (const settings of [{ qrIntervalSeconds: 5 }, { lateAllowanceMinutes: 30 }]) {
    assert.equal((await request('/settings', admin, 'PATCH', settings)).status, 403);
  }
  assert.deepEqual((await revoke(org.owner, sibling.data.kioskId)).data, { ok: true });
  assert.equal((await request('/kiosks/pair', null, 'POST', { pairingCode: sibling.data.pairingCode },
    { Origin: webOrigin })).error.code, 'INVALID_PAIRING_CODE');
  assert.equal((await list(other.owner)).data[0].active, true);
});

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createDropboxClient, dropboxConfig } from '../src/dropbox-client.js';
import { randomToken, sessionCookie, tokenHash } from '../src/session.js';
import { a3Fixture, webOrigin } from './a3-fixture.js';

test('Dropbox OAuth binds one-use state to the tenant and web session and stores encrypted offline credentials', async (t) => {
  let at = new Date('2026-12-02T12:00:00Z');
  const env = {
    DROPBOX_APP_KEY: 'fixture-app',
    DROPBOX_APP_SECRET: randomToken(),
    DROPBOX_REDIRECT_URI: 'http://localhost:3000/api/v1/dropbox/callback',
    DROPBOX_SETTINGS_URL: webOrigin + '/settings',
    DROPBOX_TOKEN_KEY: randomBytes(32).toString('base64url'),
  };
  const refresh = randomToken();
  const calls = [];
  const dropbox = createDropboxClient(dropboxConfig(env, webOrigin), async (url, options) => {
    assert.equal(url, 'https://api.dropboxapi.com/oauth2/token');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body.get('client_secret'), env.DROPBOX_APP_SECRET);
    const grant = options.body.get('grant_type');
    calls.push(grant);
    if (grant === 'refresh_token') {
      assert.equal(options.body.get('refresh_token'), refresh);
      return Response.json({ access_token: 'fixture-access' });
    }
    assert.equal(options.body.get('redirect_uri'), env.DROPBOX_REDIRECT_URI);
    if (options.body.get('code') !== 'provider-code') return new Response(null, { status: 400 });
    return Response.json({ account_id: 'fixture-account', refresh_token: refresh });
  });
  const { pool, base, organization, outlet, session, request } = await a3Fixture(t, { now: () => at, dropbox });
  const owner = await organization();
  const other = await organization();
  const branch = await outlet(owner);
  const outletAdmin = await session(owner.id, 'OUTLET_ADMIN', branch.id);

  async function cookie(org) {
    const token = 'w_' + randomToken();
    await pool.query(`INSERT INTO markora.sessions (organization_id, user_id, token_hash, expires_at)
      SELECT organization_id, id, $2, now() + interval '1 hour' FROM markora.users
      WHERE organization_id = $1 AND role = 'SUPER_ADMIN'`, [org.id, tokenHash(token)]);
    return sessionCookie + '=' + token;
  }
  const signedIn = await cookie(owner);
  const otherSession = await cookie(owner);
  const foreignSession = await cookie(other);
  async function connect() {
    const { status, data } = await request('/dropbox/connect', null, 'POST', undefined,
      { Origin: webOrigin, Cookie: signedIn });
    assert.equal(status, 200);
    const url = new URL(data.authorizationUrl);
    assert.equal(url.origin, 'https://www.dropbox.com');
    assert.equal(url.searchParams.get('client_id'), env.DROPBOX_APP_KEY);
    assert.equal(url.searchParams.get('scope'), 'files.content.write');
    assert.equal(url.searchParams.get('token_access_type'), 'offline');
    assert.equal(url.searchParams.has('client_secret'), false);
    return url.searchParams.get('state');
  }
  const callback = (state, session = signedIn, fields = { code: 'provider-code' }) => fetch(
    base + '/dropbox/callback?' + new URLSearchParams({ state, ...fields }),
    { headers: { Cookie: session }, redirect: 'manual' },
  );
  const status = async (org) => (await request('/dropbox/status', org.owner)).data;
  const disconnected = { connected: false, lastSuccess: null, lastError: null, nextRun: null };
  assert.deepEqual(await status(owner), disconnected);
  assert.equal((await request('/dropbox/status', outletAdmin)).status, 403);
  assert.equal((await request('/dropbox/connect', owner.owner, 'POST')).status, 403);
  assert.equal((await request('/dropbox/connect', null, 'POST', undefined, { Cookie: signedIn })).status, 403);
  const canceled = await connect();
  assert.equal((await callback(canceled, signedIn, { error: 'access_denied' })).headers.get('location'),
    webOrigin + '/settings?dropbox=error');
  assert.equal((await callback(canceled)).status, 400);
  const failure = await connect();
  assert.equal((await callback(failure, signedIn, { code: 'declined' })).headers.get('location'),
    webOrigin + '/settings?dropbox=error');
  assert.equal((await callback(failure)).status, 400);
  const expired = await connect();
  at = new Date(+at + 600_000);
  assert.equal((await callback(expired)).status, 400);
  const replaced = await connect();
  const valid = await connect();
  assert.equal((await callback(replaced)).status, 400);
  assert.equal((await callback(valid, otherSession)).status, 400);
  assert.equal((await callback(valid, foreignSession)).status, 400);
  const responses = await Promise.all([callback(valid), callback(valid)]);
  assert.deepEqual(responses.map(({ status }) => status).sort(), [303, 400]);
  assert.equal(responses.find(({ status }) => status === 303).headers.get('location'),
    webOrigin + '/settings?dropbox=connected');
  assert.deepEqual(calls, ['authorization_code', 'authorization_code']);

  const { rows: [row] } = await pool.query(`SELECT encrypted_refresh_token, account_id
    FROM markora.dropbox_connections WHERE organization_id = $1`, [owner.id]);
  assert.equal(row.account_id, 'fixture-account');
  assert.equal(row.encrypted_refresh_token.includes(Buffer.from(refresh)), false);
  assert.equal(await dropbox.accessToken(owner.id, row.encrypted_refresh_token), 'fixture-access');
  await assert.rejects(dropbox.accessToken(other.id, row.encrypted_refresh_token));
  assert.deepEqual(await status(owner), { ...disconnected, connected: true, nextRun: '2026-12-02T18:30:00.000Z' });
  assert.deepEqual(await status(other), disconnected);
  const pending = await connect();
  assert.deepEqual((await request('/dropbox/disconnect', owner.owner, 'POST')).data, { ok: true });
  assert.equal((await callback(pending)).status, 400);
  assert.deepEqual(await status(owner), disconnected);
});

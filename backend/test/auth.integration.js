import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { hashPassword } from '../src/passwords.js';
import { seedDevelopment } from '../src/seed.js';
import { tokenHash } from '../src/session.js';
import { recoverySender, verificationSender } from '../src/verification.js';
import { testPool } from './test-database.js';

const webOrigin = 'http://localhost:5173';
const secret = () => randomBytes(24).toString('base64url');

async function start(t) {
  const pool = testPool();
  t.after(() => pool.end());
  await migrate(pool);

  const deliveries = [];
  const control = { deliveryStatus: 201 };
  const apiKey = secret();
  const emailEnv = {
    BREVO_API_KEY: apiKey,
    BREVO_SENDER_EMAIL: 'sender@example.test',
    EMAIL_VERIFICATION_URL: `${webOrigin}/verify-email`,
    PASSWORD_RESET_URL: `${webOrigin}/reset-password`,
  };
  const fetchEmail = async (url, options) => {
    const body = JSON.parse(options.body);
    const link = new URL(body.textContent.split('\n').at(-1));
    deliveries.push({
      url, method: options.method, hasKey: options.headers['api-key'] === apiKey,
      sender: body.sender.email, email: body.to[0].email, link,
      token: new URLSearchParams(link.hash.slice(1)).get('token'),
    });
    return new Response(null, { status: control.deliveryStatus });
  };
  const sendVerification = verificationSender(emailEnv, webOrigin, fetchEmail);
  const sendRecovery = recoverySender(emailEnv, webOrigin, fetchEmail);

  const server = createApp({ pool, webOrigin, sendVerification, sendRecovery }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/v1/auth`;

  async function request(path, { method = 'POST', body, cookie, bearer, origin } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    if (origin) headers.Origin = origin;
    const response = await fetch(`${base}${path}`, { method, headers, body: JSON.stringify(body) });
    return { status: response.status, headers: response.headers, ...(await response.json()) };
  }

  function login(organizationCode, username, password, client = 'mobile', origin) {
    return request('/login', { body: { organizationCode, username, password, client }, origin });
  }

  async function register(overrides = {}) {
    const password = secret();
    const inputs = {
      organizationName: `Integration ${randomUUID()}`, username: 'owner', email: 'owner@example.test',
      password, lateAllowanceMinutes: 0, ...overrides,
    };
    const response = await request('/register', { body: inputs });
    assert.equal(response.status, 201);
    return { ...response.data, password: inputs.password, name: inputs.organizationName, email: inputs.email };
  }

  return { pool, request, login, register, deliveries, control };
}

test('registration isolates organizations and verifies email exactly once using mocked Brevo', async (t) => {
  const { pool, request, register, login, deliveries, control } = await start(t);
  const bad = await request('/register', { body: { organizationName: 'Bad input', lateAllowanceMinutes: -1 } });
  assert.equal(bad.status, 400);
  assert.equal(bad.error.code, 'INVALID_INPUT');
  assert.ok(bad.error.fields.lateAllowanceMinutes);

  const a = await register({ username: 'OwNeR', role: 'EMPLOYEE', organizationCode: 'demo-north' });
  const mail = deliveries[0];
  assert.deepEqual([mail.url, mail.method, mail.hasKey, mail.sender, mail.email], [
    'https://api.brevo.com/v3/smtp/email', 'POST', true, 'sender@example.test', a.email,
  ]);
  assert.equal(mail.link.pathname, '/verify-email');
  assert.equal(mail.link.search, '');
  assert.match(mail.token, /^[A-Za-z0-9_-]{43}$/);

  control.deliveryStatus = 503;
  const b = await register({ organizationName: a.name, email: 'other@example.test' });
  control.deliveryStatus = 201;
  for (const { organizationCode } of [a, b]) assert.match(organizationCode, /^[0-9]{6}$/);
  assert.notEqual(b.organizationCode, a.organizationCode);
  assert.notEqual(b.userId, a.userId);
  const wrongOrg = await login(b.organizationCode, 'owner', a.password);
  assert.equal(wrongOrg.status, 401);
  const authenticated = await login(a.organizationCode.toUpperCase(), 'OWNER', a.password);
  assert.equal(authenticated.status, 200);
  assert.equal(authenticated.data.user.role, 'SUPER_ADMIN');
  assert.equal(authenticated.data.user.outletId, null);

  const { rows: [stored] } = await pool.query(`SELECT u.password_hash, u.email_verified_at, u.organization_id,
      s.late_allowance_minutes, t.token_hash
    FROM markora.users u JOIN markora.organization_settings s USING (organization_id)
    JOIN markora.auth_tokens t ON t.user_id = u.id AND t.organization_id = u.organization_id WHERE u.id = $1`, [a.userId]);
  assert.match(stored.password_hash, /^scrypt-v1:/);
  assert.ok(!stored.password_hash.includes(a.password));
  assert.equal(stored.token_hash, tokenHash(mail.token));
  assert.equal(stored.late_allowance_minutes, 0);
  assert.equal(stored.email_verified_at, null);

  const verified = await Promise.all(Array.from({ length: 2 }, () => request('/verify-email', { body: { token: mail.token } })));
  assert.deepEqual(verified.map(({ status }) => status).sort(), [200, 400]);
  const { rows: verification } = await pool.query('SELECT id, email_verified_at FROM markora.users WHERE id = ANY($1)', [
    [a.userId, b.userId],
  ]);
  assert.ok(verification.find(({ id }) => id === a.userId).email_verified_at instanceof Date);
  assert.equal(verification.find(({ id }) => id === b.userId).email_verified_at, null);

  await pool.query("UPDATE markora.auth_tokens SET expires_at = now() - interval '1 second' WHERE user_id = $1", [b.userId]);
  const expired = await request('/verify-email', { body: { token: deliveries[1].token } });
  assert.equal(expired.status, 400);
  const bearer = (await login(b.organizationCode, 'owner', b.password)).data.accessToken;
  control.deliveryStatus = 503;
  const failed = await request('/resend-verification', { bearer });
  assert.equal(failed.status, 503);
  assert.equal((await pool.query('SELECT email_verified_at FROM markora.users WHERE id = $1', [b.userId])).rows[0].email_verified_at, null);

  control.deliveryStatus = 201;
  assert.equal((await request('/resend-verification', { bearer })).status, 200);
  assert.equal(deliveries.at(-1).email, b.email);
  assert.equal((await request('/verify-email', { body: { token: deliveries.at(-1).token } })).status, 200);
});

test('concurrent registrations allocate unique string codes and login preserves leading zeros', async (t) => {
  const { register, login } = await start(t);
  const organizations = await Promise.all([register(), register()]);
  assert.notEqual(organizations[0].organizationCode, organizations[1].organizationCode);
  for (const { organizationCode, password } of organizations) {
    assert.match(organizationCode, /^0[0-9]{5}$/);
    const signedIn = await login(organizationCode, 'owner', password);
    assert.equal(signedIn.data.user.organizationCode, organizationCode);
  }
  const { organizationCode, password } = organizations[0];
  const malformed = await login(Number(organizationCode), 'owner', password);
  assert.equal(malformed.status, 400);
  assert.ok(malformed.error.fields.organizationCode);
  assert.equal((await login(organizationCode.slice(1), 'owner', password)).status, 401);
});

test('web and mobile sessions use distinct transports, expire, and enforce CSRF on cookie writes', async (t) => {
  const { pool, request, register, login } = await start(t);
  const { organizationCode, password } = await register();
  assert.equal((await login(organizationCode, 'owner', password, 'web')).status, 403);
  const web = await login(organizationCode, 'owner', password, 'web', webOrigin);
  assert.equal(web.status, 200);
  assert.equal(web.data.accessToken, undefined);
  assert.equal(web.headers.get('cache-control'), 'no-store');
  const setCookie = web.headers.get('set-cookie');
  assert.match(setCookie, /^__Host-markora_session=w_/);
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.ok(setCookie.includes(flag));
  const [cookie] = setCookie.split(';');

  assert.equal((await request('/me', { method: 'GET', cookie })).status, 200);
  assert.equal((await request('/me', { method: 'GET', bearer: cookie.split('=')[1] })).status, 401);
  assert.equal((await request('/logout', { cookie })).status, 403);
  assert.equal((await request('/logout', { cookie, origin: 'https://foreign.test' })).status, 403);
  const logout = await request('/logout', { cookie, origin: webOrigin });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /^__Host-markora_session=;/);
  assert.equal((await request('/me', { method: 'GET', cookie })).status, 401);

  const mobile = await login(organizationCode, 'owner', password);
  const bearer = mobile.data.accessToken;
  assert.match(bearer, /^m_/);
  assert.ok(Date.parse(mobile.data.expiresAt) > Date.now());
  assert.equal(mobile.headers.get('set-cookie'), null);
  assert.equal((await request('/me', { method: 'GET', cookie: `__Host-markora_session=${bearer}` })).status, 401);
  assert.equal((await request('/me', { method: 'GET', bearer })).status, 200);
  await pool.query("UPDATE markora.sessions SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [tokenHash(bearer)]);
  assert.equal((await request('/me', { method: 'GET', bearer })).status, 401);
});

test('database roles and outlet membership govern access and password changes revoke every old session', async (t) => {
  const { pool, request, register, login } = await start(t);
  const a = await register();
  const b = await register();
  async function account(tenant, role, forced) {
    const password = secret();
    const { rows: [user] } = await pool.query(`WITH outlet AS (
      INSERT INTO markora.outlets (organization_id, name)
      SELECT organization_id, 'Integration outlet' FROM markora.users WHERE id = $1 RETURNING id, organization_id
    ) INSERT INTO markora.users (organization_id, outlet_id, username, password_hash, role, must_change_password)
      SELECT organization_id, id, 'alex', $2, $3, $4 FROM outlet RETURNING id, outlet_id`,
    [tenant.userId, await hashPassword(password), role, forced]);
    return { ...user, password };
  }

  const admin = await account(a, 'OUTLET_ADMIN', false);
  const employee = await account(b, 'EMPLOYEE', true);
  const adminToken = (await login(a.organizationCode, 'alex', admin.password)).data.accessToken;
  const own = await request(`/me?organizationCode=${b.organizationCode}&outletId=${employee.outlet_id}&role=SUPER_ADMIN`,
    { method: 'GET', bearer: adminToken });
  assert.deepEqual(own.data, {
    id: admin.id, organizationCode: a.organizationCode, role: 'OUTLET_ADMIN', outletId: admin.outlet_id,
    username: 'alex', mustChangePassword: false,
  });
  assert.equal((await request('/resend-verification', { bearer: adminToken, body: { role: 'SUPER_ADMIN', id: a.userId } })).status, 403);
  assert.equal((await login(b.organizationCode, 'alex', admin.password)).status, 401);

  const first = await login(b.organizationCode, 'alex', employee.password);
  assert.equal(first.data.mustChangePassword, true);
  const bearer = first.data.accessToken;
  const me = await request('/me', { method: 'GET', bearer });
  assert.equal(me.error.code, 'PASSWORD_CHANGE_REQUIRED');
  const secondSession = (await login(b.organizationCode, 'alex', employee.password)).data.accessToken;

  const employeePasswordError = { newPassword: 'Use 10–128 characters.' };
  const shortChange = await request('/change-password', { bearer, body: {
    currentPassword: employee.password, newPassword: '☀️'.repeat(4) + '!',
  } });
  assert.equal(shortChange.status, 400);
  assert.deepEqual(shortChange.error.fields, employeePasswordError);
  const newPassword = 'Change123!';
  const change = await request('/change-password', { bearer, body: {
    currentPassword: employee.password, newPassword, organizationCode: a.organizationCode, userId: admin.id,
  } });
  assert.deepEqual(change.data, { ok: true });
  assert.equal((await request('/me', { method: 'GET', bearer })).status, 401);
  assert.equal((await request('/me', { method: 'GET', bearer: secondSession })).status, 401);
  assert.equal((await login(b.organizationCode, 'alex', employee.password)).status, 401);
  const updated = await login(b.organizationCode, 'alex', newPassword);
  assert.equal(updated.data.user.outletId, employee.outlet_id);
  assert.equal(updated.data.mustChangePassword, false);
  assert.equal((await request('/resend-verification', { bearer: updated.data.accessToken })).status, 403);
  assert.equal((await request('/me', { method: 'GET', bearer: adminToken })).status, 200);

  const changeAgain = (candidate) => request('/change-password', { bearer: updated.data.accessToken, body: {
    currentPassword: newPassword, newPassword: candidate,
  } });
  assert.deepEqual((await changeAgain('TooShort!')).error.fields, employeePasswordError);
  const longPassword = '🔑'.repeat(127) + 'B';
  assert.deepEqual((await changeAgain(longPassword + 'C')).error.fields, employeePasswordError);
  assert.deepEqual((await changeAgain(longPassword)).data, { ok: true });
  assert.equal((await login(b.organizationCode, 'alex', newPassword)).status, 401);
  assert.equal((await login(b.organizationCode, 'alex', longPassword.slice(0, -1) + 'C')).status, 401);
  assert.equal((await login(b.organizationCode, 'alex', longPassword)).status, 200);

  const adminChange = await request('/change-password', { bearer: adminToken, body: {
    currentPassword: admin.password, newPassword,
  } });
  assert.equal(adminChange.status, 400);
  assert.deepEqual(adminChange.error.fields, { newPassword: 'Use 15–128 characters.' });

  await pool.query('UPDATE markora.users SET active = false WHERE id = $1', [admin.id]);
  assert.equal((await request('/me', { method: 'GET', bearer: adminToken })).status, 401);
  assert.equal((await login(a.organizationCode, 'alex', admin.password)).error.code, 'ACCOUNT_DISABLED');
  await pool.query('UPDATE markora.users SET active = true WHERE id = $1', [admin.id]);
  assert.equal((await request('/me', { method: 'GET', bearer: adminToken })).status, 401);
  assert.equal((await login(a.organizationCode, 'alex', admin.password)).status, 200);
});

test('login rate limiting returns the shared error envelope', async (t) => {
  const { request } = await start(t);
  for (let i = 0; i < 15; i += 1) {
    assert.equal((await request('/login', { body: {} })).status, 400);
  }
  const limited = await request('/login', { body: {} });
  assert.equal(limited.status, 429);
  assert.equal(limited.error.code, 'RATE_LIMITED');
  assert.ok(limited.headers.has('retry-after'));
});

test('password recovery is tenant scoped, stays generic and consumes tokens once within 15 minutes', async (t) => {
  const { pool, request, register, login, deliveries, control } = await start(t);
  const owner = await register();
  const other = await register();
  const verification = deliveries[0].token;
  const forgot = (organizationCode, email = owner.email) =>
    request('/forgot-password', { body: { organizationCode, email } });
  const reset = (token, newPassword) => request('/reset-password', { body: { token, newPassword } });
  assert.deepEqual((await forgot(owner.organizationCode)).data, { ok: true });
  assert.equal(deliveries.length, 2);
  assert.equal((await reset(verification, secret())).status, 400);
  assert.equal((await request('/verify-email', { body: { token: verification } })).status, 200);
  assert.deepEqual((await forgot(other.organizationCode)).data, { ok: true });
  assert.deepEqual((await forgot(owner.organizationCode, 'unknown@example.test')).data, { ok: true });
  assert.equal(deliveries.length, 2);

  control.deliveryStatus = 503;
  assert.deepEqual((await forgot(owner.organizationCode)).data, { ok: true });
  const failed = deliveries.at(-1);
  for (let attempt = 0; attempt < 20; attempt++) {
    const { rows: [row] } = await pool.query('SELECT used_at FROM markora.auth_tokens WHERE token_hash = $1',
      [tokenHash(failed.token)]);
    if (row?.used_at) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal((await reset(failed.token, secret())).status, 400);

  control.deliveryStatus = 201;
  const started = Date.now();
  const requests = await Promise.all([forgot(owner.organizationCode, owner.email.toUpperCase()), forgot(owner.organizationCode)]);
  assert.deepEqual(requests.map(({ data }) => data), [{ ok: true }, { ok: true }]);
  assert.equal(deliveries.length, 4);
  const expired = deliveries.at(-1);
  assert.equal(expired.link.pathname, '/reset-password');
  assert.equal(expired.link.search, '');
  const { rows: [stored] } = await pool.query(`SELECT token_hash, user_id, expires_at FROM markora.auth_tokens
    WHERE token_hash = $1 AND purpose = 'RESET'`, [tokenHash(expired.token)]);
  assert.equal(stored.user_id, owner.userId);
  assert.notEqual(stored.token_hash, expired.token);
  assert.ok(+stored.expires_at >= started + 899_000 && +stored.expires_at <= Date.now() + 900_000);
  assert.equal((await request('/verify-email', { body: { token: expired.token } })).status, 400);
  await pool.query("UPDATE markora.auth_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = $1",
    [stored.token_hash]);
  assert.equal((await reset(expired.token, secret())).status, 400);

  const previouslySignedIn = (await login(owner.organizationCode, 'owner', owner.password)).data.accessToken;
  const otherSession = (await login(other.organizationCode, 'owner', other.password)).data.accessToken;
  assert.deepEqual((await forgot(owner.organizationCode)).data, { ok: true });
  const { token } = deliveries.at(-1);
  assert.notEqual(token, expired.token);
  const password = secret();
  const results = await Promise.all([reset(token, password), reset(token, password)]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 400]);
  assert.equal((await request('/me', { method: 'GET', bearer: previouslySignedIn })).status, 401);
  assert.equal((await request('/me', { method: 'GET', bearer: otherSession })).status, 200);
  assert.equal((await login(owner.organizationCode, 'owner', owner.password)).status, 401);
  assert.equal((await login(owner.organizationCode, 'owner', password)).status, 200);
  assert.equal((await forgot(owner.organizationCode)).status, 200);
  assert.equal((await forgot(owner.organizationCode)).status, 429);
});

test('development seed is repeatable and includes duplicate usernames and overnight shifts', async (t) => {
  const pool = testPool();
  t.after(() => pool.end());
  await migrate(pool);
  const password = secret();
  const created = await seedDevelopment(pool, password);
  assert.deepEqual(await seedDevelopment(pool, password), []);
  const { rows } = await pool.query(`SELECT o.code, count(DISTINCT out.id)::int AS outlets,
      count(DISTINCT u.id) FILTER (WHERE u.username = 'admin')::int AS admins,
      bool_or(sv.end_time < sv.start_time) AS overnight
    FROM markora.organizations o JOIN markora.outlets out ON out.organization_id = o.id
    JOIN markora.users u ON u.organization_id = o.id AND u.outlet_id = out.id
    JOIN markora.shifts s ON s.organization_id = o.id AND s.outlet_id = out.id
    JOIN markora.shift_versions sv ON sv.organization_id = o.id AND sv.shift_id = s.id
    WHERE o.code IN ('999998', '999999') GROUP BY o.code ORDER BY o.code`);
  assert.deepEqual(rows, [
    { code: '999998', outlets: 2, admins: 1, overnight: true },
    { code: '999999', outlets: 1, admins: 1, overnight: false },
  ]);
  if (created.length) {
    const { login } = await start(t);
    assert.equal((await login('999998', 'admin', password)).data.user.role, 'OUTLET_ADMIN');
    assert.equal((await login('999999', 'employee', password)).data.mustChangePassword, true);
  }
});

import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createApp } from '../src/app.js';
import { migrate } from '../src/migrate.js';
import { randomToken, tokenHash } from '../src/session.js';
import { testPool } from './test-database.js';

export const webOrigin = 'http://localhost:5173';

export async function managementFixture(t, appOptions) {
  const pool = testPool();
  t.after(() => pool.end());
  await migrate(pool);
  const server = createApp({ ...appOptions, pool, webOrigin }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v1';

  async function request(path, token, method = 'GET', body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body !== undefined && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const response = await fetch(base + path, { method, headers, body });
    const result = response.headers.get('content-type')?.includes('application/json')
      ? await response.json() : { file: Buffer.from(await response.arrayBuffer()) };
    return { status: response.status, headers: response.headers, ...result };
  }

  async function organization() {
    const code = randomUUID();
    const { rows: [{ id }] } = await pool.query(
      "INSERT INTO markora.organizations (code, name) VALUES ($1, 'Fixture') RETURNING id", [code],
    );
    return { id, code, owner: await session(id, 'SUPER_ADMIN', null, 'owner') };
  }

  async function session(org, role, outletId, username = randomUUID(), pending = false) {
    const { rows: [{ id }] } = await pool.query(
      'INSERT INTO markora.users (organization_id, outlet_id, username, role, password_hash, must_change_password)'
      + " VALUES ($1, $2, $3, $4, 'unused-fixture-hash', $5) RETURNING id",
      [org, outletId, username, role, pending],
    );
    const token = 'm_' + randomToken();
    await pool.query(
      "INSERT INTO markora.sessions (organization_id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')",
      [org, id, tokenHash(token)],
    );
    return token;
  }

  const outletFields = {
    name: 'Central', openingTime: '08:00', closingTime: '19:00', workingDays: [1, 2, 3, 4, 5, 6], timezone: 'UTC',
  };
  return { pool, base, request, organization, session, outletFields };
}

export function utcDay(offset = 0) {
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

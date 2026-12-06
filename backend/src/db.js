import { readFileSync } from 'node:fs';
import pg from 'pg';

export function createPool(connectionString, { caFile, production = false } = {}) {
  let url;
  try {
    url = new URL(connectionString);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || url.search || url.hash) {
      throw new Error();
    }
  } catch {
    throw new Error('DATABASE_URL must be a PostgreSQL URL without query parameters.');
  }

  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
  let ca;
  if (caFile) {
    try {
      ca = readFileSync(caFile, 'utf8');
    } catch {
      throw new Error('Could not read DATABASE_CA_FILE.');
    }
  }

  const pool = new pg.Pool({
    connectionString,
    ssl: local && !production && !ca ? false : { rejectUnauthorized: true, ca },
    connectionTimeoutMillis: 5000,
  });
  pool.on('error', () => console.error('An idle PostgreSQL connection failed.'));
  return pool;
}

export function createConfiguredPool(env = process.env) {
  return createPool(env.DATABASE_URL, {
    caFile: env.DATABASE_CA_FILE,
    production: env.NODE_ENV === 'production',
  });
}

export async function transaction(pool, work) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { loadConfig, MIGRATION_HEAD } from '../../apps/api/src/config/env.js';
import { Database } from '../../apps/api/src/db/database.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';
import { applyMigrations } from '../../scripts/migrations.js';
import { removeTestDirectory } from '../../scripts/test-files.js';

if (process.env.INTEGRATION_TEST_ONLY !== 'true' || process.env.DATABASE_MODE !== 'test') {
  throw new Error('Use npm run test:integration; tests require the isolated harness and never use hosted databases');
}
const config = loadConfig();
const logger = createLogger({ environment: 'test', logLevel: 'silent' });
const database = new Database(config, logger);
const ssl = { rejectUnauthorized: true, ca: config.databaseCa };
const migrator = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL, ssl });
const operator = new pg.Client({ connectionString: process.env.BOOTSTRAP_DATABASE_URL, ssl });
const migrations = fileURLToPath(new URL('../../database/migrations/', import.meta.url));
const testRoot = resolve(fileURLToPath(new URL('../../.test-postgres/', import.meta.url)));

beforeAll(async () => {
  await migrator.connect(); await operator.connect();
  await migrator.query('CREATE TABLE attendance_private.privilege_probe (id integer PRIMARY KEY, note text NOT NULL)');
  await migrator.query('GRANT SELECT, INSERT ON attendance_private.privilege_probe TO markora_runtime');
});
afterAll(async () => { await database.close(); await migrator.end(); await operator.end(); });

async function copiedMigrations(run: (directory: string) => Promise<void>) {
  await mkdir(testRoot, { recursive: true });
  const directory = await mkdtemp(join(testRoot, 'migration-test-'));
  try {
    for (const name of await readdir(migrations)) await writeFile(join(directory, name), await readFile(join(migrations, name)));
    await run(directory);
  } finally {
    await removeTestDirectory(directory);
  }
}

describe('real TEST PostgreSQL foundation', () => {
  it('isolates default tests from persistent Dropbox and job credentials', () => {
    for (const name of ['DROPBOX_APP_KEY', 'DROPBOX_APP_SECRET', 'DROPBOX_REFRESH_TOKEN', 'DROPBOX_ROOT_PATH', 'JOB_TOKEN']) {
      expect(process.env[name]).toBe('');
    }
    expect(config.dropbox).toBeUndefined();
    expect(config.jobToken).toBeUndefined();
  });

  it('uses verified TLS and reaches readiness through the actual Express adapter', async () => {
    const secure = await database.withClient(client => client.query<{ ssl: boolean }>('SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid = pg_catalog.pg_backend_pid()'));
    expect(secure.rows[0]?.ssl).toBe(true);
    const response = await request(createApp(config, database, logger)).get('/api/v1/health/ready').expect(200);
    expect(response.body.data).toEqual({ status: 'OK' });
  });

  it('passes all SQL private-schema/runtime/owner/Data API permission checks', async () => {
    const sql = await readFile(new URL('../../database/verify-privileges.sql', import.meta.url), 'utf8');
    const result = await database.withClient(client => client.query<Record<string, boolean>>(sql));
    expect(Object.values(result.rows[0] ?? {})).toHaveLength(9);
    expect(Object.values(result.rows[0] ?? {}).every(value => value === true)).toBe(true);
  });

  it('allows only deliberately granted runtime operations and denies DDL/role escalation', async () => {
    await database.withClient(client => client.query('INSERT INTO attendance_private.privilege_probe (id, note) VALUES ($1, $2)', [1, "synthetic quote ' remains data"]));
    const rows = await database.withClient(client => client.query<{ note: string }>('SELECT note FROM attendance_private.privilege_probe WHERE id = $1', [1]));
    expect(rows.rows[0]?.note).toBe("synthetic quote ' remains data");
    for (const sql of [
      "UPDATE attendance_private.privilege_probe SET note = 'changed'",
      'DELETE FROM attendance_private.privilege_probe',
      'TRUNCATE attendance_private.privilege_probe',
      'CREATE TABLE attendance_private.runtime_ddl (id integer)',
      'CREATE SCHEMA runtime_ddl',
      'CREATE ROLE runtime_escalation',
      'SET ROLE markora_migrator'
    ]) await expect(database.withClient(client => client.query(sql))).rejects.toMatchObject({ code: '42501' });
    await expect(migrator.query('CREATE ROLE migration_escalation')).rejects.toMatchObject({ code: '42501' });
    await database.checkReady();
  });

  it('keeps all simulated Supabase Data API roles out of the private schema, including BYPASSRLS', async () => {
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await operator.query('BEGIN');
      try {
        await operator.query('SET LOCAL ROLE ' + role);
        await expect(operator.query('SELECT version FROM attendance_private.schema_migrations')).rejects.toMatchObject({ code: '42501' });
      } finally { await operator.query('ROLLBACK'); }
    }
  });

  it('denies future tables by default until a migration grants exact runtime permissions', async () => {
    await migrator.query('CREATE TABLE attendance_private.default_privilege_probe (id integer)');
    await expect(database.withClient(client => client.query('SELECT * FROM attendance_private.default_privilege_probe'))).rejects.toMatchObject({ code: '42501' });
    await expect(database.withClient(client => client.query('INSERT INTO attendance_private.schema_migrations (version, checksum) VALUES ($1, $2)', ['9999_test', '0'.repeat(64)]))).rejects.toMatchObject({ code: '42501' });
  });

  it('re-runs migrations safely and verifies the recorded source checksum', async () => {
    expect(await applyMigrations(migrator, migrations)).toEqual([]);
    const result = await migrator.query<{ version: string; checksum: string }>('SELECT version, checksum FROM attendance_private.schema_migrations ORDER BY version');
    const names = (await readdir(migrations)).sort();
    const expected = await Promise.all(names.map(async name => ({ version: name.slice(0,-4), checksum: createHash('sha256').update(await readFile(join(migrations, name), 'utf8')).digest('hex') })));
    expect(result.rows).toEqual(expected);
  });

  it('refuses changed applied migrations and rolls back failed additions', async () => {
    await copiedMigrations(async directory => {
      const original = await readFile(join(directory, MIGRATION_HEAD + '.sql'), 'utf8');
      await writeFile(join(directory, MIGRATION_HEAD + '.sql'), original + '\n-- changed test copy');
      await expect(applyMigrations(migrator, directory)).rejects.toThrow('checksum mismatch');
      await writeFile(join(directory, MIGRATION_HEAD + '.sql'), original);
      await writeFile(join(directory, '0004_rollback_probe.sql'), 'CREATE TABLE attendance_private.rollback_probe (id integer); SELECT nonexistent_test_function();');
      await expect(applyMigrations(migrator, directory)).rejects.toMatchObject({ code: '42883' });
      const result = await migrator.query<{ relation: string | null }>("SELECT pg_catalog.to_regclass('attendance_private.rollback_probe') AS relation");
      expect(result.rows[0]?.relation).toBeNull();
      expect((await migrator.query('SELECT version FROM attendance_private.schema_migrations')).rowCount).toBe((await readdir(migrations)).filter(name=>name.endsWith('.sql')).length);
    });
  });

  it('serializes concurrent migration runners using transaction-scoped database coordination', async () => {
    const second = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL, ssl });
    try {
      await second.connect();
      expect(await Promise.all([applyMigrations(migrator, migrations), applyMigrations(second, migrations)])).toEqual([[], []]);
    } finally { await second.end(); }
  });

  it('bounds concurrent readiness to one connection without named prepared statements', async () => {
    await Promise.all(Array.from({ length: 12 }, () => database.checkReady()));
    expect(database.pool.totalCount).toBe(1);
    expect(database.pool.idleCount).toBe(1);
    expect(database.pool.waitingCount).toBe(0);
    const statements = await database.withClient(client => client.query('SELECT name FROM pg_catalog.pg_prepared_statements'));
    expect(statements.rowCount).toBe(0);
  });

  it('fails TLS verification when the trusted test CA is absent', async () => {
    const untrusted = new Database(loadConfig({ ...process.env, DATABASE_TLS_CA_BASE64: '' }), logger);
    try {
      await expect(untrusted.checkReady()).rejects.toBeInstanceOf(Error);
      expect(untrusted.pool.totalCount).toBe(0);
    } finally { await untrusted.close(); }
  });

  it('returns 503 on excess runtime privileges and recovers after revocation', async () => {
    const app = createApp(config, database, logger);
    await migrator.query('GRANT UPDATE ON attendance_private.schema_migrations TO markora_runtime');
    try { await request(app).get('/api/v1/health/ready').expect(503); }
    finally { await migrator.query('REVOKE UPDATE ON attendance_private.schema_migrations FROM markora_runtime'); }
    await request(app).get('/api/v1/health/ready').expect(200);
  });

  it('enforces server statement deadlines and cleans up failed transactions', async () => {
    const bounded = new Database(loadConfig({ ...process.env, DATABASE_STATEMENT_TIMEOUT_MS: '50' }), logger);
    try {
      const started = Date.now();
      await expect(bounded.withClient(async client => {
        await client.query('BEGIN READ ONLY');
        await client.query('SELECT pg_catalog.set_config($1, $2, true)', ['statement_timeout', '50']);
        await client.query('SELECT pg_catalog.pg_sleep(0.5)');
      })).rejects.toMatchObject({ code: '57014' });
      expect(Date.now() - started).toBeLessThan(2000);
      expect(bounded.pool.totalCount).toBe(0);
      await bounded.checkReady();
    } finally { await bounded.close(); }
    expect(bounded.pool.totalCount).toBe(0);
  });

  it('bounds waiting for an occupied pool and recovers after the held client is released', async () => {
    // Establish TLS with the normal deadline; this test targets occupied-pool
    // waiting, rather than making a cold TLS handshake race a 100 ms fixture.
    const bounded = new Database(loadConfig({ ...process.env, DATABASE_CONNECT_TIMEOUT_MS: '2000' }), logger);
    try {
      const client = await bounded.pool.connect();
      bounded.pool.options.connectionTimeoutMillis = 100;
      try { await expect(bounded.checkReady()).rejects.toBeInstanceOf(Error); }
      finally { client.release(); }
      await bounded.checkReady();
      expect(bounded.pool.waitingCount).toBe(0);
    } finally { await bounded.close(); }
    expect(bounded.pool.totalCount).toBe(0);
  });
});

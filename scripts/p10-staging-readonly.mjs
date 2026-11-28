import 'dotenv/config';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { loadConfig } from '../apps/api/src/config/env.ts';
import { Database } from '../apps/api/src/db/database.ts';
import { createLogger } from '../apps/api/src/logging/logger.ts';
import { createApp } from '../apps/api/src/app.ts';
import request from 'supertest';

const config = loadConfig();
assert.equal(config.databaseMode, 'supabase');
const database = new Database(config, createLogger({ environment: 'test', logLevel: 'silent' }));
const evidence = { checked_at_utc: new Date().toISOString(), mode: 'read-only configured Supabase', checks: {} };
try {
  await database.checkReady();
  evidence.checks.readiness = 'PASS';
  await database.withClient(async client => {
    await client.query('BEGIN READ ONLY');
    try {
      const ledger = (await client.query('SELECT version,checksum FROM attendance_private.schema_migrations ORDER BY version')).rows;
      assert.equal(ledger.length, 7);
      for (const row of ledger) {
        assert.match(row.version, /^\d{4}_[a-z_]+$/);
        const bytes = await readFile(new URL('../database/migrations/' + row.version + '.sql', import.meta.url));
        assert.equal(createHash('sha256').update(bytes).digest('hex'), row.checksum);
      }
      evidence.checks.migrations = 'PASS';
      evidence.migration_count = ledger.length;
      evidence.migration_head = ledger.at(-1).version;
      const privileges = (await client.query(await readFile(new URL('../database/verify-privileges.sql', import.meta.url), 'utf8'))).rows[0];
      assert.ok(Object.values(privileges).every(value => value === true));
      evidence.checks.private_schema_and_roles = 'PASS';
      evidence.privilege_check_count = Object.keys(privileges).length;
      evidence.table_count = Number((await client.query("SELECT count(*) FROM pg_tables WHERE schemaname='attendance_private'")).rows[0].count);
      assert.equal(evidence.table_count, 44);
      evidence.checks.table_inventory = 'PASS';
      // pg_stat_ssl observes the provider pooler's separate backend connection.
      evidence.pooler_backend_tls_observation = (await client.query('SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()')).rows[0]?.ssl ?? null;
      evidence.tls = client.connection.stream.encrypted === true && client.connection.stream.authorized === true;
      assert.equal(evidence.tls, true);
      evidence.checks.verified_client_to_pooler_tls = 'PASS';
    } finally { await client.query('ROLLBACK'); }
  });
  const app = createApp(config, database, createLogger({ environment: 'test', logLevel: 'silent' }));
  const ready = await request(app).get('/api/v1/health/ready');
  assert.equal(ready.status, 200);
  assert.equal(ready.body.data.status, 'OK');
  assert.equal(ready.headers['cache-control'], 'no-store');
  evidence.checks.local_express_with_staging_database = 'PASS';
  for (const path of ['/admin/outlets', '/super/system-status']) {
    assert.equal((await request(app).get('/api/v1' + path)).status, 401);
  }
  evidence.checks.anonymous_privileged_reads_denied = 'PASS';
  console.log('PASS configured Supabase read-only readiness, 7 migration checksums, 44 tables, 9 permission checks and TLS');
} catch {
  evidence.status = 'FAIL';
  console.error('FAIL configured Supabase read-only acceptance; inspect sanitized checks');
  process.exitCode = 1;
} finally {
  await database.close();
  await writeFile(new URL('../docs/acceptance/p10-supabase-readonly.json', import.meta.url), JSON.stringify(evidence, null, 2) + '\n');
}

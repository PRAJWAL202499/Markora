import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { ConfigurationError, loadConfig, validateDatabaseUrl } from '../apps/api/src/config/env.js';
import { Database } from '../apps/api/src/db/database.js';
import { createLogger } from '../apps/api/src/logging/logger.js';
import { applyMigrations } from './migrations.js';

async function main() {
  const command = process.argv[2];
  const config = loadConfig();
  const logger = createLogger(config);
  if (command === 'ready') {
    if (!config.databaseUrl) throw new ConfigurationError(['DATABASE_URL']);
    const database = new Database(config, logger);
    try { await database.checkReady(); console.log('PASS database readiness (' + config.databaseMode + ')'); }
    finally { await database.close(); }
    return;
  }
  if (!['bootstrap', 'migrate', 'verify'].includes(command ?? '')) throw new Error('Choose bootstrap, migrate, verify or ready');
  const key = command === 'bootstrap' ? 'BOOTSTRAP_DATABASE_URL' : command === 'migrate' ? 'MIGRATION_DATABASE_URL' : 'DATABASE_URL';
  const value = process.env[key];
  if (!value) throw new ConfigurationError([key]);
  const connectionString = validateDatabaseUrl(value, command === 'bootstrap' ? 'bootstrap' : command === 'migrate' ? 'migration' : 'runtime', config.databaseMode);
  const client = new pg.Client({
    connectionString,
    ssl: { rejectUnauthorized: true, ...(config.databaseCa ? { ca: config.databaseCa } : {}) },
    connectionTimeoutMillis: config.connectTimeoutMs,
    query_timeout: 20000,
    application_name: 'markora-operator'
  });
  try {
    await client.connect();
    if (command === 'bootstrap') {
      await client.query(await readFile(new URL('../database/bootstrap/roles.sql', import.meta.url), 'utf8'));
      console.log('PASS role/private-schema bootstrap; set both role passwords through a private operator channel');
    } else if (command === 'migrate') {
      const added = await applyMigrations(client, fileURLToPath(new URL('../database/migrations/', import.meta.url)));
      console.log(added.length ? 'APPLIED ' + added.join(', ') : 'PASS migrations already current; checksums match');
    } else {
      const result = await client.query<Record<string, boolean>>(await readFile(new URL('../database/verify-privileges.sql', import.meta.url), 'utf8'));
      if (!result.rows[0] || Object.values(result.rows[0]).some(value => value !== true)) throw new Error('Privilege verification failed');
      console.log('PASS ' + Object.keys(result.rows[0]).length + ' private-schema and role checks (' + config.databaseMode + ')');
    }
  } finally { await client.end(); }
}

main().catch(error => {
  // Never print driver messages: they can contain connection strings or SQL.
  console.error(error instanceof ConfigurationError ? error.message : 'FAIL database operation; inspect configuration, connection and privileges privately');
  process.exitCode = 1;
});

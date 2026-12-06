import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createConfiguredPool, transaction } from './db.js';

const directory = new URL('../migrations/', import.meta.url);

export async function migrate(pool) {
  const files = (await readdir(directory)).filter((name) => /^\d{3}_.+\.sql$/.test(name)).sort();
  return transaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [82951, 1]);
    await client.query(`
      CREATE SCHEMA IF NOT EXISTS markora;
      REVOKE ALL ON SCHEMA markora FROM PUBLIC;
      CREATE TABLE IF NOT EXISTS markora.schema_migrations (
        filename text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);
    const { rows } = await client.query('SELECT filename FROM markora.schema_migrations');
    const applied = new Set(rows.map((row) => row.filename));
    const pending = files.filter((file) => !applied.has(file));

    for (const file of pending) {
      await client.query(await readFile(new URL(file, directory), 'utf8'));
      await client.query('INSERT INTO markora.schema_migrations (filename) VALUES ($1)', [file]);
    }
    return pending;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let pool;
  try {
    pool = createConfiguredPool();
    const applied = await migrate(pool);
    console.log(applied.length ? `Applied ${applied.join(', ')}.` : 'Database migrations are current.');
  } catch (error) {
    const detail = /^[0-9A-Z]{5}$/.test(error.code ?? '') ? ` (PostgreSQL ${error.code})` : '';
    console.error(`Migration failed${detail}. Check PostgreSQL connection settings and privileges.`);
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}

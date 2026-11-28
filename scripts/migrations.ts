import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from 'pg';
import { MIGRATION_ROLE } from '../apps/api/src/config/env.js';

export async function applyMigrations(client: Client, directory: string): Promise<string[]> {
  await client.query('BEGIN');
  try {
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('markora:migrations', 0))");
    const identity = await client.query<{ role: string }>('SELECT current_user AS role');
    if (identity.rows[0]?.role !== MIGRATION_ROLE) throw new Error('Migrations require the dedicated migration owner');
    const names = (await readdir(directory)).filter(name => /^[0-9]{4}_[a-z0-9_]+\.sql$/.test(name)).sort();
    if (names.length === 0) throw new Error('No migration files found');
    const table = await client.query<{ relation: string | null }>("SELECT pg_catalog.to_regclass('attendance_private.schema_migrations') AS relation");
    const applied = table.rows[0]?.relation
      ? (await client.query<{ version: string; checksum: string }>('SELECT version, checksum FROM attendance_private.schema_migrations ORDER BY version')).rows
      : [];
    if (applied.some(row => !names.includes(row.version + '.sql'))) throw new Error('Database has an unknown migration; use its matching source revision');
    const added: string[] = [];
    for (const name of names) {
      const sql = await readFile(join(directory, name), 'utf8');
      const version = name.slice(0, -4);
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = applied.find(row => row.version === version);
      if (previous) {
        if (previous.checksum !== checksum) throw new Error('Applied migration checksum mismatch: ' + version);
        continue;
      }
      await client.query(sql);
      await client.query('INSERT INTO attendance_private.schema_migrations (version, checksum) VALUES ($1, $2)', [version, checksum]);
      added.push(version);
    }
    await client.query('COMMIT');
    return added;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

import pg, { type PoolClient, type PoolConfig } from 'pg';
import type { Logger } from 'pino';
import { MIGRATION_HEAD, RUNTIME_ROLE, RETENTION_ROLE, type AppConfig } from '../config/env.js';

export interface Readiness {
  checkReady(): Promise<void>;
}

export class DatabaseUnavailableError extends Error {
  constructor() { super('Database is unavailable'); this.name = 'DatabaseUnavailableError'; }
}

export function poolConfig(config: AppConfig): PoolConfig {
  if (!config.databaseUrl) throw new DatabaseUnavailableError();
  return {
    connectionString: config.databaseUrl,
    ssl: { rejectUnauthorized: true, ...(config.databaseCa ? { ca: config.databaseCa } : {}) },
    max: 1,
    min: 0,
    connectionTimeoutMillis: config.connectTimeoutMs,
    idleTimeoutMillis: 10000,
    maxLifetimeSeconds: 60,
    query_timeout: config.statementTimeoutMs + 1000,
    allowExitOnIdle: true,
    application_name: 'markora-api'
  };
}

export class Database implements Readiness {
  readonly pool: pg.Pool;
  private readonly timeoutMs: number;

  constructor(config: AppConfig, logger: Logger, private readonly role: typeof RUNTIME_ROLE | typeof RETENTION_ROLE = RUNTIME_ROLE) {
    this.pool = new pg.Pool(poolConfig(config));
    this.timeoutMs = config.statementTimeoutMs;
    this.pool.on('error', error => logger.error({ err: error }, 'database_idle_connection_failed'));
  }

  async withClient<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let destroy = false;
    try {
      return await operation(client);
    } catch (error) {
      // Discard uncertain/failed transactions, including client-side timeouts.
      destroy = true;
      throw error;
    } finally {
      client.release(destroy);
    }
  }

  async checkReady(): Promise<void> {
    await this.withClient(async client => {
      await client.query('BEGIN READ ONLY');
      await client.query('SELECT pg_catalog.set_config($1, $2, true)', ['statement_timeout', String(this.timeoutMs)]);
      // Qualified SQL + unnamed parameterized queries work with transaction pooling.
      const result = await client.query<{ ready: boolean }>(
        "SELECT current_user = $2 " +
        "AND NOT r.rolsuper AND NOT r.rolcreatedb AND NOT r.rolcreaterole AND NOT r.rolreplication AND NOT r.rolbypassrls " +
        "AND NOT pg_catalog.pg_has_role(current_user, 'markora_migrator', 'MEMBER') " +
        "AND ($2 = 'markora_retention' OR NOT pg_catalog.pg_has_role(current_user, 'markora_retention', 'MEMBER')) " +
        "AND pg_catalog.has_schema_privilege(current_user, 'attendance_private', 'USAGE') " +
        "AND NOT pg_catalog.has_schema_privilege(current_user, 'attendance_private', 'CREATE') " +
        "AND NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') " +
        "AND NOT pg_catalog.has_database_privilege(current_user, current_database(), 'CREATE') " +
        "AND NOT pg_catalog.has_table_privilege(current_user, 'attendance_private.schema_migrations', 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') " +
        "AND (SELECT version FROM attendance_private.schema_migrations ORDER BY version DESC LIMIT 1) = $1 AS ready " +
        'FROM pg_catalog.pg_roles r WHERE r.rolname = current_user',
        [MIGRATION_HEAD,this.role]
      );
      if (result.rows[0]?.ready !== true) throw new DatabaseUnavailableError();
      await client.query('COMMIT');
    });
  }

  async transaction<T>(operation: (client: PoolClient) => Promise<T>, isolation?: 'REPEATABLE READ'): Promise<T> {
    return this.withClient(async client => {
      await client.query(isolation ? 'BEGIN ISOLATION LEVEL REPEATABLE READ' : 'BEGIN');
      try {
        await client.query('SELECT pg_catalog.set_config($1, $2, true)', ['statement_timeout', String(this.timeoutMs)]);
        await client.query("SET LOCAL lock_timeout = '2s'");
        const result = await operation(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      }
    });
  }

  async close(): Promise<void> { await this.pool.end(); }
}

export const unconfiguredDatabase: Readiness = {
  async checkReady() { throw new DatabaseUnavailableError(); }
};

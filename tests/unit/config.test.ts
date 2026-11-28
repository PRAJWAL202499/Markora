import { describe, expect, it } from 'vitest';
import { ConfigurationError, loadConfig, validateDatabaseUrl } from '../../apps/api/src/config/env.js';
import { poolConfig } from '../../apps/api/src/db/database.js';

// Synthetic format fixtures only; never used to connect to any provider.
const transactionFixture = 'postgresql://markora_runtime.fixture:synthetic@fixture.pooler.supabase.com:6543/postgres';
const productionFixture = { NODE_ENV: 'production', DATABASE_URL: transactionFixture, ALLOWED_WEB_ORIGINS: 'https://example.invalid',
  JWT_SIGNING_KEY_BASE64: Buffer.alloc(32, 1).toString('base64'), APP_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 2).toString('base64'), AUTH_ISSUER: 'https://markora.test.invalid' };

describe('validated server configuration', () => {
  it('requires production database/origin configuration and rejects wildcard credentials', () => {
    for (const env of [
      { NODE_ENV: 'production' },
      { ...productionFixture, DATABASE_URL: '' },
      { ...productionFixture, ALLOWED_WEB_ORIGINS: '*' },
      { ...productionFixture, ALLOWED_WEB_ORIGINS: 'http://example.invalid' },
      { ...productionFixture, ALLOWED_WEB_ORIGINS: 'https://example.invalid/path' },
      { ...productionFixture, ALLOWED_WEB_ORIGINS: 'https://example.invalid/' }
    ]) expect(() => loadConfig(env)).toThrow(ConfigurationError);
    expect(loadConfig(productionFixture).allowedWebOrigins).toEqual(['https://example.invalid']);
  });

  it('rejects role confusion, incorrect pooler modes, TLS overrides and local runtime URLs', () => {
    for (const url of [
      transactionFixture.replace('markora_runtime.fixture', 'postgres.fixture'),
      transactionFixture.replace(':6543', ':5432'),
      transactionFixture.replace('fixture.pooler.supabase.com', 'db.fixture.supabase.co'),
      transactionFixture + '?sslmode=disable',
      'postgresql://markora_runtime:synthetic@localhost:5432/markora_test_fixture'
    ]) expect(() => loadConfig({ ...productionFixture, DATABASE_URL: url })).toThrow(ConfigurationError);
  });

  it('restricts local PostgreSQL to explicitly labelled tests and refuses it on Vercel', () => {
    const fixture = { NODE_ENV: 'test', DATABASE_MODE: 'test', DATABASE_URL: 'postgresql://markora_runtime:synthetic@127.0.0.1:55432/markora_test_fixture' };
    expect(loadConfig(fixture).databaseMode).toBe('test');
    expect(() => loadConfig({ ...fixture, NODE_ENV: 'development' })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...fixture, VERCEL: '1' })).toThrow(ConfigurationError);
    expect(() => loadConfig({ ...fixture, DATABASE_URL: fixture.DATABASE_URL.replace('markora_test_fixture', 'postgres') })).toThrow(ConfigurationError);
  });

  it('reports field names without including invalid secret values', () => {
    const secret = 'P01_INVALID_CONFIGURATION_SECRET';
    expect(() => loadConfig({ ...productionFixture, DATABASE_URL: secret })).toThrow('Invalid server configuration: DATABASE_URL');
    expect(() => loadConfig({ ...productionFixture, DATABASE_TLS_CA_BASE64: secret })).toThrow('Invalid server configuration: DATABASE_TLS_CA_BASE64');
    expect(() => loadConfig({ PORT: 'not-a-port' })).toThrow('PORT');
    expect(() => loadConfig({ DATABASE_CONNECT_TIMEOUT_MS: '0' })).toThrow('DATABASE_CONNECT_TIMEOUT_MS');
  });

  it('separates migration connections from runtime transaction pooler connections', () => {
    const migration = 'postgresql://markora_migrator.fixture:synthetic@fixture.pooler.supabase.com:5432/postgres';
    expect(validateDatabaseUrl(migration, 'migration', 'supabase')).toBe(migration);
    expect(() => validateDatabaseUrl(transactionFixture, 'migration', 'supabase')).toThrow(ConfigurationError);
    expect(() => validateDatabaseUrl(migration.replace(':5432', ':6543'), 'migration', 'supabase')).toThrow(ConfigurationError);
  });

  it('bounds warm-instance connections and verifies TLS without insecure URL overrides', () => {
    const config = poolConfig(loadConfig(productionFixture));
    expect(config.max).toBe(1);
    expect(config.min).toBe(0);
    expect(config.ssl).toEqual({ rejectUnauthorized: true });
    expect(config.connectionTimeoutMillis).toBeLessThanOrEqual(5000);
    expect(config.query_timeout).toBeGreaterThan(config.connectionTimeoutMillis ?? 0);
    expect(config).not.toHaveProperty('name');
  });
});

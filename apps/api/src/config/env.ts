import { X509Certificate } from 'node:crypto';
import { z } from 'zod';

export const RUNTIME_ROLE = 'markora_runtime';
export const MIGRATION_ROLE = 'markora_migrator';
export const RETENTION_ROLE = 'markora_retention';
export const DATABASE_SCHEMA = 'attendance_private';
export const MIGRATION_HEAD = '0007_private_archives';

export class ConfigurationError extends Error {
  constructor(fields: string[]) {
    super('Invalid server configuration: ' + [...new Set(fields)].join(', '));
    this.name = 'ConfigurationError';
  }
}

const optionalValue = z.preprocess(value => value === '' ? undefined : value, z.string().optional());
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ALLOWED_WEB_ORIGINS: optionalValue,
  DATABASE_URL: optionalValue,
  DATABASE_MODE: z.enum(['supabase', 'test']).default('supabase'),
  DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(100).max(5000).default(2000),
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(50).max(5000).default(2000),
  DATABASE_TLS_CA_BASE64: optionalValue,
  JWT_SIGNING_KEY_BASE64: optionalValue,
  APP_ENCRYPTION_KEY_BASE64: optionalValue,
  AUTH_ISSUER: optionalValue,
  JOB_TOKEN: optionalValue,
  DROPBOX_APP_KEY: optionalValue,
  DROPBOX_APP_SECRET: optionalValue,
  DROPBOX_REFRESH_TOKEN: optionalValue,
  DROPBOX_ROOT_PATH: optionalValue,
  RETENTION_DATABASE_URL: optionalValue,
  STALE_SESSION_HOURS: z.coerce.number().int().min(1).max(168).default(16)
});

export type AppConfig = Readonly<{
  environment: 'development' | 'test' | 'production';
  port: number;
  logLevel: z.infer<typeof envSchema>['LOG_LEVEL'];
  allowedWebOrigins: readonly string[];
  databaseUrl: string | undefined;
  databaseMode: 'supabase' | 'test';
  connectTimeoutMs: number;
  statementTimeoutMs: number;
  databaseCa: string | undefined;
  onVercel: boolean;
  jobToken: string | undefined;
  dropbox: Readonly<{ appKey: string; appSecret: string; refreshToken: string; rootPath: string }> | undefined;
  dropboxRootPath: string;
  retentionDatabaseUrl: string | undefined;
  staleSessionHours: number;
  auth: Readonly<{ signingKey: Uint8Array; encryptionKey: Uint8Array; issuer: string }> | undefined;
}>;

export function validateDatabaseUrl(value: string, role: 'runtime' | 'migration' | 'bootstrap' | 'retention', mode: 'supabase' | 'test'): string {
  try {
    const url = new URL(value);
    const username = decodeURIComponent(url.username);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !username || !url.password ||
      url.search || url.hash || !url.pathname || url.pathname === '/') throw new Error();
    const expectedRole = role === 'runtime' ? RUNTIME_ROLE : role === 'retention' ? RETENTION_ROLE : MIGRATION_ROLE;
    if (role !== 'bootstrap' && username.split('.')[0] !== expectedRole) throw new Error();
    if (role === 'bootstrap' && username.split('.')[0] === RUNTIME_ROLE) throw new Error();
    if (mode === 'test') {
      if (!['localhost', '127.0.0.1'].includes(url.hostname) || !url.port ||
        !url.pathname.startsWith('/markora_test_')) throw new Error();
    } else if (role === 'runtime' || role === 'retention') {
      if (!url.hostname.endsWith('.pooler.supabase.com') || url.port !== '6543' ||
        !username.startsWith(expectedRole + '.') || username === expectedRole + '.') throw new Error();
    } else {
      if (url.port && url.port !== '5432') throw new Error();
      if (!url.hostname.endsWith('.pooler.supabase.com') && !/^db\.[a-z0-9-]+\.supabase\.co$/.test(url.hostname)) throw new Error();
      if (url.hostname.endsWith('.pooler.supabase.com') && !username.includes('.')) throw new Error();
    }
    return value;
  } catch {
    throw new ConfigurationError([role === 'runtime' ? 'DATABASE_URL' : role === 'retention' ? 'RETENTION_DATABASE_URL' : role === 'migration' ? 'MIGRATION_DATABASE_URL' : 'BOOTSTRAP_DATABASE_URL']);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) throw new ConfigurationError(parsed.error.issues.map(issue => String(issue.path[0])));
  const values = parsed.data;
  const rootPath = values.DROPBOX_ROOT_PATH ?? '';
  if (rootPath && !/^\/(?:[A-Za-z0-9 _-]+(?:\/[A-Za-z0-9 _-]+)*\/?)?$/.test(rootPath)) throw new ConfigurationError(['DROPBOX_ROOT_PATH']);
  const dropboxRootPath = rootPath.replace(/\/$/, '');
  const dropboxFields = ['DROPBOX_APP_KEY','DROPBOX_APP_SECRET','DROPBOX_REFRESH_TOKEN'];
  const dropboxValues = [values.DROPBOX_APP_KEY,values.DROPBOX_APP_SECRET,values.DROPBOX_REFRESH_TOKEN];
  if (dropboxValues.some(Boolean) && dropboxValues.some(value => !value || value.length > 4096 || /[\r\n\0]/.test(value))) throw new ConfigurationError(dropboxFields);
  const dropbox = dropboxValues.every(Boolean) ? Object.freeze({ appKey: values.DROPBOX_APP_KEY!, appSecret: values.DROPBOX_APP_SECRET!, refreshToken: values.DROPBOX_REFRESH_TOKEN!, rootPath: dropboxRootPath }) : undefined;
  if (values.JOB_TOKEN && !/^[A-Za-z0-9_-]{43}$/.test(values.JOB_TOKEN)) throw new ConfigurationError(['JOB_TOKEN']);
  if (env.VERCEL === '1' && (values.NODE_ENV !== 'production' || values.DATABASE_MODE === 'test')) {
    throw new ConfigurationError(['NODE_ENV', 'DATABASE_MODE']);
  }
  if (values.DATABASE_MODE === 'test' && values.NODE_ENV !== 'test') throw new ConfigurationError(['DATABASE_MODE']);
  if (values.NODE_ENV === 'production' && !values.DATABASE_URL) throw new ConfigurationError(['DATABASE_URL']);
  const origins = (values.ALLOWED_WEB_ORIGINS ?? (values.NODE_ENV === 'production' ? '' : 'http://localhost:5173')).split(',');
  if (origins.some(origin => {
    try {
      const url = new URL(origin);
      return url.origin !== origin || !!url.username || !!url.password ||
        (values.NODE_ENV === 'production' ? url.protocol !== 'https:' : !['http:', 'https:'].includes(url.protocol));
    } catch { return true; }
  })) throw new ConfigurationError(['ALLOWED_WEB_ORIGINS']);

  let databaseCa: string | undefined;
  if (values.DATABASE_TLS_CA_BASE64) {
    try {
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(values.DATABASE_TLS_CA_BASE64)) throw new Error();
      databaseCa = Buffer.from(values.DATABASE_TLS_CA_BASE64, 'base64').toString('utf8');
      new X509Certificate(databaseCa);
    } catch { throw new ConfigurationError(['DATABASE_TLS_CA_BASE64']); }
  }
  const authFields = ['JWT_SIGNING_KEY_BASE64', 'APP_ENCRYPTION_KEY_BASE64', 'AUTH_ISSUER'];
  const suppliedAuth = [values.JWT_SIGNING_KEY_BASE64, values.APP_ENCRYPTION_KEY_BASE64, values.AUTH_ISSUER];
  let auth: AppConfig['auth'];
  if (values.NODE_ENV === 'production' || suppliedAuth.some(Boolean)) {
    if (suppliedAuth.some(value => !value)) throw new ConfigurationError(authFields);
    const decodeKey = (value: string | undefined, field: string) => {
      const key = Buffer.from(value ?? '', 'base64');
      if (key.length !== 32 || key.toString('base64') !== value) throw new ConfigurationError([field]);
      return key;
    };
    const signingKey = decodeKey(values.JWT_SIGNING_KEY_BASE64, authFields[0]!);
    const encryptionKey = decodeKey(values.APP_ENCRYPTION_KEY_BASE64, authFields[1]!);
    if (signingKey.equals(encryptionKey)) throw new ConfigurationError(authFields.slice(0, 2));
    try {
      const issuer = new URL(values.AUTH_ISSUER!);
      if (issuer.protocol !== 'https:' || issuer.origin !== values.AUTH_ISSUER) throw new Error();
    } catch { throw new ConfigurationError(['AUTH_ISSUER']); }
    auth = Object.freeze({ signingKey, encryptionKey, issuer: values.AUTH_ISSUER! });
  }
  return Object.freeze({
    environment: values.NODE_ENV,
    port: values.PORT,
    logLevel: values.LOG_LEVEL,
    allowedWebOrigins: Object.freeze([...new Set(origins)]),
    databaseUrl: values.DATABASE_URL ? validateDatabaseUrl(values.DATABASE_URL, 'runtime', values.DATABASE_MODE) : undefined,
    databaseMode: values.DATABASE_MODE,
    connectTimeoutMs: values.DATABASE_CONNECT_TIMEOUT_MS,
    statementTimeoutMs: values.DATABASE_STATEMENT_TIMEOUT_MS,
    databaseCa,
    onVercel: env.VERCEL === '1',
    jobToken: values.JOB_TOKEN,
    dropbox,
    dropboxRootPath,
    retentionDatabaseUrl: values.RETENTION_DATABASE_URL ? validateDatabaseUrl(values.RETENTION_DATABASE_URL,'retention',values.DATABASE_MODE) : undefined,
    staleSessionHours: values.STALE_SESSION_HOURS,
    auth
  });
}

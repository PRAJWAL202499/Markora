import pino, { type DestinationStream, type Logger } from 'pino';
import { PRODUCT_NAME } from '@markora/contracts';
import type { AppConfig } from '../config/env.js';

export function safeError(error: unknown) {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  return {
    type: error instanceof Error ? error.constructor.name : 'UnknownError',
    ...(typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code) ? { code } : {})
  };
}

export function createLogger(config: Pick<AppConfig, 'environment' | 'logLevel'>, destination?: DestinationStream): Logger {
  return pino({
    level: config.logLevel,
    base: { service: PRODUCT_NAME, environment: config.environment },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: safeError },
    redact: {
      paths: [
        'authorization', 'cookie', 'password', 'token', 'secret', 'database_url',
        '*.authorization', '*.cookie', '*.password', '*.token', '*.secret',
        'req.headers.authorization', 'req.headers.cookie',
        'DATABASE_URL', 'MIGRATION_DATABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
        'DROPBOX_APP_KEY', 'DROPBOX_APP_SECRET', 'DROPBOX_REFRESH_TOKEN', 'RETENTION_DATABASE_URL', 'JOB_TOKEN',
        'dropbox_app_key', 'dropbox_app_secret', 'dropbox_refresh_token', 'retention_database_url', 'job_token',
        '*.DROPBOX_APP_KEY', '*.DROPBOX_APP_SECRET', '*.DROPBOX_REFRESH_TOKEN', '*.RETENTION_DATABASE_URL', '*.JOB_TOKEN',
        '*.dropbox_app_key', '*.dropbox_app_secret', '*.dropbox_refresh_token', '*.retention_database_url', '*.job_token'
        , 'JWT_SIGNING_KEY_BASE64', 'APP_ENCRYPTION_KEY_BASE64',
        'refresh_token', 'activation_token', 'reset_token', 'totp_code',
        'recovery_code', 'recovery_codes', 'provisioning_uri', 'secret_base64url',
        'secret_encrypted', 'public_key_pem', 'private_key',
        '*.refresh_token', '*.activation_token', '*.reset_token', '*.totp_code',
        '*.recovery_code', '*.recovery_codes', '*.provisioning_uri', '*.secret_base64url',
        '*.secret_encrypted', '*.private_key',
        'req.body.password', 'req.body.token', 'req.body.refresh_token',
        'req.body.recovery_code', 'req.body.totp_code',
        'res.body.data.refresh_token', 'res.body.data.activation_token',
        'res.body.data.provisioning_uri', 'res.body.data.recovery_codes',
        'res.body.data.secret_base64url',
        'pairing_token', 'display_token', 'credential_hash', 'token_hash',
        '*.pairing_token', '*.display_token', '*.credential_hash', '*.token_hash',
        'req.body.pairing_token', 'res.body.data.pairing_token', 'res.body.data.display_token'
      ],
      censor: '[REDACTED]'
    }
  }, destination);
}

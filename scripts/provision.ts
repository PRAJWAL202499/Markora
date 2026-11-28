import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { loginNameSchema, uuidSchema } from '@markora/contracts';
import { ConfigurationError, loadConfig, validateDatabaseUrl } from '../apps/api/src/config/env.js';
import { provisionFirstSuperAdmin, recoverSuperAdmin } from '../apps/api/src/modules/auth/provision.js';

async function main() {
  // Show-once activation links may only go to an operator's private terminal.
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Use a private interactive operator terminal; do not redirect or log activation output');
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { login: { type: 'string' }, name: { type: 'string' }, id: { type: 'string' }, reason: { type: 'string' },
      'authorize-recovery': { type: 'boolean', default: false } }
  });
  const command = positionals[0];
  const config = loadConfig();
  if (!process.env.MIGRATION_DATABASE_URL) throw new ConfigurationError(['MIGRATION_DATABASE_URL']);
  const pool = new pg.Pool({
    connectionString: validateDatabaseUrl(process.env.MIGRATION_DATABASE_URL, 'migration', config.databaseMode),
    max: 1, ssl: { rejectUnauthorized: true, ...(config.databaseCa ? { ca: config.databaseCa } : {}) },
    connectionTimeoutMillis: 3000, application_name: 'markora-provision-operator'
  });
  try {
    const client = await pool.connect();
    try {
      let token;
      if (command === 'first') {
        if (!values.name?.trim() || values.name.length > 100) throw new Error('Provide --name (1 to 100 characters)');
        token = await provisionFirstSuperAdmin(client, { id: randomUUID(), name: values.name, login: loginNameSchema.parse(values.login) });
      } else if (command === 'recover') {
        if (!values['authorize-recovery'] || !values.reason || values.reason.length < 10 || values.reason.length > 1000) {
          throw new Error('Recovery requires --authorize-recovery and --reason after independent owner verification');
        }
        token = await recoverSuperAdmin(client, { id: uuidSchema.parse(values.id), reason: values.reason, authorized: true });
      } else { throw new Error('Choose first or recover'); }
      process.stdout.write('Markora activation link — show once; deliver privately, then clear this terminal:\n' +
        config.allowedWebOrigins[0] + '/admin/activate#token=' + token.activation_token + '\nExpires: ' + token.expires_at + '\n');
    } finally { client.release(); }
  } finally { await pool.end(); }
}
main().catch(error => {
  // Never print query text, token values, Zod inputs or connection details.
  process.stderr.write(error instanceof ConfigurationError ? error.message + '\n' : 'Markora provisioning failed. Check operator access, arguments and the recovery runbook privately.\n');
  process.exitCode = 1;
});

import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { access, appendFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import { applyMigrations } from './migrations.js';
import { removeTestDirectory } from './test-files.js';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const testRoot = resolve(workspace, '.test-postgres');
const executableSuffix = process.platform === 'win32' ? '.exe' : '';

async function run(command: string, args: string[]): Promise<string> {
  return new Promise((accept, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', bytes => { output += String(bytes); });
    child.stderr.on('data', bytes => { output += String(bytes); });
    child.once('error', () => reject(new Error('Test tool unavailable: ' + command)));
    child.once('exit', code => code === 0 ? accept(output) : reject(new Error('Test tool failed: ' + command + ' (exit ' + code + ')')));
  });
}

async function postgresBin(): Promise<string> {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  if (process.platform !== 'win32') return (await run('pg_config', ['--bindir'])).trim();
  const parent = 'C:/Program Files/PostgreSQL';
  for (const major of ['18', '17', '16', '15']) {
    const directory = join(parent, major, 'bin');
    try { await access(join(directory, 'initdb.exe')); return directory; } catch { /* try next installed supported major */ }
  }
  throw new Error('Set PG_BIN to an installed PostgreSQL 15+ bin directory');
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>(accept => server.listen(0, '127.0.0.1', accept));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not reserve test port');
  await new Promise<void>((accept, reject) => server.close(error => error ? reject(error) : accept()));
  return address.port;
}

function connection(user: string, password: string, database: string, port: number): string {
  const url = new URL('postgresql://127.0.0.1');
  url.username = user; url.password = password; url.pathname = '/' + database; url.port = String(port);
  return url.href;
}

async function main(): Promise<number> {
  if (process.env.VERCEL) throw new Error('Disposable test PostgreSQL must never run on Vercel');
  const bin = await postgresBin();
  const postgres = join(bin, 'postgres' + executableSuffix);
  const initdb = join(bin, 'initdb' + executableSuffix);
  const pgctl = join(bin, 'pg_ctl' + executableSuffix);
  await mkdir(testRoot, { recursive: true });
  const directory = await mkdtemp(join(testRoot, 'run-'));
  if (!resolve(directory).startsWith(testRoot + sep)) throw new Error('Test directory escaped workspace');
  const data = join(directory, 'data');
  const passwordFile = join(directory, 'operator-password');
  const key = join(directory, 'server.key');
  const certificate = join(directory, 'server.crt');
  const operatorPassword = randomBytes(32).toString('hex');
  const runtimePassword = randomBytes(32).toString('hex');
  const migrationPassword = randomBytes(32).toString('hex');
  const retentionPassword = randomBytes(32).toString('hex');
  const databaseName = 'markora_test_' + randomUUID().replaceAll('-', '');
  const port = await freePort();
  let server: ChildProcess | undefined;
  let started = false;
  let stopConfirmed = false;
  let operator: pg.Client | undefined;
  let migration: pg.Client | undefined;
  try {
    await writeFile(passwordFile, operatorPassword + '\n', { mode: 0o600 });
    const openssl = process.env.OPENSSL_BIN || 'openssl';
    await run(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', key, '-out', certificate]);
    await run(initdb, ['-D', data, '-U', 'test_operator', '--pwfile', passwordFile, '--auth-host=scram-sha-256', '--auth-local=trust', '--encoding=UTF8', '--locale=C']);
    const ca = await readFile(certificate, 'utf8');
    const configPath = (path: string) => path.replaceAll('\\', '/').replaceAll("'", "''");
    await appendFile(join(data, 'postgresql.conf'),
      "\nlisten_addresses = '127.0.0.1'\nport = " + port +
      "\nssl = on\nssl_cert_file = '" + configPath(certificate) +
      "'\nssl_key_file = '" + configPath(key) +
      "'\nunix_socket_directories = ''\nmax_connections = 20\n");
    await writeFile(join(data, 'pg_hba.conf'), 'hostssl all all 127.0.0.1/32 scram-sha-256\nhostnossl all all 127.0.0.1/32 reject\n');
    server = spawn(postgres, ['-D', data], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
    started = true;
    server.once('error', () => { /* startup loop reports controlled failure */ });
    const connectOptions = { ssl: { ca, rejectUnauthorized: true }, connectionTimeoutMillis: 500 };
    let online = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const candidate = new pg.Client({ ...connectOptions, connectionString: connection('test_operator', operatorPassword, 'postgres', port) });
      try { await candidate.connect(); operator = candidate; online = true; break; }
      catch { await candidate.end().catch(() => undefined); await delay(100); }
      if (server.exitCode !== null) throw new Error('Disposable PostgreSQL exited during startup');
    }
    if (!online || !operator) throw new Error('Disposable PostgreSQL startup failed');
    console.log('TEST ONLY: ' + (await run(postgres, ['--version'])).trim() + '; isolated loopback database; TLS + SCRAM; no hosted project');
    await operator.query('CREATE DATABASE "' + databaseName + '"');
    await operator.end();
    operator = new pg.Client({ ...connectOptions, connectionString: connection('test_operator', operatorPassword, databaseName, port) });
    await operator.connect();
    await operator.query('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS');
    await operator.query(await readFile(new URL('../database/bootstrap/roles.sql', import.meta.url), 'utf8'));
    // Values are generated hex within this disposable cluster; never operator input.
    await operator.query("ALTER ROLE markora_runtime PASSWORD '" + runtimePassword + "'; ALTER ROLE markora_migrator PASSWORD '" + migrationPassword + "'");
    await operator.query("ALTER ROLE markora_retention PASSWORD '" + retentionPassword + "'");
    const runtimeUrl = connection('markora_runtime', runtimePassword, databaseName, port);
    const migrationUrl = connection('markora_migrator', migrationPassword, databaseName, port);
    migration = new pg.Client({ ...connectOptions, connectionString: migrationUrl });
    await migration.connect();
    const head = await applyMigrations(migration, fileURLToPath(new URL('../database/migrations/', import.meta.url)));
    console.log('APPLIED TEST MIGRATION: ' + head.join(', '));
    await migration.end(); migration = undefined;
    await operator.end(); operator = undefined;
    const preview = process.argv[2] === '--display-preview';
    const browserAcceptance = process.argv[2] === '--p10-browser';
    const catalog = process.argv[2] === '--p07-catalog';
    const argumentsForChild = browserAcceptance ? ['--import', 'tsx', join(workspace, 'scripts/p10-browser.mjs')] : catalog ? ['--import', 'tsx', join(workspace, 'scripts/p07-catalog.ts')] : preview ? ['--import', 'tsx', join(workspace, 'scripts/p04-preview.ts')] :
      [join(workspace, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'vitest.integration.config.ts', ...process.argv.slice(2)];
    const tests = spawn(process.execPath, argumentsForChild, {
      cwd: workspace, windowsHide: true, stdio: 'inherit',
      env: {
        ...process.env, NODE_ENV: 'test', DATABASE_MODE: 'test', INTEGRATION_TEST_ONLY: 'true',
        PG_BIN: bin,
        DATABASE_URL: runtimeUrl, MIGRATION_DATABASE_URL: migrationUrl,
        RETENTION_DATABASE_URL: connection('markora_retention',retentionPassword,databaseName,port),
        BOOTSTRAP_DATABASE_URL: connection('test_operator', operatorPassword, databaseName, port),
        DATABASE_TLS_CA_BASE64: Buffer.from(ca).toString('base64'),
        ALLOWED_WEB_ORIGINS: 'http://localhost:5173', LOG_LEVEL: 'silent',
        JWT_SIGNING_KEY_BASE64: randomBytes(32).toString('base64'),
        APP_ENCRYPTION_KEY_BASE64: randomBytes(32).toString('base64'),
        AUTH_ISSUER: 'https://markora.test.invalid'
        // Prevent dotenv in API children from loading persistent provider settings.
        , DROPBOX_APP_KEY: '', DROPBOX_APP_SECRET: '', DROPBOX_REFRESH_TOKEN: '', DROPBOX_ROOT_PATH: '', JOB_TOKEN: ''
        , ...(preview ? { P04_PREVIEW_STOP_FILE: join(directory, 'preview.stop') } : {}),
        ...(browserAcceptance ? { P10_BROWSER_STOP_FILE: join(directory, 'browser.stop') } : {})
      }
    });
    return await new Promise<number>((accept, reject) => {
      tests.once('error', () => reject(new Error('Integration runner failed to start')));
      tests.once('exit', code => accept(code ?? 1));
    });
  } finally {
    await migration?.end().catch(() => undefined);
    await operator?.end().catch(() => undefined);
    if (started) {
      try { await run(pgctl, ['-D', data, '-m', 'fast', '-w', 'stop']); stopConfirmed = true; }
      catch { server?.kill(); console.error('Test PostgreSQL shutdown needs inspection; preserved its directory'); }
    } else { stopConfirmed = true; }
    if (stopConfirmed) {
      await removeTestDirectory(directory);
      console.log('PASS disposable PostgreSQL stopped; generated test credentials, keys and cluster removed');
    }
  }
}

main().then(code => { process.exitCode = code; }).catch(error => {
  console.error(error instanceof Error ? error.message : 'Disposable PostgreSQL test setup failed');
  process.exitCode = 1;
});

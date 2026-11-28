import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { expect, it } from 'vitest';
import { createApp } from '../../apps/api/src/app.js';
import { Database } from '../../apps/api/src/db/database.js';
import { removeTestDirectory } from '../../scripts/test-files.js';
import { p03Fixture } from './p03-fixture.js';

it('encrypts a native PostgreSQL dump and restores permissions, secrets and durable receipts into an isolated database', async () => {
  if (process.env.INTEGRATION_TEST_ONLY !== 'true' || process.env.DATABASE_MODE !== 'test') throw new Error('Disposable PostgreSQL only');
  const operatorUrl = new URL(process.env.BOOTSTRAP_DATABASE_URL!);
  if (operatorUrl.hostname !== '127.0.0.1' || !operatorUrl.pathname.startsWith('/markora_test_')) throw new Error('Isolated source required');
  const bin = process.env.PG_BIN ?? '';
  if (!bin) throw new Error('Use the harness-selected PostgreSQL binaries');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const root = resolve('.test-postgres');
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(join(root, 'backup-'));
  const t = await p03Fixture();
  const operator = new pg.Client({ connectionString: operatorUrl.href, ssl: { rejectUnauthorized: true, ca: t.f.config.databaseCa } });
  const restoreName = 'markora_test_restore_' + randomUUID().replaceAll('-', '');
  let restoreCreated = false;
  let restored: Database | undefined;
  try {
    await t.setup();
    const punch = await t.punch();
    const attendanceReceipt = (await t.sendPunch(punch).expect(201)).body;
    const observation = t.hwEvent('OFFLINE');
    const hardwareReceipt = (await t.hardware('post', '/hardware/events', { events: [observation] }).expect(200)).body.data.acks[0];
    const tables = (await t.f.migrator.query<{ name: string }>("SELECT tablename AS name FROM pg_tables WHERE schemaname='attendance_private' ORDER BY tablename")).rows;
    const snapshot: Record<string, string> = {};
    for (const { name } of tables) {
      if (!/^[a-z_]+$/.test(name)) throw new Error('Unexpected table identifier');
      snapshot[name] = (await t.f.migrator.query('SELECT count(*) FROM attendance_private.' + name)).rows[0].count;
    }
    const ledger = (await t.f.migrator.query('SELECT version,checksum FROM attendance_private.schema_migrations ORDER BY version')).rows;
    const caPath = join(directory, 'ca.pem');
    await writeFile(caPath, t.f.config.databaseCa!, { mode: 0o600 });
    const toolEnv = { ...process.env, PGHOST: operatorUrl.hostname, PGPORT: operatorUrl.port,
      PGUSER: decodeURIComponent(operatorUrl.username), PGPASSWORD: decodeURIComponent(operatorUrl.password),
      PGSSLMODE: 'verify-full', PGSSLROOTCERT: caPath };
    async function runTool(name: string, args: string[]) {
      const executable = join(bin, name + suffix);
      await new Promise<void>((accept, reject) => {
        const child = spawn(executable, args, { env: toolEnv, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
        child.stderr.on('data', () => undefined);
        child.once('error', () => reject(new Error('Native backup tool unavailable')));
        child.once('exit', code => code === 0 ? accept() : reject(new Error('Native backup/restore tool failed with exit ' + code)));
      });
    }
    const dumpPath = join(directory, 'synthetic.dump');
    await runTool('pg_dump', ['--dbname', operatorUrl.pathname.slice(1), '--format=custom', '--no-owner', '--file', dumpPath]);
    const dump = await readFile(dumpPath);
    expect(dump.subarray(0, 5).toString()).toBe('PGDMP');
    const key = randomBytes(32), nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from('Markora disposable PostgreSQL backup v1'));
    const encrypted = Buffer.concat([cipher.update(dump), cipher.final()]);
    const tag = cipher.getAuthTag();
    const encryptedPath = join(directory, 'synthetic.dump.enc');
    await writeFile(encryptedPath, encrypted, { mode: 0o600 });
    const downloaded = await readFile(encryptedPath);
    expect(createHash('sha256').update(downloaded).digest('hex')).toBe(createHash('sha256').update(encrypted).digest('hex'));
    const decrypt = (bytes: Buffer) => {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce);
      decipher.setAAD(Buffer.from('Markora disposable PostgreSQL backup v1'));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(bytes), decipher.final()]);
    };
    const corrupt = Buffer.from(downloaded);
    corrupt[0] = corrupt[0]! ^ 1;
    expect(() => decrypt(corrupt)).toThrow();
    const decrypted = decrypt(downloaded);
    expect(decrypted.equals(dump)).toBe(true);
    const restorePath = join(directory, 'restore.dump');
    await writeFile(restorePath, decrypted, { mode: 0o600 });
    await operator.connect();
    await operator.query('CREATE DATABASE "' + restoreName + '" OWNER markora_migrator');
    restoreCreated = true;
    await runTool('pg_restore', ['--dbname', restoreName, '--no-owner', '--role', 'markora_migrator', '--exit-on-error', restorePath]);
    const runtimeUrl = new URL(t.f.config.databaseUrl!);
    runtimeUrl.pathname = '/' + restoreName;
    const config = { ...t.f.config, databaseUrl: runtimeUrl.href, dropbox: undefined, retentionDatabaseUrl: undefined, jobToken: undefined };
    restored = new Database(config, t.f.logger);
    await restored.checkReady();
    await restored.withClient(async client => {
      expect((await client.query('SELECT version,checksum FROM attendance_private.schema_migrations ORDER BY version')).rows).toEqual(ledger);
      const grants = (await client.query(await readFile(resolve('database/verify-privileges.sql'), 'utf8'))).rows[0];
      expect(Object.values(grants).every(value => value === true)).toBe(true);
    });
    const restoreOperatorUrl = new URL(operatorUrl.href);
    restoreOperatorUrl.pathname = '/' + restoreName;
    const restoreOperator = new pg.Client({ connectionString: restoreOperatorUrl.href, ssl: { rejectUnauthorized: true, ca: t.f.config.databaseCa } });
    try {
      await restoreOperator.connect();
      for (const { name } of tables) expect((await restoreOperator.query('SELECT count(*) FROM attendance_private.' + name)).rows[0].count).toBe(snapshot[name]);
      const mfa = (await restoreOperator.query('SELECT user_id,secret_encrypted FROM attendance_private.admin_mfa')).rows[0];
      expect(t.f.security.unseal(mfa.secret_encrypted, 'mfa:' + mfa.user_id).length).toBeGreaterThan(0);
      const qr = (await restoreOperator.query("SELECT secret_encrypted FROM attendance_private.qr_keys WHERE key_id='test-k1'")).rows[0];
      expect(Buffer.from(t.f.security.unseal(qr.secret_encrypted, 'qr:' + t.outletId + ':test-k1'), 'base64url')).toHaveLength(32);
    } finally { await restoreOperator.end(); }
    const app = createApp(config, restored, t.f.logger);
    expect((await t.sendPunch(punch, { app }).expect(201)).body).toEqual(attendanceReceipt);
    expect((await t.hardware('post', '/hardware/events', { events: [observation] }, { app }).expect(200)).body.data.acks[0]).toEqual(hardwareReceipt);
  } finally {
    await restored?.close();
    if (restoreCreated) await operator.query('DROP DATABASE "' + restoreName + '"');
    await operator.end();
    await t.f.close();
    await removeTestDirectory(directory);
  }
}, 60000);

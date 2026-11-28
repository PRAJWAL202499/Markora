import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { it } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { createApp } from '../../apps/api/src/app.js';
import { ArchiveError, DropboxClient, archivePath, sha256, verifyDownload, verifyFile } from '../../apps/api/src/modules/archives/dropbox.js';
import { archiveDay, loadArchiveRecords, parseArchive, serializeArchive } from '../../apps/api/src/modules/archives/csv.js';
import { ArchiveService, manifestSelect, manifestValid, type ManifestRow } from '../../apps/api/src/modules/archives/service.js';
import { AuthService } from '../../apps/api/src/modules/auth/service.js';
import { fixture, TEST_ORIGIN, type Fixture } from './p02-fixture.js';

// Explicitly opt in: this test writes one synthetic CSV to the real Dropbox API.
// All SQL/authentication uses the existing disposable loopback test harness.
it.skipIf(process.env.P09_DROPBOX_LIVE !== 'true')('P09 synthetic archive through real Dropbox and local authenticated backend', async () => {
  let f: Fixture | undefined;
  let stage = 'configuration';
  const results: Record<string, unknown> = {
    checked_at_utc: new Date().toISOString(), data: 'synthetic only',
    database: 'disposable loopback PostgreSQL; no hosted/production connection'
  };
  const evidenceName = process.env.P09_DROPBOX_EVIDENCE_FILE ?? 'p09-dropbox-live-evidence.json';
  if (!/^p(?:09|10)-dropbox-live-evidence\.json$/.test(evidenceName)) throw new Error('Invalid local acceptance evidence filename');
  const evidence = new URL('../../docs/acceptance/' + evidenceName, import.meta.url);
  const check = (condition: unknown, code: string) => { if (!condition) throw new ArchiveError(code); };
  try {
    check(process.env.INTEGRATION_TEST_ONLY === 'true' && process.env.DATABASE_MODE === 'test', 'ISOLATED_DATABASE_REQUIRED');
    const privateBytes = await readFile(new URL('../../.env', import.meta.url));
    const privateHash = sha256(privateBytes), values = parseEnv(privateBytes.toString('utf8'));
    const privateConfig = loadConfig(Object.fromEntries(['DROPBOX_APP_KEY', 'DROPBOX_APP_SECRET', 'DROPBOX_REFRESH_TOKEN', 'DROPBOX_ROOT_PATH'].map(key => [key, values[key]])));
    check(privateConfig.dropbox, 'DROPBOX_CONFIGURATION_REQUIRED');
    results.staging_setting_presence = Object.fromEntries(['DATABASE_URL', 'AUTH_ISSUER', 'MARKORA_STAGING_ORIGIN', 'JOB_TOKEN'].map(key => [key, Boolean(values[key])]));
    results.hosted_historical_download = { result: 'BLOCKED', reason: 'Hosted backend was not exercised. Missing private staging settings: ' + ['DATABASE_URL', 'AUTH_ISSUER', 'MARKORA_STAGING_ORIGIN', 'JOB_TOKEN'].filter(key => !values[key]).join(', ') + '.' };
    stage = 'synthetic fixture';
    f = await fixture();
    const admin = (await f.superAdmin()).session;
    const code = 'P09_' + randomUUID().slice(0, 8).toUpperCase();
    const outletId = await f.outlet(admin, code), employee = await f.employee(admin, outletId);
    const date = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    const start = new Date(date + 'T04:00:00Z'), end = new Date(date + 'T12:00:00Z');
    await f.migrator.query('UPDATE attendance_private.outlet_memberships SET valid_from=$2 WHERE user_id=$1', [employee.id, new Date(start.getTime() - 86400000)]);
    const membership = (await f.migrator.query<{ id: string }>('SELECT id FROM attendance_private.outlet_memberships WHERE user_id=$1 AND outlet_id=$2', [employee.id, outletId])).rows[0]!.id;
    const inId = randomUUID(), outId = randomUUID(), sessionId = randomUUID();
    await f.migrator.query('BEGIN');
    try {
      for (const [id, intent, time] of [[inId, 'IN', start], [outId, 'OUT', end]] as const) {
        await f.migrator.query("INSERT INTO attendance_private.attendance_events(id,employee_id,outlet_id,membership_id,intent,source,effective_at,received_at,request_hash,state_version) VALUES($1,$2,$3,$4,$5,'ADMIN',$6,$6,$7,1)", [id, employee.id, outletId, membership, intent, time, 'a'.repeat(64)]);
      }
      await f.migrator.query("INSERT INTO attendance_private.attendance_sessions(id,employee_id,outlet_id,in_event_id,out_event_id,starts_at,ends_at,projection_version,review_status) VALUES($1,$2,$3,$4,$5,$6,$7,1,'REVIEWED')", [sessionId, employee.id, outletId, inId, outId, start, end]);
      await f.migrator.query('COMMIT');
    } catch { await f.migrator.query('ROLLBACK'); throw new ArchiveError('SYNTHETIC_SEED_FAILED'); }

    const config = { ...f.config, dropbox: privateConfig.dropbox, dropboxRootPath: privateConfig.dropboxRootPath, retentionDatabaseUrl: undefined, jobToken: randomBytes(32).toString('base64url') };
    const expectedPath = archivePath(config.dropboxRootPath, code, date);
    const parents = [expectedPath.slice(0, expectedPath.indexOf('/' + code) + code.length + 1), expectedPath.slice(0, expectedPath.lastIndexOf('/'))];
    const calls: { endpoint: string; status: number; path?: string }[] = [];
    const folderChecks: { phase: string; path: string; status: number; tag: unknown; missing: boolean }[] = [];
    let probed = false, uploadedState: string | undefined, uploadedVerifiedAt: Date | null | undefined;
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input), endpoint = new URL(url).pathname;
      check(['https://api.dropboxapi.com', 'https://content.dropboxapi.com'].includes(new URL(url).origin), 'UNEXPECTED_PROVIDER');
      let path: string | undefined;
      if (endpoint === '/2/files/get_metadata') path = JSON.parse(String(init?.body)).path;
      if (endpoint === '/2/files/upload') path = JSON.parse(new Headers(init?.headers).get('Dropbox-API-Arg')!).path;
      if (path) check(path === expectedPath, 'ROOT_APPLIED_INCORRECTLY');
      if (!probed && endpoint === '/2/files/get_metadata') {
        probed = true;
        for (const parent of parents) {
          const response = await fetch('https://api.dropboxapi.com/2/files/get_metadata', { method: 'POST', redirect: 'error', signal: init?.signal ?? null, headers: { 'Content-Type': 'application/json', Authorization: new Headers(init?.headers).get('Authorization')! }, body: JSON.stringify({ path: parent, include_deleted: false }) });
          const value = await response.json() as Record<string, unknown>;
          const missing = response.status === 409 && typeof value.error_summary === 'string' && value.error_summary.startsWith('path/not_found/');
          folderChecks.push({ phase: 'before', path: parent, status: response.status, tag: value['.tag'] ?? null, missing });
          check(missing, 'SYNTHETIC_PARENT_ALREADY_EXISTS');
        }
      }
      if (endpoint === '/2/files/download' && !uploadedState) {
        const row = (await f!.migrator.query<ManifestRow>(manifestSelect + 'WHERE m.outlet_id=$1 AND m.business_date=$2', [outletId, date])).rows[0]!;
        uploadedState = row.status; uploadedVerifiedAt = row.verified_at;
      }
      const response = await fetch(input, init);
      calls.push({ endpoint, status: response.status, ...(path ? { path } : {}) });
      if (endpoint === '/2/files/upload' && response.ok) {
        for (const parent of parents) {
          const folder = await fetch('https://api.dropboxapi.com/2/files/get_metadata', { method: 'POST', redirect: 'error', signal: init?.signal ?? null, headers: { 'Content-Type': 'application/json', Authorization: new Headers(init?.headers).get('Authorization')! }, body: JSON.stringify({ path: parent, include_deleted: false }) });
          const value = await folder.json() as Record<string, unknown>;
          folderChecks.push({ phase: 'after', path: parent, status: folder.status, tag: value['.tag'] ?? null, missing: false });
          check(folder.ok && value['.tag'] === 'folder', 'PARENT_FOLDER_NOT_CREATED');
        }
      }
      return response;
    };
    const store = new DropboxClient(config.dropbox!, fetcher), archives = new ArchiveService(new AuthService(f.db, config), store);
    const app = createApp(config, f.db, f.logger, { archiveStore: store });
    const outlet = await archives.outlet(f.migrator, outletId), day = await archiveDay(f.migrator, date, outlet.timezone);
    const source = serializeArchive(outlet, day, await loadArchiveRecords(f.migrator, outlet, day));
    check(source.records.some(row => row.values.record_type === 'SESSION') && source.rowCount > 1, 'NONEMPTY_SYNTHETIC_CSV_REQUIRED');
    stage = 'real Dropbox archive invocation';
    const runId = randomUUID(), body = { run_id: runId, max_dates: 1 };
    const invoke = () => request(app).post('/api/v1/jobs/archive-attendance').set('Authorization', 'Job ' + config.jobToken).send(body);
    const response = await invoke(), job = response.body.data;
    results.archive_job = { http_status: response.status, run_id: runId, status: job?.status, processed_count: job?.processed_count, verified_count: job?.verified_count, failed_count: job?.failed_count, remaining: job?.remaining, errors: job?.errors };
    results.folder_checks = folderChecks; results.provider_calls = calls;
    check(response.status === 200 && job?.status === 'COMPLETED' && job.verified_count === 1 && job.failed_count === 0, 'ARCHIVE_JOB_NOT_VERIFIED');
    check(uploadedState === 'UPLOADED' && uploadedVerifiedAt === null, 'MANIFEST_VERIFIED_BEFORE_DOWNLOAD');
    results.root_and_missing_parents = { result: 'PASS', root_applied_once: true, path: expectedPath, creation: 'Dropbox upload automatically created missing outlet/year/month ancestors; no separate create-folder call needed.' };

    stage = 'metadata, SHA-256 and VERIFIED manifest';
    const row = (await f.migrator.query<ManifestRow>(manifestSelect + 'WHERE m.outlet_id=$1 AND m.business_date=$2', [outletId, date])).rows[0]!;
    check(manifestValid(row), 'MANIFEST_NOT_VALID');
    const remote = await store.metadata(expectedPath);
    check(remote, 'REMOTE_METADATA_MISSING');
    verifyFile(remote!, { path: expectedPath, size: source.bytes.length, id: row.dropbox_file_id!, rev: row.dropbox_revision! });
    const downloaded = await store.download(remote!);
    verifyDownload(downloaded, remote!, source.sha256);
    check(downloaded.bytes.equals(source.bytes) && row.sha256 === source.sha256 && row.row_count === source.rowCount && row.source_projection === source.sourceProjection, 'MANIFEST_SOURCE_MISMATCH');
    const records = parseArchive(downloaded.bytes, outlet, day);
    check(records.length === source.rowCount && records.some(r => r.values.session_id === sessionId), 'CSV_SOURCE_MISMATCH');
    const attempt = (await f.migrator.query('SELECT status FROM attendance_private.archive_attempts WHERE archive_id=$1 AND run_id=$2', [row.id, runId])).rows[0];
    check(attempt?.status === 'VERIFIED', 'ATTEMPT_NOT_VERIFIED');
    results.csv_metadata_checksum_manifest = { result: 'PASS', metadata: remote, downloaded_byte_sha256: sha256(downloaded.bytes), source_byte_sha256: source.sha256, byte_identical: true, manifest_id: row.id, manifest_status: row.status, dirty: row.dirty, required_source_version: row.required_source_version, verified_source_version: row.verified_source_version, size: Number(row.file_size), row_count: row.row_count, schema_version: row.schema_version, source_projection: row.source_projection, uploaded_at: row.uploaded_at, verified_at: row.verified_at, state_before_first_download: uploadedState, verified_at_before_first_download: uploadedVerifiedAt, attempt_status: attempt.status };
    const uploadCount = calls.filter(call => call.endpoint === '/2/files/upload').length;
    const replay = await invoke();
    check(replay.status === 200 && replay.body.data?.run_id === runId && replay.body.data.status === 'COMPLETED' && calls.filter(call => call.endpoint === '/2/files/upload').length === uploadCount, 'JOB_REPLAY_FAILED');
    results.exact_run_replay = { result: 'PASS', upload_count: uploadCount };

    stage = 'local authenticated historical download';
    const authorize = (q: request.Test) => q.set('Authorization', 'Bearer ' + admin.access).set('Origin', TEST_ORIGIN).set('X-CSRF-Token', admin.csrf).set('Cookie', admin.cookie);
    const listing = await authorize(request(app).get('/api/v1/admin/archives?outlet_id=' + outletId));
    check(listing.status === 200 && listing.body.data?.items.some((item: { id: string; downloadable: boolean }) => item.id === row.id && item.downloadable), 'HISTORICAL_LISTING_FAILED');
    const historical = await authorize(request(app).get('/api/v1/admin/archives/' + row.id + '/download'));
    const historicalBytes = Buffer.isBuffer(historical.body) ? historical.body : Buffer.from(historical.text ?? '', 'utf8');
    check(historical.status === 200 && historical.headers['content-type']?.startsWith('text/csv') && historical.headers['cache-control'] === 'no-store' && historicalBytes.equals(source.bytes), 'HISTORICAL_DOWNLOAD_FAILED');
    const anonymous = await request(app).get('/api/v1/admin/archives/' + row.id + '/download');
    check(anonymous.status === 401, 'ANONYMOUS_DOWNLOAD_ALLOWED');
    const audit = await f.migrator.query("SELECT action FROM attendance_private.audit_log WHERE action='ARCHIVE_DOWNLOADED' AND target_id=$1", [row.id]);
    check(audit.rowCount === 1, 'DOWNLOAD_AUDIT_MISSING');
    results.local_historical_download = { result: 'PASS', http_status: historical.status, authenticated: 'synthetic browser session with MFA, Origin, CSRF and cookie', sha256: sha256(historicalBytes), content_type: historical.headers['content-type'], content_disposition: historical.headers['content-disposition'], cache_control: historical.headers['cache-control'], anonymous_http_status: anonymous.status, audit_action: 'ARCHIVE_DOWNLOADED', environment: 'local Express backend with disposable DB and real Dropbox' };
    if (evidenceName === 'p10-dropbox-live-evidence.json') {
      stage = 'cross-outlet archive denial';
      const otherOutlet = await f.outlet(admin), otherAdmin = await f.outletAdmin(admin, otherOutlet);
      const denied = await request(app).get('/api/v1/admin/archives/' + row.id + '/download')
        .set('Authorization', 'Bearer ' + otherAdmin.session.access);
      check(denied.status === 404, 'CROSS_OUTLET_ARCHIVE_ACCESS_ALLOWED');
      results.cross_outlet_download = { result: 'PASS', http_status: denied.status };

      stage = 'correction-triggered dirty archive and real revision update';
      const correction = { projection_version: 0, reason: 'Synthetic P10 verified additional attendance', operations: [
        { kind: 'ADD', intent: 'IN', effective_at: date + 'T13:00:00.000Z' },
        { kind: 'ADD', intent: 'OUT', effective_at: date + 'T14:00:00.000Z' }
      ] };
      const base = '/api/v1/admin/employees/' + employee.id + '/corrections/';
      const preview = await authorize(request(app).post(base + 'preview').send(correction));
      check(preview.status === 200, 'LIVE_ARCHIVE_CORRECTION_PREVIEW_FAILED');
      const committed = await authorize(request(app).post(base + 'commit').send({ ...correction,
        preview_token: preview.body.data.preview_token, idempotency_key: randomUUID(), acknowledge_current_state_change: false }));
      check(committed.status === 200, 'LIVE_ARCHIVE_CORRECTION_COMMIT_FAILED');
      const dirty = (await f.migrator.query<ManifestRow>(manifestSelect + 'WHERE m.id=$1', [row.id])).rows[0]!;
      check(dirty.dirty && Number(dirty.required_source_version) > Number(row.required_source_version), 'CORRECTION_DID_NOT_DIRTY_ARCHIVE');
      const blocked = await authorize(request(app).get('/api/v1/admin/archives/' + row.id + '/download'));
      check(blocked.status === 409, 'DIRTY_ARCHIVE_DOWNLOAD_ALLOWED');
      const nextJob = await request(app).post('/api/v1/jobs/archive-attendance').set('Authorization', 'Job ' + config.jobToken)
        .send({ run_id: randomUUID(), max_dates: 1 });
      check(nextJob.status === 200 && nextJob.body.data?.verified_count === 1 && nextJob.body.data.failed_count === 0, 'DIRTY_ARCHIVE_REVERIFICATION_FAILED');
      const current = (await f.migrator.query<ManifestRow>(manifestSelect + 'WHERE m.id=$1', [row.id])).rows[0]!;
      check(manifestValid(current) && current.sha256 !== row.sha256 && current.dropbox_revision !== row.dropbox_revision, 'CORRECTED_ARCHIVE_REVISION_UNCHANGED');
      const updatedSource = serializeArchive(outlet, day, await loadArchiveRecords(f.migrator, outlet, day));
      const correctedRemote = await store.metadata(expectedPath);
      check(correctedRemote, 'CORRECTED_REMOTE_METADATA_MISSING');
      verifyFile(correctedRemote!, { path: expectedPath, id: current.dropbox_file_id!, rev: current.dropbox_revision!, size: updatedSource.bytes.length });
      const correctedBytes = await store.download(correctedRemote!);
      verifyDownload(correctedBytes, correctedRemote!, updatedSource.sha256);
      check(correctedBytes.bytes.equals(updatedSource.bytes), 'CORRECTED_ARCHIVE_BYTES_MISMATCH');
      const correctedDownload = await authorize(request(app).get('/api/v1/admin/archives/' + row.id + '/download'));
      const correctedDownloadBytes = Buffer.isBuffer(correctedDownload.body) ? correctedDownload.body : Buffer.from(correctedDownload.text ?? '', 'utf8');
      check(correctedDownload.status === 200 && correctedDownloadBytes.equals(updatedSource.bytes), 'CORRECTED_HISTORICAL_DOWNLOAD_FAILED');
      results.correction_reverification = { result: 'PASS', dirty_download_http_status: blocked.status,
        previous_revision: row.dropbox_revision, current_revision: current.dropbox_revision, current_size: Number(current.file_size),
        current_source_sha256: updatedSource.sha256, current_downloaded_sha256: sha256(correctedBytes.bytes),
        verified_source_version: current.verified_source_version, required_source_version: current.required_source_version };
    }
    check(sha256(await readFile(new URL('../../.env', import.meta.url))) === privateHash, 'PRIVATE_ENV_CHANGED');
    results.private_env_unchanged = true;
    results.overall = 'PASS';
    await writeFile(evidence, JSON.stringify(results, null, 2) + '\n');
    console.log('PASS real Dropbox synthetic CSV/root/parent folders/metadata/SHA-256/VERIFIED manifest/local backend history; hosted history BLOCKED. Evidence: docs/acceptance/' + evidenceName);
  } catch (error) {
    const code = error instanceof ArchiveError ? error.code : 'TARGETED_VERIFICATION_FAILED';
    results.overall = 'FAIL'; results.failure = { stage, code };
    await writeFile(evidence, JSON.stringify(results, null, 2) + '\n');
    // Provider/fixture errors can contain private inputs; emit only the safe category.
    // eslint-disable-next-line preserve-caught-error
    throw new Error('P09 live Dropbox verification failed at ' + stage + ': ' + code);
  } finally { await f?.close(); }
}, 120000);

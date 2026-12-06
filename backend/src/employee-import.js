import { availableParallelism } from 'node:os';
import { parse } from 'csv-parse/sync';
import { transaction } from './db.js';
import {
  checkRequestUnused, createEmployees, creationTarget, payloadDigest,
  recordOutcome, requestIdentifier, reserveRequest,
} from './employee-creation.js';
import { createWorkbook, workbookRows, xlsxType } from './employee-xlsx.js';
import {
  actorScope, conflict, fields, invalid, ManagementError, missing, selectedOutlet, uuid, validateFullName,
} from './management.js';
import { generateTemporaryPassword } from './passwords.js';

const maxBytes = 2 * 1024 * 1024;
const maxRows = 500;
const multipartLimit = maxBytes + 8192;
const importOperation = 'EMPLOYEE_IMPORT';
const header = 'Full Name';
const credentialHeaders = ['Employee ID', header, 'Username', 'Temporary Password'];
const workerCount = Number.parseInt(process.env.UV_THREADPOOL_SIZE, 10) || 4;
const hashWidth = Math.max(1, Math.min(3, workerCount - 1, availableParallelism() - 1));

async function uploadFields(req) {
  if (!req.is('multipart/form-data')) invalid('Use multipart/form-data for employee uploads.');
  if (Number(req.get('Content-Length')) > multipartLimit) invalid('Employee files must be at most 2 MB.');
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > multipartLimit) {
      req.resume();
      invalid('Employee files must be at most 2 MB.');
    }
    chunks.push(chunk);
  }

  let form;
  try {
    form = await new Response(Buffer.concat(chunks), {
      headers: { 'Content-Type': req.get('Content-Type') },
    }).formData();
  } catch {
    invalid('Invalid multipart upload.');
  }
  const values = {};
  for (const [key, value] of form) {
    if (!['file', 'outletId', 'shiftId'].includes(key) || Object.hasOwn(values, key)) {
      invalid('Upload one file and select one outlet and shift.');
    }
    if (key !== 'file' && typeof value !== 'string') invalid('Invalid upload fields.');
    values[key] = value;
  }
  if (!(values.file instanceof File)) invalid('An employee file is required.');
  if (values.file.size > maxBytes) invalid('Employee files must be at most 2 MB.');
  return values;
}

async function readNames(file) {
  const ext = file.name.toLowerCase().split('.').at(-1);
  if (!/\.(csv|xlsx)$/i.test(file.name)) invalid('Upload a CSV or XLSX file.');
  const bytes = Buffer.from(await file.arrayBuffer());
  let records;
  try {
    records = ext === 'xlsx'
      ? await workbookRows(bytes, maxRows + 1)
      : parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes), {
        relax_column_count: true,
        to: maxRows + 2,
        max_record_size: maxBytes,
      });
  } catch {
    invalid('Use a readable CSV or a single-sheet XLSX with at most 500 employee rows.');
  }
  if (records.length > maxRows + 1) invalid('Employee files may contain at most 500 employee rows.');
  if (records[0]?.length !== 1 || records[0][0] !== header) {
    invalid('The employee file must have exactly one column named Full Name.');
  }
  return records.slice(1).map((row, index) => {
    let fullName = null;
    let error = null;
    if (row.length > 1) {
      error = 'Only the Full Name column is allowed.';
    } else {
      try {
        fullName = validateFullName(row[0]);
      } catch (validationError) {
        if (!(validationError instanceof ManagementError)) throw validationError;
        error = validationError.message;
      }
    }
    return { rowNumber: index + 2, fullName, valid: !error, warning: null, error };
  });
}

const folded = (name) => name.normalize('NFC').toLowerCase();

async function previewWarnings(db, actor, rows, names, fingerprint) {
  if (!names.length) return;
  const { rows: existing } = await db.query(
    'SELECT DISTINCT full_name FROM markora.employees WHERE organization_id = $1'
    + ' AND ($2::uuid IS NULL OR outlet_id = $2)', [actor.organization_id, actor.outlet_id],
  );
  const existingNames = new Set(existing.map(({ full_name }) => folded(full_name)));
  const counts = new Map();
  for (const name of names) counts.set(folded(name), (counts.get(folded(name)) ?? 0) + 1);
  const { rows: [match] } = await db.query(
    'SELECT EXISTS(SELECT 1 FROM markora.bulk_previews WHERE organization_id = $1 AND actor_id = $2'
    + ' AND type = $3 AND expires_at > clock_timestamp() AND validated_payload->>\'fingerprint\' = $4)'
    + ' OR EXISTS(SELECT 1 FROM markora.request_receipts WHERE organization_id = $1 AND actor_id = $2'
    + ' AND operation = $3 AND outcome->>\'fingerprint\' = $4) AS repeated',
    [actor.organization_id, actor.id, importOperation, fingerprint],
  );
  for (const row of rows) {
    if (!row.valid) continue;
    const warnings = [];
    const key = folded(row.fullName);
    if (counts.get(key) > 1) warnings.push('This name appears more than once in the file.');
    if (existingNames.has(key)) warnings.push('An employee in your scope already has this name.');
    if (match.repeated) warnings.push('You previously previewed or imported this batch for the selected outlet and shift.');
    row.warning = warnings.length ? warnings.join(' ') : null;
  }
}

async function storedPreview(db, actor, id, lock = false) {
  const { rows: [preview] } = await db.query(
    'SELECT validated_payload, consumed_at, expires_at <= clock_timestamp() AS expired FROM markora.bulk_previews'
    + ' WHERE organization_id = $1 AND actor_id = $2 AND id = $3 AND type = $4'
    + ' AND ($5::uuid IS NULL OR validated_payload->>\'outletId\' = $5::uuid::text)'
    + (lock ? ' FOR UPDATE' : ''), [actor.organization_id, actor.id, id, importOperation, actor.outlet_id],
  );
  if (!preview) missing('Import preview');
  if (preview.consumed_at) conflict('This preview was already confirmed. Reset employee passwords if the credentials were lost.');
  if (preview.expired) conflict('This preview expired. Upload the file again.');
  if (!preview.validated_payload.names.length) invalid('The preview has no valid employee names.');
  return preview.validated_payload;
}

function download(res, filename, type, contents) {
  return res.set({
    'Content-Type': type,
    'Content-Disposition': 'attachment; filename="' + filename + '"',
    'Cache-Control': 'no-store',
  }).send(contents);
}

export function employeeImportRoutes(router, pool) {
  let confirmingPreview = null;
  router.get('/import-template', async (req, res) => {
    const format = req.query.format ?? 'xlsx';
    if (format === 'csv') return download(res, 'Employee_Import.csv', 'text/csv; charset=utf-8', header + '\r\n');
    if (format !== 'xlsx') invalid('format must be csv or xlsx.');
    return download(res, 'Employee_Import.xlsx', xlsxType, await createWorkbook([[header]]));
  });

  router.post('/import/preview', async (req, res) => {
    const upload = await uploadFields(req);
    const actor = req.auth.user;
    const outletId = selectedOutlet(req, upload.outletId, true);
    const shiftId = uuid(upload.shiftId, 'shiftId');
    await creationTarget(pool, actorScope(req), outletId, shiftId);
    const rows = await readNames(upload.file);
    const names = rows.filter((row) => row.valid).map((row) => row.fullName);
    const fingerprint = payloadDigest([outletId, shiftId, names.map(folded).sort()]);
    const previewId = await transaction(pool, async (db) => {
      await previewWarnings(db, actor, rows, names, fingerprint);
      await db.query(
        'DELETE FROM markora.bulk_previews WHERE organization_id = $1 AND actor_id = $2 AND type = $3'
        + ' AND expires_at <= clock_timestamp()', [actor.organization_id, actor.id, importOperation],
      );
      const { rows: [{ id }] } = await db.query(
        'INSERT INTO markora.bulk_previews (organization_id, actor_id, type, validated_payload, expires_at)'
        + " VALUES ($1, $2, $3, $4, clock_timestamp() + interval '15 minutes') RETURNING id",
        [actor.organization_id, actor.id, importOperation, { outletId, shiftId, names, fingerprint }],
      );
      return id;
    });
    return res.set('Cache-Control', 'no-store').json({
      data: { previewId, rows, validCount: names.length, invalidCount: rows.length - names.length },
    });
  });

  router.post('/import/confirm', async (req, res) => {
    const body = fields(req.body, ['previewId', 'requestId']);
    const id = uuid(body.previewId, 'previewId');
    const requestId = requestIdentifier(body.requestId);
    const actor = req.auth.user;
    const scope = actorScope(req);
    const preview = await storedPreview(pool, actor, id);
    await creationTarget(pool, scope, preview.outletId, preview.shiftId);
    await checkRequestUnused(pool, actor, importOperation, requestId, [id]);

    if (confirmingPreview === id) conflict('This preview is already being confirmed.');
    if (confirmingPreview) throw new ManagementError(429, 'RATE_LIMITED', 'An import is in progress. Try again shortly.');
    confirmingPreview = id;
    try {
      // Keep scrypt memory bounded across confirms and avoid holding database locks during hashing.
      const entries = [];
      for (let offset = 0; offset < preview.names.length; offset += hashWidth) {
        if (res.destroyed) return;
        const group = preview.names.slice(offset, offset + hashWidth);
        entries.push(...await Promise.all(group.map(async (fullName) => ({
          fullName, ...(await generateTemporaryPassword()),
        }))));
      }
      if (res.destroyed) return;

      const workbook = await transaction(pool, async (db) => {
        const { outletId, shiftId, fingerprint } = await storedPreview(db, actor, id, true);
        await reserveRequest(db, actor, importOperation, requestId, [id]);
        const target = await creationTarget(db, scope, outletId, shiftId);
        const created = await createEmployees(db, target, entries);
        const rows = created.map(({ employee, temporaryPassword }) => [
          employee.employeeCode, employee.fullName, employee.username, temporaryPassword,
        ]);
        const file = await createWorkbook([credentialHeaders, ...rows]);
        await db.query(
          'UPDATE markora.bulk_previews SET consumed_at = clock_timestamp(), validated_payload = validated_payload - \'names\''
          + ' WHERE id = $1 AND organization_id = $2 AND actor_id = $3', [id, actor.organization_id, actor.id],
        );
        await recordOutcome(db, actor, importOperation, requestId, { fingerprint, employeeCount: created.length });
        return file;
      });
      return download(res, 'Employee_Credentials.xlsx', xlsxType, workbook);
    } finally {
      confirmingPreview = null;
    }
  });
}

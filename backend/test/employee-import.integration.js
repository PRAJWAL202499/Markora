import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createWorkbook, workbookRows, xlsxType } from '../src/employee-xlsx.js';
import { managementFixture, webOrigin } from './management-fixture.js';
import { readCredentialRows } from './xlsx-test-fixture.js';

async function importFixture(t) {
  const fixture = await managementFixture(t);
  const { request, organization, session, outletFields } = fixture;
  const org = await organization();
  const foreign = await organization();

  async function target(owner, name) {
    const outlet = await request('/outlets', owner, 'POST', { ...outletFields, name });
    assert.equal(outlet.status, 201);
    const shift = await request('/shifts', owner, 'POST', {
      outletId: outlet.data.id, name: 'Morning', startTime: '08:00', endTime: '17:00',
    });
    assert.equal(shift.status, 201);
    return { outletId: outlet.data.id, shiftId: shift.data.id };
  }

  const selected = await target(org.owner, 'Main');
  const other = await target(org.owner, 'West');
  const remote = await target(foreign.owner, 'Foreign');
  const admin = await session(org.id, 'OUTLET_ADMIN', selected.outletId);
  const colleague = await session(org.id, 'OUTLET_ADMIN', selected.outletId);
  const employee = await session(org.id, 'EMPLOYEE', selected.outletId);

  function upload(token, contents, filename, inputs = selected) {
    const form = new FormData();
    form.set('file', new Blob([contents]), filename);
    for (const [key, value] of Object.entries(inputs)) form.set(key, value);
    return request('/employees/import/preview', token, 'POST', form);
  }

  function confirm(token, previewId, requestId = randomUUID()) {
    return request('/employees/import/confirm', token, 'POST', { previewId, requestId }, { Origin: webOrigin });
  }

  return { ...fixture, org, foreign, selected, other, remote, admin, colleague, employee, upload, confirm };
}

test('employee import templates and previews enforce names-only uploads, scope and limits', async (t) => {
  const { request, org, selected, other, remote, admin, employee, upload, confirm } = await importFixture(t);
  const csv = await request('/employees/import-template?format=csv', admin);
  assert.equal(csv.file.toString(), 'Full Name\r\n');
  assert.match(csv.headers.get('content-disposition'), /Employee_Import.csv/);
  const xlsx = await request('/employees/import-template?format=xlsx', admin);
  assert.equal(xlsx.headers.get('content-type'), xlsxType);
  assert.deepEqual(await workbookRows(xlsx.file, 501), [['Full Name']]);
  assert.equal((await request('/employees/import-template?format=xls', admin)).status, 400);
  assert.equal((await request('/employees/import-template', employee)).status, 403);

  const names = '\ufeffFull Name\r\n" García, Ana "\r\n\r\nNo,Extra\r\n123\r\nGarcía, Ana\r\n';
  const data = await upload(admin, names, 'employees.csv', { shiftId: selected.shiftId });
  assert.equal(data.status, 200);
  assert.equal(data.data.validCount, 1);
  assert.equal(data.data.invalidCount, 4);
  assert.deepEqual(data.data.rows.map(({ rowNumber, valid }) => [rowNumber, valid]),
    [[2, true], [3, false], [4, false], [5, false], [6, false]]);
  assert.equal(data.data.rows[0].fullName, 'García, Ana');

  const forbiddenHeaders = 'Full Name,Job Role\r\nAna,Manager\r\n';
  assert.equal((await upload(admin, forbiddenHeaders, 'employees.csv')).status, 400);
  const extraColumn = await createWorkbook([['Full Name', 'Username'], ['Alex', 'alex']]);
  assert.equal((await upload(admin, extraColumn, 'employees.xlsx')).status, 400);
  assert.equal((await upload(admin, 'malformed XLSX', 'employees.xlsx')).status, 400);
  assert.equal((await upload(admin, 'Full Name\r\n"Missing end quote\r\n', 'employees.csv')).status, 400);
  assert.equal((await upload(admin, 'Full Name\r\n' + 'Alex\r\n'.repeat(501), 'employees.csv')).status, 400);
  const boundary = await upload(admin, 'Full Name\r\n' + 'Alex\r\n'.repeat(500), 'employees.csv');
  assert.equal(boundary.data.validCount, 500);
  assert.equal((await upload(admin, Buffer.alloc(2 * 1024 * 1024 + 1), 'employees.csv')).status, 400);
  assert.equal((await upload(employee, names, 'employees.csv')).status, 403);
  assert.equal((await upload(admin, names, 'employees.csv', other)).status, 404);
  assert.equal((await upload(admin, names, 'employees.csv', { ...selected, shiftId: other.shiftId })).status, 404);
  assert.equal((await upload(org.owner, names, 'employees.csv', remote)).status, 404);
  assert.equal((await upload(org.owner, names, 'employees.csv', { shiftId: selected.shiftId })).status, 400);
  const invalid = await upload(admin, 'Full Name\r\n  \r\n', 'employees.csv');
  assert.equal((await confirm(admin, invalid.data.previewId)).status, 400);
});

test('bulk confirm is atomic and actor-bound and downloads credentials only once under concurrent retries', async (t) => {
  const { pool, request, org, foreign, selected, admin, colleague, upload, confirm } = await importFixture(t);
  const workbook = await createWorkbook([['Full Name'], ['Same Name'], [''], ['Same Name'], ['=HYPERLINK("https://example.test")']]);
  const preview = await upload(admin, workbook, 'names.xlsx');
  assert.equal(preview.status, 200);
  assert.equal(preview.data.validCount, 3);
  assert.equal(preview.data.invalidCount, 1);
  assert.match(preview.data.rows[0].warning, /more than once/);
  assert.equal((await confirm(colleague, preview.data.previewId)).status, 404);
  assert.equal((await confirm(foreign.owner, preview.data.previewId)).status, 404);
  assert.equal((await request('/employees', admin)).data.total, 0);

  const requestId = randomUUID();
  const attempts = await Promise.all([
    confirm(admin, preview.data.previewId, requestId), confirm(admin, preview.data.previewId, requestId),
  ]);
  assert.deepEqual(attempts.map((result) => result.status).sort(), [200, 409]);
  const exported = attempts.find((result) => result.status === 200);
  assert.equal(exported.headers.get('content-type'), xlsxType);
  assert.equal(exported.headers.get('cache-control'), 'no-store');
  assert.match(exported.headers.get('access-control-expose-headers'), /Content-Disposition/);
  assert.match(exported.headers.get('content-disposition'), /Employee_Credentials.xlsx/);
  const cells = await readCredentialRows(exported.file);
  assert.deepEqual(cells[0], ['Employee ID', 'Full Name', 'Username', 'Temporary Password']);
  assert.deepEqual(cells.slice(1).map((row) => row.slice(0, 3)), [
    ['EMP001', 'Same Name', 'samename'], ['EMP002', 'Same Name', 'samename2'],
    ['EMP003', '=HYPERLINK("https://example.test")', 'hyperlinkhttpsexampletest'],
  ]);
  const passwords = cells.slice(1).map((row) => row[3]);
  assert.equal(new Set(passwords).size, 3);
  assert.ok(passwords.every((password) => /^[A-Za-z0-9_-]{24}$/.test(password)));
  const bulkLogin = await request('/auth/login', null, 'POST', {
    organizationCode: org.code, username: 'samename2', password: passwords[1], client: 'mobile',
  });
  assert.equal(bulkLogin.status, 200);
  assert.equal(bulkLogin.data.mustChangePassword, true);
  assert.equal((await request('/employees?shiftId=' + selected.shiftId, admin)).data.total, 3);
  assert.equal((await confirm(admin, preview.data.previewId)).status, 409);

  const repeated = await upload(admin, workbook, 'renamed.xlsx');
  assert.match(repeated.data.rows[0].warning, /already has this name/);
  assert.match(repeated.data.rows[0].warning, /previously previewed or imported/);
  const reuse = await confirm(admin, repeated.data.previewId, requestId);
  assert.equal(reuse.error.code, 'REQUEST_ID_CONFLICT');
  await pool.query(
    "UPDATE markora.bulk_previews SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1",
    [repeated.data.previewId],
  );
  assert.match((await confirm(admin, repeated.data.previewId)).error.message, /expired/);
  const stored = await pool.query(
    'SELECT validated_payload, consumed_at FROM markora.bulk_previews WHERE id = $1', [preview.data.previewId],
  );
  assert.equal(stored.rows[0].validated_payload.names, undefined);
  assert.ok(stored.rows[0].consumed_at);
  const receipts = await pool.query('SELECT outcome FROM markora.request_receipts WHERE organization_id = $1', [org.id]);
  assert.deepEqual(Object.keys(receipts.rows[0].outcome).sort(), ['employeeCount', 'fingerprint']);
});

test('a database failure partway through import rolls back employees, request receipt, and preview consumption', async (t) => {
  const { pool, request, org, selected, admin, upload, confirm } = await importFixture(t);
  const existing = await request('/employees', admin, 'POST', {
    shiftId: selected.shiftId, fullName: 'Existing Employee', requestId: randomUUID(),
  });
  assert.equal(existing.status, 201);
  // Simulate a corrupt counter where the second generated code in the batch is already present.
  await pool.query("UPDATE markora.employees SET employee_code = 'EMP002' WHERE id = $1", [existing.data.employee.id]);
  await pool.query('UPDATE markora.organizations SET employee_code_counter = 0 WHERE id = $1', [org.id]);
  const preview = await upload(admin, 'Full Name\r\nFirst Employee\r\nSecond Employee\r\n', 'names.csv');
  const id = preview.data.previewId;
  const requestId = randomUUID();
  assert.equal((await confirm(admin, id, requestId)).status, 500);
  assert.equal((await request('/employees', admin)).data.total, 1);
  const states = await pool.query(
    'SELECT consumed_at, employee_code_counter FROM markora.bulk_previews p'
    + ' JOIN markora.organizations o ON o.id = p.organization_id WHERE p.id = $1', [id],
  );
  assert.deepEqual(states.rows, [{ consumed_at: null, employee_code_counter: 0 }]);
  await pool.query('UPDATE markora.organizations SET employee_code_counter = 2 WHERE id = $1', [org.id]);
  assert.equal((await confirm(admin, id, requestId)).status, 200);
  assert.equal((await request('/employees', admin)).data.total, 3);
});

test('a busy confirmation leaves the other preview retryable alongside manual employee creation', async (t) => {
  const { request, admin, selected, upload, confirm } = await importFixture(t);
  const names = 'Full Name\r\n' + 'Shared Name\r\n'.repeat(6);
  const first = await upload(admin, names, 'first.csv');
  const second = await upload(admin, names, 'second.csv');
  const previews = [first.data.previewId, second.data.previewId];
  const requestIds = [randomUUID(), randomUUID()];
  const results = await Promise.all(previews.map((id, index) => confirm(admin, id, requestIds[index])));
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 429]);
  const busy = results.findIndex(({ status }) => status === 429);
  assert.equal(results[busy].error.code, 'RATE_LIMITED');
  assert.equal((await request('/employees', admin)).data.total, 6);

  const [retry, manual] = await Promise.all([
    confirm(admin, previews[busy], requestIds[busy]),
    request('/employees', admin, 'POST', {
      shiftId: selected.shiftId, fullName: 'Shared Name', requestId: randomUUID(),
    }),
  ]);
  assert.equal(retry.status, 200);
  assert.equal(manual.status, 201);
  const { data } = await request('/employees', admin);
  assert.equal(data.total, 13);
  assert.equal(new Set(data.items.map(({ username }) => username)).size, 13);
  assert.equal(new Set(data.items.map(({ employeeCode }) => employeeCode)).size, 13);
});

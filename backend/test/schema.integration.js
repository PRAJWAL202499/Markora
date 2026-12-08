import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { transaction } from '../src/db.js';
import { migrate } from '../src/migrate.js';
import { testPool } from './test-database.js';

test('foundation migrations serialize and can be rerun', async (t) => {
  const pool = testPool();
  t.after(() => pool.end());
  await Promise.all([migrate(pool), migrate(pool)]);
  assert.deepEqual(await migrate(pool), []);
  const { rows } = await pool.query('SELECT filename FROM markora.schema_migrations ORDER BY filename');
  assert.ok(rows.some(({ filename }) => filename === '001_foundation.sql'));
});

test('failed onboarding writes roll back the tenant record', async (t) => {
  const pool = testPool();
  t.after(() => pool.end());
  await migrate(pool);
  let organizationId;
  await assert.rejects(transaction(pool, async (db) => {
    const { rows: [{ id }] } = await db.query(`INSERT INTO markora.organizations (name)
      VALUES ('Rollback test') RETURNING id`);
    organizationId = id;
    await db.query(`INSERT INTO markora.organization_settings (organization_id, late_allowance_minutes)
      VALUES ($1, -1)`, [id]);
  }), { code: '23514' });
  assert.ok(organizationId);
  const { rowCount } = await pool.query('SELECT id FROM markora.organizations WHERE id = $1', [organizationId]);
  assert.equal(rowCount, 0);
});

test('database protects tenant links, outlet links, usernames and schedule history', async (t) => {
  const pool = testPool();
  await migrate(pool);
  const db = await pool.connect();
  t.after(async () => {
    await db.query('ROLLBACK');
    db.release();
    await pool.end();
  });
  await db.query('BEGIN');

  const [tenantA, tenantB, outletA, outletA2, outletB, employeeUser, employee, morning, overnight] =
    Array.from({ length: 9 }, () => randomUUID());
  const { rows: [{ code: firstCode }] } = await db.query(`INSERT INTO markora.organizations (id, name)
    VALUES ($1, 'A'), ($2, 'B') RETURNING code`, [tenantA, tenantB]);
  await db.query(`INSERT INTO markora.outlets (id, organization_id, name)
    VALUES ($1, $4, 'A1'), ($2, $4, 'A2'), ($3, $5, 'B1')`, [outletA, outletA2, outletB, tenantA, tenantB]);

  const insertUser = `INSERT INTO markora.users (id, organization_id, outlet_id, username, password_hash, role)
    VALUES ($1, $2, $3, $4, 'unused-fixture-hash', $5)`;
  await db.query(insertUser, [employeeUser, tenantA, outletA, 'alex', 'EMPLOYEE']);
  await db.query(insertUser, [randomUUID(), tenantB, outletB, 'alex', 'EMPLOYEE']);

  async function reject(query, params, code) {
    await db.query('SAVEPOINT invalid_write');
    await assert.rejects(db.query(query, params), { code });
    await db.query('ROLLBACK TO SAVEPOINT invalid_write');
    await db.query('RELEASE SAVEPOINT invalid_write');
  }

  assert.match(firstCode, /^[0-9]{6}$/);
  const insertOrganization = "INSERT INTO markora.organizations (code, name) VALUES ($1, 'Other')";
  await reject(insertOrganization, [firstCode], '23505');
  for (const invalidCode of ['abcdef', '1234567', '12-34']) {
    await reject(insertOrganization, [invalidCode], '23514');
  }
  await reject('UPDATE markora.organizations SET code = $2 WHERE id = $1', [tenantA, 'abc'], '23514');

  await reject(insertUser, [randomUUID(), tenantA, outletA, 'alex', 'EMPLOYEE'], '23505');
  await reject(insertUser, [randomUUID(), tenantA, outletA, 'Alex', 'EMPLOYEE'], '23514');
  await reject(insertUser, [randomUUID(), tenantA, outletB, 'foreign', 'OUTLET_ADMIN'], '23503');
  await reject(insertUser, [randomUUID(), tenantA, null, 'nooutlet', 'OUTLET_ADMIN'], '23514');
  await reject(insertUser, [randomUUID(), tenantA, outletA, 'with-outlet', 'SUPER_ADMIN'], '23514');
  await reject(`INSERT INTO markora.organization_settings (organization_id, late_allowance_minutes)
    VALUES ($1, -1)`, [tenantA], '23514');
  await reject(`INSERT INTO markora.sessions (organization_id, user_id, token_hash, expires_at)
    VALUES ($1, $2, 'unused-fixture-digest', now())`, [tenantB, employeeUser], '23503');

  const insertEmployee = `INSERT INTO markora.employees (id, user_id, organization_id, outlet_id, employee_code, full_name)
    VALUES ($1, $2, $3, $4, 'EMP001', 'Alex')`;
  await reject(insertEmployee, [employee, employeeUser, tenantA, outletA2], '23503');
  await db.query(insertEmployee, [employee, employeeUser, tenantA, outletA]);
  await db.query(`INSERT INTO markora.shifts (id, organization_id, outlet_id, name)
    VALUES ($1, $3, $4, 'Morning'), ($2, $3, $5, 'Overnight')`, [morning, overnight, tenantA, outletA, outletA2]);

  const insertAssignment = `INSERT INTO markora.shift_assignments
    (organization_id, outlet_id, employee_id, shift_id, effective_from) VALUES ($1, $2, $3, $4, '2026-12-01')`;
  await reject(insertAssignment, [tenantA, outletA, employee, overnight], '23503');
  await db.query(insertAssignment, [tenantA, outletA, employee, morning]);
  const insertVersion = `INSERT INTO markora.shift_versions
    (organization_id, shift_id, effective_from, effective_to, start_time, end_time)
    VALUES ($1, $2, $3, $4, '22:00', '06:00')`;
  await db.query(insertVersion, [tenantA, overnight, '2026-12-01', '2026-12-06']);
  await db.query(insertVersion, [tenantA, overnight, '2026-12-06', null]);
  await reject(insertVersion, [tenantA, overnight, '2026-12-07', null], '23P01');

  await db.query('CREATE ROLE markora_schema_test_reader');
  const { rows: [access] } = await db.query(`SELECT
    has_schema_privilege('markora_schema_test_reader', 'markora', 'USAGE') AS schema_usage,
    has_table_privilege('markora_schema_test_reader', 'markora.users', 'SELECT') AS user_read`);
  assert.deepEqual(access, { schema_usage: false, user_read: false });
});

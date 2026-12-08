import { pathToFileURL } from 'node:url';
import { createConfiguredPool, transaction } from './db.js';
import { hashPassword, validNewPassword } from './passwords.js';

const tenants = [
  { code: '999998', legacyCode: 'demo-north', name: 'Demo North', outlets: [
    { name: 'Central', shift: 'Morning', start: '08:00', end: '17:00', admin: 'admin', employee: 'employee' },
    { name: 'Station', shift: 'Overnight', start: '22:00', end: '06:00', admin: 'nightadmin', employee: 'nightemployee' },
  ] },
  { code: '999999', legacyCode: 'demo-south', name: 'Demo South', outlets: [
    { name: 'Market', shift: 'Morning', start: '08:00', end: '17:00', admin: 'admin', employee: 'employee' },
  ] },
];

const startDate = '2026-12-01';

async function createUser(db, password, { organizationId, outletId = null, username, role }) {
  const { rows: [{ id }] } = await db.query(`INSERT INTO markora.users
    (organization_id, outlet_id, username, password_hash, role, must_change_password)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
  [organizationId, outletId, username, await hashPassword(password), role, role === 'EMPLOYEE']);
  return id;
}

export function seedDevelopment(pool, password) {
  if (!validNewPassword(password)) throw new Error('Set SEED_PASSWORD to a local password of 15–128 characters.');

  return transaction(pool, async (db) => {
    const created = [];
    for (const tenant of tenants) {
      const { rows: [org] } = await db.query(`INSERT INTO markora.organizations (code, name, employee_code_counter)
        SELECT $1, $2, $3 WHERE NOT EXISTS (SELECT 1 FROM markora.organizations WHERE code = $4)
        ON CONFLICT (code) DO NOTHING RETURNING id`,
      [tenant.code, tenant.name, tenant.outlets.length, tenant.legacyCode]);
      if (!org) continue;

      await db.query(`INSERT INTO markora.organization_settings (organization_id, late_allowance_minutes)
        VALUES ($1, 15)`, [org.id]);
      await createUser(db, password, { organizationId: org.id, username: 'owner', role: 'SUPER_ADMIN' });

      for (const [index, outlet] of tenant.outlets.entries()) {
        const { rows: [{ id: outletId }] } = await db.query(`INSERT INTO markora.outlets (organization_id, name)
          VALUES ($1, $2) RETURNING id`, [org.id, outlet.name]);
        await createUser(db, password, { organizationId: org.id, outletId, username: outlet.admin, role: 'OUTLET_ADMIN' });
        const userId = await createUser(db, password, {
          organizationId: org.id, outletId, username: outlet.employee, role: 'EMPLOYEE',
        });
        const code = `EMP${String(index + 1).padStart(3, '0')}`;
        const { rows: [{ id: employeeId }] } = await db.query(`INSERT INTO markora.employees
          (organization_id, outlet_id, user_id, employee_code, full_name)
          VALUES ($1, $2, $3, $4, $5) RETURNING id`, [org.id, outletId, userId, code, `Demo Employee ${index + 1}`]);
        const { rows: [{ id: shiftId }] } = await db.query(`INSERT INTO markora.shifts (organization_id, outlet_id, name)
          VALUES ($1, $2, $3) RETURNING id`, [org.id, outletId, outlet.shift]);
        await db.query(`INSERT INTO markora.shift_versions (organization_id, shift_id, effective_from, start_time, end_time)
          VALUES ($1, $2, $3, $4, $5)`, [org.id, shiftId, startDate, outlet.start, outlet.end]);
        await db.query(`INSERT INTO markora.employee_active_periods (organization_id, employee_id, active_from)
          VALUES ($1, $2, $3)`, [org.id, employeeId, startDate]);
        await db.query(`INSERT INTO markora.shift_assignments (organization_id, outlet_id, employee_id, shift_id, effective_from)
          VALUES ($1, $2, $3, $4, $5)`, [org.id, outletId, employeeId, shiftId, startDate]);
      }
      created.push(tenant.code);
    }
    return created;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let pool;
  try {
    const url = URL.canParse(process.env.DATABASE_URL) ? new URL(process.env.DATABASE_URL) : null;
    if (process.env.NODE_ENV === 'production' || !url || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
        || !/^\/markora_(dev|test)(_[a-z0-9_]+)?$/.test(url.pathname)) {
      throw new Error('Seed data requires a local markora_dev or markora_test database.');
    }
    if (!validNewPassword(process.env.SEED_PASSWORD)) {
      throw new Error('Set SEED_PASSWORD to a local password of 15–128 characters.');
    }
    pool = createConfiguredPool();
    const created = await seedDevelopment(pool, process.env.SEED_PASSWORD);
    console.log(created.length ? `Seeded ${created.join(', ')}.` : 'Development fixtures already exist.');
  } catch (error) {
    console.error(pool ? 'Could not seed the database. Check the connection and apply migrations first.' : error.message);
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}

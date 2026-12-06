import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { managementFixture, webOrigin } from './management-fixture.js';

export const deviceKey = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
export { webOrigin };

export async function a3Fixture(t, appOptions) {
  const fixture = await managementFixture(t, appOptions);
  const { pool, request } = fixture;

  async function organization() {
    const org = await fixture.organization();
    await pool.query('INSERT INTO markora.organization_settings (organization_id, late_allowance_minutes) VALUES ($1, 120)',
      [org.id]);
    return org;
  }

  async function outlet(org, options = {}) {
    const result = await request('/outlets', org.owner, 'POST', {
      ...fixture.outletFields, workingDays: [1, 2, 3, 4, 5, 6, 7], ...options,
    });
    assert.equal(result.status, 201);
    await pool.query("UPDATE markora.outlet_schedules SET effective_from = '2026-01-01' WHERE outlet_id = $1",
      [result.data.id]);
    return result.data;
  }

  async function employee(org, target) {
    const username = randomUUID();
    const token = await fixture.session(org.id, 'EMPLOYEE', target.id, username);
    const { rows: [{ id }] } = await pool.query(`
      INSERT INTO markora.employees (user_id, organization_id, outlet_id, employee_code, full_name)
      SELECT id, organization_id, outlet_id, username, 'A3 fixture'
      FROM markora.users WHERE organization_id = $1 AND username = $2 RETURNING id
    `, [org.id, username]);
    await pool.query(`
      INSERT INTO markora.employee_active_periods (organization_id, employee_id, active_from)
      VALUES ($1, $2, '2026-01-01')
    `, [org.id, id]);
    return { id, token };
  }

  function enroll(employee, key = deviceKey()) {
    return request('/devices/enroll', employee.token, 'POST', {
      publicKey: key.publicKey.export({ type: 'spki', format: 'pem' }), deviceLabel: 'Android',
    });
  }

  return { ...fixture, organization, outlet, employee, enroll };
}

import { ManagementError, missing } from './management.js';

export function requireMobile(req, _res, next) {
  if (req.auth.transport !== 'mobile') {
    throw new ManagementError(403, 'FORBIDDEN', 'Use your mobile session to continue.');
  }
  next();
}

// Match the employee management lock order so punches, enrollment and account changes serialize.
export async function lockEmployeeSession(db, { user, digest }) {
  const { rows: [employee] } = await db.query(`
    SELECT e.full_name, e.employee_code, o.name AS outlet_name, e.id, e.organization_id, e.outlet_id, o.timezone, u.active, u.must_change_password
    FROM markora.employees e
    JOIN markora.users u ON (u.organization_id, u.id, u.outlet_id) = (e.organization_id, e.user_id, e.outlet_id)
    JOIN markora.outlets o ON (o.organization_id, o.id) = (e.organization_id, e.outlet_id)
    WHERE e.organization_id = $1 AND e.outlet_id = $2 AND e.user_id = $3 AND u.role = 'EMPLOYEE'
    FOR UPDATE OF e, u
  `, [user.organization_id, user.outlet_id, user.id]);
  if (!employee) missing('Employee');
  if (!employee.active) throw new ManagementError(403, 'ACCOUNT_DISABLED', 'This account is disabled.');
  if (employee.must_change_password) {
    throw new ManagementError(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your password to continue.');
  }
  const session = await db.query(`
    SELECT 1 FROM markora.sessions
    WHERE organization_id = $1 AND user_id = $2 AND token_hash = $3
      AND revoked_at IS NULL AND expires_at > clock_timestamp()
    FOR SHARE
  `, [user.organization_id, user.id, digest]);
  if (!session.rowCount) throw new ManagementError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  return employee;
}

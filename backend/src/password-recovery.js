import { transaction } from './db.js';
import { hashPassword } from './passwords.js';
import { randomToken, tokenHash } from './session.js';

export function preparePasswordReset(pool, organizationCode, email) {
  return transaction(pool, async (db) => {
    const { rows } = await db.query(`
      SELECT u.organization_id, u.id, u.email FROM markora.users u
      JOIN markora.organizations o ON o.id = u.organization_id
      WHERE o.code = $1 AND lower(u.email) = $2 AND u.active AND u.role = 'SUPER_ADMIN'
        AND u.email_verified_at IS NOT NULL
      ORDER BY u.id LIMIT 2 FOR UPDATE OF u
    `, [organizationCode, email]);
    if (rows.length !== 1) return null;
    const [user] = rows;
    const owner = [user.organization_id, user.id];
    const { rowCount } = await db.query(`
      SELECT 1 FROM markora.auth_tokens WHERE organization_id = $1 AND user_id = $2 AND purpose = 'RESET'
        AND used_at IS NULL AND expires_at > clock_timestamp() + interval '14 minutes'
      LIMIT 1
    `, owner);
    if (rowCount) return null;

    const token = randomToken();
    const digest = tokenHash(token);
    await db.query(`INSERT INTO markora.auth_tokens (organization_id, user_id, purpose, token_hash, expires_at)
      VALUES ($1, $2, 'RESET', $3, clock_timestamp() + interval '15 minutes')`, [...owner, digest]);
    return { email: user.email, token, digest };
  });
}

export async function sendPasswordReset(pool, sendRecovery, pending) {
  if (await sendRecovery(pending.email, pending.token)) return;
  await pool.query(`UPDATE markora.auth_tokens SET used_at = clock_timestamp()
    WHERE token_hash = $1 AND used_at IS NULL`, [pending.digest]);
  console.warn('Brevo password recovery delivery was unavailable.');
}

export async function resetPassword(pool, token, newPassword) {
  const digest = tokenHash(token);
  const { rows: [user] } = await pool.query(`
    SELECT organization_id, user_id FROM markora.auth_tokens
    WHERE token_hash = $1 AND purpose = 'RESET' AND used_at IS NULL AND expires_at > clock_timestamp()
  `, [digest]);
  if (!user) return false;

  const passwordHash = await hashPassword(newPassword);
  return transaction(pool, async (db) => {
    const owner = [user.organization_id, user.user_id];
    const eligible = await db.query(`SELECT id FROM markora.users WHERE organization_id = $1 AND id = $2
      AND active AND role = 'SUPER_ADMIN' AND email_verified_at IS NOT NULL FOR UPDATE`, owner);
    if (!eligible.rowCount) return false;
    const consumed = await db.query(`UPDATE markora.auth_tokens SET used_at = clock_timestamp()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > clock_timestamp()`, [digest]);
    if (!consumed.rowCount) return false;
    await db.query(`UPDATE markora.users SET password_hash = $3, must_change_password = false
      WHERE organization_id = $1 AND id = $2`, [...owner, passwordHash]);
    await db.query(`UPDATE markora.auth_tokens SET used_at = clock_timestamp() WHERE organization_id = $1
      AND user_id = $2 AND purpose = 'RESET' AND used_at IS NULL`, owner);
    return true;
  });
}

import { transaction } from './db.js';
import { randomToken, tokenHash } from './session.js';

function brevoSender(env, webOrigin, fetchEmail, linkVariable, subject, message) {
  const { BREVO_API_KEY: key, BREVO_SENDER_EMAIL: sender, [linkVariable]: link } = env;
  if (!key && !sender && env.NODE_ENV !== 'production') return async () => false;
  if (!key || !sender || !URL.canParse(link)) {
    throw new Error('Configure BREVO_API_KEY, BREVO_SENDER_EMAIL and ' + linkVariable + ' together.');
  }
  const target = new URL(link);
  if (target.origin !== webOrigin || target.username || target.password) {
    throw new Error(linkVariable + ' must use WEB_ORIGIN.');
  }

  return async (email, token) => {
    const verificationLink = new URL(target);
    verificationLink.hash = new URLSearchParams({ token }).toString();
    try {
      const response = await fetchEmail('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender: { name: 'Markora', email: sender },
          to: [{ email }],
          subject,
          textContent: message + '\n' + verificationLink,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      await response.body?.cancel();
      return response.ok;
    } catch {
      return false;
    }
  };
}

export function verificationSender(env, webOrigin, fetchEmail = fetch) {
  return brevoSender(env, webOrigin, fetchEmail, 'EMAIL_VERIFICATION_URL', 'Verify your Markora recovery email',
    'Verify your recovery email within 24 hours using this link:');
}

export function recoverySender(env, webOrigin, fetchEmail = fetch) {
  return brevoSender(env, webOrigin, fetchEmail, 'PASSWORD_RESET_URL', 'Reset your Markora password',
    'Reset your password within 15 minutes using this link. If you did not request it, ignore this email:');
}

export async function createVerificationToken(db, organizationId, userId) {
  const token = randomToken();
  await db.query(`INSERT INTO markora.auth_tokens (organization_id, user_id, purpose, token_hash, expires_at)
    VALUES ($1, $2, 'VERIFY_EMAIL', $3, now() + interval '24 hours')`, [organizationId, userId, tokenHash(token)]);
  return token;
}

export function verifyEmail(pool, token) {
  return transaction(pool, async (db) => {
    const digest = tokenHash(token);
    const { rows: [owner] } = await db.query(`SELECT organization_id, user_id FROM markora.auth_tokens
      WHERE token_hash = $1 AND purpose = 'VERIFY_EMAIL' AND used_at IS NULL AND expires_at > now()`, [digest]);
    if (!owner) return false;

    const params = [owner.organization_id, owner.user_id];
    const { rowCount } = await db.query(`SELECT id FROM markora.users
      WHERE organization_id = $1 AND id = $2 AND active AND role = 'SUPER_ADMIN'
        AND email IS NOT NULL AND email_verified_at IS NULL FOR UPDATE`, params);
    if (!rowCount) return false;

    const result = await db.query(`UPDATE markora.auth_tokens SET used_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > clock_timestamp()`, [digest]);
    if (!result.rowCount) return false;
    await db.query(`UPDATE markora.users SET email_verified_at = now() WHERE organization_id = $1 AND id = $2`, params);
    await db.query(`UPDATE markora.auth_tokens SET used_at = now()
      WHERE organization_id = $1 AND user_id = $2 AND purpose = 'VERIFY_EMAIL' AND used_at IS NULL`, params);
    return true;
  });
}

export function prepareResend(pool, actor) {
  return transaction(pool, async (db) => {
    const { rows: [user] } = await db.query(`SELECT email FROM markora.users
      WHERE organization_id = $1 AND id = $2 AND active AND role = 'SUPER_ADMIN'
        AND email IS NOT NULL AND email_verified_at IS NULL FOR UPDATE`, [actor.organization_id, actor.id]);
    if (!user) return null;

    const token = await createVerificationToken(db, actor.organization_id, actor.id);
    return { email: user.email, token };
  });
}

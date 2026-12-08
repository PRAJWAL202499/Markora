import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { transaction } from './db.js';
import { apiError } from './http.js';
import { preparePasswordReset, resetPassword, sendPasswordReset } from './password-recovery.js';
import { hashPassword, matchesPassword, validNewPassword, validPasswordInput } from './passwords.js';
import { authorize, cookieOptions, publicUser, randomToken, requireSession, sessionCookie, tokenHash } from './session.js';
import { createVerificationToken, prepareResend, verifyEmail } from './verification.js';

const sessionHours = 12;
const normalize = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const usernamePattern = /^[a-z0-9._-]{1,64}$/;
// Legacy codes remain valid for sign-in and recovery.
const loginCodePattern = /^[a-z0-9-]{1,64}$/;
const codeMessage = 'Enter a 1–6 digit organization code or your existing organization code.';
const emailPattern = /^[^\s@\u0000-\u001f\u007f]+@[^\s@\u0000-\u001f\u007f]+\.[^\s@\u0000-\u001f\u007f]+$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

const invalid = (res, fields) => apiError(res, 400, 'INVALID_INPUT', 'Check the highlighted fields.', fields);
const invalidCredentials = (res) => apiError(res, 401, 'INVALID_CREDENTIALS', 'Credentials are incorrect.');

function limit(windowMs, count, options = {}) {
  return rateLimit({
    windowMs, limit: count, standardHeaders: 'draft-8', legacyHeaders: false, ...options,
    handler: (_req, res) => apiError(res, 429, 'RATE_LIMITED', 'Try again later.'),
  });
}

async function findLoginUser(db, code, username, lock = false) {
  const { rows: [user] } = await db.query(`
    SELECT u.id, u.organization_id, u.outlet_id, u.username, u.role, u.active,
      u.password_hash, u.must_change_password, o.code AS organization_code
    FROM markora.users u JOIN markora.organizations o ON o.id = u.organization_id
    WHERE o.code = $1 AND u.username = $2 AND u.deleted_at IS NULL
    ${lock ? 'FOR UPDATE OF u' : ''}
  `, [code, username]);
  return user;
}

async function registerOrganization(db, name) {
  for (;;) {
    const { rows: [organization] } = await db.query(`
      INSERT INTO markora.organizations (name) VALUES ($1)
      ON CONFLICT (code) DO NOTHING RETURNING id, code
    `, [name]);
    if (organization) return organization;
  }
}

export function authRouter({ pool, webOrigin, sendVerification, sendRecovery }) {
  const router = Router();
  const signedIn = requireSession(pool, webOrigin);
  const allowPasswordChange = authorize({ allowPasswordChange: true });
  const quarterHour = 15 * 60 * 1000;
  const hour = 60 * 60 * 1000;
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/register', limit(hour, 5), async (req, res) => {
    const { organizationName, username, password, email, lateAllowanceMinutes } = req.body ?? {};
    const name = typeof organizationName === 'string' ? organizationName.trim() : '';
    const account = normalize(username);
    const recoveryEmail = typeof email === 'string' ? email.trim() : '';
    const fields = {};
    if (!name || name.length > 120 || /[\p{Cc}]/u.test(name)) fields.organizationName = 'Enter a name up to 120 characters.';
    if (!usernamePattern.test(account)) fields.username = 'Use 1–64 letters, numbers, dots, underscores or hyphens.';
    if (!validNewPassword(password)) fields.password = 'Use 15–128 characters.';
    if (recoveryEmail.length > 254 || !emailPattern.test(recoveryEmail)) fields.email = 'Enter a valid email address.';
    if (!Number.isInteger(lateAllowanceMinutes) || lateAllowanceMinutes < 0 || lateAllowanceMinutes > 2147483647) {
      fields.lateAllowanceMinutes = 'Enter a nonnegative whole number.';
    }
    if (Object.keys(fields).length) return invalid(res, fields);

    const passwordHash = await hashPassword(password);
    const registration = await transaction(pool, async (db) => {
      const org = await registerOrganization(db, name);
      await db.query(`INSERT INTO markora.organization_settings (organization_id, late_allowance_minutes)
        VALUES ($1, $2)`, [org.id, lateAllowanceMinutes]);
      const { rows: [user] } = await db.query(`INSERT INTO markora.users
        (organization_id, username, password_hash, email, role)
        VALUES ($1, $2, $3, $4, 'SUPER_ADMIN') RETURNING id`, [org.id, account, passwordHash, recoveryEmail]);
      return { organizationCode: org.code, userId: user.id, token: await createVerificationToken(db, org.id, user.id) };
    }).catch((error) => {
      if (error.code === '2200H') return null;
      throw error;
    });
    if (!registration) return apiError(res, 503, 'SERVICE_UNAVAILABLE', 'Organization codes are unavailable.');

    const { organizationCode, userId, token } = registration;
    if (!(await sendVerification(recoveryEmail, token))) {
      console.warn('Registration verification email was unavailable. The registered admin can request a resend.');
    }
    return res.status(201).json({ data: { organizationCode, userId } });
  });

  router.post('/login', limit(quarterHour, 15, { skipSuccessfulRequests: true }), async (req, res) => {
    const { organizationCode, username, password, client } = req.body ?? {};
    const code = normalize(organizationCode);
    const account = normalize(username);
    const fields = {};
    if (!loginCodePattern.test(code)) fields.organizationCode = codeMessage;
    if (!usernamePattern.test(account)) fields.username = 'Enter a username.';
    if (!validPasswordInput(password)) fields.password = 'Enter your password.';
    if (!['web', 'mobile'].includes(client)) fields.client = 'Choose web or mobile.';
    if (Object.keys(fields).length) return invalid(res, fields);
    if (client === 'web' && req.get('Origin') !== webOrigin) {
      return apiError(res, 403, 'FORBIDDEN', 'A trusted web origin is required.');
    }

    const found = await findLoginUser(pool, code, account);
    if (!(await matchesPassword(password, found?.password_hash)) || !found) return invalidCredentials(res);

    const accessToken = `${client === 'web' ? 'w' : 'm'}_${randomToken()}`;
    const session = await transaction(pool, async (db) => {
      const user = await findLoginUser(db, code, account, true);
      if (!user || user.id !== found.id || user.password_hash !== found.password_hash) return null;
      if (!user.active) return { user };
      const { rows: [{ expires_at: expiresAt }] } = await db.query(`INSERT INTO markora.sessions
        (organization_id, user_id, token_hash, expires_at)
        VALUES ($1, $2, $3, now() + $4 * interval '1 hour') RETURNING expires_at`,
      [user.organization_id, user.id, tokenHash(accessToken), sessionHours]);
      return { user, expiresAt };
    });
    if (!session) return invalidCredentials(res);
    if (!session.user.active) return apiError(res, 403, 'ACCOUNT_DISABLED', 'This account is disabled.');

    const data = { user: publicUser(session.user), mustChangePassword: session.user.must_change_password };
    if (client === 'web') {
      res.cookie(sessionCookie, accessToken, { ...cookieOptions, maxAge: sessionHours * hour });
    } else {
      Object.assign(data, { accessToken, expiresAt: session.expiresAt });
    }
    return res.json({ data });
  });

  router.get('/me', signedIn, authorize(), (req, res) => res.json({ data: publicUser(req.auth.user) }));

  router.post('/logout', signedIn, allowPasswordChange, async (req, res) => {
    const { user, digest, transport } = req.auth;
    await pool.query(`UPDATE markora.sessions SET revoked_at = now()
      WHERE organization_id = $1 AND user_id = $2 AND token_hash = $3`, [user.organization_id, user.id, digest]);
    if (transport === 'web') res.clearCookie(sessionCookie, cookieOptions);
    return res.json({ data: { ok: true } });
  });

  router.post('/change-password', signedIn, allowPasswordChange, limit(quarterHour, 12), async (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    const { user, digest, transport } = req.auth;
    const minimum = user.role === 'EMPLOYEE' ? 10 : 15;
    const fields = {};
    if (!validPasswordInput(currentPassword)) fields.currentPassword = 'Enter your current password.';
    if (!validNewPassword(newPassword, minimum)) fields.newPassword = `Use ${minimum}–128 characters.`;
    else if (currentPassword === newPassword) fields.newPassword = 'Choose a different password.';
    if (Object.keys(fields).length) return invalid(res, fields);

    const owner = [user.organization_id, user.id];
    const { rows: [current] } = await pool.query(`SELECT password_hash FROM markora.users
      WHERE organization_id = $1 AND id = $2 AND active`, owner);
    if (!(await matchesPassword(currentPassword, current?.password_hash))) return invalidCredentials(res);

    const passwordHash = await hashPassword(newPassword);
    const { rowCount } = await pool.query(`UPDATE markora.users
      SET password_hash = $3, must_change_password = false
      WHERE organization_id = $1 AND id = $2 AND active AND password_hash = $4
        AND EXISTS (SELECT 1 FROM markora.sessions WHERE token_hash = $5 AND organization_id = $1
          AND user_id = $2 AND revoked_at IS NULL AND expires_at > now())`,
    [...owner, passwordHash, current.password_hash, digest]);
    if (!rowCount) return apiError(res, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
    if (transport === 'web') res.clearCookie(sessionCookie, cookieOptions);
    return res.json({ data: { ok: true } });
  });

  router.post('/forgot-password', limit(quarterHour, 8), async (req, res) => {
    const organizationCode = normalize(req.body?.organizationCode);
    const email = normalize(req.body?.email);
    const fields = {};
    if (!loginCodePattern.test(organizationCode)) fields.organizationCode = codeMessage;
    if (email.length > 254 || !emailPattern.test(email)) fields.email = 'Enter a valid email address.';
    if (Object.keys(fields).length) return invalid(res, fields);

    // Keep vendor response time and status out of the public response.
    const pending = sendRecovery && await preparePasswordReset(pool, organizationCode, email);
    if (pending) {
      void sendPasswordReset(pool, sendRecovery, pending).catch(() => {
        console.warn('Password recovery email handling failed.');
      });
    }
    return res.json({ data: { ok: true } });
  });

  router.post('/reset-password', limit(quarterHour, 15), async (req, res) => {
    const { token, newPassword } = req.body ?? {};
    const fields = {};
    if (typeof token !== 'string' || !tokenPattern.test(token)) fields.token = 'This reset link is invalid or expired.';
    if (!validNewPassword(newPassword)) fields.newPassword = 'Use 15–128 characters.';
    if (Object.keys(fields).length) return invalid(res, fields);
    if (!(await resetPassword(pool, token, newPassword))) {
      return invalid(res, { token: 'This reset link is invalid or expired.' });
    }
    res.clearCookie(sessionCookie, cookieOptions);
    return res.json({ data: { ok: true } });
  });

  router.post('/verify-email', limit(quarterHour, 15), async (req, res) => {
    const { token } = req.body ?? {};
    if (typeof token !== 'string' || !tokenPattern.test(token) || !(await verifyEmail(pool, token))) {
      return invalid(res, { token: 'This verification link is invalid or expired.' });
    }
    return res.json({ data: { ok: true } });
  });

  router.post('/resend-verification', signedIn, authorize({ roles: ['SUPER_ADMIN'] }), limit(hour, 4, {
    keyGenerator: (req) => req.auth.user.id,
  }), async (req, res) => {
    const pending = await prepareResend(pool, req.auth.user);
    if (pending && !(await sendVerification(pending.email, pending.token))) {
      return apiError(res, 503, 'SERVICE_UNAVAILABLE', 'Verification email is temporarily unavailable.');
    }
    return res.json({ data: { ok: true } });
  });

  return router;
}

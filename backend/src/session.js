import { createHash, randomBytes } from 'node:crypto';
import { apiError } from './http.js';

export const sessionCookie = '__Host-markora_session';
export const cookieOptions = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };
export const randomToken = () => randomBytes(32).toString('base64url');
export const tokenHash = (token) => createHash('sha256').update(token).digest('hex');

export function publicUser(row) {
  return {
    id: row.id,
    organizationCode: row.organization_code,
    role: row.role,
    outletId: row.outlet_id,
    username: row.username,
    mustChangePassword: row.must_change_password,
  };
}

export function requireSession(pool, webOrigin) {
  return async (req, res, next) => {
    const cookie = req.get('Cookie')?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(`${sessionCookie}=`))?.slice(sessionCookie.length + 1);
    const authorization = req.get('Authorization');
    if (cookie !== undefined && authorization !== undefined) {
      return apiError(res, 401, 'UNAUTHENTICATED', 'Use one session credential.');
    }
    const token = cookie !== undefined
      ? /^w_[A-Za-z0-9_-]{43}$/.exec(cookie)?.[0]
      : /^Bearer (m_[A-Za-z0-9_-]{43})$/i.exec(authorization ?? '')?.[1];
    if (!token) return apiError(res, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
    if (cookie && req.method !== 'GET' && req.method !== 'HEAD' && req.get('Origin') !== webOrigin) {
      return apiError(res, 403, 'FORBIDDEN', 'A trusted web origin is required.');
    }

    const digest = tokenHash(token);
    const { rows: [user] } = await pool.query(`
      SELECT u.id, u.organization_id, u.outlet_id, u.username, u.role, u.active,
        u.must_change_password, o.code AS organization_code
      FROM markora.sessions s
      JOIN markora.users u ON u.id = s.user_id AND u.organization_id = s.organization_id
      JOIN markora.organizations o ON o.id = u.organization_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.deleted_at IS NULL
    `, [digest]);
    if (!user) return apiError(res, 401, 'UNAUTHENTICATED', 'Sign in to continue.');
    if (!user.active) return apiError(res, 403, 'ACCOUNT_DISABLED', 'This account is disabled.');

    req.auth = { user, digest, transport: cookie ? 'web' : 'mobile' };
    next();
  };
}

export function authorize({ roles = [], allowPasswordChange = false } = {}) {
  return (req, res, next) => {
    if (req.auth.user.must_change_password && !allowPasswordChange) {
      return apiError(res, 403, 'PASSWORD_CHANGE_REQUIRED', 'Change your password to continue.');
    }
    if (roles.length && !roles.includes(req.auth.user.role)) {
      return apiError(res, 403, 'FORBIDDEN', 'Your role cannot perform this action.');
    }
    next();
  };
}

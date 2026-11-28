import { randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Login, Refresh, TokenResult, MfaVerification } from '@markora/contracts';
import type { AppConfig } from '../../config/env.js';
import { Database } from '../../db/database.js';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';
import { ACCESS_SECONDS, base32, equalHash, hashPassword, hashToken, randomToken, Security, verifyPassword, verifyTotp } from '../../security/crypto.js';
import {
  administrationLock, authRequired, getMembership, getMfa, getUser, loadPrincipal, loginFailure,
  requireAdmin, revokeFamily, revokeSessions, userView,
  type Principal, type SessionRow, type UserRow
} from './identity.js';
import { replaceRecoveryCodes, verifySecondFactor } from './mfa.js';

type RefreshRow = { id: string; session_id: string; token_hash: string; used_at: Date | null; revoked_at: Date | null; expires_at: Date };
type Result<T> = { value: T } | { error: HttpError };
export type SessionResult = { data: TokenResult; refresh: string; expiresAt: Date };
const unwrap = <T>(result: Result<T>): T => { if ('error' in result) throw result.error; return result.value; };
let dummyHash: Promise<string> | undefined;

export class AuthService {
  readonly security: Security;
  constructor(readonly database: Database, readonly config: AppConfig) {
    if (!config.auth) throw new Error('Authentication is not configured');
    this.security = new Security(config.auth);
  }

  async rateLimit(ip: string, identity: string, operation: string, limits = { ip: 60, identity: 10 }): Promise<void> {
    const bucket = Math.floor(Date.now() / 60000);
    const permitted = await this.database.transaction(async client => {
      let allowed = true;
      for (const [kind, value, limit] of [['ip', ip, limits.ip], ['identity', identity, limits.identity]] as const) {
        const result = await client.query<{ attempts: number }>(
          'INSERT INTO attendance_private.auth_rate_limits (key_hash,bucket,attempts) VALUES ($1,$2,1) ' +
          'ON CONFLICT (key_hash) DO UPDATE SET bucket=EXCLUDED.bucket, ' +
          'attempts=CASE WHEN auth_rate_limits.bucket=EXCLUDED.bucket THEN auth_rate_limits.attempts+1 ELSE 1 END RETURNING attempts',
          [this.security.keyedHash('rate:' + operation + ':' + kind, value), bucket]
        );
        if (result.rows[0]!.attempts > limit) allowed = false;
      }
      await client.query(
        'DELETE FROM attendance_private.auth_rate_limits WHERE key_hash IN ' +
        '(SELECT key_hash FROM attendance_private.auth_rate_limits WHERE bucket<$1 ORDER BY bucket LIMIT 100)', [bucket - 1440]
      );
      return allowed;
    });
    if (!permitted) throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Wait a minute and try again.', true);
  }

  validateOrigin(origin: string | undefined): void {
    if (!origin || !this.config.allowedWebOrigins.includes(origin)) {
      throw new HttpError(403, 'ORIGIN_FORBIDDEN', 'This origin is not allowed.');
    }
  }
  validateCsrf(session: SessionRow, token: string | undefined): void {
    if (!session.csrf_hash || !token || !equalHash(session.csrf_hash, hashToken(token))) {
      throw new HttpError(403, 'CSRF_INVALID', 'Refresh this page and try again.');
    }
  }

  async authorize(token: string): Promise<Principal> {
    const claims = await this.security.verifyAccess(token);
    return this.database.withClient(async client => {
      const principal = await loadPrincipal(client, claims.sessionId);
      if (principal.user.id !== claims.userId || principal.session.channel !== claims.channel) throw authRequired();
      return principal;
    });
  }
  async withPrincipal<T>(principal: Principal, operation: (client: PoolClient, current: Principal) => Promise<T>, administration = false): Promise<T> {
    return this.database.transaction(async client => {
      if (administration) await administrationLock(client);
      const current = await loadPrincipal(client, principal.session.id, true);
      return operation(client, current);
    });
  }
  async read<T>(principal: Principal, operation: (client: PoolClient, current: Principal) => Promise<T>): Promise<T> {
    return this.database.withClient(async client => operation(client, await loadPrincipal(client, principal.session.id)));
  }

  private async result(client: PoolClient, principal: Principal, refresh: string): Promise<SessionResult> {
    const data = {
      access_token: await this.security.issueAccess(principal.user.id, principal.session.id, principal.session.channel),
      expires_in: ACCESS_SECONDS as 900, scope: principal.session.scope, user: await userView(client, principal.user)
    };
    return { data: principal.session.channel === 'BROWSER'
      ? { ...data, csrf_token: this.security.csrf(principal.session.id) } : { ...data, refresh_token: refresh },
    refresh, expiresAt: principal.session.expires_at };
  }

  async login(input: Login, requestId: string): Promise<SessionResult> {
    dummyHash ??= hashPassword(randomToken());
    const fallbackHash = await dummyHash;
    return unwrap(await this.database.transaction<Result<SessionResult>>(async client => {
      const user = (await client.query<UserRow>(
        'SELECT * FROM attendance_private.users WHERE login=$1 FOR UPDATE', [input.login.trim().toLowerCase()]
      )).rows[0];
      const correct = await verifyPassword(user?.password_hash ?? fallbackHash, input.password);
      const membership = user ? await getMembership(client, user.id) : null;
      const mfa = user ? await getMfa(client, user.id) : null;
      const channelAllowed = user && (input.channel === 'BROWSER' ? user.role !== 'EMPLOYEE' : user.role === 'EMPLOYEE');
      const valid = user && correct && user.active && channelAllowed &&
        (!user.locked_until || user.locked_until.getTime() <= Date.now()) &&
        (user.role === 'SUPER_ADMIN' || (membership?.enabled && membership.outlet_active));
      let factorValid = !!valid;
      if (valid && input.channel === 'BROWSER' && mfa?.confirmed_at) {
        factorValid = await verifySecondFactor(client, this.security, user.id, input, requestId);
      }
      let deviceStatus: string | null = null;
      if (valid && input.channel === 'NATIVE' && input.device_id) {
        deviceStatus = (await client.query<{ status: string }>(
          'SELECT status FROM attendance_private.employee_devices WHERE id=$1 AND user_id=$2', [input.device_id, user.id]
        )).rows[0]?.status ?? null;
        if (!deviceStatus || ['REVOKED', 'REJECTED'].includes(deviceStatus)) factorValid = false;
      }
      if (!valid || !factorValid) {
        if (user) {
          await client.query(
            'UPDATE attendance_private.users SET failed_logins=CASE WHEN locked_until<=now() THEN 1 ELSE failed_logins+1 END, ' +
            'locked_until=CASE WHEN locked_until>now() THEN locked_until WHEN locked_until<=now() THEN NULL ' +
            'WHEN failed_logins>=4 THEN now()+INTERVAL \'15 minutes\' ELSE NULL END WHERE id=$1',
            [user.id]
          );
        }
        await audit(client, { actorType: 'SYSTEM', action: 'LOGIN_FAILED', targetId: user?.id ?? null, requestId });
        return { error: loginFailure() };
      }
      await client.query('UPDATE attendance_private.users SET failed_logins=0, locked_until=NULL WHERE id=$1', [user.id]);
      const id = randomUUID(), refresh = randomToken();
      const full = input.channel === 'BROWSER' ? !!mfa?.confirmed_at : deviceStatus === 'ACTIVE';
      const expiresAt = new Date(Date.now() + (input.channel === 'BROWSER' ? 7 : 30) * 24 * 60 * 60 * 1000);
      await client.query(
        'INSERT INTO attendance_private.auth_sessions (id,family_id,user_id,membership_id,channel,device_id,scope,auth_version,csrf_hash,mfa_verified_at,expires_at) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [id, randomUUID(), user.id, membership?.id ?? null, input.channel,
          input.channel === 'NATIVE' ? input.device_id ?? null : null, full ? 'FULL' : 'BOOTSTRAP',
          user.auth_version, input.channel === 'BROWSER' ? hashToken(this.security.csrf(id)) : null,
          input.channel === 'BROWSER' && full ? new Date() : null, expiresAt]
      );
      await client.query(
        'INSERT INTO attendance_private.refresh_tokens (id,token_hash,session_id,expires_at) VALUES ($1,$2,$3,$4)',
        [randomUUID(), hashToken(refresh), id, expiresAt]
      );
      await audit(client, { actorType: 'USER', actorId: user.id, action: 'LOGIN_SUCCEEDED', targetId: id,
        metadata: { channel: input.channel, scope: full ? 'FULL' : 'BOOTSTRAP' }, requestId });
      return { value: await this.result(client, await loadPrincipal(client, id), refresh) };
    }));
  }

  private async refreshIdentity(client: PoolClient, refresh: string, channel: Refresh['channel'], csrf?: string): Promise<{ token: RefreshRow; principal: Principal } | null> {
    const row = (await client.query<RefreshRow>('SELECT * FROM attendance_private.refresh_tokens WHERE token_hash=$1', [hashToken(refresh)])).rows[0];
    if (!row) return null;
    let principal: Principal;
    try { principal = await loadPrincipal(client, row.session_id, true); }
    catch (error) {
      if (error instanceof HttpError) {
        // The family remains durably revoked even when access checks fail.
        await revokeFamily(client, row.session_id, 'account_or_session_unavailable');
        return null;
      }
      throw error;
    }
    if (principal.session.channel !== channel) return null;
    if (channel === 'BROWSER') this.validateCsrf(principal.session, csrf);
    const token = (await client.query<RefreshRow>('SELECT * FROM attendance_private.refresh_tokens WHERE id=$1 FOR UPDATE', [row.id])).rows[0]!;
    return { token, principal };
  }

  async refresh(input: Refresh, credential: string, csrf: string | undefined, requestId: string): Promise<SessionResult> {
    return unwrap(await this.database.transaction<Result<SessionResult>>(async client => {
      const identity = await this.refreshIdentity(client, credential, input.channel, csrf);
      if (!identity) return { error: authRequired() };
      const { token, principal } = identity;
      if (token.used_at) {
        await revokeFamily(client, principal.session.id, 'refresh_reuse');
        await audit(client, { actorType: 'SYSTEM', action: 'REFRESH_REUSE_DETECTED', targetId: principal.session.family_id, requestId });
        return { error: authRequired() };
      }
      if (token.revoked_at || token.expires_at.getTime() <= Date.now()) {
        await revokeFamily(client, principal.session.id, 'refresh_expired_or_revoked');
        return { error: authRequired() };
      }
      const next = randomToken();
      await client.query('UPDATE attendance_private.refresh_tokens SET used_at=now() WHERE id=$1', [token.id]);
      await client.query(
        'INSERT INTO attendance_private.refresh_tokens (id,token_hash,session_id,parent_token_id,expires_at) VALUES ($1,$2,$3,$4,$5)',
        [randomUUID(), hashToken(next), principal.session.id, token.id, principal.session.expires_at]
      );
      if (input.channel === 'NATIVE' && principal.deviceStatus === 'ACTIVE' && principal.session.scope === 'BOOTSTRAP') {
        await client.query("UPDATE attendance_private.auth_sessions SET scope='FULL' WHERE id=$1", [principal.session.id]);
        principal.session.scope = 'FULL';
      }
      return { value: await this.result(client, principal, next) };
    }));
  }
  async csrf(credential: string): Promise<{ csrf_token: string }> {
    return unwrap(await this.database.transaction<Result<{ csrf_token: string }>>(async client => {
      const row = (await client.query<RefreshRow>('SELECT * FROM attendance_private.refresh_tokens WHERE token_hash=$1', [hashToken(credential)])).rows[0];
      if (!row) return { error: authRequired() };
      let principal: Principal;
      try { principal = await loadPrincipal(client, row.session_id, true); }
      catch (error) { if (error instanceof HttpError) return { error: authRequired() }; throw error; }
      const current = (await client.query<RefreshRow>('SELECT * FROM attendance_private.refresh_tokens WHERE id=$1 FOR UPDATE', [row.id])).rows[0]!;
      if (principal.session.channel !== 'BROWSER' || current.used_at || current.revoked_at || current.expires_at.getTime() <= Date.now()) {
        return { error: authRequired() };
      }
      return { value: { csrf_token: this.security.csrf(principal.session.id) } };
    }));
  }
  async logout(input: Refresh, credential: string, csrf: string | undefined, requestId: string): Promise<void> {
    unwrap(await this.database.transaction<Result<null>>(async client => {
      const identity = await this.refreshIdentity(client, credential, input.channel, csrf);
      if (!identity) return { error: authRequired() };
      await revokeFamily(client, identity.principal.session.id, 'logout');
      await audit(client, { actorType: 'USER', actorId: identity.principal.user.id, action: 'LOGOUT', targetId: identity.principal.session.id, requestId });
      return { value: null };
    }));
  }

  async setPassword(input: { token: string; password: string }, resetOnly: boolean, requestId: string): Promise<{ status: string }> {
    const passwordHash = await hashPassword(input.password);
    return unwrap(await this.database.transaction<Result<{ status: string }>>(async client => {
      const token = (await client.query<{ id: string; user_id: string; purpose: 'ACTIVATION' | 'RESET'; consumed_at: Date | null; revoked_at: Date | null; expires_at: Date }>(
        'SELECT * FROM attendance_private.password_tokens WHERE token_hash=$1', [hashToken(input.token)]
      )).rows[0];
      if (!token) return { error: new HttpError(401, 'ACTIVATION_INVALID', 'This link is invalid or expired. Request a new link.') };
      const user = await getUser(client, token.user_id, true);
      const current = (await client.query<typeof token>('SELECT * FROM attendance_private.password_tokens WHERE id=$1 FOR UPDATE', [token.id])).rows[0]!;
      if (!user?.active || current.consumed_at || current.revoked_at || current.expires_at.getTime() <= Date.now() ||
          (resetOnly && current.purpose !== 'RESET')) {
        return { error: new HttpError(401, 'ACTIVATION_INVALID', 'This link is invalid or expired. Request a new link.') };
      }
      await client.query(
        'UPDATE attendance_private.users SET password_hash=$2, auth_version=auth_version+1, failed_logins=0, locked_until=NULL WHERE id=$1',
        [user.id, passwordHash]
      );
      await client.query('UPDATE attendance_private.password_tokens SET consumed_at=now() WHERE id=$1', [current.id]);
      await client.query(
        'UPDATE attendance_private.password_tokens SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND consumed_at IS NULL AND revoked_at IS NULL', [user.id, current.id]
      );
      await revokeSessions(client, user.id, 'password_changed');
      await audit(client, { actorType: 'USER', actorId: user.id, action: current.purpose === 'RESET' ? 'PASSWORD_RESET' : 'ACCOUNT_ACTIVATED', targetId: user.id, requestId });
      return { value: { status: 'PASSWORD_SET' } };
    }));
  }

  async setupMfa(principal: Principal, requestId: string) {
    return this.withPrincipal(principal, async (client, current) => {
      if (current.user.role === 'EMPLOYEE' || current.session.channel !== 'BROWSER') throw new HttpError(403, 'PERMISSION_DENIED', 'Admin MFA requires a browser admin session.');
      if (current.mfa?.confirmed_at) throw new HttpError(409, 'MFA_ALREADY_ENABLED', 'Multi-factor verification is already enabled.');
      const seed = base32(randomBytes(20));
      const expires = new Date(Date.now() + 10 * 60 * 1000);
      await client.query(
        'INSERT INTO attendance_private.admin_mfa (user_id,secret_encrypted,recovery_generation,setup_expires_at) VALUES ($1,$2,$3,$4) ' +
        'ON CONFLICT (user_id) DO UPDATE SET secret_encrypted=EXCLUDED.secret_encrypted, recovery_generation=EXCLUDED.recovery_generation, ' +
        'setup_expires_at=EXCLUDED.setup_expires_at, last_used_step=-1',
        [current.user.id, this.security.seal(seed, 'mfa:' + current.user.id), randomUUID(), expires]
      );
      const codes = await replaceRecoveryCodes(client, current.user.id);
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'MFA_ENROLLMENT_STARTED', targetId: current.user.id, requestId });
      const uri = new URL('otpauth://totp/' + encodeURIComponent('Markora:' + current.user.login));
      uri.search = new URLSearchParams({ secret: seed, issuer: 'Markora', algorithm: 'SHA1', digits: '6', period: '30' }).toString();
      return { provisioning_uri: uri.toString(), recovery_codes: codes, expires_at: expires.toISOString() };
    });
  }
  async confirmMfa(principal: Principal, code: string, requestId: string) {
    return this.withPrincipal(principal, async (client, current) => {
      if (current.user.role === 'EMPLOYEE' || current.session.channel !== 'BROWSER') throw new HttpError(403, 'PERMISSION_DENIED', 'Admin MFA requires a browser admin session.');
      if (!current.mfa || current.mfa.confirmed_at || current.mfa.setup_expires_at.getTime() <= Date.now()) {
        throw new HttpError(401, 'MFA_INVALID', 'Start enrollment again and enter a current verification code.');
      }
      const step = verifyTotp(this.security.unseal(current.mfa.secret_encrypted, 'mfa:' + current.user.id), code, Number(current.mfa.last_used_step));
      if (step === null) throw new HttpError(401, 'MFA_INVALID', 'The verification code is invalid or already used.');
      await client.query('UPDATE attendance_private.admin_mfa SET confirmed_at=now(), last_used_step=$2 WHERE user_id=$1', [current.user.id, step]);
      const user = (await client.query<UserRow>('UPDATE attendance_private.users SET auth_version=auth_version+1 WHERE id=$1 RETURNING *', [current.user.id])).rows[0]!;
      await revokeSessions(client, user.id, 'mfa_confirmed', undefined, current.session.id);
      await client.query("UPDATE attendance_private.auth_sessions SET scope='FULL', mfa_verified_at=now(), auth_version=$2 WHERE id=$1", [current.session.id, user.auth_version]);
      await audit(client, { actorType: 'USER', actorId: user.id, action: 'MFA_ENROLLED', targetId: user.id, requestId });
      return { status: 'MFA_ENABLED' };
    });
  }
  async changeMfa(principal: Principal, input: MfaVerification, action: 'regenerate' | 'revoke' | 'remove', requestId: string) {
    const result = await this.withPrincipal<Result<{ status: string } | { recovery_codes: string[] }>>(principal, async (client, current) => {
      requireAdmin(current);
      if (!current.user.password_hash || !await verifyPassword(current.user.password_hash, input.password) ||
          !await verifySecondFactor(client, this.security, current.user.id, input, requestId)) {
        return { error: loginFailure() };
      }
      if (action === 'remove' && current.user.role === 'SUPER_ADMIN') {
        const count = (await client.query<{ count: string }>(
          "SELECT count(*) FROM attendance_private.users u JOIN attendance_private.admin_mfa m ON m.user_id=u.id " +
          "WHERE u.role='SUPER_ADMIN' AND u.active AND m.confirmed_at IS NOT NULL"
        )).rows[0]!;
        if (Number(count.count) <= 1) throw new HttpError(409, 'LAST_SUPER_ADMIN', 'The last verified super administrator requires operator recovery.');
      }
      const codes = action === 'regenerate' ? await replaceRecoveryCodes(client, current.user.id) : null;
      if (action !== 'regenerate') await client.query('UPDATE attendance_private.mfa_recovery_codes SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1', [current.user.id]);
      if (action === 'remove') {
        await client.query('DELETE FROM attendance_private.admin_mfa WHERE user_id=$1', [current.user.id]);
        await client.query('UPDATE attendance_private.users SET auth_version=auth_version+1 WHERE id=$1', [current.user.id]);
        await revokeSessions(client, current.user.id, 'mfa_removed');
      }
      await audit(client, { actorType: 'USER', actorId: current.user.id,
        action: action === 'remove' ? 'MFA_REMOVED' : action === 'regenerate' ? 'MFA_RECOVERY_CODES_REGENERATED' : 'MFA_RECOVERY_CODES_REVOKED',
        targetId: current.user.id, reason: input.reason, requestId });
      return { value: codes ? { recovery_codes: codes } : { status: action === 'remove' ? 'MFA_REMOVED' : 'RECOVERY_CODES_REVOKED' } };
    }, true);
    return unwrap(result);
  }
}

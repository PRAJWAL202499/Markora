import type { PoolClient } from 'pg';
import type { DisplayHeartbeat, OutletSummary } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { audit } from '../../security/audit.js';
import { hashToken, randomToken } from '../../security/crypto.js';
import { AuthService } from '../auth/service.js';
import { generateQr, serverNow } from '../attendance/qr.js';

type Scope = 'QR' | 'HEARTBEAT';
type DisplayIdentity = { id: string; outlet_id: string; status: string; revoked_at: Date | null; config_version: string };
const invalidPair = () => new HttpError(401, 'PAIRING_INVALID', 'This pairing token is invalid or revoked. Ask your administrator for a new token.');
export class DisplayService {
  constructor(readonly auth: AuthService) {}
  pair(token: string, requestId: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalidPair();
    return this.auth.database.transaction(async client => {
      const hash = hashToken(token);
      const identity = (await client.query<{ display_id: string; outlet_id: string }>('SELECT display_id,outlet_id FROM attendance_private.pairing_tokens WHERE token_hash=$1', [hash])).rows[0];
      if (!identity) throw invalidPair();
      const outlet = await this.outlet(client, identity.outlet_id);
      const display = (await client.query<DisplayIdentity>('SELECT * FROM attendance_private.displays WHERE id=$1 FOR UPDATE', [identity.display_id])).rows[0];
      if (!display || display.outlet_id !== identity.outlet_id) throw invalidPair();
      const pairing = (await client.query<{ expires_at: Date; consumed_at: Date | null; revoked_at: Date | null }>(
        'SELECT expires_at,consumed_at,revoked_at FROM attendance_private.pairing_tokens WHERE token_hash=$1 FOR UPDATE', [hash])).rows[0]!;
      const now = await serverNow(client);
      if (pairing.revoked_at || display.status === 'REVOKED' || display.revoked_at) throw invalidPair();
      if (pairing.consumed_at) throw new HttpError(409, 'PAIRING_USED', 'This pairing token has already been used. Ask for a new token.');
      if (pairing.expires_at.getTime() <= now.getTime()) throw new HttpError(410, 'PAIRING_EXPIRED', 'This pairing token expired after ten minutes. Ask for a new token.');
      if (display.status !== 'UNPAIRED') throw invalidPair();
      const consumed = await client.query('UPDATE attendance_private.pairing_tokens SET consumed_at=$2 WHERE token_hash=$1 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>$2 RETURNING token_hash', [hash, now]);
      if (!consumed.rowCount) throw invalidPair();
      const credential = randomToken();
      await client.query('INSERT INTO attendance_private.display_credentials (credential_hash,display_id,outlet_id,issued_at) VALUES ($1,$2,$3,$4)', [hashToken(credential), display.id, display.outlet_id, now]);
      await client.query("UPDATE attendance_private.displays SET status='ACTIVE',last_seen=$2,config_version=config_version+1 WHERE id=$1", [display.id, now]);
      await audit(client, { actorType: 'SYSTEM', action: 'DISPLAY_PAIRED', targetId: display.id, outletId: display.outlet_id, requestId });
      return { display_id: display.id, display_token: credential, outlet };
    });
  }
  qr(credential: string) {
    return this.run(credential, 'QR', async (client, display, outlet, now) => {
      const result = await generateQr(client, this.auth.security, display.outlet_id, now);
      await client.query('UPDATE attendance_private.displays SET last_seen=$2,last_qr_interval=$3 WHERE id=$1', [display.id, now, Number(result.qr_token.split('.')[3])]);
      return { ...result, outlet };
    });
  }
  heartbeat(credential: string, input: DisplayHeartbeat, requestId: string) {
    return this.run(credential, 'HEARTBEAT', async (client, display, _outlet, now) => {
      await client.query('UPDATE attendance_private.displays SET last_seen=$2,last_heartbeat=$2,app_version=$3,last_qr_interval=COALESCE($4,last_qr_interval) WHERE id=$1',
        [display.id, now, input.app_version, input.last_qr_interval ?? null]);
      await audit(client, { actorType: 'SYSTEM', action: 'DISPLAY_HEARTBEAT', targetId: display.id, outletId: display.outlet_id,
        metadata: { app_version: input.app_version, last_qr_interval: input.last_qr_interval ?? null }, requestId });
      return { server_time: now.toISOString(), config_version: Number(display.config_version) };
    });
  }
  async recordRateLimit(credential: string, operation: Scope, requestId: string): Promise<void> {
    // At most one abnormal-use audit per display/minute; no credential/IP plaintext.
    await this.auth.database.transaction(async client => {
      const row = (await client.query<{ id: string; outlet_id: string }>(
        'UPDATE attendance_private.displays d SET last_rate_limit_at=clock_timestamp() FROM attendance_private.display_credentials c ' +
        "WHERE c.credential_hash=$1 AND c.display_id=d.id AND c.outlet_id=d.outlet_id AND c.revoked_at IS NULL AND d.status='ACTIVE' AND d.revoked_at IS NULL " +
        "AND (d.last_rate_limit_at IS NULL OR d.last_rate_limit_at<clock_timestamp()-INTERVAL '1 minute') RETURNING d.id,d.outlet_id", [hashToken(credential)])).rows[0];
      if (row) await audit(client, { actorType: 'SYSTEM', action: 'DISPLAY_RATE_LIMITED', targetId: row.id, outletId: row.outlet_id, metadata: { operation }, requestId });
    });
  }
  private run<T>(credential: string, scope: Scope, operation: (client: PoolClient, display: DisplayIdentity, outlet: OutletSummary, now: Date) => Promise<T>) {
    return this.auth.database.transaction(async client => {
      const identity = (await client.query<{ display_id: string; outlet_id: string; revoked_at: Date | null; scopes: string[] }>(
        'SELECT display_id,outlet_id,revoked_at,scopes FROM attendance_private.display_credentials WHERE credential_hash=$1', [hashToken(credential)])).rows[0];
      if (!identity || identity.revoked_at) throw new HttpError(401, 'DISPLAY_REVOKED', 'Display access is invalid or revoked. Pair this display again.');
      const outlet = await this.outlet(client, identity.outlet_id);
      const display = (await client.query<DisplayIdentity>('SELECT * FROM attendance_private.displays WHERE id=$1 FOR UPDATE', [identity.display_id])).rows[0];
      // Recheck credentials after the display lock, serializing with re-pair/revoke.
      const credentialRow = (await client.query<{ revoked_at: Date | null; scopes: string[] }>(
        'SELECT revoked_at,scopes FROM attendance_private.display_credentials WHERE credential_hash=$1 AND display_id=$2 AND outlet_id=$3',
        [hashToken(credential), identity.display_id, identity.outlet_id])).rows[0];
      if (!display || display.outlet_id !== identity.outlet_id || display.status !== 'ACTIVE' || display.revoked_at || !credentialRow || credentialRow.revoked_at) {
        throw new HttpError(401, 'DISPLAY_REVOKED', 'Display access is invalid or revoked. Pair this display again.');
      }
      if (!credentialRow.scopes.includes(scope)) throw new HttpError(403, 'DISPLAY_SCOPE_FORBIDDEN', 'This credential does not permit that display operation.');
      return operation(client, display, outlet, await serverNow(client));
    });
  }
  private async outlet(client: PoolClient, id: string): Promise<OutletSummary> {
    const outlet = (await client.query<OutletSummary & { active: boolean }>('SELECT id,code,name,timezone,active FROM attendance_private.outlets WHERE id=$1 FOR SHARE', [id])).rows[0];
    if (!outlet?.active) throw new HttpError(403, 'OUTLET_DISABLED', 'This outlet is inactive. Contact your administrator.');
    return { id: outlet.id, code: outlet.code, name: outlet.name, timezone: outlet.timezone };
  }
}

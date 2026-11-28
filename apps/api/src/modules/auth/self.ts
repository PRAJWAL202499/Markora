import type { PageQuery, Session } from '@markora/contracts';
import { HttpError } from '../../http/errors.js';
import { Pagination } from '../../http/pagination.js';
import { audit } from '../../security/audit.js';
import { AuthService } from './service.js';
import { revokeFamily, userView, type Principal, type SessionRow } from './identity.js';

export class SelfService {
  private readonly pagination: Pagination;
  constructor(readonly auth: AuthService) { this.pagination = new Pagination(auth.security); }
  account(principal: Principal) {
    return this.auth.read(principal, (client, current) => userView(client, current.user));
  }
  memberships(principal: Principal, query: PageQuery) {
    return this.auth.read(principal, async (client, current) => {
      const context = 'memberships:' + current.user.id;
      const cursor = this.pagination.read(query.cursor, context);
      const rows = (await client.query<{ id: string; user_id: string; outlet_id: string; enabled: boolean; valid_from: Date; valid_until: Date | null }>(
        'SELECT * FROM attendance_private.outlet_memberships WHERE user_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3',
        [current.user.id, cursor?.id ?? null, query.limit + 1]
      )).rows.map(row => ({ id: row.id, user_id: row.user_id, outlet_id: row.outlet_id, enabled: row.enabled,
        valid_from: row.valid_from.toISOString(), valid_until: row.valid_until?.toISOString() ?? null }));
      return this.pagination.page(rows, query.limit, context);
    });
  }
  sessions(principal: Principal, query: PageQuery) {
    return this.auth.read(principal, async (client, current) => {
      const context = 'sessions:' + current.user.id;
      const cursor = this.pagination.read(query.cursor, context);
      const rows: Session[] = (await client.query<SessionRow>(
        'SELECT * FROM attendance_private.auth_sessions WHERE user_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3',
        [current.user.id, cursor?.id ?? null, query.limit + 1]
      )).rows.map(row => ({ id: row.id, channel: row.channel, device_id: row.device_id, scope: row.scope,
        created_at: row.created_at.toISOString(), expires_at: row.expires_at.toISOString(),
        revoked_at: row.revoked_at?.toISOString() ?? null, current: row.id === current.session.id }));
      return this.pagination.page(rows, query.limit, context);
    });
  }
  revoke(principal: Principal, id: string, reason: string, requestId: string) {
    return this.auth.withPrincipal(principal, async (client, current) => {
      const row = (await client.query<SessionRow>(
        'SELECT * FROM attendance_private.auth_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE', [id, current.user.id]
      )).rows[0];
      if (!row) throw new HttpError(404, 'RESOURCE_NOT_FOUND', 'The requested resource was not found.');
      await revokeFamily(client, id, 'user_revoked');
      await audit(client, { actorType: 'USER', actorId: current.user.id, action: 'SESSION_REVOKED', targetId: id, reason, requestId });
      return { status: 'SESSION_REVOKED' };
    });
  }
}

import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export type AuditEvent = {
  actorType: 'USER' | 'OPERATOR' | 'SYSTEM';
  actorId?: string | null | undefined;
  action: string;
  targetId?: string | null | undefined;
  outletId?: string | null | undefined;
  metadata?: Record<string, string | number | boolean | null>;
  reason?: string | null;
  requestId: string;
};
export async function audit(client: PoolClient, event: AuditEvent): Promise<void> {
  const metadata = Object.fromEntries(Object.entries(event.metadata ?? {})
    .filter(([key]) => !/password|token|secret|seed|code|credential|key_pem|uri/i.test(key)));
  await client.query(
    'INSERT INTO attendance_private.audit_log (id, actor_type, actor_id, action, target_id, outlet_id, metadata, reason, request_id) ' +
    'VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [randomUUID(), event.actorType, event.actorId ?? null, event.action, event.targetId ?? null,
      event.outletId ?? null, JSON.stringify(metadata), event.reason ?? null, event.requestId]
  );
}

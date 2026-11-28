import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { audit } from '../../security/audit.js';
import { administrationLock, getUser, revokeSessions } from './identity.js';
import { issuePasswordToken } from './password-tokens.js';

export async function provisionFirstSuperAdmin(client: PoolClient, input: { id: string; name: string; login: string }) {
  return operatorTransaction(client, async () => {
    if ((await client.query('SELECT id FROM attendance_private.system_provisioning')).rowCount ||
        (await client.query("SELECT id FROM attendance_private.users WHERE role='SUPER_ADMIN'")).rowCount) {
      throw new Error('Initial administrator provisioning has already occurred; use authorized operator recovery');
    }
    await client.query(
      "INSERT INTO attendance_private.users (id,name,login,role) VALUES ($1,$2,$3,'SUPER_ADMIN')",
      [input.id, input.name.trim(), input.login.toLowerCase()]
    );
    await client.query('INSERT INTO attendance_private.system_provisioning (id,initial_user_id) VALUES (1,$1)', [input.id]);
    const token = await issuePasswordToken(client, input.id, 'ACTIVATION');
    await audit(client, { actorType: 'OPERATOR', action: 'INITIAL_SUPER_ADMIN_PROVISIONED', targetId: input.id, requestId: randomUUID() });
    return token;
  });
}
export async function recoverSuperAdmin(client: PoolClient, input: { id: string; reason: string; authorized: true }) {
  if (!input.authorized || input.reason.trim().length < 10) throw new Error('Explicit recovery authorization and reason are required');
  return operatorTransaction(client, async () => {
    if (!(await client.query('SELECT id FROM attendance_private.system_provisioning')).rowCount) throw new Error('Initial provisioning is incomplete');
    const user = await getUser(client, input.id, true);
    if (!user || user.role !== 'SUPER_ADMIN') throw new Error('Recovery requires an existing super administrator');
    await revokeSessions(client, user.id, 'operator_recovery');
    await client.query('UPDATE attendance_private.mfa_recovery_codes SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1', [user.id]);
    await client.query('DELETE FROM attendance_private.admin_mfa WHERE user_id=$1', [user.id]);
    await client.query(
      'UPDATE attendance_private.users SET active=true,password_hash=NULL,auth_version=auth_version+1,failed_logins=0,locked_until=NULL WHERE id=$1', [user.id]
    );
    const token = await issuePasswordToken(client, user.id, 'ACTIVATION');
    await audit(client, { actorType: 'OPERATOR', action: 'SUPER_ADMIN_OPERATOR_RECOVERY', targetId: user.id, reason: input.reason, requestId: randomUUID() });
    return token;
  });
}
async function operatorTransaction<T>(client: PoolClient, operation: () => Promise<T>): Promise<T> {
  await client.query('BEGIN');
  try {
    const role = (await client.query<{ role: string }>('SELECT current_user AS role')).rows[0]?.role;
    if (role !== 'markora_migrator') throw new Error('Operator provisioning requires the migration-owner connection');
    await administrationLock(client);
    const result = await operation();
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
}

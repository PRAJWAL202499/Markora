import { randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { audit } from '../../security/audit.js';
import { hashToken, Security, verifyTotp } from '../../security/crypto.js';
import { getMfa } from './identity.js';

export async function replaceRecoveryCodes(client: PoolClient, userId: string): Promise<string[]> {
  const generation = randomUUID();
  await client.query('UPDATE attendance_private.mfa_recovery_codes SET revoked_at=COALESCE(revoked_at,now()) WHERE user_id=$1', [userId]);
  await client.query('UPDATE attendance_private.admin_mfa SET recovery_generation=$2 WHERE user_id=$1', [userId, generation]);
  const codes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex').toUpperCase().match(/.{8}/g)!.join('-'));
  for (const code of codes) await client.query(
    'INSERT INTO attendance_private.mfa_recovery_codes (id,user_id,generation,code_hash) VALUES ($1,$2,$3,$4)',
    [randomUUID(), userId, generation, hashToken(userId + '\n' + code)]
  );
  return codes;
}
export async function verifySecondFactor(
  client: PoolClient, security: Security, userId: string,
  factor: { totp_code?: string | undefined; recovery_code?: string | undefined }, requestId: string
): Promise<boolean> {
  const mfa = await getMfa(client, userId);
  if (!mfa?.confirmed_at) return false;
  if (factor.totp_code) {
    const step = verifyTotp(security.unseal(mfa.secret_encrypted, 'mfa:' + userId), factor.totp_code, Number(mfa.last_used_step));
    if (step === null) return false;
    await client.query('UPDATE attendance_private.admin_mfa SET last_used_step=$2 WHERE user_id=$1', [userId, step]);
    return true;
  }
  if (factor.recovery_code) {
    const result = await client.query<{ id: string }>(
      'UPDATE attendance_private.mfa_recovery_codes SET used_at=now() ' +
      'WHERE user_id=$1 AND generation=$2 AND code_hash=$3 AND used_at IS NULL AND revoked_at IS NULL RETURNING id',
      [userId, mfa.recovery_generation, hashToken(userId + '\n' + factor.recovery_code.toUpperCase())]
    );
    if (result.rows.length !== 1) return false;
    await audit(client, { actorType: 'USER', actorId: userId, action: 'MFA_RECOVERY_USED', targetId: userId, requestId });
    return true;
  }
  return false;
}

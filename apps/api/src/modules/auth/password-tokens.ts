import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { hashToken, randomToken } from '../../security/crypto.js';

export async function issuePasswordToken(client: PoolClient, userId: string, purpose: 'ACTIVATION' | 'RESET') {
  const token = randomToken();
  await client.query(
    'UPDATE attendance_private.password_tokens SET revoked_at=now() WHERE user_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL', [userId]
  );
  const expires = new Date(Date.now() + (purpose === 'ACTIVATION' ? 24 * 60 * 60 : 30 * 60) * 1000);
  await client.query(
    'INSERT INTO attendance_private.password_tokens (id,user_id,token_hash,purpose,expires_at) VALUES ($1,$2,$3,$4,$5)',
    [randomUUID(), userId, hashToken(token), purpose, expires]
  );
  return { activation_token: token, expires_at: expires.toISOString(), purpose };
}

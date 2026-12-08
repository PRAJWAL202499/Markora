import { createPublicKey } from 'node:crypto';
import { Router } from 'express';
import { transaction } from './db.js';
import { lockEmployeeSession, requireMobile } from './employee-session.js';
import {
  actorScope, adminRoles, conflict, fields, getOutlet, invalid, label,
  managementErrors, missing, selectedOutlet, sendPage, uuid,
} from './management.js';
import { authorize, requireSession, tokenHash } from './session.js';

const deviceQuery = `
  SELECT d.id AS "deviceId", d.employee_id AS "employeeId", e.outlet_id AS "outletId",
    d.label AS "deviceLabel", d.status, d.created_at AS "createdAt",
    d.approved_at AS "approvedAt", d.revoked_at AS "revokedAt"
  FROM markora.employee_devices d
  JOIN markora.employees e ON (e.organization_id, e.id) = (d.organization_id, d.employee_id)
  JOIN markora.users u ON (u.organization_id, u.id) = (e.organization_id, e.user_id)
  WHERE d.organization_id = $1 AND ($2::uuid IS NULL OR e.outlet_id = $2) AND u.deleted_at IS NULL
`;

function readPublicKey(pem) {
  if (typeof pem === 'string' && pem.length <= 512
      && /^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\r?\n?$/.test(pem)) {
    try {
      const key = createPublicKey(pem);
      if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1') {
        // Normalize equivalent point encodings before fingerprinting the key.
        const canonical = createPublicKey({ key: key.export({ format: 'jwk' }), format: 'jwk' });
        return canonical.export({ type: 'spki', format: 'der' });
      }
    } catch {
      // Invalid SPKI is rejected below.
    }
  }
  invalid('publicKey must be a P-256 SPKI PEM public key.');
}

export function devicesRouter({ pool, webOrigin }) {
  const router = Router();
  const employee = [authorize({ roles: ['EMPLOYEE'] }), requireMobile];
  const admin = authorize({ roles: adminRoles });
  router.use(requireSession(pool, webOrigin));

  router.post('/enroll', employee, async (req, res) => {
    const body = fields(req.body, ['publicKey', 'deviceLabel']);
    const key = readPublicKey(body.publicKey);
    const name = label(body.deviceLabel, 'deviceLabel');
    const data = await transaction(pool, async (db) => {
      const target = await lockEmployeeSession(db, req.auth);
      const args = [target.organization_id, target.id, tokenHash(key)];
      const { rows: [existing] } = await db.query(`
        SELECT id AS "deviceId", status FROM markora.employee_devices
        WHERE organization_id = $1 AND employee_id = $2 AND key_fingerprint = $3
      `, args);
      if (existing) return existing;
      const { rows: [created] } = await db.query(`
        INSERT INTO markora.employee_devices (organization_id, employee_id, key_fingerprint, public_key, label)
        VALUES ($1, $2, $3, $4, $5) RETURNING id AS "deviceId", status
      `, [...args, key, name]);
      return created;
    });
    return res.set('Cache-Control', 'no-store').json({ data });
  });

  router.get('/me', employee, async (req, res) => {
    const id = req.query.deviceId === undefined ? null : uuid(req.query.deviceId, 'deviceId');
    const { rows: [data] } = await pool.query(`
      SELECT d.id AS "deviceId", d.status FROM markora.employees e
      JOIN markora.employee_devices d ON (d.organization_id, d.employee_id) = (e.organization_id, e.id)
      WHERE e.organization_id = $1 AND e.outlet_id = $2 AND e.user_id = $3
        AND ($4::uuid IS NULL OR d.id = $4)
      ORDER BY d.created_at DESC, d.id DESC LIMIT 1
    `, [...actorScope(req), req.auth.user.id, id]);
    if (!data && id) missing('Device');
    return res.set('Cache-Control', 'no-store').json({ data: data ?? { deviceId: null, status: null } });
  });

  router.get('/', admin, async (req, res) => {
    const outlet = selectedOutlet(req, req.query.outletId);
    if (outlet) await getOutlet(pool, actorScope(req), outlet);
    const status = req.query.status;
    if (status !== undefined && !['PENDING', 'APPROVED', 'REVOKED'].includes(status)) invalid('Invalid device status.');
    return sendPage(pool, res, req.query, deviceQuery + ' AND ($3::text IS NULL OR d.status = $3)',
      [req.auth.user.organization_id, outlet, status ?? null], 'd.created_at DESC, d.id DESC');
  });

  for (const action of ['approve', 'revoke']) {
    router.post('/:id/' + action, admin, async (req, res) => {
      const id = uuid(req.params.id, 'id');
      const approve = action === 'approve';
      const body = fields(req.body ?? {}, approve ? [] : ['reason']);
      const reason = approve ? 'Approved replacement' : label(body.reason, 'reason', 500);
      const scope = actorScope(req);
      const data = await transaction(pool, async (db) => {
        // Lock the employee first, then read the latest device status in a fresh statement.
        const target = await db.query(deviceQuery + ' AND d.id = $3 FOR UPDATE OF e', [...scope, id]);
        if (!target.rowCount) missing('Device');
        const { rows: [device] } = await db.query(deviceQuery + ' AND d.id = $3', [...scope, id]);
        if (!device) missing('Device');
        const actor = req.auth.user.id;
        if (approve && device.status === 'REVOKED') conflict('A revoked key cannot be approved.');
        if ((approve && device.status === 'APPROVED') || (!approve && device.status === 'REVOKED')) return device;
        await db.query(`
          UPDATE markora.employee_devices
          SET status = 'REVOKED', revoked_at = clock_timestamp(), revoked_by = $4, revoke_reason = $5
          WHERE organization_id = $1 AND employee_id = $2
            AND ((id = $3 AND NOT $6::boolean) OR (status = 'APPROVED' AND $6))
        `, [scope[0], device.employeeId, id, actor, reason, approve]);
        if (approve) {
          await db.query(`
            UPDATE markora.employee_devices
            SET status = 'APPROVED', approved_at = clock_timestamp(), approved_by = $3
            WHERE organization_id = $1 AND id = $2
          `, [scope[0], id, actor]);
        }
        const { rows: [updated] } = await db.query(deviceQuery + ' AND d.id = $3', [...scope, id]);
        return updated;
      });
      return res.json({ data });
    });
  }
  router.use(managementErrors);
  return router;
}

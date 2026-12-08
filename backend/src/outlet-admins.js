import { Router } from 'express';
import { transaction } from './db.js';
import {
  actorScope, conflict, fields, getOutlet, invalid, label, managementErrors, missing,
  ownerRoles, sendPage, uuid, validateFullName,
} from './management.js';
import { generateTemporaryPassword } from './passwords.js';
import { authorize, requireSession } from './session.js';

const adminColumns = 'id, full_name AS "fullName", username, outlet_id AS "outletId", active, '
  + 'must_change_password AS "mustChangePassword"';
const tenantAdmins = " WHERE organization_id = $1 AND role = 'OUTLET_ADMIN' AND deleted_at IS NULL";
const targetAdmin = tenantAdmins + ' AND id = $2';

export function outletAdminsRouter({ pool, webOrigin }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: ownerRoles }));

  router.get('/', async (req, res) => {
    const [org] = actorScope(req);
    const outletId = req.query.outletId === undefined ? null : uuid(req.query.outletId, 'outletId');
    if (outletId) await getOutlet(pool, actorScope(req), outletId);
    const sql = 'SELECT ' + adminColumns + ' FROM markora.users' + tenantAdmins
      + ' AND ($2::uuid IS NULL OR outlet_id = $2)';
    return sendPage(pool, res, req.query, sql, [org, outletId], 'username, id');
  });

  router.post('/', async (req, res) => {
    const body = fields(req.body, ['fullName', 'username', 'outletId']);
    const fullName = validateFullName(body.fullName);
    const username = label(body.username, 'username', 64).toLowerCase();
    if (!/^[a-z0-9._-]{1,64}$/.test(username)) {
      invalid('username must use letters, numbers, dots, underscores or hyphens.');
    }
    const outletId = uuid(body.outletId, 'outletId');
    const scope = actorScope(req);
    const [org] = scope;
    await getOutlet(pool, scope, outletId);
    const { temporaryPassword, passwordHash } = await generateTemporaryPassword();
    const admin = await transaction(pool, async (db) => {
      // Serialize with employee username allocation, which locks the same organization row.
      await db.query('SELECT id FROM markora.organizations WHERE id = $1 FOR NO KEY UPDATE', [org]);
      const { rows: [created] } = await db.query(`
        INSERT INTO markora.users (organization_id, outlet_id, full_name, username, password_hash, role, must_change_password)
        VALUES ($1, $2, $3, $4, $5, 'OUTLET_ADMIN', true)
        ON CONFLICT (organization_id, username) DO NOTHING RETURNING ${adminColumns}
      `, [org, outletId, fullName, username, passwordHash]);
      if (!created) conflict('This username is already in use in the organization.');
      return created;
    });
    return res.set('Cache-Control', 'no-store').status(201).json({ data: { admin, temporaryPassword } });
  });

  router.patch('/:id', async (req, res) => {
    const id = uuid(req.params.id, 'id');
    const { active } = fields(req.body, ['active']);
    if (typeof active !== 'boolean') invalid('active must be true or false.');
    const [org] = actorScope(req);
    // The users trigger revokes sessions on deactivation and password changes in the same write.
    const { rows: [admin] } = await pool.query(
      'UPDATE markora.users SET active = $3' + targetAdmin + ' RETURNING ' + adminColumns, [org, id, active],
    );
    if (!admin) missing('Outlet admin');
    return res.json({ data: admin });
  });

  router.post('/:id/reset-password', async (req, res) => {
    fields(req.body ?? {}, []);
    const id = uuid(req.params.id, 'id');
    const [org] = actorScope(req);
    const { temporaryPassword, passwordHash } = await generateTemporaryPassword();
    const { rowCount } = await pool.query(
      'UPDATE markora.users SET password_hash = $3, must_change_password = true' + targetAdmin,
      [org, id, passwordHash],
    );
    if (!rowCount) missing('Outlet admin');
    return res.set('Cache-Control', 'no-store').json({ data: { temporaryPassword } });
  });

  router.delete('/:id', async (req, res) => {
    fields(req.body ?? {}, []);
    const id = uuid(req.params.id, 'id');
    const [org] = actorScope(req);
    const { rowCount } = await pool.query(
      'UPDATE markora.users SET active = false, deleted_at = now()' + targetAdmin, [org, id],
    );
    if (!rowCount) missing('Outlet admin');
    return res.json({ data: { ok: true } });
  });

  router.use(managementErrors);
  return router;
}

import { Router } from 'express';
import { markExpired } from './attendance-records.js';
import { transaction } from './db.js';
import { adminRoles, invalid, managementErrors, missing, pageOptions, uuid } from './management.js';
import { authorize, requireSession } from './session.js';

// Reviews and enrollments are the source of alert events. Read state belongs to each recipient.
const events = `
  SELECT r.type, r.id AS related_id, r.created_at FROM markora.reviews r
  WHERE r.organization_id = $1 AND ($2::uuid IS NULL OR r.outlet_id = $2)
    AND r.type IN ('MISSING_OUT', 'EARLY_OUT')
  UNION ALL
  SELECT 'DEVICE_APPROVAL', d.id, d.created_at FROM markora.employee_devices d
  JOIN markora.employees e ON (e.organization_id,e.id) = (d.organization_id,d.employee_id)
  WHERE d.organization_id = $1 AND ($2::uuid IS NULL OR e.outlet_id = $2)
  UNION ALL
  SELECT n.type, n.related_id, n.created_at FROM markora.notifications n
  WHERE n.organization_id = $1 AND n.recipient_user_id = $3 AND $2::uuid IS NULL
    AND n.type = 'EXPORT_FAILURE'
`;
const recipientFilter = `n.organization_id = $1 AND n.recipient_user_id = $3
  AND (n.type, n.related_id) IN (SELECT type, related_id FROM events)`;

export function notificationsRouter({ pool, webOrigin, now }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: adminRoles }));
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/', async (req, res) => {
    const { unread } = req.query;
    if (unread !== undefined && unread !== 'true' && unread !== 'false') invalid('unread must be true or false.');
    const { page, pageSize, offset } = pageOptions(req.query);
    const { organization_id: org, outlet_id: outlet, id } = req.auth.user;
    const data = await transaction(pool, async (db) => {
      await markExpired(db, [org, outlet, null], now());
      await db.query(`
        WITH events AS (${events})
        INSERT INTO markora.notifications (organization_id, recipient_user_id, type, related_id, created_at)
        SELECT $1, $3, type, related_id, created_at FROM events
        ON CONFLICT (organization_id, recipient_user_id, type, related_id) DO NOTHING
      `, [org, outlet, id]);
      const { rows: [{ unreadCount, total }] } = await db.query(`
        WITH events AS (${events})
        SELECT count(*) FILTER (WHERE n.read_at IS NULL)::int AS "unreadCount",
          count(*) FILTER (WHERE $4::boolean IS NULL OR (n.read_at IS NULL) = $4)::int AS total
        FROM markora.notifications n WHERE ${recipientFilter}
      `, [org, outlet, id, unread ?? null]);
      const { rows: items } = await db.query(`
        WITH events AS (${events})
        SELECT n.id, n.type, n.related_id AS "relatedId", n.read_at AS "readAt", n.created_at AS "createdAt"
        FROM markora.notifications n WHERE ${recipientFilter} AND ($4::boolean IS NULL OR (n.read_at IS NULL) = $4)
        ORDER BY n.created_at DESC, n.id DESC LIMIT $5 OFFSET $6
      `, [org, outlet, id, unread ?? null, pageSize, offset]);
      return { items, unreadCount, page, pageSize, total };
    });
    return res.json({ data });
  });

  router.post('/:id/read', async (req, res) => {
    const notificationId = uuid(req.params.id, 'notificationId');
    const { organization_id: org, outlet_id: outlet, id } = req.auth.user;
    const result = await pool.query(`
      WITH events AS (${events})
      UPDATE markora.notifications n SET read_at = COALESCE(n.read_at, $5)
      WHERE ${recipientFilter} AND n.id = $4
    `, [org, outlet, id, notificationId, now()]);
    if (!result.rowCount) missing('Notification');
    return res.json({ data: { ok: true } });
  });

  router.use(managementErrors);
  return router;
}

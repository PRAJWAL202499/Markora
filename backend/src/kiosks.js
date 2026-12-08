import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { apiError } from './http.js';
import {
  actorScope, adminRoles, fields, getOutlet, label, managementErrors, missing, selectedOutlet, uuid,
} from './management.js';
import { issueQrToken } from './qr-token.js';
import { authorize, cookieOptions, randomToken, requireSession, tokenHash } from './session.js';

const kioskCookie = '__Host-markora_kiosk';
const sessionDuration = 30 * 24 * 60 * 60 * 1000;
const pairingDuration = 5 * 60 * 1000;

export function kiosksRouter({ pool, webOrigin, qrSecret, now }) {
  const router = Router();
  const admin = [requireSession(pool, webOrigin), authorize({ roles: adminRoles })];
  const limitPairing = rateLimit({
    windowMs: pairingDuration, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, res) => apiError(res, 429, 'RATE_LIMITED', 'Try pairing again later.'),
  });
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.post('/pair', limitPairing, async (req, res) => {
    if (req.get('Origin') !== webOrigin || !req.is('application/json')) {
      return apiError(res, 403, 'FORBIDDEN', 'Pair from the trusted web origin.');
    }
    const { pairingCode } = fields(req.body, ['pairingCode']);
    const badCode = () => apiError(res, 400, 'INVALID_PAIRING_CODE', 'Use a current kiosk pairing code.');
    if (typeof pairingCode !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(pairingCode)) return badCode();
    const token = randomToken();
    const at = now();
    const { rows: [data] } = await pool.query(`
      UPDATE markora.kiosks k
      SET pairing_code_hash = NULL, pairing_used_at = $2, session_token_hash = $3, session_expires_at = $4
      FROM markora.outlets o
      WHERE (o.organization_id, o.id) = (k.organization_id, k.outlet_id)
        AND k.pairing_code_hash = $1 AND k.pairing_used_at IS NULL
        AND k.revoked_at IS NULL AND k.pairing_expiry > $2
      RETURNING o.name AS "outletName"
    `, [tokenHash(pairingCode), at, tokenHash(token), new Date(at.getTime() + sessionDuration)]);
    if (!data) return badCode();
    res.cookie(kioskCookie, token, { ...cookieOptions, maxAge: sessionDuration });
    return res.json({ data });
  });

  router.get('/qr', async (req, res) => {
    const token = req.get('Cookie')?.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(kioskCookie + '='))?.slice(kioskCookie.length + 1);
    const unauthorized = () => apiError(res, 401, 'UNAUTHENTICATED', 'Pair this kiosk to continue.');
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return unauthorized();
    const { rows: [kiosk] } = await pool.query(`
      SELECT k.id, k.organization_id, k.outlet_id, k.session_expires_at, s.qr_interval_seconds, o.name
      FROM markora.kiosks k
      JOIN markora.outlets o ON (o.organization_id, o.id) = (k.organization_id, k.outlet_id)
      JOIN markora.organization_settings s ON s.organization_id = k.organization_id
      WHERE k.session_token_hash = $1 AND k.revoked_at IS NULL
    `, [tokenHash(token)]);
    const at = now();
    if (!kiosk || kiosk.session_expires_at <= at) return unauthorized();
    return res.json({ data: {
      ...issueQrToken(qrSecret, kiosk, at), serverTime: at,
      refreshIntervalSeconds: kiosk.qr_interval_seconds, outletName: kiosk.name,
    } });
  });

  router.post('/', admin, async (req, res) => {
    const body = fields(req.body, ['outletId', 'name']);
    const scope = actorScope(req);
    const outlet = await getOutlet(pool, scope, selectedOutlet(req, body.outletId, true));
    const name = label(body.name, 'name');
    const pairingCode = randomBytes(12).toString('base64url');
    const expiresAt = new Date(now().getTime() + pairingDuration);
    const { rows: [{ id: kioskId }] } = await pool.query(`
      INSERT INTO markora.kiosks (organization_id, outlet_id, name, pairing_code_hash, pairing_expiry)
      VALUES ($1, $2, $3, $4, $5) RETURNING id
    `, [scope[0], outlet.id, name, tokenHash(pairingCode), expiresAt]);
    return res.status(201).json({ data: { kioskId, pairingCode, expiresAt } });
  });

  router.get('/', admin, async (req, res) => {
    const scope = actorScope(req);
    const outletId = selectedOutlet(req, req.query.outletId);
    if (outletId) await getOutlet(pool, scope, outletId);
    const { rows } = await pool.query(`
      SELECT id AS "kioskId", outlet_id AS "outletId", name, revoked_at IS NULL AS active,
        COALESCE(session_expires_at > $3, false) AS paired
      FROM markora.kiosks WHERE organization_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2)
      ORDER BY name, id
    `, [scope[0], outletId, now()]);
    return res.json({ data: rows });
  });

  router.post('/:id/revoke', admin, async (req, res) => {
    fields(req.body ?? {}, []);
    const id = uuid(req.params.id, 'id');
    const result = await pool.query(`
      UPDATE markora.kiosks
      SET revoked_at = COALESCE(revoked_at, $4), pairing_code_hash = NULL,
        session_token_hash = NULL, session_expires_at = NULL
      WHERE organization_id = $1 AND ($2::uuid IS NULL OR outlet_id = $2) AND id = $3
    `, [...actorScope(req), id, now()]);
    if (!result.rowCount) missing('Kiosk');
    return res.json({ data: { ok: true } });
  });

  router.use(managementErrors);
  return router;
}

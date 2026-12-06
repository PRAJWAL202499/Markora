import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { transaction } from './db.js';
import { nextMonthlyAt, nextWeeklyAt } from './export-schedule.js';
import { apiError } from './http.js';
import { ManagementError, managementErrors, missing, ownerRoles } from './management.js';
import { authorize, randomToken, requireSession, tokenHash } from './session.js';

export function dropboxRouter({ pool, webOrigin, dropbox, now }) {
  const router = Router();
  router.use(requireSession(pool, webOrigin), authorize({ roles: ownerRoles }));
  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });

  function requireWebOAuth(req, res, next) {
    if (!dropbox) return apiError(res, 503, 'SERVICE_UNAVAILABLE', 'Dropbox is not configured.');
    if (req.auth.transport !== 'web') return apiError(res, 403, 'FORBIDDEN', 'Sign in on the web to connect Dropbox.');
    return next();
  }

  async function lockSettings(db, org) {
    const { rows: [settings] } = await db.query(`SELECT weekly_export_day AS day,
      to_char(weekly_export_time, 'HH24:MI') AS time FROM markora.organization_settings
      WHERE organization_id = $1 FOR UPDATE`, [org]);
    if (!settings) missing('Settings');
    return settings;
  }

  router.get('/status', async (req, res) => {
    const { rows: [data] } = await pool.query(`SELECT
      c.encrypted_refresh_token IS NOT NULL AS connected,
      (SELECT max(last_success) FROM markora.export_jobs WHERE organization_id = $1) AS "lastSuccess",
      (SELECT last_error FROM markora.export_jobs WHERE organization_id = $1 AND status = 'FAILED'
        ORDER BY due_at DESC, id DESC LIMIT 1) AS "lastError",
      CASE WHEN c.encrypted_refresh_token IS NOT NULL THEN least(c.next_weekly_at, c.next_monthly_at) END AS "nextRun"
      FROM markora.organizations o LEFT JOIN markora.dropbox_connections c ON c.organization_id = o.id
      WHERE o.id = $1`, [req.auth.user.organization_id]);
    return res.json({ data });
  });

  router.post('/connect', requireWebOAuth, rateLimit({
    windowMs: 15 * 60_000, limit: 10, keyGenerator: (req) => req.auth.user.id,
    handler: (_req, res) => apiError(res, 429, 'RATE_LIMITED', 'Try again later.'),
  }), async (req, res) => {
    const { user, digest } = req.auth;
    const state = randomToken();
    await transaction(pool, async (db) => {
      await lockSettings(db, user.organization_id);
      await db.query(`INSERT INTO markora.dropbox_oauth_states
        (state_hash, organization_id, user_id, session_hash, expires_at)
        VALUES ($1, $2, $3, $4, $5::timestamptz + interval '10 minutes')
        ON CONFLICT (organization_id) DO UPDATE SET state_hash = excluded.state_hash,
          user_id = excluded.user_id, session_hash = excluded.session_hash, expires_at = excluded.expires_at`,
      [tokenHash(state), user.organization_id, user.id, digest, now()]);
    });
    return res.json({ data: { authorizationUrl: dropbox.authorizationUrl(state) } });
  });

  router.get('/callback', requireWebOAuth, async (req, res) => {
    const { code, state } = req.query;
    const { user, digest } = req.auth;
    if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state)) {
      throw new ManagementError(400, 'INVALID_INPUT', 'Invalid Dropbox authorization state.');
    }
    const connected = await transaction(pool, async (db) => {
      const org = user.organization_id;
      const { day, time } = await lockSettings(db, org);
      const at = now();
      const result = await db.query(`DELETE FROM markora.dropbox_oauth_states
        WHERE state_hash = $1 AND organization_id = $2 AND user_id = $3 AND session_hash = $4 AND expires_at > $5`,
      [tokenHash(state), org, user.id, digest, at]);
      if (!result.rowCount) throw new ManagementError(400, 'INVALID_INPUT', 'Invalid Dropbox authorization state.');
      if (req.query.error !== undefined || typeof code !== 'string' || !code || code.length > 2048) return false;

      let credentials;
      try {
        credentials = await dropbox.connect(org, code);
      } catch {
        return false;
      }
      await db.query(`INSERT INTO markora.dropbox_connections
        (organization_id, account_id, encrypted_refresh_token, connected_at, next_weekly_at, next_monthly_at)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (organization_id) DO UPDATE SET account_id = excluded.account_id,
          encrypted_refresh_token = excluded.encrypted_refresh_token, connected_at = excluded.connected_at,
          next_weekly_at = coalesce(dropbox_connections.next_weekly_at, excluded.next_weekly_at),
          next_monthly_at = coalesce(dropbox_connections.next_monthly_at, excluded.next_monthly_at)`,
      [org, credentials.accountId, credentials.encrypted, at, nextWeeklyAt(at, day, time), nextMonthlyAt(at)]);
      return true;
    });
    const target = new URL(dropbox.settingsUrl);
    target.searchParams.set('dropbox', connected ? 'connected' : 'error');
    return res.redirect(303, target.href);
  });

  router.post('/disconnect', async (req, res) => {
    const org = req.auth.user.organization_id;
    await transaction(pool, async (db) => {
      await lockSettings(db, org);
      await db.query('DELETE FROM markora.dropbox_oauth_states WHERE organization_id = $1', [org]);
      await db.query(`UPDATE markora.dropbox_connections SET encrypted_refresh_token = NULL, connected_at = NULL
        WHERE organization_id = $1`, [org]);
    });
    return res.json({ data: { ok: true } });
  });

  router.use(managementErrors);
  return router;
}

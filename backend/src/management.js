import { apiError } from './http.js';

export const adminRoles = ['SUPER_ADMIN', 'OUTLET_ADMIN'];
export const ownerRoles = ['SUPER_ADMIN'];

export class ManagementError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function managementErrors(error, _req, res, next) {
  if (!(error instanceof ManagementError)) return next(error);
  return apiError(res, error.status, error.code, error.message);
}

export function invalid(message) {
  throw new ManagementError(400, 'INVALID_INPUT', message);
}

export function missing(resource) {
  throw new ManagementError(404, 'NOT_FOUND', resource + ' not found.');
}

export function conflict(message, code = 'CONFLICT') {
  throw new ManagementError(409, code, message);
}

export function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some((key) => !allowed.includes(key))) {
    invalid('Unexpected or missing request fields.');
  }
  return body;
}

export function label(value, field, max = 150) {
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > max
      || /[\p{Cc}\p{Cs}]/u.test(value)) {
    invalid(field + ' must be nonempty text up to ' + max + ' characters.');
  }
  return value.trim();
}

export function validateFullName(value) {
  const name = label(value, 'fullName');
  if (!/\p{L}/u.test(name) || /[\ufffe\uffff]/u.test(name)) invalid('fullName must contain valid name text.');
  return name;
}

export function uuid(value, field) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    invalid(field + ' must be a valid ID.');
  }
  return value.toLowerCase();
}

export function clockTime(value, field) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    invalid(field + ' must use HH:mm.');
  }
  return value;
}

export function date(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    invalid(field + ' must be a valid YYYY-MM-DD date.');
  }
  return value;
}

export function localDate(timezone, at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(at);
}

export function effectiveDate(value, today) {
  const start = value === undefined ? today : date(value, 'effectiveFrom');
  if (start < today) invalid('effectiveFrom cannot be in the past.');
  return start;
}

export function actorScope(req) {
  const actor = req.auth.user;
  return [actor.organization_id, actor.outlet_id];
}

export function selectedOutlet(req, value, required = false) {
  const assigned = req.auth.user.outlet_id;
  const selected = value === undefined ? assigned : uuid(value, 'outletId');
  if (assigned && selected !== assigned) missing('Outlet');
  if (required && !selected) invalid('outletId is required.');
  return selected;
}

export async function getOutlet(db, scope, id, lock = false) {
  const result = await db.query(
    'SELECT * FROM markora.outlets WHERE organization_id = $1 AND ($2::uuid IS NULL OR id = $2)'
    + ' AND id = $3' + (lock ? ' FOR UPDATE' : ''), [...scope, id],
  );
  if (!result.rows.length) missing('Outlet');
  return result.rows[0];
}

export function pageOptions(query) {
  function positive(value, fallback, max) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || Number(value) > max) {
      invalid('Invalid pagination.');
    }
    return Number(value);
  }
  const page = positive(query.page, 1, 2147483647);
  const pageSize = positive(query.pageSize, 25, 100);
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export async function sendPage(db, res, query, sql, params, order) {
  const { page, pageSize, offset } = pageOptions(query);
  const count = await db.query('SELECT count(*)::integer AS total FROM (' + sql + ') AS records', params);
  const items = await db.query(sql + ' ORDER BY ' + order
    + ' LIMIT $' + (params.length + 1) + ' OFFSET $' + (params.length + 2),
  [...params, pageSize, offset]);
  return res.json({ data: { items: items.rows, page, pageSize, total: count.rows[0].total } });
}

// The parent row must be locked before reading and changing its dated records.
export async function setVersion(db, table, idColumn, org, id, start, values) {
  const params = [org, id, start];
  const where = 'organization_id = $1 AND ' + idColumn + ' = $2';
  const { rows: [existing] } = await db.query(
    'SELECT effective_from::text FROM markora.' + table + ' WHERE ' + where
    + ' AND effective_from <= $3 AND (effective_to IS NULL OR effective_to > $3)', params,
  );
  const columns = Object.keys(values);
  const data = Object.values(values);
  if (existing?.effective_from === start) {
    const assignments = columns.map((column, index) => column + ' = $' + (index + 4));
    await db.query('UPDATE markora.' + table + ' SET ' + assignments.join(', ')
      + ' WHERE ' + where + ' AND effective_from = $3', [...params, ...data]);
    return;
  }

  const { rows: [next] } = await db.query(
    'SELECT effective_from::text FROM markora.' + table + ' WHERE ' + where
    + ' AND effective_from > $3 ORDER BY effective_from LIMIT 1', params,
  );
  if (existing) {
    await db.query('UPDATE markora.' + table + ' SET effective_to = $3 WHERE ' + where
      + ' AND effective_from = $4', [...params, existing.effective_from]);
  }
  const placeholders = data.map((_, index) => '$' + (index + 5));
  await db.query('INSERT INTO markora.' + table + ' (organization_id,' + idColumn
    + ',effective_from,effective_to,' + columns.join(',') + ') VALUES ($1,$2,$3,$4,'
    + placeholders.join(',') + ')', [...params, next?.effective_from ?? null, ...data]);
}

import { z } from 'zod';
import { uuidSchema, timestampSchema, safeIntegerSchema } from '@markora/contracts';
import { equalHash, Security } from '../security/crypto.js';
import { HttpError } from './errors.js';

const cursorSchema = z.strictObject({ id: uuidSchema, time: timestampSchema.optional(), snapshot: safeIntegerSchema.optional(), expires: z.number().int() });
export class Pagination {
  constructor(private readonly security: Security) {}
  read(value: string | undefined, context: string): { id: string; time?: string; snapshot?: number } | null {
    if (!value) return null;
    try {
      const [payload, signature, extra] = value.split('.');
      if (!payload || !signature || extra || !equalHash(signature, this.security.keyedHash('cursor', context + '\n' + payload))) throw new Error();
      const cursor = cursorSchema.parse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
      if (cursor.expires <= Date.now()) throw new Error();
      return { id: cursor.id, ...(cursor.time ? { time: cursor.time } : {}), ...(cursor.snapshot !== undefined ? { snapshot: cursor.snapshot } : {}) };
    } catch { throw new HttpError(400, 'INVALID_CURSOR', 'This page cursor is invalid. Start the search again.'); }
  }
  next(id: string, context: string, time?: string, snapshot?: number): string {
    const payload = Buffer.from(JSON.stringify({ id, ...(time ? { time } : {}), ...(snapshot !== undefined ? { snapshot } : {}), expires: Date.now() + 60 * 60 * 1000 })).toString('base64url');
    return payload + '.' + this.security.keyedHash('cursor', context + '\n' + payload);
  }
  page<T extends { id: string }>(rows: T[], limit: number, context: string) {
    const items = rows.slice(0, limit);
    return { items, next_cursor: rows.length > limit ? this.next(items[items.length - 1]!.id, context) : null };
  }
}

import { randomUUID } from 'node:crypto';
import { pairResultSchema, pairingResultSchema, qrResultSchema } from '@markora/contracts';
import { fixture, TEST_REASON, type BrowserSession } from './p02-fixture.js';

export async function p04Fixture(apiBase?: string) {
  const f = await fixture(apiBase);
  const register = async (admin: BrowserSession, outletId: string, label = 'Synthetic Markora display') => {
    const id = randomUUID();
    await f.call('post', '/super/displays', admin, { id, outlet_id: outletId, label }).expect(201);
    return id;
  };
  const issue = async (admin: BrowserSession, id: string) => pairingResultSchema.parse((await f.call('post', '/super/displays/' + id + '/pairing', admin, { reason: TEST_REASON }).expect(201)).body.data);
  const pair = async (token: string) => pairResultSchema.parse((await f.call('post', '/display/pair', undefined, { pairing_token: token }).expect(200)).body.data);
  const qr = async (credential: string) => qrResultSchema.parse((await f.call('get', '/display/qr').set('Authorization', 'Display ' + credential).expect(200)).body.data);
  const setup = async () => {
    await f.reset(); await f.migrator.query('TRUNCATE attendance_private.attendance_outbox');
    const admin = (await f.superAdmin()).session, outletId = await f.outlet(admin);
    const displayId = await register(admin, outletId), token = await issue(admin, displayId);
    return { admin, outletId, displayId, token };
  };
  return { f, setup, register, issue, pair, qr };
}
export type P04Fixture = Awaited<ReturnType<typeof p04Fixture>>;

// Disposable harness child: commit a real signed request, then exit without delivering its result.
import { randomUUID } from 'node:crypto';
import { attendancePunchSchema } from '@markora/contracts';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { Database } from '../../apps/api/src/db/database.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';
import { AuthService } from '../../apps/api/src/modules/auth/service.js';
import { AttendanceService } from '../../apps/api/src/modules/attendance/service.js';

if (process.env.INTEGRATION_TEST_ONLY !== 'true' || process.env.DATABASE_MODE !== 'test') throw new Error('Disposable harness only');
let input = '';
for await (const chunk of process.stdin) input += String(chunk);
const payload = JSON.parse(input) as { raw: string; access: string; device: string; signature: string };
const config = loadConfig(), logger = createLogger({ environment: 'test', logLevel: 'silent' }), database = new Database(config, logger);
const auth = new AuthService(database, config), service = new AttendanceService(auth);
const result = await service.punch(await auth.authorize(payload.access), payload.device, payload.signature, attendancePunchSchema.parse(JSON.parse(payload.raw)), Buffer.from(payload.raw), randomUUID());
// The transaction has committed. Simulate process loss before responding/closing the pool.
process.exit(result.status === 201 ? 0 : 1);

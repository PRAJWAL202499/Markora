import pg from 'pg';
if (process.env.INTEGRATION_TEST_ONLY !== 'true' || process.env.DATABASE_MODE !== 'test') throw new Error('Disposable harness only');
const client = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL, ssl: { rejectUnauthorized: true, ca: Buffer.from(process.env.DATABASE_TLS_CA_BASE64!, 'base64').toString() } });
try {
  await client.connect();
  const rows = (await client.query("SELECT conrelid::regclass::text AS dependent,pg_get_constraintdef(oid) AS dependency FROM pg_constraint WHERE contype='f' AND confrelid IN ('attendance_private.attendance_events'::regclass,'attendance_private.attendance_sessions'::regclass,'attendance_private.hw_events'::regclass,'attendance_private.hw_event_decisions'::regclass,'attendance_private.review_items'::regclass) ORDER BY conrelid::regclass::text,conname")).rows;
  console.log('P07 actual disposable PostgreSQL foreign keys: ' + JSON.stringify(rows));
} finally { await client.end(); }

import { attachDatabasePool } from '@vercel/functions';
import { createRuntime } from './bootstrap.js';

const runtime = createRuntime();
if (runtime.database) attachDatabasePool(runtime.database.pool);
if (runtime.retentionDatabase) attachDatabasePool(runtime.retentionDatabase.pool);

export default runtime.app;

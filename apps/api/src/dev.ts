import 'dotenv/config';
import { createRuntime } from './bootstrap.js';

const runtime = createRuntime();
const server = runtime.app.listen(runtime.config.port, '127.0.0.1', () => {
  runtime.logger.info({ port: runtime.config.port }, 'development_server_started');
});

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  server.close(async () => {
    await runtime.database?.close();
    await runtime.retentionDatabase?.close();
    runtime.logger.info('development_server_stopped');
  });
  server.closeIdleConnections();
}
process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });

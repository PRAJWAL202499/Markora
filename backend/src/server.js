import { createApp } from './app.js';
import { readConfig } from './config.js';
import { createConfiguredPool } from './db.js';
import { createDropboxClient, dropboxConfig } from './dropbox-client.js';
import { readExportTriggerSecret } from './export-routes.js';
import { recoverySender, verificationSender } from './verification.js';

let config;
let pool;
let sendVerification;
let sendRecovery;
let dropbox;
let exportTriggerSecret;
try {
  config = readConfig();
  sendVerification = verificationSender(process.env, config.webOrigin);
  sendRecovery = recoverySender(process.env, config.webOrigin);
  dropbox = createDropboxClient(dropboxConfig(process.env, config.webOrigin));
  exportTriggerSecret = readExportTriggerSecret(process.env);
  pool = createConfiguredPool();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

if (pool) {
  try {
    await pool.query('SELECT 1');
    const server = createApp({ ...config, pool, sendVerification, sendRecovery, dropbox, exportTriggerSecret }).listen(config.port, () => {
      console.log(`Markora API listening on port ${config.port}.`);
    });
    server.on('error', async () => {
      console.error('Could not start the HTTP server.');
      await pool.end();
      process.exitCode = 1;
    });
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => server.close(() => pool.end()));
    }
  } catch {
    console.error('Could not connect to PostgreSQL. Check DATABASE_URL and TLS configuration.');
    await pool.end();
    process.exitCode = 1;
  }
}

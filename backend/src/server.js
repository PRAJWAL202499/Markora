import { createApp } from './app.js';
import { readConfig } from './config.js';
import { createPool } from './db.js';

let config;
let pool;
try {
  config = readConfig();
  pool = createPool(process.env.DATABASE_URL, {
    caFile: process.env.DATABASE_CA_FILE,
    production: process.env.NODE_ENV === 'production',
  });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

if (pool) {
  try {
    await pool.query('SELECT 1');
    const server = createApp(config).listen(config.port, () => {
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

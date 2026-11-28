import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { Database, unconfiguredDatabase } from './db/database.js';
import { createLogger } from './logging/logger.js';

export function createRuntime() {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = config.databaseUrl ? new Database(config, logger) : undefined;
  const retentionDatabase=config.retentionDatabaseUrl?new Database({...config,databaseUrl:config.retentionDatabaseUrl},logger,'markora_retention'):undefined;
  return { config, logger, database,retentionDatabase, app: createApp(config, database ?? unconfiguredDatabase, logger,{...(retentionDatabase?{retentionDatabase}:{})}) };
}

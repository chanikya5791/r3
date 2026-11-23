import { createApp } from './app';
import { loadConfig } from './config';
import { connect, ensureIndexes } from './db';
import { log } from './lib/logger';

async function main() {
  const config = loadConfig();
  const { client, collections } = await connect(config.mongoUrl, config.mongoDb);
  await ensureIndexes(collections);

  const server = createApp({ collections, config }).listen(config.port, () => {
    log.info('catalog-api listening', { port: config.port });
  });

  const shutdown = () => {
    log.info('shutting down');
    server.close(() => void client.close().then(() => process.exit(0)));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  log.error('failed to start', { err: String(err?.stack ?? err) });
  process.exit(1);
});

import express from 'express';
import type { Config } from './config';
import type { Collections } from './db';
import { errorHandler, notFoundHandler } from './lib/errors';
import { authenticate } from './middleware/auth';
import { requestContext } from './middleware/requestContext';
import { ProductRepository } from './productRepository';
import { activityRouter, reportsRouter } from './routes/activity';
import { categoriesRouter, productsRouter } from './routes/products';

export interface AppDeps {
  collections: Collections;
  config: Config;
}

export function createApp({ collections, config }: AppDeps) {
  const app = express();
  const products = new ProductRepository(collections);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));
  app.use(requestContext);

  app.get('/health', async (_req, res) => {
    try {
      await collections.db.command({ ping: 1 });
      res.json({ status: 'ok', service: 'catalog-api', checks: { mongodb: 'up' } });
    } catch {
      res.status(503).json({ status: 'error', service: 'catalog-api', checks: { mongodb: 'down' } });
    }
  });

  app.use('/products', productsRouter(products, config.jwtSecret));
  app.use('/categories', categoriesRouter(products));
  app.use('/activity', authenticate(config.jwtSecret), activityRouter(collections));
  app.use('/reports', authenticate(config.jwtSecret), reportsRouter(collections));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

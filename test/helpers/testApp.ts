import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import jwt from 'jsonwebtoken';
import { MongoClient } from 'mongodb';
import { createApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { ensureIndexes, getCollections, type Collections } from '../../src/db';

process.env.LOG_LEVEL = 'silent';

export const JWT_SECRET = 'test-secret';

export const users = {
  admin: { id: '00000000-0000-4000-8000-00000000000a', email: 'admin@test.local', role: 'admin' as const },
  alice: { id: '00000000-0000-4000-8000-0000000000a1', email: 'alice@test.local', role: 'customer' as const },
  bob: { id: '00000000-0000-4000-8000-0000000000b0', email: 'bob@test.local', role: 'customer' as const },
};

/** Signs a token the same way the Users API does. */
export function tokenFor(user: { id: string; email: string; role: 'admin' | 'customer' }, secret = JWT_SECRET) {
  return jwt.sign({ email: user.email, role: user.role }, secret, { subject: user.id, expiresIn: '1h' });
}

export const bearer = (user: Parameters<typeof tokenFor>[0]) => `Bearer ${tokenFor(user)}`;

export interface TestContext {
  app: ReturnType<typeof createApp>;
  collections: Collections;
  reset: () => Promise<void>;
  stop: () => Promise<void>;
}

export async function startTestApp(): Promise<TestContext> {
  const container: StartedMongoDBContainer = await new MongoDBContainer('mongo:7').start();
  const client = await new MongoClient(`${container.getConnectionString()}?directConnection=true`).connect();
  const collections = getCollections(client.db('catalog_test'));
  await ensureIndexes(collections);
  const config = loadConfig({ JWT_SECRET });
  return {
    app: createApp({ collections, config }),
    collections,
    reset: async () => {
      await Promise.all([
        collections.products.deleteMany({}),
        collections.activity.deleteMany({}),
        collections.dailySummary.deleteMany({}),
      ]);
    },
    stop: async () => {
      await client.close();
      await container.stop();
    },
  };
}

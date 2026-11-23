import { MongoClient, type Collection, type Db, type ObjectId } from 'mongodb';

export interface ProductDoc {
  _id: ObjectId;
  sku: string;
  name: string;
  description: string;
  category: string;
  priceCents: number;
  stock: number;
  createdAt: Date;
  updatedAt: Date;
}

/** Written by the jobs worker (shoplite-jobs) when it handles order events. */
export interface ActivityDoc {
  _id: ObjectId;
  orderId: string;
  userId: string;
  type: string;
  message: string;
  data?: Record<string, unknown>;
  createdAt: Date;
}

/** Written by the jobs worker's daily summary job. */
export interface DailySummaryDoc {
  _id: string; // YYYY-MM-DD
  date: string;
  ordersByStatus: Record<string, number>;
  orderCount: number;
  revenueCents: number;
  generatedAt: Date;
}

export interface Collections {
  db: Db;
  products: Collection<ProductDoc>;
  activity: Collection<ActivityDoc>;
  dailySummary: Collection<DailySummaryDoc>;
}

export async function connect(url: string, dbName: string): Promise<{ client: MongoClient; collections: Collections }> {
  const client = await new MongoClient(url).connect();
  return { client, collections: getCollections(client.db(dbName)) };
}

export function getCollections(db: Db): Collections {
  return {
    db,
    products: db.collection<ProductDoc>('products'),
    activity: db.collection<ActivityDoc>('activity'),
    dailySummary: db.collection<DailySummaryDoc>('daily_summary'),
  };
}

export async function ensureIndexes(c: Collections): Promise<void> {
  await c.products.createIndex({ sku: 1 }, { unique: true });
  await c.products.createIndex({ category: 1, name: 1 });
  await c.activity.createIndex({ orderId: 1, createdAt: 1 });
  await c.activity.createIndex({ userId: 1, createdAt: -1 });
}

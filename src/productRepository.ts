import { MongoServerError, ObjectId, type Filter, type Sort } from 'mongodb';
import type { Collections, ProductDoc } from './db';
import type { CreateProduct, ListProductsQuery, UpdateProduct } from './productSchemas';

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  category: string;
  priceCents: number;
  stock: number;
  createdAt: string;
  updatedAt: string;
}

export class DuplicateSkuError extends Error {}

export const toProduct = ({ _id, createdAt, updatedAt, ...rest }: ProductDoc): Product => ({
  id: _id.toHexString(),
  ...rest,
  createdAt: createdAt.toISOString(),
  updatedAt: updatedAt.toISOString(),
});

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const sorts: Record<ListProductsQuery['sort'], Sort> = {
  name: { name: 1, _id: 1 },
  price_asc: { priceCents: 1, _id: 1 },
  price_desc: { priceCents: -1, _id: 1 },
  newest: { createdAt: -1, _id: -1 },
};

export function parseId(id: string): ObjectId | null {
  return /^[0-9a-f]{24}$/i.test(id) ? new ObjectId(id) : null;
}

export class ProductRepository {
  constructor(private readonly c: Collections) {}

  async list(q: ListProductsQuery): Promise<{ items: Product[]; total: number }> {
    const filter: Filter<ProductDoc> = {};
    if (q.category) filter.category = q.category;
    if (q.q) {
      const re = new RegExp(escapeRegex(q.q), 'i');
      filter.$or = [{ name: re }, { description: re }, { sku: re }];
    }
    if (q.inStock !== undefined) filter.stock = q.inStock ? { $gt: 0 } : 0;
    const [docs, total] = await Promise.all([
      this.c.products
        .find(filter)
        .sort(sorts[q.sort])
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .toArray(),
      this.c.products.countDocuments(filter),
    ]);
    return { items: docs.map(toProduct), total };
  }

  async availability(productIds: string[]) {
    const docs = await this.c.products.find({ _id: { $in: productIds.map((id) => new ObjectId(id)) } }).toArray();
    const byId = new Map(docs.map((doc) => [doc._id.toHexString(), doc]));
    return productIds.map((productId) => {
      const product = byId.get(productId);
      return { productId, name: product?.name ?? null, stock: product?.stock ?? null, unitPriceCents: product?.priceCents ?? null };
    });
  }

  async get(id: string): Promise<Product | null> {
    const _id = parseId(id);
    if (!_id) return null;
    const doc = await this.c.products.findOne({ _id });
    return doc ? toProduct(doc) : null;
  }

  async create(input: CreateProduct): Promise<Product> {
    const now = new Date();
    const doc: ProductDoc = { _id: new ObjectId(), ...input, createdAt: now, updatedAt: now };
    try {
      await this.c.products.insertOne(doc);
    } catch (err) {
      if (err instanceof MongoServerError && err.code === 11000) throw new DuplicateSkuError(input.sku);
      throw err;
    }
    return toProduct(doc);
  }

  async update(id: string, input: UpdateProduct): Promise<Product | null> {
    const _id = parseId(id);
    if (!_id) return null;
    const doc = await this.c.products.findOneAndUpdate(
      { _id },
      { $set: { ...input, updatedAt: new Date() } },
      { returnDocument: 'after' },
    );
    return doc ? toProduct(doc) : null;
  }

  async delete(id: string): Promise<boolean> {
    const _id = parseId(id);
    if (!_id) return false;
    const res = await this.c.products.deleteOne({ _id });
    return res.deletedCount === 1;
  }

  async categories(): Promise<{ category: string; count: number }[]> {
    const rows = await this.c.products
      .aggregate<{ _id: string; count: number }>([{ $group: { _id: '$category', count: { $sum: 1 } } }, { $sort: { _id: 1 } }])
      .toArray();
    return rows.map((r) => ({ category: r._id, count: r.count }));
  }
}

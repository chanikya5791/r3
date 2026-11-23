import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesSpec } from '../helpers/openapi';
import { bearer, startTestApp, tokenFor, users, type TestContext } from '../helpers/testApp';

let ctx: TestContext;
const admin = () => bearer(users.admin);

async function createProduct(overrides: Record<string, unknown> = {}) {
  const res = await request(ctx.app)
    .post('/products')
    .set('Authorization', admin())
    .send({ sku: `SKU-${new ObjectId().toHexString().slice(-8)}`, name: 'Widget', category: 'tools', priceCents: 1000, stock: 5, ...overrides });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => {
  await ctx?.stop();
});
beforeEach(async () => {
  await ctx.reset();
});

describe('GET /health', () => {
  it('reports mongodb up', async () => {
    const res = await request(ctx.app).get('/health');
    expect(res.status).toBe(200);
    expectMatchesSpec(res, '/health', 'get');
  });
});

describe('POST /products', () => {
  it('creates a product for admins', async () => {
    const res = await request(ctx.app)
      .post('/products')
      .set('Authorization', admin())
      .send({ sku: 'kb-100', name: 'Keyboard', description: 'Clicky', category: 'Peripherals', priceCents: 4999, stock: 10 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ sku: 'KB-100', category: 'peripherals', stock: 10 });
    expect(res.headers.location).toBe(`/products/${res.body.id}`);
    expectMatchesSpec(res, '/products', 'post');
  });

  it('rejects duplicate SKUs (case-insensitive) with 409', async () => {
    await createProduct({ sku: 'DUP-1' });
    const res = await request(ctx.app)
      .post('/products')
      .set('Authorization', admin())
      .send({ sku: 'dup-1', name: 'Other', category: 'tools', priceCents: 1, stock: 1 });
    expect(res.status).toBe(409);
    expectMatchesSpec(res, '/products', 'post');
  });

  it('returns 401 without a token, 401 for a forged token and 403 for customers', async () => {
    const body = { sku: 'X-1', name: 'x', category: 'c', priceCents: 1, stock: 1 };
    const none = await request(ctx.app).post('/products').send(body);
    expect(none.status).toBe(401);
    const forged = await request(ctx.app).post('/products').set('Authorization', `Bearer ${tokenFor(users.admin, 'wrong')}`).send(body);
    expect(forged.status).toBe(401);
    const customer = await request(ctx.app).post('/products').set('Authorization', bearer(users.alice)).send(body);
    expect(customer.status).toBe(403);
    expectMatchesSpec(customer, '/products', 'post');
  });

  it('validates the body', async () => {
    const res = await request(ctx.app).post('/products').set('Authorization', admin()).send({ sku: 'OK-1', name: 'x', category: 'c', priceCents: -5, stock: 'many' });
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort()).toEqual(['priceCents', 'stock']);
    expectMatchesSpec(res, '/products', 'post');
  });
});

describe('GET /products', () => {
  beforeEach(async () => {
    await createProduct({ sku: 'BOOK-1', name: 'Alpha Book', category: 'books', priceCents: 1500, stock: 3 });
    await createProduct({ sku: 'BOOK-2', name: 'Beta Book', category: 'books', priceCents: 900, stock: 0 });
    await createProduct({ sku: 'MUG-1', name: 'Coffee Mug', description: 'Holds (lots of) coffee', category: 'kitchen', priceCents: 1200, stock: 7 });
  });

  it('lists products sorted by name by default', async () => {
    const res = await request(ctx.app).get('/products');
    expect(res.status).toBe(200);
    expect(res.body.items.map((p: { sku: string }) => p.sku)).toEqual(['BOOK-1', 'BOOK-2', 'MUG-1']);
    expect(res.body.total).toBe(3);
    expectMatchesSpec(res, '/products', 'get');
  });

  it.each([
    ['?category=Books', ['BOOK-1', 'BOOK-2']],
    ['?q=coffee', ['MUG-1']],
    ['?q=(lots', ['MUG-1']],
    ['?q=book-2', ['BOOK-2']],
    ['?inStock=true', ['BOOK-1', 'MUG-1']],
    ['?inStock=false', ['BOOK-2']],
    ['?sort=price_asc', ['BOOK-2', 'MUG-1', 'BOOK-1']],
    ['?sort=price_desc', ['BOOK-1', 'MUG-1', 'BOOK-2']],
    ['?category=books&inStock=true', ['BOOK-1']],
    ['?q=nothing-matches', []],
  ])('filters with %s', async (query, expected) => {
    const res = await request(ctx.app).get(`/products${query}`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((p: { sku: string }) => p.sku)).toEqual(expected);
    expect(res.body.total).toBe(expected.length);
  });

  it('pages results', async () => {
    const res = await request(ctx.app).get('/products?page=2&limit=2');
    expect(res.body).toMatchObject({ page: 2, limit: 2, total: 3 });
    expect(res.body.items.map((p: { sku: string }) => p.sku)).toEqual(['MUG-1']);
  });

  it('rejects invalid query parameters', async () => {
    const res = await request(ctx.app).get('/products?sort=random&limit=0');
    expect(res.status).toBe(400);
    expectMatchesSpec(res, '/products', 'get');
  });

  it('lists categories with counts', async () => {
    const res = await request(ctx.app).get('/categories');
    expect(res.body.items).toEqual([
      { category: 'books', count: 2 },
      { category: 'kitchen', count: 1 },
    ]);
    expectMatchesSpec(res, '/categories', 'get');
  });
});

describe('GET /products/:id and /stock', () => {
  it('returns a product and its stock', async () => {
    const p = await createProduct({ stock: 4 });
    const res = await request(ctx.app).get(`/products/${p.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(p);
    expectMatchesSpec(res, '/products/{id}', 'get');

    const stock = await request(ctx.app).get(`/products/${p.id}/stock`);
    expect(stock.body).toEqual({ productId: p.id, sku: p.sku, stock: 4, inStock: true });
    expectMatchesSpec(stock, '/products/{id}/stock', 'get');
  });

  it.each([new ObjectId().toHexString(), 'not-an-id'])('returns 404 for %s', async (id) => {
    const res = await request(ctx.app).get(`/products/${id}`);
    expect(res.status).toBe(404);
    expectMatchesSpec(res, '/products/{id}', 'get');
    const stock = await request(ctx.app).get(`/products/${id}/stock`);
    expect(stock.status).toBe(404);
  });
});

describe('PATCH /products/:id', () => {
  it('updates selected fields and bumps updatedAt', async () => {
    const p = await createProduct();
    await new Promise((r) => setTimeout(r, 5));
    const res = await request(ctx.app).patch(`/products/${p.id}`).set('Authorization', admin()).send({ priceCents: 2500, stock: 0 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: p.id, sku: p.sku, name: p.name, priceCents: 2500, stock: 0 });
    expect(new Date(res.body.updatedAt).getTime()).toBeGreaterThan(new Date(p.updatedAt).getTime());
    expectMatchesSpec(res, '/products/{id}', 'patch');
  });

  it('refuses to change the SKU', async () => {
    const p = await createProduct();
    const res = await request(ctx.app).patch(`/products/${p.id}`).set('Authorization', admin()).send({ sku: 'NEW-SKU' });
    expect(res.status).toBe(400);
    expectMatchesSpec(res, '/products/{id}', 'patch');
  });

  it('returns 404 for unknown products and 403 for customers', async () => {
    const missing = await request(ctx.app).patch(`/products/${new ObjectId().toHexString()}`).set('Authorization', admin()).send({ stock: 1 });
    expect(missing.status).toBe(404);
    const p = await createProduct();
    const customer = await request(ctx.app).patch(`/products/${p.id}`).set('Authorization', bearer(users.alice)).send({ stock: 1 });
    expect(customer.status).toBe(403);
  });
});

describe('DELETE /products/:id', () => {
  it('deletes once, then 404s', async () => {
    const p = await createProduct();
    const res = await request(ctx.app).delete(`/products/${p.id}`).set('Authorization', admin());
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    const again = await request(ctx.app).delete(`/products/${p.id}`).set('Authorization', admin());
    expect(again.status).toBe(404);
    expectMatchesSpec(again, '/products/{id}', 'delete');
    expect((await request(ctx.app).get(`/products/${p.id}`)).status).toBe(404);
  });
});

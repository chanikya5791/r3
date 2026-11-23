import { ObjectId } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectMatchesSpec } from '../helpers/openapi';
import { bearer, startTestApp, users, type TestContext } from '../helpers/testApp';

let ctx: TestContext;

async function addActivity(orderId: string, userId: string, type: string, minutesAgo: number) {
  await ctx.collections.activity.insertOne({
    _id: new ObjectId(),
    orderId,
    userId,
    type,
    message: `${type} for ${orderId}`,
    data: { orderId },
    createdAt: new Date(Date.now() - minutesAgo * 60_000),
  });
}

beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => {
  await ctx?.stop();
});
beforeEach(async () => {
  await ctx.reset();
  await addActivity('order-a', users.alice.id, 'ORDER_RECEIVED', 10);
  await addActivity('order-a', users.alice.id, 'STOCK_RESERVED', 9);
  await addActivity('order-a', users.alice.id, 'ORDER_PROCESSED', 8);
  await addActivity('order-b', users.bob.id, 'ORDER_RECEIVED', 5);
  await addActivity('order-b', users.bob.id, 'ORDER_FAILED', 4);
});

describe('GET /activity', () => {
  it('requires a token', async () => {
    const res = await request(ctx.app).get('/activity');
    expect(res.status).toBe(401);
    expectMatchesSpec(res, '/activity', 'get');
  });

  it('returns an oldest-first timeline for one order', async () => {
    const res = await request(ctx.app).get('/activity?orderId=order-a').set('Authorization', bearer(users.alice));
    expect(res.status).toBe(200);
    expect(res.body.items.map((a: { type: string }) => a.type)).toEqual(['ORDER_RECEIVED', 'STOCK_RESERVED', 'ORDER_PROCESSED']);
    expectMatchesSpec(res, '/activity', 'get');
  });

  it("hides other customers' activity", async () => {
    const res = await request(ctx.app).get('/activity?orderId=order-b').set('Authorization', bearer(users.alice));
    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
  });

  it('gives admins a newest-first feed of everything, filterable by type', async () => {
    const all = await request(ctx.app).get('/activity').set('Authorization', bearer(users.admin));
    expect(all.body.items).toHaveLength(5);
    expect(all.body.items[0].type).toBe('ORDER_FAILED');
    const failed = await request(ctx.app).get('/activity?type=ORDER_FAILED').set('Authorization', bearer(users.admin));
    expect(failed.body.items.map((a: { orderId: string }) => a.orderId)).toEqual(['order-b']);
  });

  it('limits results', async () => {
    const res = await request(ctx.app).get('/activity?limit=2').set('Authorization', bearer(users.admin));
    expect(res.body.items).toHaveLength(2);
    const bad = await request(ctx.app).get('/activity?limit=999').set('Authorization', bearer(users.admin));
    expect(bad.status).toBe(400);
  });
});

describe('GET /reports/daily', () => {
  it('returns the summary written by the jobs worker', async () => {
    await ctx.collections.dailySummary.insertOne({
      _id: '2026-01-15',
      date: '2026-01-15',
      ordersByStatus: { PROCESSED: 3, FAILED: 1 },
      orderCount: 4,
      revenueCents: 12000,
      generatedAt: new Date(),
    });
    const res = await request(ctx.app).get('/reports/daily?date=2026-01-15').set('Authorization', bearer(users.admin));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ date: '2026-01-15', orderCount: 4, revenueCents: 12000 });
    expect(res.body).not.toHaveProperty('_id');
    expectMatchesSpec(res, '/reports/daily', 'get');
  });

  it('returns 404 when there is no summary, 400 for a bad date and 403 for customers', async () => {
    const missing = await request(ctx.app).get('/reports/daily?date=2020-01-01').set('Authorization', bearer(users.admin));
    expect(missing.status).toBe(404);
    expectMatchesSpec(missing, '/reports/daily', 'get');
    const bad = await request(ctx.app).get('/reports/daily?date=15-01-2026').set('Authorization', bearer(users.admin));
    expect(bad.status).toBe(400);
    const customer = await request(ctx.app).get('/reports/daily').set('Authorization', bearer(users.alice));
    expect(customer.status).toBe(403);
    expectMatchesSpec(customer, '/reports/daily', 'get');
  });
});

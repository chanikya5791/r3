import { Router } from 'express';
import type { Filter } from 'mongodb';
import { z } from 'zod';
import type { ActivityDoc, Collections } from '../db';
import { notFound } from '../lib/errors';
import { requireRole } from '../middleware/auth';

const activityQuerySchema = z.object({
  orderId: z.string().trim().min(1).optional(),
  type: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const dateSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD') });

export const toActivity = ({ _id, createdAt, ...rest }: ActivityDoc) => ({
  id: _id.toHexString(),
  ...rest,
  data: rest.data ?? {},
  createdAt: createdAt.toISOString(),
});

/** Order activity timeline. Customers only see activity for their own orders. */
export function activityRouter(c: Collections): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const q = activityQuerySchema.parse(req.query);
    const filter: Filter<ActivityDoc> = {};
    if (q.orderId) filter.orderId = q.orderId;
    if (q.type) filter.type = q.type;
    if (req.user!.role !== 'admin') filter.userId = req.user!.id;
    // With an orderId the caller wants a timeline (oldest first); otherwise a feed (newest first).
    const docs = await c.activity
      .find(filter)
      .sort({ createdAt: q.orderId ? 1 : -1, _id: q.orderId ? 1 : -1 })
      .limit(q.limit)
      .toArray();
    res.json({ items: docs.map(toActivity) });
  });
  return router;
}

export function reportsRouter(c: Collections): Router {
  const router = Router();
  router.use(requireRole('admin'));
  router.get('/daily', async (req, res) => {
    const date = req.query.date ? dateSchema.parse(req.query).date : new Date().toISOString().slice(0, 10);
    const doc = await c.dailySummary.findOne({ _id: date });
    if (!doc) throw notFound(`No summary for ${date} yet`);
    const { _id, generatedAt, ...rest } = doc;
    res.json({ ...rest, generatedAt: generatedAt.toISOString() });
  });
  return router;
}

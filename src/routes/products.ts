import { Router } from 'express';
import { z } from 'zod';
import { conflict, notFound } from '../lib/errors';
import { authenticate, requireRole } from '../middleware/auth';
import { DuplicateSkuError, type ProductRepository } from '../productRepository';
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from '../productSchemas';

export function productsRouter(products: ProductRepository, jwtSecret: string): Router {
  const router = Router();
  const adminOnly = [authenticate(jwtSecret), requireRole('admin')];

  router.get('/', async (req, res) => {
    const query = listProductsQuerySchema.parse(req.query);
    const { items, total } = await products.list(query);
    res.json({ items, total, page: query.page, limit: query.limit });
  });

  router.post('/availability', async (req, res) => {
    const { productIds } = z.object({
      productIds: z.array(z.string().regex(/^[a-f0-9]{24}$/)).min(1).max(50),
    }).strict().parse(req.body);
    res.json({ items: await products.availability(productIds) });
  });

  router.get('/:id', async (req, res) => {
    const product = await products.get(req.params.id);
    if (!product) throw notFound('Product not found');
    res.json(product);
  });

  router.get('/:id/stock', async (req, res) => {
    const product = await products.get(req.params.id);
    if (!product) throw notFound('Product not found');
    res.json({ productId: product.id, sku: product.sku, stock: product.stock, inStock: product.stock > 0 });
  });

  router.post('/', ...adminOnly, async (req, res) => {
    const input = createProductSchema.parse(req.body);
    try {
      const product = await products.create(input);
      res.status(201).location(`/products/${product.id}`).json(product);
    } catch (err) {
      if (err instanceof DuplicateSkuError) throw conflict(`A product with SKU ${input.sku} already exists`);
      throw err;
    }
  });

  router.patch('/:id', ...adminOnly, async (req, res) => {
    const input = updateProductSchema.parse(req.body);
    const product = await products.update(String(req.params.id), input);
    if (!product) throw notFound('Product not found');
    res.json(product);
  });

  router.delete('/:id', ...adminOnly, async (req, res) => {
    if (!(await products.delete(String(req.params.id)))) throw notFound('Product not found');
    res.status(204).end();
  });

  return router;
}

export function categoriesRouter(products: ProductRepository): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    res.json({ items: await products.categories() });
  });
  return router;
}

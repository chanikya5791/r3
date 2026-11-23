import { z } from 'zod';
import { paginationSchema } from './lib/pagination';

export const SORTS = ['name', 'price_asc', 'price_desc', 'newest'] as const;

export const createProductSchema = z.object({
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{1,39}$/, 'SKU must be 2-40 letters, digits or dashes'),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).default(''),
  category: z.string().trim().toLowerCase().min(1).max(50),
  priceCents: z.number().int().positive().max(100_000_000),
  stock: z.number().int().min(0).max(1_000_000),
});

export const updateProductSchema = createProductSchema
  .omit({ sku: true })
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field must be provided' });

export const listProductsQuerySchema = paginationSchema.extend({
  category: z.string().trim().toLowerCase().min(1).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  inStock: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: z.enum(SORTS).default('name'),
});

export type CreateProduct = z.infer<typeof createProductSchema>;
export type UpdateProduct = z.infer<typeof updateProductSchema>;
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

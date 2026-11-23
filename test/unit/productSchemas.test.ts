import { describe, expect, it } from 'vitest';
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from '../../src/productSchemas';

const valid = { sku: 'kb-001', name: ' Keyboard ', category: 'Peripherals', priceCents: 4999, stock: 10 };

describe('createProductSchema', () => {
  it('normalises sku, name and category and defaults description', () => {
    expect(createProductSchema.parse(valid)).toEqual({
      sku: 'KB-001',
      name: 'Keyboard',
      description: '',
      category: 'peripherals',
      priceCents: 4999,
      stock: 10,
    });
  });

  it.each([
    [{ priceCents: 0 }, 'priceCents'],
    [{ priceCents: 10.5 }, 'priceCents'],
    [{ priceCents: '100' }, 'priceCents'],
    [{ stock: -1 }, 'stock'],
    [{ stock: 1.5 }, 'stock'],
    [{ sku: 'a' }, 'sku'],
    [{ sku: 'has space' }, 'sku'],
    [{ sku: '-LEADING' }, 'sku'],
    [{ name: '' }, 'name'],
    [{ category: '' }, 'category'],
  ])('rejects %j', (override, field) => {
    const result = createProductSchema.safeParse({ ...valid, ...override });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0].path[0]).toBe(field);
  });
});

describe('updateProductSchema', () => {
  it('accepts a partial update', () => {
    expect(updateProductSchema.parse({ stock: 0 })).toEqual({ stock: 0 });
  });
  it('rejects an empty body', () => {
    expect(updateProductSchema.safeParse({}).success).toBe(false);
  });
  it('rejects changing the sku or unknown fields', () => {
    expect(updateProductSchema.safeParse({ sku: 'NEW-1' }).success).toBe(false);
    expect(updateProductSchema.safeParse({ colour: 'red' }).success).toBe(false);
  });
});

describe('listProductsQuerySchema', () => {
  it('has defaults', () => {
    expect(listProductsQuerySchema.parse({})).toEqual({ page: 1, limit: 20, sort: 'name' });
  });
  it('parses inStock and lower-cases category', () => {
    expect(listProductsQuerySchema.parse({ inStock: 'false', category: 'Books' })).toMatchObject({
      inStock: false,
      category: 'books',
    });
  });
  it('rejects unknown sort orders', () => {
    expect(listProductsQuerySchema.safeParse({ sort: 'random' }).success).toBe(false);
  });
});

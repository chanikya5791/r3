import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { parseId, toProduct } from '../../src/productRepository';

describe('parseId', () => {
  it('accepts 24-char hex ids', () => {
    const id = new ObjectId().toHexString();
    expect(parseId(id)?.toHexString()).toBe(id);
  });
  it.each(['', '123', 'zzzzzzzzzzzzzzzzzzzzzzzz', `${new ObjectId().toHexString()}0`])('rejects %s', (id) => {
    expect(parseId(id)).toBeNull();
  });
});

describe('toProduct', () => {
  it('maps _id to id and dates to ISO strings', () => {
    const _id = new ObjectId();
    const d = new Date('2026-01-02T03:04:05.000Z');
    const p = toProduct({ _id, sku: 'A1', name: 'n', description: '', category: 'c', priceCents: 1, stock: 2, createdAt: d, updatedAt: d });
    expect(p).toEqual({ id: _id.toHexString(), sku: 'A1', name: 'n', description: '', category: 'c', priceCents: 1, stock: 2, createdAt: d.toISOString(), updatedAt: d.toISOString() });
    expect(p).not.toHaveProperty('_id');
  });
});

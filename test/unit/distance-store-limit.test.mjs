// The most the distance cache keeps on disk follows the origin's storage quota (#621): a share
// of it, never under the floor the cache has always had, and the floor where the browser gives
// no usable estimate (Firefox and WebKit in some versions, private modes that throw).
import test from 'node:test';
import assert from 'node:assert';
import { FLOOR_BYTES, CEILING_BYTES, QUOTA_SHARE, storeLimit, storageQuota, pairsIn } from '../../src/distance-store.js';

const GB = 1024 ** 3;

test('the floor is the 2 GB the cache has always kept', () => {
  assert.strictEqual(FLOOR_BYTES, 2 * GB);
});

test('a small quota gets the floor', () => {
  assert.strictEqual(storeLimit(0), FLOOR_BYTES);
  assert.strictEqual(storeLimit(GB), FLOOR_BYTES);
  assert.strictEqual(storeLimit(2 * GB), FLOOR_BYTES);
  assert.strictEqual(storeLimit(3 * GB), 2 * GB);
});

test('a large quota gets its share, above the floor', () => {
  assert.strictEqual(QUOTA_SHARE, 0.5);
  assert.strictEqual(storeLimit(10 * GB), 5 * GB);
  assert.strictEqual(storeLimit(30 * GB), 15 * GB);
});

test('a very large quota stops at the ceiling (#621)', () => {
  assert.strictEqual(CEILING_BYTES, 16 * GB);
  assert.strictEqual(storeLimit(32 * GB), 16 * GB);
  assert.strictEqual(storeLimit(100 * GB), 16 * GB);
  assert.strictEqual(storeLimit(10_000 * GB), 16 * GB);
});

test('a missing, non-finite or non-numeric quota gets the floor', () => {
  for (const quota of [null, undefined, NaN, Infinity, -Infinity, '10', {}]) {
    assert.strictEqual(storeLimit(quota), FLOOR_BYTES, String(quota));
  }
});

test('the limit is a whole number of bytes', () => {
  assert.strictEqual(Number.isInteger(storeLimit(10 * GB + 3)), true);
});

test('50,000 sequences fit one metric within a 10 GB quota, and not two', () => {
  const bytes = metrics => 4 * pairsIn(50000, 0, 50000) * metrics;
  assert.ok(bytes(1) <= storeLimit(10 * GB));
  assert.ok(bytes(2) > storeLimit(10 * GB));
});

test('storageQuota reads the quota from navigator.storage.estimate()', async () => {
  const env = { navigator: { storage: { estimate: async () => ({ usage: 1, quota: 10 * GB }) } } };
  assert.strictEqual(await storageQuota(env), 10 * GB);
});

test('storageQuota is null where estimate() is missing', async () => {
  assert.strictEqual(await storageQuota({}), null);
  assert.strictEqual(await storageQuota({ navigator: {} }), null);
  assert.strictEqual(await storageQuota({ navigator: { storage: {} } }), null);
});

test('storageQuota is null where estimate() throws or gives no number', async () => {
  const throws = { navigator: { storage: { estimate: async () => { throw new Error('private mode'); } } } };
  assert.strictEqual(await storageQuota(throws), null);
  const noNumber = { navigator: { storage: { estimate: async () => ({ usage: 1 }) } } };
  assert.strictEqual(await storageQuota(noNumber), null);
  const infinite = { navigator: { storage: { estimate: async () => ({ quota: Infinity }) } } };
  assert.strictEqual(await storageQuota(infinite), null);
});

test('storageQuota is null where estimate() is not a function', async () => {
  assert.strictEqual(await storageQuota({ navigator: { storage: { estimate: 'no' } } }), null);
});

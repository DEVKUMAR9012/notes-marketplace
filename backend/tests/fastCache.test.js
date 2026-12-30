'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { FastLRUCache, publicCache, userCache, invalidateUser, invalidateProfile } = require('../utils/fastCache');

describe('FastLRUCache', () => {
  it('stores, returns HIT, and evicts least-recently-used entries', () => {
    const cache = new FastLRUCache({ maxSize: 2, defaultTtlMs: 5000 });
    cache.set('ns', 'a', 1);
    cache.set('ns', 'b', 2);
    assert.equal(cache.get('ns', 'a'), 1); // touches 'a', so 'b' becomes LRU
    cache.set('ns', 'c', 3); // evicts 'b'
    assert.equal(cache.get('ns', 'b'), undefined);
    assert.equal(cache.get('ns', 'a'), 1);
    assert.equal(cache.get('ns', 'c'), 3);
    assert.equal(cache.getStats().evictions, 1);
  });

  it('coalesces concurrent cold misses into a single loader call', async () => {
    const cache = new FastLRUCache({ maxSize: 10, defaultTtlMs: 5000 });
    let calls = 0;
    const loader = async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 30));
      return { ok: true };
    };
    const results = await Promise.all(
      Array.from({ length: 20 }, () => cache.getOrLoad('notes', 'list', loader))
    );
    assert.equal(calls, 1);
    assert.equal(results.every((r) => r.value.ok === true), true);
    assert.equal(cache.getStats().coalesced, 19);
  });

  it('invalidates namespaces in O(1) without stale in-flight pollution', async () => {
    const cache = new FastLRUCache({ maxSize: 10, defaultTtlMs: 5000 });
    let resolveSlow;
    const slowPromise = cache.getOrLoad(
      'notes',
      'stats',
      () => new Promise((r) => { resolveSlow = r; })
    );
    // Mutation happens before the old query finishes
    cache.invalidateNamespace('notes');
    const fresh = await cache.getOrLoad('notes', 'stats', async () => 'new-value');
    resolveSlow('stale-value');
    await slowPromise;

    const after = await cache.getOrLoad('notes', 'stats', async () => 'unexpected');
    assert.equal(fresh.value, 'new-value');
    assert.equal(after.value, 'new-value');
    assert.equal(after.status, 'HIT');
  });

  it('serves stale data immediately during SWR window and refreshes asynchronously', async () => {
    const cache = new FastLRUCache({ maxSize: 10 });
    let version = 1;
    const r1 = await cache.getOrLoad('ns', 'k', async () => `v${version}`, { ttlMs: 25, swrMs: 500 });
    assert.equal(r1.value, 'v1');
    assert.equal(r1.status, 'MISS');

    await new Promise((r) => setTimeout(r, 40));
    version = 2;
    const r2 = await cache.getOrLoad('ns', 'k', async () => `v${version}`, { ttlMs: 500, swrMs: 500 });
    assert.equal(r2.value, 'v1');
    assert.equal(r2.status, 'STALE');

    await new Promise((r) => setTimeout(r, 25));
    const r3 = await cache.getOrLoad('ns', 'k', async () => 'never', { ttlMs: 500, swrMs: 500 });
    assert.equal(r3.value, 'v2');
    assert.equal(r3.status, 'HIT');
  });

  it('invalidates shared userCache and profile cache helpers', () => {
    userCache.set('auth', 'u1', { _id: 'u1' });
    publicCache.set('profile', 'u1', { user: { _id: 'u1' } });
    invalidateUser('u1');
    invalidateProfile('u1');
    assert.equal(userCache.get('auth', 'u1'), undefined);
    assert.equal(publicCache.get('profile', 'u1'), undefined);
  });
});

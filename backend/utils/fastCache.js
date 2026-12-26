'use strict';

/**
 * High-performance bounded LRU + TTL + Stale-While-Revalidate (SWR) cache
 * with single-flight request coalescing and O(1) namespace invalidation.
 *
 * Complexities:
 *   - get / set / del / evict : O(1) using JS Map insertion order
 *   - invalidateNamespace     : O(1) via generation counter (also prevents stale in-flight writes)
 *   - memory                  : strictly bounded by maxSize
 */
class FastLRUCache {
  constructor({ maxSize = 500, defaultTtlMs = 30_000, defaultSwrMs = 0 } = {}) {
    this.maxSize = maxSize;
    this.defaultTtlMs = defaultTtlMs;
    this.defaultSwrMs = defaultSwrMs;
    this.store = new Map();       // fullKey -> { value, expiresAt, staleUntil }
    this.namespaces = new Map();  // namespace -> generation integer
    this.inFlight = new Map();    // fullKey -> Promise
    this.stats = { hits: 0, misses: 0, swr: 0, coalesced: 0, sets: 0, evictions: 0 };
  }

  _gen(namespace) {
    return this.namespaces.get(namespace) || 0;
  }

  _fullKey(namespace, key) {
    return `${namespace}:v${this._gen(namespace)}:${key}`;
  }

  _touch(fullKey, entry) {
    this.store.delete(fullKey);
    this.store.set(fullKey, entry);
  }

  get(namespace, key) {
    const fullKey = this._fullKey(namespace, key);
    const entry = this.store.get(fullKey);
    if (!entry) return undefined;
    const now = Date.now();
    if (now >= entry.expiresAt) {
      if (now >= entry.staleUntil) {
        this.store.delete(fullKey);
      }
      return undefined;
    }
    this._touch(fullKey, entry);
    this.stats.hits++;
    return entry.value;
  }

  set(namespace, key, value, { ttlMs = this.defaultTtlMs, swrMs = this.defaultSwrMs } = {}) {
    if (value === undefined) return value;
    const fullKey = this._fullKey(namespace, key);
    const now = Date.now();
    if (!this.store.has(fullKey) && this.store.size >= this.maxSize) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
        this.stats.evictions++;
      }
    }
    this.store.delete(fullKey);
    this.store.set(fullKey, {
      value,
      expiresAt: now + ttlMs,
      staleUntil: now + ttlMs + Math.max(0, swrMs),
    });
    this.stats.sets++;
    return value;
  }

  del(namespace, key) {
    const fullKey = this._fullKey(namespace, key);
    this.inFlight.delete(fullKey);
    return this.store.delete(fullKey);
  }

  /**
   * O(1) invalidation of every key in a namespace.
   * Any in-flight query started under the old generation writes only to the old
   * key version and cannot pollute reads after this call.
   */
  invalidateNamespace(namespace) {
    this.namespaces.set(namespace, this._gen(namespace) + 1);
  }

  clear() {
    this.store.clear();
    this.inFlight.clear();
    this.namespaces.clear();
  }

  _runSingleFlight(fullKey, loader, opts) {
    const existing = this.inFlight.get(fullKey);
    if (existing) {
      this.stats.coalesced++;
      return existing;
    }

    const p = Promise.resolve()
      .then(loader)
      .then((value) => {
        if (value !== undefined) {
          const ttlMs = opts.ttlMs ?? this.defaultTtlMs;
          const swrMs = opts.swrMs ?? this.defaultSwrMs;
          const now = Date.now();
          if (!this.store.has(fullKey) && this.store.size >= this.maxSize) {
            const oldestKey = this.store.keys().next().value;
            if (oldestKey !== undefined) {
              this.store.delete(oldestKey);
              this.stats.evictions++;
            }
          }
          this.store.delete(fullKey);
          this.store.set(fullKey, {
            value,
            expiresAt: now + ttlMs,
            staleUntil: now + ttlMs + Math.max(0, swrMs),
          });
          this.stats.sets++;
        }
        return value;
      })
      .finally(() => {
        this.inFlight.delete(fullKey);
      });

    this.inFlight.set(fullKey, p);
    return p;
  }

  /**
   * Fetch from cache or run loader with single-flight coalescing + optional SWR.
   * Returns { value, status: 'HIT' | 'STALE' | 'MISS' }.
   */
  async getOrLoad(namespace, key, loader, opts = {}) {
    const fullKey = this._fullKey(namespace, key);
    const entry = this.store.get(fullKey);
    const now = Date.now();

    if (entry) {
      if (now < entry.expiresAt) {
        this._touch(fullKey, entry);
        this.stats.hits++;
        return { value: entry.value, status: 'HIT' };
      }
      if (now < entry.staleUntil) {
        this._touch(fullKey, entry);
        this.stats.swr++;
        // Refresh asynchronously in background (single-flight deduped)
        this._runSingleFlight(fullKey, loader, opts).catch(() => {});
        return { value: entry.value, status: 'STALE' };
      }
      this.store.delete(fullKey);
    }

    this.stats.misses++;
    const value = await this._runSingleFlight(fullKey, loader, opts);
    return { value, status: 'MISS' };
  }

  getStats() {
    const totalReads = this.stats.hits + this.stats.swr + this.stats.misses;
    return {
      size: this.store.size,
      maxSize: this.maxSize,
      inFlight: this.inFlight.size,
      hitRate: totalReads > 0
        ? Number((((this.stats.hits + this.stats.swr) / totalReads) * 100).toFixed(1))
        : 0,
      ...this.stats,
    };
  }
}

// Public read cache (notes lists, stats, category stats, banners)
const publicCache = new FastLRUCache({
  maxSize: 500,
  defaultTtlMs: 30_000,
  defaultSwrMs: 120_000,
});

// Hot auth-user cache (skips Atlas round-trip on repeated authenticated API calls)
const userCache = new FastLRUCache({
  maxSize: 2000,
  defaultTtlMs: 15_000,
  defaultSwrMs: 0,
});

const invalidateUser = (userId) => {
  if (!userId) return;
  userCache.del('auth', String(userId));
};

const invalidateNotesCache = () => {
  publicCache.invalidateNamespace('notes');
  publicCache.invalidateNamespace('profile');
};
const invalidateBannersCache = () => publicCache.invalidateNamespace('banners');
const invalidateProfile = (userId) => {
  if (!userId) return;
  publicCache.del('profile', String(userId));
};

module.exports = {
  FastLRUCache,
  publicCache,
  userCache,
  invalidateUser,
  invalidateNotesCache,
  invalidateBannersCache,
  invalidateProfile,
};

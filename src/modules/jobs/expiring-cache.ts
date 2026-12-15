/**
 * Shares one pending or recent load per key, so concurrent viewers trigger one
 * read. Holds at most `maxEntries` keys, dropping the least recently used.
 */
export class ExpiringCache<V> {
  // Map order is recency: a hit moves its key to the end, eviction takes the first.
  private readonly entries = new Map<string, { expiresAt: number; value: Promise<V> }>();

  constructor(private readonly maxEntries: number) {}

  /** The value cached under `key`, or a new `load()`, kept `ttlMs`, when it is missing or expired. */
  get(key: string, ttlMs: number, load: () => Promise<V>): Promise<V> {
    const hit = this.entries.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      this.remember(key, hit);
      return hit.value;
    }
    const entry = { expiresAt: Date.now() + ttlMs, value: load() };
    this.remember(key, entry);
    // A failed load is not kept, so the next request tries again; a newer load
    // that replaced it in the meantime stays.
    entry.value.catch(() => {
      if (this.entries.get(key) === entry) this.entries.delete(key);
    });
    return entry.value;
  }

  private remember(key: string, entry: { expiresAt: number; value: Promise<V> }) {
    this.entries.delete(key);
    this.entries.set(key, entry);
    const oldest = this.entries.keys().next().value;
    if (this.entries.size > this.maxEntries && oldest !== undefined) this.entries.delete(oldest);
  }
}

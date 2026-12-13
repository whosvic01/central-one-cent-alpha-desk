/**
 * Anti-burn cache.
 *
 * The fastest way for an agent to burn a micropayment budget is
 * asking the same question twice. Identical resource+params within
 * the TTL are served from memory at $0, and the ledger records the
 * cache hit so the receipt shows what was saved. Only real (paid or
 * free-200) payloads are cached — never dry-run notes.
 */

export interface CacheEntry<T> {
  value: T;
  storedAtMs: number;
}

export class ResponseCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  hits = 0;
  misses = 0;

  constructor(
    readonly ttlMs: number = Number(process.env.BIQ_CACHE_TTL_MS ?? "300000"), // 5 min
    private readonly now: () => number = Date.now,
  ) {}

  static key(resourceId: string, path: string, params?: Record<string, string>): string {
    const qs = params
      ? Object.entries(params).sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${k}=${v}`).join("&")
      : "";
    return `${resourceId}|${path}|${qs}`;
  }

  get(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) { this.misses++; return undefined; }
    if (this.now() - entry.storedAtMs > this.ttlMs) {
      this.store.delete(key);
      this.misses++;
      return undefined;
    }
    this.hits++;
    return entry.value;
  }

  set(key: string, value: T): void {
    this.store.set(key, { value, storedAtMs: this.now() });
  }

  get size(): number { return this.store.size; }
}

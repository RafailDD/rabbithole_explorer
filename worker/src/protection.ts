export class ByteCache<T extends { at: number }> {
  private entries = new Map<string, { value: T; bytes: number; sequence: number }>();
  private total = 0;
  private sequence = 0;
  private readonly maxBytes: number;
  private readonly byteSize: (value: T) => number;

  constructor(maxBytes: number, byteSize: (value: T) => number) {
    if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new Error("cache size must be positive");
    this.maxBytes = maxBytes;
    this.byteSize = byteSize;
  }

  get(key: string): T | undefined {
    return this.entries.get(key)?.value;
  }

  set(key: string, value: T): boolean {
    const bytes = this.byteSize(value);
    if (!Number.isFinite(bytes) || bytes < 0) throw new Error("invalid cache entry size");
    if (bytes > this.maxBytes) return false;
    this.delete(key);
    while (this.entries.size && this.total + bytes > this.maxBytes) {
      let oldestKey: string | undefined;
      let oldest: { value: T; bytes: number; sequence: number } | undefined;
      for (const [candidateKey, entry] of this.entries) {
        if (!oldest || entry.value.at < oldest.value.at || (entry.value.at === oldest.value.at && entry.sequence < oldest.sequence)) {
          oldestKey = candidateKey;
          oldest = entry;
        }
      }
      if (oldestKey !== undefined) this.delete(oldestKey);
    }
    this.entries.set(key, { value, bytes, sequence: ++this.sequence });
    this.total += bytes;
    return true;
  }

  delete(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.total -= entry.bytes;
  }

  get totalBytes(): number {
    return this.total;
  }

  get size(): number {
    return this.entries.size;
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }
}

export class MemoryRateLimiter {
  private entries = new Map<string, { count: number; resetAt: number; seenAt: number }>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxVisitors: number;
  private readonly now: () => number;

  constructor(limit: number, windowMs: number, maxVisitors = 10000, now: () => number = Date.now) {
    if (!Number.isInteger(limit) || limit <= 0 || !Number.isFinite(windowMs) || windowMs <= 0 || !Number.isInteger(maxVisitors) || maxVisitors <= 0) throw new Error("invalid rate-limit configuration");
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxVisitors = maxVisitors;
    this.now = now;
  }

  get size(): number {
    return this.entries.size;
  }

  check(key: string): { allowed: boolean; retryAfter: number } {
    const now = this.now();
    let entry = this.entries.get(key);
    if (entry && now >= entry.resetAt) {
      this.entries.delete(key);
      entry = undefined;
    }
    if (!entry) {
      if (this.entries.size >= this.maxVisitors) {
        let oldestKey: string | undefined;
        let oldestAt = Infinity;
        for (const [candidateKey, candidate] of this.entries) {
          if (candidate.seenAt < oldestAt) {
            oldestKey = candidateKey;
            oldestAt = candidate.seenAt;
          }
        }
        if (oldestKey !== undefined) this.entries.delete(oldestKey);
      }
      entry = { count: 0, resetAt: now + this.windowMs, seenAt: now };
      this.entries.set(key, entry);
    }
    entry.seenAt = now;
    if (entry.count >= this.limit) return { allowed: false, retryAfter: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    entry.count++;
    return { allowed: true, retryAfter: 0 };
  }
}

export async function visitorHash(address: string, salt: string): Promise<string> {
  if (!address) return "anonymous";
  const input = new TextEncoder().encode(`${salt}:${address}`);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export const BUDGET_PROVIDERS = ["windy", "firms", "openaq", "geocaching"] as const;
export type BudgetProvider = (typeof BUDGET_PROVIDERS)[number];
export type BudgetLimits = Record<BudgetProvider, number>;
export const DEFAULT_BUDGET_LIMITS: BudgetLimits = { windy: 1000, firms: 1000, openaq: 5000, geocaching: 1000 };

export interface BudgetStore {
  get(provider: BudgetProvider, day: string): number;
  set(provider: BudgetProvider, day: string, used: number): void;
  deleteBefore(day: string): void;
}

export interface BudgetDecision {
  allowed: boolean;
  provider: BudgetProvider;
  used: number;
  limit: number;
  retryAfter: number;
}

export function secondsUntilNextUtcDay(now: number): number {
  const date = new Date(now);
  const next = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

export class DailyBudget {
  private readonly store: BudgetStore;
  private readonly limits: BudgetLimits;
  private readonly now: () => number;

  constructor(store: BudgetStore, limits: BudgetLimits = DEFAULT_BUDGET_LIMITS, now: () => number = Date.now) {
    this.store = store;
    this.limits = limits;
    this.now = now;
  }

  consume(provider: BudgetProvider, cost = 1): BudgetDecision {
    if (!BUDGET_PROVIDERS.includes(provider) || !Number.isInteger(cost) || cost < 1 || cost > 100) throw new Error("invalid budget request");
    const now = this.now();
    const day = new Date(now).toISOString().slice(0, 10);
    const limit = this.limits[provider];
    if (!Number.isInteger(limit) || limit <= 0) throw new Error("invalid budget limit");
    this.store.deleteBefore(day);
    const used = this.store.get(provider, day);
    if (used + cost > limit) return { allowed: false, provider, used, limit, retryAfter: secondsUntilNextUtcDay(now) };
    const updated = used + cost;
    this.store.set(provider, day, updated);
    return { allowed: true, provider, used: updated, limit, retryAfter: 0 };
  }
}

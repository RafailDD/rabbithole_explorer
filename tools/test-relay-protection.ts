import assert from "node:assert/strict";
import { MAX_AIRCRAFT_DISTANCE_NM, normalizeAircraftDistance, normalizeAircraftPath, normalizeBox, normalizeCenter, validateFireDays, validateGeocacheRadius, zoomForBox } from "../shared/relay-query.ts";
import { ByteCache, DailyBudget, MemoryRateLimiter, visitorHash, type BudgetProvider, type BudgetStore } from "../worker/src/protection.ts";

let failed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
  }
};
const throws = (fn: () => unknown, pattern: RegExp) => assert.throws(fn, pattern);

await test("zoom-grid boxes reuse the same answer for small moves", () => {
  assert.equal(normalizeBox("4.1001,51.9501,4.1002,51.9502", 12), "4.100,51.950,4.101,51.951");
  assert.equal(normalizeBox("4.1003,51.9503,4.1004,51.9504", 12), "4.100,51.950,4.101,51.951");
  assert.equal(normalizeBox("4.04,51.94,4.06,51.96", 6), "4.0,51.9,4.1,52.0");
});

await test("boxes reject invalid order, world overflow and excessive span", () => {
  throws(() => normalizeBox("4,52,3,51", 9), /order/);
  throws(() => normalizeBox("-181,51,4,52", 9), /outside the world/);
  throws(() => normalizeBox("4,51,40,52", 9), /zoom in/);
  throws(() => normalizeBox("4,nope,5,52", 9), /invalid bounding box/);
});

await test("browser clamping accepts edge views but not a view entirely outside the world", () => {
  assert.equal(normalizeBox([-190, 51.95, -179, 52.95], 9, 20, true), "-180.00,51.95,-179.00,52.95");
  throws(() => normalizeBox([-200, 51, -190, 52], 9, 20, true), /outside the world/);
});

await test("centres and aircraft paths are normalized and validated", () => {
  assert.deepEqual(normalizeCenter(51.9501, 4.1001, 12), { lat: 51.95, lon: 4.1 });
  throws(() => normalizeCenter(91, 4, 9), /outside the world/);
  assert.equal(normalizeAircraftPath("/v2/lat/51.9501/lon/4.1001/dist/24.2", 12), "/v2/lat/51.950/lon/4.100/dist/25");
  assert.equal(normalizeAircraftPath("/api/v3/lat/51.9501/lon/4.1001/dist/24.2", 12), "/api/v3/lat/51.950/lon/4.100/dist/25");
  assert.equal(normalizeAircraftPath("/v2/hex/407462", 9), "/v2/hex/407462");
  assert.equal(normalizeAircraftPath("/40/trace_full_407462.json", 9), "/40/trace_full_407462.json");
  assert.equal(normalizeAircraftPath("/v2/lat/91/lon/4/dist/25", 9), null);
  assert.equal(normalizeAircraftPath("/v2/lat/51/lon/4/dist/251", 9), null);
  assert.equal(normalizeAircraftDistance(MAX_AIRCRAFT_DISTANCE_NM, 3), MAX_AIRCRAFT_DISTANCE_NM);
});

await test("FIRMS days and geocache radius enforce provider and relay limits", () => {
  assert.equal(validateFireDays(1), 1);
  assert.equal(validateFireDays(5), 5);
  for (const days of [0, 6, 1.5]) throws(() => validateFireDays(days), /1–5/);
  assert.equal(validateGeocacheRadius(1), 1);
  assert.equal(validateGeocacheRadius(50), 50);
  for (const radius of [0, 51, 1.5]) throws(() => validateGeocacheRadius(radius), /1–50/);
  assert.equal(zoomForBox("4,51,4.01,51.01"), 12);
});

await test("byte cache evicts the oldest entry first without clearing the rest", () => {
  const cache = new ByteCache<{ at: number; body: string }>(8, (entry) => new TextEncoder().encode(entry.body).length);
  cache.set("a", { at: 30, body: "aaaa" });
  cache.set("b", { at: 20, body: "bbbb" });
  cache.set("c", { at: 40, body: "cccc" });
  assert.deepEqual(cache.keys(), ["a", "c"]);
  assert.equal(cache.get("b"), undefined);
  assert.equal(cache.totalBytes, 8);
  cache.set("d", { at: 50, body: "dddd" });
  assert.deepEqual(cache.keys(), ["c", "d"]);
  assert.equal(cache.totalBytes, 8);
});

await test("byte cache refuses oversized entries and accounts for replacements", () => {
  const cache = new ByteCache<{ at: number; body: string }>(8, (entry) => entry.body.length);
  cache.set("a", { at: 1, body: "aaaa" });
  assert.equal(cache.set("huge", { at: 2, body: "123456789" }), false);
  assert.equal(cache.get("a")?.body, "aaaa");
  assert.equal(cache.totalBytes, 4);
  cache.set("a", { at: 3, body: "bbbbbbbb" });
  assert.equal(cache.size, 1);
  assert.equal(cache.totalBytes, 8);
});

await test("in-memory rate limit is per visitor and resets after the window", () => {
  let now = 0;
  const limiter = new MemoryRateLimiter(2, 60000, 10, () => now);
  assert.equal(limiter.check("a").allowed, true);
  assert.equal(limiter.check("a").allowed, true);
  assert.deepEqual(limiter.check("a"), { allowed: false, retryAfter: 60 });
  assert.equal(limiter.check("b").allowed, true);
  now = 60000;
  assert.equal(limiter.check("a").allowed, true);
});

await test("rate-limiter memory stays bounded", () => {
  let now = 0;
  const limiter = new MemoryRateLimiter(10, 60000, 1, () => now);
  limiter.check("a");
  now = 1;
  limiter.check("b");
  assert.equal(limiter.size, 1);
});

await test("visitor hashes are salted and contain no raw address", async () => {
  const address = "192.0.2.10";
  const first = await visitorHash(address, "salt-one");
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(first, await visitorHash(address, "salt-one"));
  assert.notEqual(first, await visitorHash(address, "salt-two"));
  assert.equal(first.includes(address), false);
  assert.equal(await visitorHash("", "salt"), "anonymous");
});

class MemoryBudgetStore implements BudgetStore {
  values = new Map<string, number>();
  get(provider: BudgetProvider, day: string): number {
    return this.values.get(`${provider}/${day}`) ?? 0;
  }
  set(provider: BudgetProvider, day: string, used: number): void {
    this.values.set(`${provider}/${day}`, used);
  }
  deleteBefore(day: string): void {
    for (const key of this.values.keys()) if (key.split("/")[1] < day) this.values.delete(key);
  }
}

await test("daily budgets are per provider, atomic and reset on the next UTC day", () => {
  let now = Date.parse("2026-12-23T23:59:59Z");
  const store = new MemoryBudgetStore();
  const budget = new DailyBudget(store, { windy: 2, firms: 2, openaq: 2, geocaching: 2 }, () => now);
  assert.equal(budget.consume("windy").allowed, true);
  assert.equal(budget.consume("windy").allowed, true);
  const denied = budget.consume("windy");
  assert.equal(denied.allowed, false);
  assert.equal(denied.used, 2);
  assert.equal(denied.retryAfter, 1);
  assert.equal(budget.consume("firms").allowed, true);
  now += 2000;
  assert.equal(budget.consume("windy").used, 1);
  assert.equal(store.values.has("windy/2026-12-23"), false);
});

await test("a multi-call budget denial does not partially consume the allowance", () => {
  const store = new MemoryBudgetStore();
  const budget = new DailyBudget(store, { windy: 3, firms: 3, openaq: 3, geocaching: 3 }, () => Date.parse("2026-12-23T12:00:00Z"));
  assert.equal(budget.consume("openaq", 2).used, 2);
  assert.equal(budget.consume("openaq", 2).allowed, false);
  assert.equal(store.get("openaq", "2026-12-23"), 2);
  throws(() => budget.consume("openaq", 0), /invalid budget request/);
});

if (failed) {
  console.error(`${failed} relay-protection test(s) failed`);
  process.exitCode = 1;
} else {
  console.log("All relay-protection tests passed");
}

import assert from "node:assert/strict";
import { DIRECT_SOURCES, SITE_ORIGIN, USER_AGENT, runChecks } from "./check-feeds.mjs";

const NOW = Date.parse("2026-12-23T12:00:00Z");
let failed = 0;
const test = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
};
const source = (overrides = {}) => ({ id: "test", kind: "direct", url: "https://example.test/feed", validate: () => ({ detail: "valid" }), ...overrides });
const response = (body = "{}", status = 200) => new Response(body, { status, headers: { "content-type": "application/json" } });
const one = async (definition, fetchImpl, now = () => NOW) => (await runChecks({ sources: [definition], fetchImpl, now })).results[0];

await test("fresh valid answer is OK", async () => {
  const result = await one(source(), async () => response());
  assert.equal(result.verdict, "OK");
  assert.equal(result.message, "valid");
});

await test("slow answer is SLOW", async () => {
  let calls = 0;
  const result = await one(source(), async () => response(), () => calls++ === 0 ? 0 : 10000);
  assert.equal(result.verdict, "SLOW");
  assert.equal(result.durationMs, 10000);
});

await test("old answer is STALE", async () => {
  const result = await one(source({ maxAgeSeconds: 10, validate: (text, now) => ({ detail: "old", time: now - 20000 }) }), async () => response());
  assert.equal(result.verdict, "STALE");
  assert.ok(result.ageSeconds >= 20);
});

await test("schema mismatch is CHANGED FORMAT", async () => {
  const usgs = DIRECT_SOURCES.find((entry) => entry.id === "usgs");
  const result = await one({ ...usgs, kind: "direct", url: "https://example.test/usgs" }, async () => response('{"type":"FeatureCollection","features":[],"metadata":{}}'));
  assert.equal(result.verdict, "CHANGED FORMAT");
});

await test("network failure is DOWN", async () => {
  const result = await one(source(), async () => { throw new Error("socket failed"); });
  assert.equal(result.verdict, "DOWN");
  assert.match(result.message, /socket failed/);
});

await test("relay 404 means relay needs deploying", async () => {
  const result = await one(source({ kind: "relay", url: "https://relay.test/missing" }), async () => response("not found", 404));
  assert.equal(result.verdict, "DOWN");
  assert.match(result.message, /relay needs deploying/);
});

await test("relay key 503 is SKIPPED with key missing", async () => {
  const result = await one(source({ kind: "relay", url: "https://relay.test/keyed" }), async () => response('{"error":"relay has no Windy key"}', 503));
  assert.equal(result.verdict, "SKIPPED");
  assert.match(result.message, /key missing/);
});

await test("keyed direct source is SKIPPED without a request", async () => {
  let called = false;
  const result = await one(source({ requiresKey: true }), async () => { called = true; return response(); });
  assert.equal(result.verdict, "SKIPPED");
  assert.equal(called, false);
});

await test("relay uses the site Origin and project User-Agent", async () => {
  let headers;
  const result = await one(source({ kind: "relay", url: "https://relay.test/feed" }), async (url, init) => { headers = init.headers; return response(); });
  assert.equal(result.verdict, "OK");
  assert.equal(headers.origin, SITE_ORIGIN);
  assert.equal(headers["user-agent"], USER_AGENT);
});

await test("output redacts key-like query values", async () => {
  const result = await one(source({ url: "https://example.test/feed?consumer_key=secret-value" }), async () => response());
  assert.ok(!result.url.includes("secret-value"));
  assert.match(result.url, /redacted/);
  assert.ok(!JSON.stringify(result).includes("secret-value"));
});

if (failed) {
  console.error(`${failed} feed checker test(s) failed`);
  process.exitCode = 1;
} else {
  console.log("All feed checker tests passed");
}

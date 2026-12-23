import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { cspHasOrigin } from "../src/csp.ts";

const source = readFileSync(new URL("../public/csp-bootstrap.js", import.meta.url), "utf8");

function bootstrap(saved: Record<string, string>, hosted = ""): string {
  const appended: { attributes: Record<string, string> }[] = [];
  const document = {
    querySelector: (selector: string) => selector === 'meta[name="rhe-relay"]' ? { getAttribute: () => hosted } : null,
    createElement: () => ({
      attributes: {} as Record<string, string>,
      setAttribute(name: string, value: string) { this.attributes[name] = value; },
    }),
    head: { appendChild: (meta: { attributes: Record<string, string> }) => appended.push(meta) },
  };
  const localStorage = { getItem: (key: string) => saved[key] ?? null };
  runInNewContext(source, { document, localStorage, URL });
  assert.equal(appended.length, 1);
  assert.equal(appended[0].attributes["http-equiv"], "Content-Security-Policy");
  assert.ok("data-csp-full" in appended[0].attributes);
  return appended[0].attributes.content;
}

const policy = bootstrap({
  "rhe.relay.url": "https://relay.example/some/path",
  "rhe.antenna.url": "http://decoder.example:9000/data/aircraft.json",
}, "https://hosted.example");
assert.ok(cspHasOrigin(policy, "connect-src", "https://relay.example"));
assert.ok(cspHasOrigin(policy, "connect-src", "wss://relay.example"));
assert.ok(cspHasOrigin(policy, "connect-src", "http://decoder.example:9000"));
assert.ok(!cspHasOrigin(policy, "connect-src", "ws://decoder.example:9000"));
assert.ok(cspHasOrigin(policy, "connect-src", "https://hosted.example"));
assert.ok(cspHasOrigin(policy, "connect-src", "wss://hosted.example"));
assert.ok(cspHasOrigin(policy, "img-src", "https://imgproxy.windy.com"));
assert.ok(cspHasOrigin(policy, "frame-src", "https://webcams.windy.com"));
assert.ok(cspHasOrigin(policy, "frame-src", "https://www.youtube-nocookie.com"));
assert.ok(!cspHasOrigin(policy, "connect-src", "https://relay.example.evil"));
assert.ok(policy.includes("script-src 'self';"));
assert.ok(policy.includes("object-src 'none';"));

const invalid = bootstrap({ "rhe.relay.url": "javascript:alert(1)", "rhe.antenna.url": "file:///etc/passwd" });
assert.ok(!invalid.includes("javascript:"));
assert.ok(!invalid.includes("file:"));

console.log("PASS  CSP bootstrap creates a restrictive meta policy with validated saved origins");

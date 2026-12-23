import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const children = [];
const directory = mkdtempSync(join(tmpdir(), "rhe-worker-test-"));
const logs = [];
let failures = 0;

function check(condition, name, detail = "") {
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` (${detail})` : ""}`);
  if (!condition) failures++;
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  const port = address.port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function start(command, args, options, name) {
  const path = join(directory, `${name}.log`);
  const fd = openSync(path, "w");
  logs.push(path);
  const child = spawn(command, args, { ...options, detached: true, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  children.push(child);
  return child;
}

async function waitFor(fn, timeoutMs = 30000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if (await fn()) return;
    } catch {}
    await sleep(250);
  }
  throw new Error("timed out waiting for loopback test service");
}

async function main() {
  const fakePort = await freePort();
  const workerPort = await freePort();
  const base = `http://127.0.0.1:${workerPort}`;
  const fakeBase = `http://127.0.0.1:${fakePort}`;
  start(process.execPath, ["test/fake-upstream.mjs"], { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, FAKE_UPSTREAM_PORT: String(fakePort) } }, "upstream");
  await waitFor(async () => (await fetch(`${fakeBase}/__counts`)).ok);
  const npx = process.platform === "win32" ? "npx.cmd" : "npx";
  start(npx, [
    "wrangler", "dev", "--ip", "127.0.0.1", "--port", String(workerPort), "--persist-to", join(directory, "state"),
    "--var", "AISSTREAM_KEY:test-only", "--var", "WINDY_KEY:test-only", "--var", "FIRMS_KEY:test-only",
    "--var", "OPENAQ_KEY:test-only", "--var", "GEOCACHING_KEY:test-only", "--var", `UPSTREAM_PROXY:${fakeBase}`,
    "--var", "WEBCAM_CACHE_S:1", "--var", "FIRE_CACHE_S:1", "--var", "AIR_CACHE_S:1", "--var", "GEO_CACHE_S:1",
    "--var", "DAILY_WINDY_BUDGET:1", "--var", "DAILY_FIRMS_BUDGET:1", "--var", "DAILY_OPENAQ_BUDGET:2", "--var", "DAILY_GEOCACHING_BUDGET:1",
  ], { cwd: fileURLToPath(new URL("..", import.meta.url)), env: process.env }, "worker");
  await waitFor(async () => (await fetch(`${base}/health`)).ok);

  async function request(path, ip) {
    const res = await fetch(base + path, { headers: { origin: "http://localhost:5173", ...(ip ? { "cf-connecting-ip": ip } : {}) }, signal: AbortSignal.timeout(10000) });
    const body = await res.text();
    return { res, body };
  }
  async function counts(host) {
    const rows = await (await fetch(`${fakeBase}/__counts`)).json();
    return rows.filter((row) => row.host === host);
  }

  {
    const { res, body } = await request("/status");
    const status = JSON.parse(body);
    check(res.status === 200, "status answers", String(res.status));
    check(["key", "windyKey", "firmsKey", "openaqKey", "geocachingKey"].every((key) => status[key] === "set"), "status key states are exactly set");
    check(!/characters|test-only/i.test(body), "status contains no key lengths or key material");
  }
  for (const [path, name] of [
    ["/fires/area/csv/VIIRS_NOAA20_NRT/4.0,51.8,4.2,52.0/6?z=9", "FIRMS rejects six days"],
    ["/airq/obs/-181,51.8,4.2,52.0?z=9", "relay rejects out-of-world box"],
    ["/fires/area/csv/VIIRS_NOAA20_NRT/-180,-90,180,90/1?z=3", "relay rejects excessive box"],
    ["/geocache/near/51.95,4.10,51?z=9", "relay rejects excessive geocache radius"],
    ["/air/adsblol/v2/lat/51.95/lon/4.10/dist/251?z=9", "relay rejects excessive aircraft distance"],
    ["/airq/obs/nope?z=9", "relay rejects a malformed box"],
    ["/fires/area/csv/VIIRS_NOAA20_NRT/4.0,51.8,4.2,52.0/abc?z=9", "relay rejects a malformed FIRMS day range"],
  ]) {
    const { res } = await request(path);
    check(res.status === 400, name, String(res.status));
  }
  {
    const before = (await counts("api.adsb.lol")).length;
    const first = await request("/air/adsblol/v2/lat/51.9501/lon/4.1001/dist/24.2?z=12");
    const second = await request("/air/adsblol/v2/lat/51.9503/lon/4.1003/dist/24.3?z=12");
    const after = (await counts("api.adsb.lol")).length;
    check(first.res.status === 200 && second.res.status === 200, "normalized aircraft queries answer successfully");
    check(after - before === 1, "small aircraft moves share one upstream answer", `${after - before} upstream call`);
  }
  async function staleCycle(name, path, host, differentPath) {
    const before = (await counts(host)).length;
    const first = await request(path);
    check(first.res.status === 200, `${name} initial answer succeeds`, `${first.res.status} ${first.body.slice(0, 100)}`);
    await sleep(1150);
    const second = await request(path);
    check(second.res.status === 200 && second.res.headers.get("x-rhe-data-age") === "old data", `${name} exhausted budget serves marked old data`, `${second.res.status} ${second.res.headers.get("x-rhe-data-age")}`);
    const after = (await counts(host)).length;
    check(after - before === (host === "api.openaq.org" ? 2 : 1), `${name} budget counts actual upstream calls`, `${after - before}`);
    const missing = await request(differentPath);
    check(missing.res.status === 503 && /no cached answer/.test(missing.body) && Number(missing.res.headers.get("retry-after")) > 0, `${name} exhaustion without cache is explicit`, `${missing.res.status} ${missing.body.slice(0, 100)}`);
  }
  await staleCycle("Windy", "/webcams/tile/9/261/167", "api.windy.com", "/webcams/tile/9/262/167");
  await staleCycle("FIRMS", "/fires/area/csv/VIIRS_NOAA20_NRT/4.0,51.8,4.2,52.0/1?z=9", "firms.modaps.eosdis.nasa.gov", "/fires/area/csv/VIIRS_NOAA20_NRT/4.1,51.8,4.3,52.0/1?z=9");
  await staleCycle("OpenAQ", "/airq/obs/4.0,51.8,4.2,52.0?z=9", "api.openaq.org", "/airq/obs/4.1,51.8,4.3,52.0?z=9");
  await staleCycle("OpenCaching", "/geocache/near/51.9501,4.1001,10?z=12", "www.opencaching.de", "/geocache/near/51.9601,4.1101,10?z=12");
  {
    const ip = "198.51.100.250";
    let last;
    for (let i = 0; i < 121; i++) last = await request("/air/adsblol/v2/hex/407462?z=9", ip);
    check(last.res.status === 429, "121st request from one visitor is rate limited", String(last.res.status));
    check(Number(last.res.headers.get("retry-after")) >= 1 && Number(last.res.headers.get("retry-after")) <= 60, "429 includes Retry-After", last.res.headers.get("retry-after"));
    check(/busy, trying again in \d+ s/.test(last.body), "429 body tells the layer when to retry", last.body);
    check((last.res.headers.get("access-control-expose-headers") ?? "").includes("retry-after"), "Retry-After is readable by browser layers");
  }
}

try {
  await main();
} catch (error) {
  failures++;
  console.error(error);
  for (const path of logs) {
    console.error(`--- ${path}`);
    console.error(readFileSync(path, "utf8").slice(-6000));
  }
} finally {
  for (const child of children) {
    try { process.kill(-child.pid, "SIGTERM"); } catch {
      try { child.kill("SIGTERM"); } catch {}
    }
  }
  await sleep(500);
  rmSync(directory, { recursive: true, force: true });
}

if (failures) {
  console.error(`${failures} Worker integration check(s) failed`);
  process.exitCode = 1;
} else {
  console.log("All Worker integration checks passed");
}

// Headless-browser smoke test for the map shell (used by the coding agent; optional for you).
// Needs: a running dev server (`npm run dev`) and Playwright with Chromium; the live aircraft,
// ships and webcam checks also need the relay on :8787 (`cd worker && npx wrangler dev`).
// Usage:  NODE_PATH=$(npm root -g) node tools/smoke-test.cjs [http://localhost:5173/]
// Runs with ?basemap=none to keep it fast. The live checks need internet (NO_LIVE=1 skips
// them); in a proxied sandbox start Vite with NODE_USE_ENV_PROXY=1. Software WebGL, so no
// performance conclusions.
"use strict";
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  console.error("smoke test needs playwright: npm i -D playwright && npx playwright install chromium (or set NODE_PATH to a dir that has it)");
  process.exit(2);
}

const BASE = process.argv[2] || "http://localhost:5173/";
// Framework checks use the antenna layer in fixtures mode: it polls a fixture every second.
const FIXTURE = /decoder-aircraft\.json/;
// The fixtures (synthetic aircraft, fake decoder) are around Rotterdam.
const ROTTERDAM = "#8/51.95/4.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures++;
}

async function openPage(browser, query, hash = "", withBasemap = false) {
  // Tests always start with every layer off (?layers=) and enable layers by clicking their
  // panel checkbox, so the panel itself is exercised on every page.
  const m = query.match(/&layers=([a-z,]*)/);
  const layers = m && m[1] ? m[1].split(",").filter(Boolean) : [];
  query = query.replace(/&layers=[a-z,]*/, "&layers=");
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  const state = {};
  const hits = { n: 0 };
  // Chrome logs every HTTP error as "Failed to load resource" without the URL; check the
  // responses instead, allowing the expected "nothing on file" 404s (route, trace).
  page.on("console", (m) => {
    if (m.type() !== "error" || /^Failed to load resource/.test(m.text())) return;
    // NASA GIBS occasionally serves a tile without its CORS header; the map just skips that tile.
    if (/gibs\.earthdata\.nasa\.gov.*CORS/.test(m.text())) return console.log("INFO  NASA GIBS served one tile without CORS (skipped by the map)");
    // USGS times out (without CORS headers) on big uncached FDSN queries; the layer retries in a minute.
    if (/earthquake\.usgs\.gov\/fdsnws.*CORS/.test(m.text())) return console.log("INFO  USGS FDSN timed out on an uncached query (layer retries)");
    // Nominatim sometimes refuses the sandbox's shared IP (answer without CORS header); the search box says so.
    if (/nominatim\.openstreetmap\.org.*CORS/.test(m.text())) return void (state.nominatimRefused = true);
    errors.push(m.text());
  });
  page.on("response", (r) => {
    if (/tiles\.maps\.eox\.at/.test(r.url())) r.status() === 200 ? tiles.eox++ : tiles.bad++;
    if (/gibs\.earthdata\.nasa\.gov/.test(r.url())) r.status() === 200 ? tiles.gibs++ : tiles.bad++;
    if (/tiles\.openfreemap\.org/.test(r.url()) && r.status() === 200) tiles.ofm++;
    // adsb.lol's trace server sometimes times out (relay answers 502); the app says "not available".
    const expected404 =
      (r.status() === 404 && /vrs-standing-data|adsbloltrace/.test(r.url())) ||
      (r.status() === 502 && /adsbloltrace/.test(r.url())) ||
      // adsb.lol rate-limits bursts (this test opens many live sessions quickly); the app backs off 30 s.
      (r.status() === 429 && (/\/air\//.test(r.url()) || /relay\.test/.test(r.url())));
    if (r.status() === 429) console.log(`INFO  rate-limited by the feed (429): ${r.url().replace(/^.*\/air\//, "")}`);
    if (r.status() >= 400 && !expected404) errors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  const proxy = { n: 0 };
  const usgs = { n: 0 };
  const dec = { n: 0 };
  const sat = { n: 0 };
  const tiles = { eox: 0, gibs: 0, ofm: 0, bad: 0 };
  const lora = { snap: 0, api: 0 };
  const rain = { n: 0, tiles: 0 };
  const ovation = { n: 0 };
  const fires = { relay: 0, fixture: 0 };
  const volc = { gvp: 0, cap: 0, fixture: 0 };
  const buoys = { relay: 0, fixture: 0 };
  const vis = { ping: 0, get: 0 };
  const tides = { stations: 0, datagetter: 0, fixture: 0 };
  const emsc = { n: 0 };
  const airq = { relay: 0, fixture: 0 };
  const safecast = { relay: 0, fixture: 0 };
  const geo = { relay: 0, fixture: 0 };
  const crime = { police: 0, fixture: 0 };
  const hist = { manifest: 0, borders: 0, paleo: 0 };
  const oldmaps = { manifest: 0, img: 0 };
  const requests = [];
  page.on("request", (r) => {
    requests.push(r.url());
    if (FIXTURE.test(r.url())) hits.n++;
    if (/api\.rainviewer\.com/.test(r.url())) rain.n++;
    if (/tilecache\.rainviewer\.com/.test(r.url())) rain.tiles++;
    if (/services\.swpc\.noaa\.gov|ovation-sample/.test(r.url())) ovation.n++;
    if (/:8787\/fires\//.test(r.url())) fires.relay++;
    if (/fires-sample\.csv/.test(r.url())) fires.fixture++;
    if (/arcgis\.com.*GVP_Volcano_List/.test(r.url())) volc.gvp++;
    if (/volcanoes\.usgs\.gov/.test(r.url())) volc.cap++;
    if (/volcano.*sample/.test(r.url())) volc.fixture++;
    if (/:8787\/buoys\//.test(r.url())) buoys.relay++;
    if (/buoys-sample\.kml/.test(r.url())) buoys.fixture++;
    if (/:8787\/visit(\?|$)/.test(r.url())) vis.ping++;
    if (/:8787\/visitors/.test(r.url())) vis.get++;
    if (/mapservices\.weather\.noaa\.gov|tide-stations-sample/.test(r.url())) tides.stations++;
    if (/api\.tidesandcurrents\.noaa\.gov|tide-level-sample|tide-predictions-sample/.test(r.url())) tides.datagetter++;
    if (/seismicportal\.eu/.test(r.url())) emsc.n++;
    if (/:8787\/air\/obs/.test(r.url())) airq.relay++;
    if (/airq-sample\.json/.test(r.url())) airq.fixture++;
    if (/safecast\/obs/.test(r.url())) safecast.relay++;
    if (/safecast-sample\.json/.test(r.url())) safecast.fixture++;
    if (/geocache\/near/.test(r.url())) geo.relay++;
    if (/geocache-sample\.json/.test(r.url())) geo.fixture++;
    if (/data\.police\.uk/.test(r.url())) crime.police++;
    if (/crime-sample\.json/.test(r.url())) crime.fixture++;
    if (/history-manifest-sample|history\/manifest/.test(r.url())) hist.manifest++;
    if (/history\/borders\//.test(r.url())) hist.borders++;
    if (/history\/paleo\//.test(r.url())) hist.paleo++;
    if (/oldmaps-manifest-sample|oldmaps\/manifest/.test(r.url())) oldmaps.manifest++;
    if (/oldmap-sample\.jpg/.test(r.url())) oldmaps.img++;
    if (/:8787\/air\//.test(r.url())) proxy.n++; // aircraft requests go to the relay
    if (/earthquake\.usgs\.gov|quakes-usgs/.test(r.url())) usgs.n++;
    if (/decoder-aircraft|:8090\/data\/aircraft/.test(r.url())) dec.n++;
    if (/celestrak\.org|sats-/.test(r.url())) sat.n++;
    if (/lora-gateways\.json/.test(r.url())) lora.snap++;
    if (/packetbroker\.net/.test(r.url())) lora.api++;
  });
  await page.goto(`${BASE}?${withBasemap ? "" : "basemap=none"}${query}${hash}`);
  await page.waitForFunction(() => window.__rhe !== undefined, null, { timeout: 20000 });
  for (const id of layers) {
    await page.waitForSelector(`input[data-layer="${id}"]`, { state: "visible", timeout: 15000 });
    await page.click(`input[data-layer="${id}"]`);
    await page.waitForFunction((layerId) => window.__rhe.registry.get(layerId)?.isEnabled === true, id, { timeout: 15000 });
  }
  return Object.assign(state, { ctx, page, errors, hits, proxy, usgs, dec, sat, tiles, lora, rain, ovation, fires, volc, buoys, vis, tides, emsc, airq, safecast, geo, crime, hist, oldmaps, requests });
}

const isChecked = (page) => page.isChecked('input[data-layer="mine"]');
// Layer options are folded away by default: open a layer's section before using them.
async function expand(page, id) {
  const t = await page.$(`[data-expand="${id}"]`);
  if (t && (await t.getAttribute("aria-expanded")) !== "true") await t.click();
}

async function customRelay(page, url) {
  await page.selectOption("#relay-select", "custom");
  await page.fill("#relay-url", url);
  const reload = await page.evaluate((value) => {
    const policy = document.querySelector("meta[data-csp-full]")?.content || "";
    const originAllowed = (origin) => policy.split(";").some((part) => {
      const words = part.trim().split(/\s+/);
      return words[0] === "connect-src" && words.includes(origin);
    });
    const parsed = new URL(value);
    const webSocket = `${parsed.protocol === "https:" ? "wss" : "ws"}://${parsed.host}`;
    return !originAllowed(parsed.origin) || !originAllowed(webSocket);
  }, url);
  if (reload) {
    await Promise.all([
      page.waitForNavigation({ waitUntil: "domcontentloaded" }),
      page.press("#relay-url", "Enter"),
    ]);
  } else await page.press("#relay-url", "Enter");
  await page.waitForFunction(() => window.__rhe !== undefined);
}

(async () => {
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });

  // 1. Everything off (?layers=): zero fixture requests.
  const a = await openPage(browser, "&feeds=fixtures&layers=", ROTTERDAM);
  await sleep(6000);
  check(!(await isChecked(a.page)), "all off: antenna layer off");
  check(a.hits.n === 0, `all off: 0 requests while off (got ${a.hits.n})`);
  // Every descriptor must have a panel row without loading its implementation.
  const rowInfo = await a.page.evaluate(() =>
    window.__rhe.registry.definitions.map((definition) => {
      const li = document.querySelector(`input[data-layer="${definition.id}"]`)?.closest("li");
      return { id: definition.id, hasRow: !!li, visible: !!li && !li.hidden && getComputedStyle(li).display !== "none", panelVisible: window.__rhe.registry.isPanelVisible(definition.id) };
    })
  );
  check(await a.page.evaluate(() => window.__rhe.registry.layers.length === 0), "all off: no layer implementation is loaded");
  const missing = rowInfo.filter((r) => !r.hasRow);
  const wrongVis = rowInfo.filter((r) => r.hasRow && r.visible !== r.panelVisible);
  check(missing.length === 0, `panel: every registered layer has a row (missing: ${missing.map((r) => r.id).join(",") || "none"})`);
  check(wrongVis.length === 0, `panel: row visibility matches isPanelVisible (mismatches: ${wrongVis.map((r) => r.id).join(",") || "none"})`);
  check(a.proxy.n === 0 && a.usgs.n === 0 && a.dec.n === 0 && a.sat.n === 0 && a.lora.snap === 0 && a.vis.ping === 0, `all off: no aircraft, quake, decoder, satellite or visit-ping requests (got ${a.proxy.n}/${a.usgs.n}/${a.dec.n}/${a.sat.n}/${a.vis.ping})`);
  // Clicking a checkbox enables the layer (panel is interactive while history is on below).
  await a.page.click('input[data-layer="quakes"]');
  await a.page.waitForFunction(() => window.__rhe.registry.get("quakes")?.isEnabled === true);
  check(await a.page.evaluate(() => window.__rhe.registry.get("quakes").isEnabled), "panel: clicking a checkbox enables the layer");
  await a.page.click('input[data-layer="quakes"]');

  // 2. Turn it on: requests start, features drawn, URL updated.
  await a.page.check('input[data-layer="mine"]');
  await sleep(3500);
  check(a.hits.n >= 2, `on: polls every second (got ${a.hits.n} requests in 3.5 s)`);
  const drawn = await a.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["mine-planes"] }).length);
  check(drawn > 0, `on: ${drawn} aircraft rendered`);
  check(a.page.url().includes("layers=mine"), `on: URL has layers=mine (${a.page.url()})`);
  check((await a.page.textContent("#credits")).includes("My antenna"), "on: credit line names the layer");

  // 3. Turn it off: no more requests.
  await a.page.uncheck('input[data-layer="mine"]');
  await sleep(300);
  const before = a.hits.n;
  await sleep(5000);
  check(a.hits.n === before, `off: 0 requests in 5 s (got ${a.hits.n - before})`);
  check(/layers=(&|#|$)/.test(a.page.url()), `off: URL has empty layers= (${a.page.url()})`);

  // 4. On again, then reload the bare address: localStorage restores it.
  await a.page.check('input[data-layer="mine"]');
  await a.page.goto(`${BASE}?basemap=none`);
  await a.page.waitForFunction(() => window.__rhe !== undefined);
  check(await isChecked(a.page), "reload of bare URL: state restored from localStorage");

  // 5. Hidden tab: polling pauses, resumes when visible.
  await sleep(1000);
  const setHidden = (hidden) => a.page.evaluate((h) => {
    Object.defineProperty(document, "visibilityState", { value: h ? "hidden" : "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await setHidden(true);
  await sleep(300);
  const hiddenStart = a.hits.n;
  await sleep(5000);
  check(a.hits.n === hiddenStart, `hidden tab: 0 requests in 5 s (got ${a.hits.n - hiddenStart})`);
  await setHidden(false);
  await sleep(1500);
  check(a.hits.n > hiddenStart, "visible again: polling resumes");

  // 6. About dialog opens and lists sources.
  const aboutRequestCount = a.requests.length;
  await a.page.click("#panel button.link");
  const aboutText = await a.page.textContent("#about");
  check(/adsb\.lol/.test(aboutText) && /OpenFreeMap/.test(aboutText), "About panel lists sources");
  check(/Data status/.test(aboutText) && /checked \d{4}-\d{2}-\d{2}/.test(aboutText) && /Last successful update/.test(aboutText) && /Last error in this browser session/.test(aboutText), "About panel shows feed-check date and session data status");
  const mineDataStatus = await a.page.textContent('[data-status-layer="mine"]');
  check(!/not yet this session/.test(mineDataStatus) && /none this session/.test(mineDataStatus), `About panel records this layer's successful update and lack of errors (${mineDataStatus})`);
  check(a.requests.length === aboutRequestCount, `About data status makes no extra requests (${a.requests.length - aboutRequestCount})`);
  await a.page.click("#about button:not(.link)");
  await a.page.screenshot({ path: process.env.SHOT || require("path").join(require("os").tmpdir(), "rhe-smoke.png") });
  check(a.errors.length === 0, `no console errors (${a.errors.join(" | ")})`);
  await a.ctx.close();

  // 6b. First visit and panel (step 20): Earthquakes and Day/night on by default, active
  // layers pinned at the top, off rows compact, filter box, turn-all-off, presets, and a
  // returning visitor keeps their saved layers. Then the phone bottom sheet.
  {
    const fv = await openPage(browser, "&feeds=fixtures", ROTTERDAM);
    await sleep(2500);
    const checked = (id) => fv.page.isChecked(`input[data-layer="${id}"]`);
    check((await checked("quakes")) && (await checked("night")), "first visit: Earthquakes and Day/night on by default");
    check(!(await checked("air")) && !(await checked("ships")) && !(await checked("mine")) && !(await checked("sats")), "first visit: other layers off");
    check(/[?&]layers=(night,quakes|quakes,night)(&|#|$)/.test(fv.page.url()), `first visit: defaults saved to the URL (${fv.page.url()})`);
    check(fv.usgs.n >= 1, `first visit: the default quakes layer loads its fixture (${fv.usgs.n} request)`);
    const pinned = await fv.page.$$eval("#layers-pinned li input", (ls) => ls.map((l) => l.dataset.layer));
    check(pinned.length === 2 && pinned.includes("quakes") && pinned.includes("night"), `first visit: active layers pinned at the top (${pinned})`);
    const compact = await fv.page.$eval('li:has([data-layer="air"]) .status', (e) => getComputedStyle(e).display === "none");
    check(compact, "first visit: rows that are off are one compact line (status hidden)");
    // Filter box: only matching rows stay visible.
    await fv.page.fill("#layer-filter", "ship");
    await sleep(300);
    const vis = await fv.page.evaluate(() => ({
      ships: !document.querySelector('li:has([data-layer="ships"])').hidden,
      air: !document.querySelector('li:has([data-layer="air"])').hidden,
      quakes: !document.querySelector('li:has([data-layer="quakes"])').hidden,
    }));
    check(vis.ships && !vis.air && !vis.quakes, `filter: "ship" shows only Ships (ships ${vis.ships}, air ${vis.air}, quakes ${vis.quakes})`);
    await fv.page.fill("#layer-filter", "");
    await sleep(300);
    // Turn all off.
    await fv.page.click("#layers-off");
    await sleep(600);
    check(!(await checked("quakes")) && !(await checked("night")), "turn all off: every layer off");
    check(/[?&]layers=(&|#|$)/.test(fv.page.url()), `turn all off: URL has empty layers= (${fv.page.url()})`);
    check(await fv.page.$eval("#layers-pinned", (e) => e.children.length === 0), "turn all off: pinned list empty");
    // Preset "Earth" switches on quakes, volcanoes and wildfires (additive).
    await fv.page.click('.preset[data-preset="earth"]');
    await sleep(600);
    check((await checked("quakes")) && (await checked("volcanoes")) && (await checked("fires")) && (await checked("geocache")) && !(await checked("air")), "preset Earth: quakes + volcanoes + wildfires + geocaches on, others kept");
    const pinned2 = await fv.page.$$eval("#layers-pinned li input", (ls) => ls.map((l) => l.dataset.layer));
    check(pinned2.length === 4, `preset Earth: 4 layers pinned (${pinned2})`);
    // Returning visitor: the saved layers win over the defaults (bare address, no ?layers=).
    await fv.page.goto(`${BASE}?basemap=none&feeds=fixtures`);
    await fv.page.waitForFunction(() => window.__rhe !== undefined);
    await sleep(1500);
    check((await checked("quakes")) && (await checked("volcanoes")) && (await checked("fires")), "returning visit: saved layers kept");
    check(!(await checked("night")), "returning visit: defaults not re-applied over the saved layers");
    check(fv.errors.length === 0, `first visit/panel: no console errors (${fv.errors.join(" | ")})`);
    await fv.ctx.close();
  }

  // 6c. Viewports: on a phone (390x844) the panel is a bottom sheet leaving most of the map
  // visible; on a desktop (1366x768) it stays at the top left.
  {
    const vp = await openPage(browser, "&feeds=fixtures&layers=", "");
    await vp.page.setViewportSize({ width: 390, height: 844 });
    await sleep(800);
    const ph = await vp.page.evaluate(() => {
      const p = document.getElementById("panel").getBoundingClientRect();
      return { top: p.top, bottom: p.bottom, vh: window.innerHeight };
    });
    check(ph.bottom <= ph.vh && ph.top > ph.vh * 0.4, `phone 390x844: panel is a bottom sheet leaving most of the map visible (top ${Math.round(ph.top)} of ${ph.vh})`);
    await vp.page.setViewportSize({ width: 1366, height: 768 });
    await sleep(800);
    const dk = await vp.page.evaluate(() => {
      const p = document.getElementById("panel").getBoundingClientRect();
      return { top: p.top, left: p.left };
    });
    check(dk.top < 40 && dk.left < 40, `desktop 1366x768: panel stays top-left (${Math.round(dk.left)},${Math.round(dk.top)})`);
    check(vp.errors.length === 0, `viewports: no console errors (${vp.errors.join(" | ")})`);
    await vp.ctx.close();
  }

  // 7. A copied URL reproduces the state in a fresh browser profile (empty localStorage).
  const b = await openPage(browser, "&feeds=fixtures&layers=mine", ROTTERDAM);
  check(await isChecked(b.page), "copied URL ?layers=mine: layer on in a fresh profile");
  await b.ctx.close();
  const c = await openPage(browser, "&layers=");
  check(!(await isChecked(c.page)), "copied URL ?layers= : layer off in a fresh profile");
  await c.ctx.close();

  // 7b. Panel: demo layer gone, sections folded by default and remembered, panel folds.
  const pn = await openPage(browser, "&feeds=fixtures", ROTTERDAM);
  check(!(await pn.page.$('input[data-layer="demo"]')), "panel: no demo layer");
  await pn.page.click('input[data-layer="sats"]');
  await pn.page.waitForFunction(() => window.__rhe.registry.get("sats")?.isEnabled === true);
  check(await pn.page.$eval('li:has([data-layer="sats"]) .setting', (e) => e.hidden), "panel: layer options folded by default");
  await expand(pn.page, "sats");
  await pn.page.reload();
  await pn.page.waitForFunction(() => window.__rhe !== undefined);
  await pn.page.waitForSelector('li:has([data-layer="sats"]) .setting', { state: "attached" });
  check(!(await pn.page.$eval('li:has([data-layer="sats"]) .setting', (e) => e.hidden)), "panel: an opened section stays open after reload");
  await pn.page.click("#panel-fold");
  check(await pn.page.$eval("#panel-body", (e) => e.hidden), "panel: fold button hides the panel body");
  await pn.page.click("#panel-fold");
  check(!(await pn.page.$eval("#panel-body", (e) => e.hidden)), "panel: fold button shows it again");
  // Search: coordinates are handled locally (no request), with a pin.
  await pn.page.fill("#search-input", "51.95, 4.10");
  await pn.page.press("#search-input", "Enter");
  await sleep(1500);
  const sc = await pn.page.evaluate(() => { const c = window.__rhe.map.getCenter(); return { lat: c.lat, lng: c.lng, pin: window.__rhe.map.querySourceFeatures("search-src").length }; });
  check(Math.abs(sc.lat - 51.95) < 0.01 && Math.abs(sc.lng - 4.1) < 0.01 && sc.pin > 0, `search: "51.95, 4.10" flies there and drops a pin (${sc.lat.toFixed(3)}, ${sc.lng.toFixed(3)})`);
  await pn.page.fill("#search-input", "51°57'0\"N 4°6'0\"E");
  await pn.page.press("#search-input", "Enter");
  await sleep(1500);
  const sd = await pn.page.evaluate(() => window.__rhe.map.getCenter());
  check(Math.abs(sd.lat - 51.95) < 0.01 && Math.abs(sd.lng - 4.1) < 0.01, `search: degrees-minutes-seconds understood (${sd.lat.toFixed(3)}, ${sd.lng.toFixed(3)})`);
  if (!process.env.NO_LIVE) {
    await pn.page.fill("#search-input", "Rotterdam, Netherlands");
    await pn.page.press("#search-input", "Enter");
    await pn.page.waitForFunction(() => /Nominatim|nothing|failed/.test(document.querySelector(".search .status")?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
    const first = await pn.page.$("#search-results button");
    if (first) await first.click();
    await sleep(1500);
    const sa = await pn.page.evaluate(() => window.__rhe.map.getCenter());
    const sNote = (await pn.page.textContent(".search .status").catch(() => "")) || "";
    if (/search failed/.test(sNote) && pn.nominatimRefused) console.log(`INFO  search: Nominatim refused this IP (no CORS header); the app said "${sNote}"`);
    else check(Math.abs(sa.lat - 51.92) < 0.1 && Math.abs(sa.lng - 4.48) < 0.1, `search: "Rotterdam, Netherlands" via Nominatim (${sa.lat.toFixed(3)}, ${sa.lng.toFixed(3)})`);
  }
  check(pn.errors.length === 0, `panel/search: no console errors (${pn.errors.join(" | ")})`);
  await pn.ctx.close();

  // 7c. Day/night: one night polygon, computed locally (no requests).
  const dn = await openPage(browser, "&layers=night", "#1.5/20/0");
  await dn.page.waitForFunction(() => /sun overhead/.test(document.querySelector('[data-status="night"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await sleep(1000);
  const shade = await dn.page.evaluate(() => window.__rhe.map.querySourceFeatures("night-src").length);
  check(shade > 0 && /sun overhead/.test(await dn.page.textContent('[data-status="night"]')), `day/night: night side drawn (${await dn.page.textContent('[data-status="night"]')})`);
  check(dn.errors.length === 0, `day/night: no console errors (${dn.errors.join(" | ")})`);
  await dn.ctx.close();

  // 7d. Weather radar: fixtures mode must not touch the live API; live mode loads the timeline
  // and points the raster source at RainViewer tiles; off = zero requests.
  const rf = await openPage(browser, "&feeds=fixtures&layers=radar");
  await rf.page.waitForFunction(() => /saved samples|frames/.test(document.querySelector('[data-status="radar"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await sleep(1500);
  check(/saved samples/.test(await rf.page.textContent('[data-status="radar"]')), `radar fixtures: sample note shown (${await rf.page.textContent('[data-status="radar"]')})`);
  check(rf.rain.n === 0 && rf.rain.tiles === 0, `radar fixtures: 0 live API/tile requests (got ${rf.rain.n}/${rf.rain.tiles})`);
  await rf.page.uncheck('input[data-layer="radar"]');
  await sleep(300);
  await rf.ctx.close();
  if (!process.env.NO_LIVE) {
    const rl = await openPage(browser, "&feeds=live&layers=radar");
    await rl.page.waitForFunction(() => /frames · showing/.test(document.querySelector('[data-status="radar"]').textContent), null, { timeout: 20000 }).catch(() => {});
    const st = await rl.page.textContent('[data-status="radar"]');
    const tiles = await rl.page.evaluate(() => (window.__rhe.map.getSource("radar-src") || {}).tiles || []);
    check(/frames · showing/.test(st) && tiles.some((t) => /tilecache\.rainviewer\.com/.test(t)), `radar live: timeline loaded, raster tiles set (${st}; ${tiles[0] || "no tiles"})`);
    check(rl.rain.n >= 1, `radar live: API polled (${rl.rain.n} requests)`);
    const nBefore = rl.rain.n;
    await rl.page.uncheck('input[data-layer="radar"]');
    await sleep(2500);
    check(rl.rain.n === nBefore, `radar off: 0 API requests in 2.5 s (got ${rl.rain.n - nBefore})`);
    check(rl.errors.length === 0, `radar live: no console errors (${rl.errors.join(" | ")})`);
    await rl.ctx.close();
  }

  // 7e. Aurora: fixtures mode draws the saved OVATION cells and never calls SWPC; live mode
  // loads the real nowcast (guarded by NO_LIVE).
  const af = await openPage(browser, "&feeds=fixtures&layers=aurora", "#3/70/-150");
  await af.page.waitForFunction(() => /cells · prob/.test(document.querySelector('[data-status="aurora"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await af.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["aurora-cells"] }).length > 50, null, { timeout: 10000 }).catch(() => {});
  const afDrawn = await af.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["aurora-cells"] }).length);
  check(/cells · prob ≥ 10%/.test(await af.page.textContent('[data-status="aurora"]')) && afDrawn > 50, `aurora fixture: cells drawn (${await af.page.textContent('[data-status="aurora"]')}, ${afDrawn} in view)`);
  check(af.ovation.n === 1 && !af.requests.some((u) => /services\.swpc\.noaa\.gov/.test(u)), `aurora fixture: only the sample file fetched (${af.ovation.n} request, 0 live)`);
  await af.page.click('[data-expand="aurora"]').catch(() => {});
  await af.page.selectOption("#aurora-min", "50");
  await af.page.waitForFunction(() => /prob ≥ 50%/.test(document.querySelector('[data-status="aurora"]').textContent), null, { timeout: 10000 }).catch(() => {});
  check(/prob ≥ 50%/.test(await af.page.textContent('[data-status="aurora"]')), `aurora fixture: min-probability select works (${await af.page.textContent('[data-status="aurora"]')})`);
  check(af.errors.length === 0, `aurora fixture: no console errors (${af.errors.join(" | ")})`);
  await af.ctx.close();
  if (!process.env.NO_LIVE) {
    const al = await openPage(browser, "&feeds=live&layers=aurora", "#3/70/-150");
    await al.page.waitForFunction(() => /cells · prob/.test(document.querySelector('[data-status="aurora"]').textContent), null, { timeout: 30000 }).catch(() => {});
    const st = await al.page.textContent('[data-status="aurora"]');
    check(/cells · prob ≥ 10% · forecast/.test(st) && al.ovation.n >= 1, `aurora live: nowcast loaded (${st})`);
    check(al.errors.length === 0, `aurora live: no console errors (${al.errors.join(" | ")})`);
    await al.ctx.close();
  }

  // 7f. Wildfires: fixtures mode draws the saved sample and never calls the relay; live mode
  // without a relay must fail gracefully with a readable message (no key here in the sandbox).
  const ff = await openPage(browser, "&feeds=fixtures&layers=fires", "#4/40/10");
  await ff.page.waitForFunction(() => /fires in view/.test(document.querySelector('[data-status="fires"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await ff.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["fires-points"] }).length > 3, null, { timeout: 10000 }).catch(() => {});
  const ffDrawn = await ff.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["fires-points"] }).length);
  check(/fires in view/.test(await ff.page.textContent('[data-status="fires"]')) && ffDrawn > 3, `fires fixture: hotspots drawn (${await ff.page.textContent('[data-status="fires"]')}, ${ffDrawn} in view)`);
  check(ff.fires.fixture === 1 && ff.fires.relay === 0, `fires fixture: only the sample file fetched (${ff.fires.fixture}/${ff.fires.relay})`);
  await ff.page.click('[data-expand="fires"]').catch(() => {});
  await ff.page.selectOption("#fires-source", "MODIS_NRT");
  await ff.page.waitForFunction(() => /MODIS NRT/.test(document.querySelector('[data-status="fires"]').textContent), null, { timeout: 10000 }).catch(() => {});
  check(/MODIS NRT/.test(await ff.page.textContent('[data-status="fires"]')), `fires fixture: satellite select works (${await ff.page.textContent('[data-status="fires"]')})`);
  check(ff.errors.length === 0, `fires fixture: no console errors (${ff.errors.join(" | ")})`);
  await ff.ctx.close();
  const fl = await openPage(browser, "&feeds=live&layers=fires", "#4/40/10");
  await fl.page.waitForFunction(() => /fires in view|error/.test(document.querySelector('[data-status="fires"]').textContent), null, { timeout: 15000 }).catch(() => {});
  const flStatus = await fl.page.textContent('[data-status="fires"]');
  check(/error/.test(flStatus), `fires live without relay/key: readable error, no crash (${flStatus})`);
  check(fl.errors.length === 0, `fires live: no console errors (${fl.errors.join(" | ")})`);
  await fl.ctx.close();

  // 7g. Volcanoes: fixtures mode draws the saved GVP sample + alerts, never calls the live APIs.
  const vf = await openPage(browser, "&feeds=fixtures&layers=volcanoes", "#3/10/150");
  await vf.page.waitForFunction(() => /volcanoes ·/.test(document.querySelector('[data-status="volcanoes"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await vf.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["volcanoes-points"] }).length > 5, null, { timeout: 10000 }).catch(() => {});
  const vfDrawn = await vf.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["volcanoes-points"] }).length);
  check(/86 volcanoes · 2 with elevated alert/.test(await vf.page.textContent('[data-status="volcanoes"]')) && vfDrawn > 5, `volcanoes fixture: drawn (${await vf.page.textContent('[data-status="volcanoes"]')}, ${vfDrawn} in view)`);
  check(vf.volc.fixture === 2 && vf.volc.gvp === 0 && vf.volc.cap === 0, `volcanoes fixture: only the 2 sample files fetched (${vf.volc.fixture}/${vf.volc.gvp}/${vf.volc.cap})`);
  check(vf.errors.length === 0, `volcanoes fixture: no console errors (${vf.errors.join(" | ")})`);
  await vf.ctx.close();

  // 7h. Ocean buoys: fixtures mode draws the saved NDBC sample and never calls the relay.
  const bf = await openPage(browser, "&feeds=fixtures&layers=buoys", "#2/30/-20");
  await bf.page.waitForFunction(() => /stations ·/.test(document.querySelector('[data-status="buoys"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await bf.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["buoys-points"] }).length > 5, null, { timeout: 10000 }).catch(() => {});
  const bfDrawn = await bf.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["buoys-points"] }).length);
  check(/12 stations · 12 reporting waves/.test(await bf.page.textContent('[data-status="buoys"]')) && bfDrawn > 5, `buoys fixture: drawn (${await bf.page.textContent('[data-status="buoys"]')}, ${bfDrawn} in view)`);
  check(bf.buoys.fixture === 1 && bf.buoys.relay === 0, `buoys fixture: only the sample file fetched (${bf.buoys.fixture}/${bf.buoys.relay})`);
  check(bf.errors.length === 0, `buoys fixture: no console errors (${bf.errors.join(" | ")})`);
  await bf.ctx.close();

  // 7i. Visitor counter: one /visit ping per live page load; graceful readout without a relay.
  const vv = await openPage(browser, "&feeds=live&layers=", ROTTERDAM);
  await vv.page.waitForFunction(() => (document.querySelector("#visitors")?.textContent || "").length > 5, null, { timeout: 15000 }).catch(() => {});
  await sleep(2000);
  const vStatus = await vv.page.textContent("#visitors");
  check(vv.vis.ping === 1, `visitors: exactly one /visit ping per page load (got ${vv.vis.ping})`);
  check(/page loads seen|not reachable/.test(vStatus), `visitors: readout rendered (${vStatus})`);
  check(vv.errors.length === 0, `visitors: no console errors (${vv.errors.join(" | ")})`);
  await vv.ctx.close();

  // 7k. Air quality: fixtures mode draws the sample stations, never calls the relay; a click
  // opens the card with pollutant values. Without a relay/key the live layer degrades gracefully.
  const aq = await openPage(browser, "&feeds=fixtures&layers=airq", "#9/51.95/4.1");
  await aq.page.waitForFunction(() => /air-quality stations/.test(document.querySelector('[data-status="airq"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await aq.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["airq-points"] }).length > 0, null, { timeout: 10000 }).catch(() => {});
  const aqDrawn = await aq.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["airq-points"] }).length);
  check(/5 air-quality stations/.test(await aq.page.textContent('[data-status="airq"]')) && aqDrawn > 0, `airq fixture: stations drawn (${await aq.page.textContent('[data-status="airq"]')}, ${aqDrawn} in view)`);
  check(aq.airq.fixture === 1 && aq.airq.relay === 0, `airq fixture: only the sample fetched (${aq.airq.fixture}/${aq.airq.relay})`);
  const aqPt = await aq.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["airq-points"] })[0];
    const p = m.project(f.geometry.coordinates);
    return [Math.round(p.x), Math.round(p.y)];
  });
  await aq.page.mouse.click(aqPt[0], aqPt[1]);
  await aq.page.waitForFunction(() => /PM2\.5/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  const aqCard = await aq.page.textContent("#details");
  check(/PM2\.5/.test(aqCard) && /NO₂/.test(aqCard) && /OpenAQ/.test(aqCard), `airq fixture: click card shows pollutants (${(aqCard || "").slice(0, 80)}…)`);
  check(aq.errors.length === 0, `airq fixture: no console errors (${aq.errors.join(" | ")})`);
  await aq.ctx.close();
  const aql = await openPage(browser, "&feeds=live&layers=airq", "#9/51.95/4.1");
  await sleep(2500);
  const aqSt = await aql.page.textContent('[data-status="airq"]');
  check(/air-quality|relay|key|error/i.test(aqSt), `airq live without relay/key degrades gracefully (${aqSt})`);
  check(aql.errors.length === 0, `airq live: no console errors (${aql.errors.join(" | ")})`);
  await aql.ctx.close();

  // 6p. Radiation (Safecast): fixtures draw devices coloured by count rate; a click shows the card.
  const rad = await openPage(browser, "&feeds=fixtures&layers=radiation", "#9/51.95/4.1");
  await rad.page.waitForFunction(() => /radiation devices/.test(document.querySelector('[data-status="radiation"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await rad.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["radiation-points"] }).length > 0, null, { timeout: 10000 }).catch(() => {});
  const radDrawn = await rad.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["radiation-points"] }).length);
  check(/5 radiation devices/.test(await rad.page.textContent('[data-status="radiation"]')) && radDrawn > 0, `radiation fixture: devices drawn (${await rad.page.textContent('[data-status="radiation"]')}, ${radDrawn} in view)`);
  check(rad.safecast.fixture === 1 && rad.safecast.relay === 0, `radiation fixture: only the sample fetched (${rad.safecast.fixture}/${rad.safecast.relay})`);
  const radPt = await rad.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["radiation-points"] })[0];
    const p = m.project(f.geometry.coordinates);
    return [Math.round(p.x), Math.round(p.y)];
  });
  await rad.page.mouse.click(radPt[0], radPt[1]);
  await rad.page.waitForFunction(() => /Measured \(UTC\)/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  const radCard = await rad.page.textContent("#details");
  check(/Value/.test(radCard) && /Measured \(UTC\)/.test(radCard) && /Safecast/.test(radCard) && !/background/i.test(radCard), `radiation fixture: click card shows value and measurement date without a background label (${(radCard || "").slice(0, 80)}…)`);
  check(rad.errors.length === 0, `radiation fixture: no console errors (${rad.errors.join(" | ")})`);
  await rad.ctx.close();
  const radl = await openPage(browser, "&feeds=live&layers=radiation", "#9/51.95/4.1");
  await sleep(2500);
  const radSt = await radl.page.textContent('[data-status="radiation"]');
  check(/radiation|relay|error/i.test(radSt), `radiation live without relay degrades gracefully (${radSt})`);
  check(radl.errors.length === 0, `radiation live: no console errors (${radl.errors.join(" | ")})`);
  await radl.ctx.close();

  // 6q. Geocaches (OpenCaching via relay): fixtures draw caches coloured by difficulty; click shows the card.
  const gc = await openPage(browser, "&feeds=fixtures&layers=geocache", "#9/51.95/4.1");
  await gc.page.waitForFunction(() => /geocaches in view/.test(document.querySelector('[data-status="geocache"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await gc.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["geocache-points"] }).length > 0, null, { timeout: 10000 }).catch(() => {});
  const gcDrawn = await gc.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["geocache-points"] }).length);
  check(/5 geocaches/.test(await gc.page.textContent('[data-status="geocache"]')) && gcDrawn > 0, `geocache fixture: caches drawn (${await gc.page.textContent('[data-status="geocache"]')}, ${gcDrawn} in view)`);
  check(gc.geo.fixture === 1 && gc.geo.relay === 0, `geocache fixture: only the sample fetched (${gc.geo.fixture}/${gc.geo.relay})`);
  const gcPt = await gc.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["geocache-points"] })[0];
    const p = m.project(f.geometry.coordinates);
    return [Math.round(p.x), Math.round(p.y)];
  });
  await gc.page.mouse.click(gcPt[0], gcPt[1]);
  await gc.page.waitForFunction(() => /Founds/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  const gcCard = await gc.page.textContent("#details");
  check(/Founds/.test(gcCard) && /OpenCaching/.test(gcCard), `geocache fixture: click card shows cache details (${(gcCard || "").slice(0, 80)}…)`);
  check(gc.errors.length === 0, `geocache fixture: no console errors (${gc.errors.join(" | ")})`);
  await gc.ctx.close();
  const gcl = await openPage(browser, "&feeds=live&layers=geocache", "#9/51.95/4.1");
  await sleep(2500);
  const gcSt = await gcl.page.textContent('[data-status="geocache"]');
  check(/geocaches|relay|key|error/i.test(gcSt), `geocache live without relay/key degrades gracefully (${gcSt})`);
  check(gcl.errors.length === 0, `geocache live: no console errors (${gcl.errors.join(" | ")})`);
  await gcl.ctx.close();

  // 7l. Crime (UK): fixtures aggregate into cells and suppress cells with < 5 incidents;
  // a click shows the per-category breakdown. Off/outside-UK makes no police.uk calls.
  const cr = await openPage(browser, "&feeds=fixtures&layers=crime", "#11/51.51/-0.13");
  await cr.page.waitForFunction(() => /areas/.test(document.querySelector('[data-status="crime"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await cr.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["crime-cells"] }).length > 0, null, { timeout: 10000 }).catch(() => {});
  const crStatus = await cr.page.textContent('[data-status="crime"]');
  const crDrawn = await cr.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["crime-cells"] }).length);
  check(/3 areas/.test(crStatus) && crDrawn === 3, `crime fixture: 3 cells drawn, <5-incident cells suppressed (${crStatus}, ${crDrawn} drawn)`);
  check(cr.crime.fixture === 1 && cr.crime.police === 0, `crime fixture: only the sample fetched (${cr.crime.fixture}/${cr.crime.police})`);
  const crPt = await cr.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["crime-cells"] }).sort((a, b) => b.properties.total - a.properties.total)[0];
    const p = m.project(f.geometry.coordinates);
    return [Math.round(p.x), Math.round(p.y)];
  });
  await cr.page.mouse.click(crPt[0], crPt[1]);
  await cr.page.waitForFunction(() => /By category/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  const crCard = await cr.page.textContent("#details");
  check(/By category/.test(crCard) && /anti social behaviour: 28/.test(crCard) && /Total reported/.test(crCard), `crime fixture: click card shows aggregated breakdown (${(crCard || "").slice(0, 80)}…)`);
  check(cr.errors.length === 0, `crime fixture: no console errors (${cr.errors.join(" | ")})`);
  await cr.ctx.close();
  const crl = await openPage(browser, "&feeds=live&layers=crime", "#3/30/170"); // outside UK
  await sleep(2000);
  check(crl.crime.police === 0, `crime live outside UK: no police.uk requests (${crl.crime.police})`);
  await crl.ctx.close();

  // 7m. History timeline: at slider 0 the border year loads (geojson) and paleo is hidden;
  // at max the paleo image shows and borders hide. All same-origin static files.
  const hi = await openPage(browser, "&feeds=fixtures&layers=history", "#2/30/10");
  await hi.page.waitForFunction(() => /borders|cshapes|continents/i.test(document.querySelector('[data-status="history"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await hi.page.waitForFunction(() => window.__rhe.map.getLayer("history-borders-line") && document.querySelector(".paleo-overlay"), null, { timeout: 10000 }).catch(() => {});
  await expand(hi.page, "history");
  const st0 = await hi.page.textContent('[data-status="history"]');
  const vis0 = await hi.page.evaluate(() => ({
    borders: window.__rhe.map.getLayoutProperty("history-borders-line", "visibility"),
    paleo: getComputedStyle(document.querySelector(".paleo-overlay")).display,
  }));
  check(/borders/.test(st0) && vis0.borders === "visible" && vis0.paleo === "none", `history: slider 0 shows borders (${st0}, ${JSON.stringify(vis0)})`);
  await hi.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["history-borders-line"] }).length > 50, null, { timeout: 10000 }).catch(() => {});
  const bFeats = await hi.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["history-borders-line"] }).length);
  check(bFeats > 50, `history: border polygons actually rendered (${bFeats} features)`);
  const bp = await hi.page.evaluate(() => {
    const m = window.__rhe.map;
    const fs = m.queryRenderedFeatures({ layers: ["history-borders-fill"] });
    for (const f of fs) {
      const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const ring of polys[0]) {
        const lngs = ring.map((c) => c[0]), lats = ring.map((c) => c[1]);
        const p = m.project([(Math.min(...lngs) + Math.max(...lngs)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2]);
        const x = Math.round(p.x), y = Math.round(p.y);
        const hit = m.queryRenderedFeatures([x, y], { layers: ["history-borders-fill"] }).some((feature) => feature.properties?.name);
        if (x > 430 && x < 1200 && y > 100 && y < 700 && hit) return [x, y];
      }
    }
    return null;
  });
  if (!bp) throw new Error("no border feature to hover");
  await hi.page.mouse.move(bp[0], bp[1]);
  await hi.page.waitForFunction(() => (document.querySelector(".hover-tip")?.textContent || "").includes("·"), null, { timeout: 5000 }).catch(() => {});
  const tip = await hi.page.textContent(".hover-tip").catch(() => "");
  check(/· 19\d\d/.test(tip), `history: border hover tooltip shows country + year (${tip})`);
  check(hi.hist.manifest === 1 && hi.hist.borders >= 1 && hi.hist.paleo === 1, `history: manifest+borders fetched, paleo image preloaded (${hi.hist.manifest}/${hi.hist.borders}/${hi.hist.paleo})`);
  await hi.page.evaluate(() => {
    const s = document.querySelector("#history-slider");
    s.value = "1000";
    s.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await hi.page.waitForFunction(() => /Ma/.test(document.querySelector("#history-slider + div")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  await sleep(1200);
  const st1 = await hi.page.textContent("#history-slider + div");
  const vis1 = await hi.page.evaluate(() => ({
    borders: window.__rhe.map.getLayoutProperty("history-borders-line", "visibility"),
    paleo: getComputedStyle(document.querySelector(".paleo-overlay")).display,
    paleoSrc: document.querySelector(".paleo-overlay").currentSrc.slice(-20),
  }));
  check(/540 Ma · Cambrian/.test(st1) && vis1.paleo === "block" && vis1.borders === "none" && /540ma\.jpg/.test(vis1.paleoSrc), `history: slider max shows 540 Ma continents (${st1}, ${JSON.stringify(vis1)})`);
  // play button animates the slider
  await hi.page.click("#history-play");
  await sleep(1200);
  const v1 = await hi.page.evaluate(() => Number(document.querySelector("#history-slider").value));
  const label1 = await hi.page.textContent("#history-slider + div");
  await hi.page.click("#history-play"); // pause
  await sleep(300);
  const v2 = await hi.page.evaluate(() => Number(document.querySelector("#history-slider").value));
  await sleep(500);
  const v3 = await hi.page.evaluate(() => Number(document.querySelector("#history-slider").value));
  check(v1 > 0 && v2 === v3 && /Ma|borders/.test(label1), `history: play advances the slider and pause stops it (${v1} -> ${v2} -> ${v3}, "${label1}")`);
  // panel stays clickable while the history overlay is shown
  await hi.page.click('input[data-layer="quakes"]');
  await hi.page.waitForFunction(() => window.__rhe.registry.get("quakes")?.isEnabled === true);
  check(await hi.page.evaluate(() => window.__rhe.registry.get("quakes").isEnabled), "panel clickable while history overlay is on");
  await hi.page.click('input[data-layer="quakes"]');
  check(hi.errors.length === 0, `history: no console errors (${hi.errors.join(" | ")})`);
  await hi.ctx.close();

  // 7n. Old maps: fixture manifest drives one overlay image, positioned over the map; the
  // opacity slider changes it; unchecking hides it.
  const om = await openPage(browser, "&feeds=fixtures&layers=oldmaps", "#11/52.37/4.9");
  await om.page.waitForFunction(() => /old maps shown/.test(document.querySelector('[data-status="oldmaps"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await om.page.waitForFunction(() => { const el = document.querySelector("img.oldmap-overlay"); return el && el.complete && el.naturalWidth > 0; }, null, { timeout: 10000 }).catch(() => {});
  await om.page.waitForFunction(() => { const el = document.querySelector("img.oldmap-overlay"); return el && parseFloat(el.style.width) > 50; }, null, { timeout: 10000 }).catch(() => {});
  const omState = await om.page.evaluate(() => {
    const el = document.querySelector("img.oldmap-overlay");
    const r = el.getBoundingClientRect();
    return { display: getComputedStyle(el).display, w: Math.round(r.width), src: el.currentSrc.slice(-22), status: document.querySelector('[data-status="oldmaps"]').textContent };
  });
  check(omState.display === "block" && omState.w > 50 && /oldmap-sample/.test(omState.src) && /1\/1/.test(omState.status), `oldmaps fixture: overlay shown and projected (${JSON.stringify(omState)})`);
  check(om.oldmaps.manifest === 1 && om.oldmaps.img === 1, `oldmaps fixture: manifest + image fetched once (${om.oldmaps.manifest}/${om.oldmaps.img})`);
  await expand(om.page, "oldmaps");
  await om.page.waitForSelector("#oldmaps-opacity", { timeout: 10000 }).catch(() => {});
  await om.page.evaluate(() => { const el = document.querySelector("#oldmaps-opacity"); el.value = "40"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await sleep(300);
  const op = await om.page.evaluate(() => getComputedStyle(document.querySelector("img.oldmap-overlay")).opacity);
  check(Math.abs(parseFloat(op) - 0.4) < 0.01, `oldmaps: opacity slider works (${op})`);
  check(om.errors.length === 0, `oldmaps: no console errors (${om.errors.join(" | ")})`);
  await om.ctx.close();

  // 7j. Tides: fixtures mode draws the saved stations, never calls NOAA; a click opens the card
  // with level + predictions from the samples.
  const tf = await openPage(browser, "&feeds=fixtures&layers=tides", "#4/38/-95");
  await tf.page.waitForFunction(() => /tide stations/.test(document.querySelector('[data-status="tides"]').textContent), null, { timeout: 10000 }).catch(() => {});
  await tf.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["tides-points"] }).length > 3, null, { timeout: 10000 }).catch(() => {});
  const tfDrawn = await tf.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["tides-points"] }).length);
  check(/38 tide stations/.test(await tf.page.textContent('[data-status="tides"]')) && tfDrawn > 3, `tides fixture: stations drawn (${await tf.page.textContent('[data-status="tides"]')}, ${tfDrawn} in view)`);
  check(tf.tides.stations === 1 && tf.tides.datagetter === 0, `tides fixture: only the sample list fetched (${tf.tides.stations}/${tf.tides.datagetter})`);
  const tp = await tf.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["tides-points"] }).find((f) => f.properties && f.properties.id === "8724580") || m.queryRenderedFeatures({ layers: ["tides-points"] })[0];
    const p = m.project(f.geometry.coordinates);
    return [Math.round(p.x), Math.round(p.y)];
  });
  await tf.page.mouse.click(tp[0], tp[1]);
  await tf.page.waitForFunction(() => /Water level now/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 }).catch(() => {});
  const tCard = await tf.page.textContent("#details");
  check(/Water level now/.test(tCard) && /Today's tides/.test(tCard) && /high .* ft/.test(tCard), `tides fixture: click card shows level + hilo (${(tCard || "").slice(0, 90)}…)`);
  check(tf.errors.length === 0, `tides fixture: no console errors (${tf.errors.join(" | ")})`);
  await tf.ctx.close();

  // 8. Aircraft from the recorded fixture: drawn, and a click opens the card.
  const f = await openPage(browser, "&feeds=fixtures&layers=air", ROTTERDAM);
  await f.page.waitForFunction(() => /aircraft · fixture/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 10000 });
  // Drawing happens a frame or two after the data arrives.
  await f.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["air-planes"] }).length > 5, null, { timeout: 10000 }).catch(() => {});
  const planes = await f.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["air-planes"] }).length);
  check(planes > 5, `fixtures: ${planes} aircraft rendered`);
  const pt = await f.page.evaluate(() => {
    const m = window.__rhe.map;
    // Pick a plane clear of the panel (top-left) and the controls.
    const pts = m.queryRenderedFeatures({ layers: ["air-planes"] }).map((f) => m.project(f.geometry.coordinates));
    const p = pts.find((q) => q.x > 320 && q.x < 1180 && q.y > 80 && q.y < 640) || pts[0];
    return { x: p.x, y: p.y };
  });
  await f.page.mouse.click(pt.x, pt.y);
  await sleep(500);
  const cardText = (await f.page.textContent(".card").catch(() => "")) || "";
  check(/ICAO hex/.test(cardText) && /Altitude/.test(cardText), "fixtures: click opens the details panel");
  check((await f.page.$$(".maplibregl-popup:not(.hover-tip)")).length === 0, "fixtures: no popup box over the map");
  const sel = await f.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["air-planes"] }).filter((x) => x.properties.sel).length);
  check(sel === 1, `fixtures: selected aircraft highlighted (${sel})`);
  await f.page.keyboard.press("Escape");
  await sleep(300);
  check(await f.page.$eval("#details", (e) => e.hidden), "fixtures: Esc closes the details panel");
  await f.page.mouse.click(pt.x, pt.y);
  await sleep(300);
  const empty = await f.page.evaluate(() => {
    const m = window.__rhe.map;
    for (let y = 300; y < 700; y += 20) for (let x = 300; x < 900; x += 20)
      if (m.queryRenderedFeatures([x, y], { layers: ["air-planes"] }).length === 0) return { x, y };
    return null;
  });
  if (empty) {
    await f.page.mouse.click(empty.x, empty.y);
    await sleep(300);
    check(await f.page.$eval("#details", (e) => e.hidden), "fixtures: click on empty map closes the panel");
  }
  check(f.errors.length === 0, `fixtures: no console errors (${f.errors.join(" | ")})`);
  await f.ctx.close();

  // 8b. Earthquakes from the fixture; panel; switching selection between layers.
  const q = await openPage(browser, "&feeds=fixtures&layers=quakes,air", "#4/30/20");
  await q.page.waitForFunction(() => /380 quakes/.test(document.querySelector('[data-status="quakes"]').textContent), null, { timeout: 10000 }).catch(() => {});
  check(/380 quakes/.test(await q.page.textContent('[data-status="quakes"]')), `quakes fixture: ${await q.page.textContent('[data-status="quakes"]')}`);
  await q.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["quakes-circles"] }).length > 5, null, { timeout: 10000 }).catch(() => {});
  const qpt = await q.page.evaluate(() => {
    const m = window.__rhe.map;
    const pts = m.queryRenderedFeatures({ layers: ["quakes-circles"] }).map((f) => m.project(f.geometry.coordinates));
    const p = pts.find((v) => v.x > 320 && v.x < 900 && v.y > 80 && v.y < 640);
    return p ? { x: p.x, y: p.y } : null;
  });
  check(!!qpt, "quakes fixture: circles rendered in view");
  if (qpt) {
    await q.page.mouse.click(qpt.x, qpt.y);
    await sleep(500);
    const qt = (await q.page.textContent("#details").catch(() => "")) || "";
    check(/earthquake/.test(qt) && /Depth/.test(qt) && /USGS event page/.test(qt), "quakes: click opens details (magnitude, depth, USGS link)");
    const qsel = await q.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["quakes-circles"] }).filter((f) => f.properties.sel).length);
    check(qsel === 1, `quakes: selected quake highlighted (${qsel})`);
    await q.page.keyboard.press("Escape");
    await sleep(500);
    const qsel2 = await q.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["quakes-circles"] }).filter((f) => f.properties.sel).length);
    check((await q.page.$eval("#details", (e) => e.hidden)) && qsel2 === 0, "quakes: Esc closes the panel and clears the highlight");
  }
  check(q.errors.length === 0, `quakes: no console errors (${q.errors.join(" | ")})`);
  await q.ctx.close();
  if (!process.env.NO_LIVE) {
    const ql = await openPage(browser, "&feeds=live&layers=quakes");
    const okq = await ql.page
      .waitForFunction(() => /[\d,]+ quakes · M2\.5\+, past week/.test(document.querySelector('[data-status="quakes"]').textContent), null, { timeout: 15000 })
      .then(() => true, () => false);
    check(okq, `quakes live: ${await ql.page.textContent('[data-status="quakes"]')}`);
    await expand(ql.page, "quakes");
    await ql.page.selectOption("#quakes-mag", "4.5");
    await ql.page.selectOption("#quakes-period", "month");
    const okm = await ql.page
      .waitForFunction(() => /quakes · M4\.5\+, past month/.test(document.querySelector('[data-status="quakes"]').textContent), null, { timeout: 15000 })
      .then(() => true, () => false);
    check(okm, `quakes live: M4.5+ past month from the summary feed (${await ql.page.textContent('[data-status="quakes"]')})`);
    // Any other combination goes to the FDSN query (text format).
    await ql.page.selectOption("#quakes-mag", "5.0");
    await ql.page.selectOption("#quakes-period", "5y");
    const ok5 = await ql.page
      .waitForFunction(() => /^[\d,]{5,} quakes · M5\+, past 5 years/.test(document.querySelector('[data-status="quakes"]').textContent), null, { timeout: 60000 })
      .then(() => true, () => false);
    check(ok5, `quakes live: M5+ past 5 years via FDSN (${await ql.page.textContent('[data-status="quakes"]')})`);
    // Above 20,000 events: the biggest 20,000, and the status says so.
    await ql.page.selectOption("#quakes-mag", "4.0");
    const ok20 = await ql.page
      .waitForFunction(() => /20,000 quakes · M4\+, past 5 years · the 20,000 biggest of [\d,]+/.test(document.querySelector('[data-status="quakes"]').textContent), null, { timeout: 90000 })
      .then(() => true, () => false);
    const st20 = await ql.page.textContent('[data-status="quakes"]');
    if (!ok20 && /didn't answer in time/.test(st20)) console.log(`INFO  quakes live: USGS timed out on the uncached 20k query, explained to the user (${st20})`);
    else check(ok20, `quakes live: capped at the 20,000 biggest (${st20})`);
    await ql.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 1.5, center: [140, 10] }));
    await sleep(3000);
    const drawn20 = await ql.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["quakes-circles"] }).length);
    if (ok20) check(drawn20 > 1000, `quakes live: ${drawn20} circles drawn for 20,000 quakes`);
    await ql.page.uncheck('input[data-layer="quakes"]');
    const n0 = ql.usgs.n;
    await sleep(3000);
    check(ql.usgs.n === n0, "quakes live: off makes no requests");
    // EMSC feed (Europe): select it and expect EMSC-sourced quakes.
    await ql.page.check('input[data-layer="quakes"]');
    await expand(ql.page, "quakes");
    await ql.page.selectOption("#quakes-feed", "emsc");
    await ql.page.waitForFunction(() => /EMSC/.test(document.querySelector('[data-status="quakes"]').textContent), null, { timeout: 30000 }).catch(() => {});
    const emSt = await ql.page.textContent('[data-status="quakes"]');
    check(/EMSC/.test(emSt) && ql.emsc.n >= 1, `quakes live: EMSC feed works (${emSt}, ${ql.emsc.n} requests)`);
    check(ql.errors.length === 0, `quakes live: no console errors (${ql.errors.join(" | ")})`);
    await ql.ctx.close();
  }

  // 8c. Antenna overlay (draft) against the synthetic decoder fixture.
  const an = await openPage(browser, "&feeds=fixtures&layers=air,mine", "#8/51.95/4.1");
  const anOk = await an.page
    .waitForFunction(() => /both \d+.* · only mine 2/.test(document.querySelector('[data-status="mine"]').textContent), null, { timeout: 10000 })
    .then(() => true, () => false);
  const anStatus = await an.page.textContent('[data-status="mine"]');
  const both = Number((anStatus.match(/both (\d+)/) || [])[1] || 0);
  check(anOk && both > 20, `antenna fixture: ${anStatus}`);
  check(/placed only by the public feed/.test(anStatus) && /only public \d+/.test(anStatus), "antenna fixture: counts position-less matches and only-public");
  await sleep(1500);
  const rings = await an.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["air-heard"] }).length);
  const mineDrawn = await an.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["mine-planes"] }).length);
  check(rings > 5, `antenna fixture: ${rings} green rings on aircraft heard by both`);
  check(mineDrawn >= 1, `antenna fixture: ${mineDrawn} 'only mine' aircraft drawn`);
  const decRate = an.dec.n;
  await sleep(3000);
  check(an.dec.n - decRate >= 2, `antenna fixture: polls the decoder about once a second (${an.dec.n - decRate} in 3 s)`);
  const mpt = await an.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["mine-planes"] })[0];
    if (!f) return null;
    const p = m.project(f.geometry.coordinates);
    return { x: p.x, y: p.y };
  });
  if (mpt) {
    await an.page.mouse.click(mpt.x, mpt.y);
    await sleep(600);
    check(/only my antenna/.test((await an.page.textContent("#details")) || ""), "antenna fixture: click on an 'only mine' aircraft opens its details");
  }
  // A public aircraft's card says whether my antenna hears it.
  const rpt = await an.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["air-heard"] }).find((x) => { const p = m.project(x.geometry.coordinates); return p.x > 320 && p.x < 900; });
    if (!f) return null;
    const p = m.project(f.geometry.coordinates);
    return { x: p.x, y: p.y };
  });
  if (rpt) {
    await an.page.mouse.click(rpt.x, rpt.y);
    await sleep(600);
    check(/My antenna\s*heard/.test((await an.page.textContent("#details")) || ""), "antenna fixture: public aircraft card shows 'My antenna: heard'");
  }
  await an.page.uncheck('input[data-layer="mine"]');
  await sleep(500);
  const offN = an.dec.n;
  const ringsOff = await an.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["air-heard"] }).length);
  await sleep(3000);
  check(an.dec.n === offN && ringsOff === 0, `antenna off: no decoder requests, rings gone (${an.dec.n - offN} req, ${ringsOff} rings)`);
  check(an.errors.length === 0, `antenna fixture: no console errors (${an.errors.join(" | ")})`);
  await an.ctx.close();
  // Live: against tools/fake-decoder.mjs if it is running on :8090.
  if (!process.env.NO_LIVE) {
    const up = await fetch("http://localhost:8090/data/aircraft.json").then((r) => r.ok, () => false);
    if (up) {
      const al = await openPage(browser, "&feeds=live&layers=air,mine", "#7.5/51.95/4.1");
      const okl = await al.page
        .waitForFunction(() => /both [1-9]\d*.* · only mine 2/.test(document.querySelector('[data-status="mine"]').textContent), null, { timeout: 20000 })
        .then(() => true, () => false);
      check(okl, `antenna live (fake decoder): ${await al.page.textContent('[data-status="mine"]')}`);
      check(al.errors.length === 0, `antenna live: no console errors (${al.errors.join(" | ")})`);
      await al.ctx.close();
    } else console.log("SKIP  antenna live: fake decoder not running on :8090");
  }

  // 8d. Satellites from fixture element sets (live CelesTrak only with LIVE_SATS=1: their
  // policy is one download per data set per 2 h, and every test profile starts uncached).
  const st = await openPage(browser, "&feeds=fixtures&layers=sats", "#1.5/20/0");
  const stOk = await st.page
    .waitForFunction(() => /\d+ satellites/.test(document.querySelector('[data-status="sats"]').textContent), null, { timeout: 15000 })
    .then(() => true, () => false);
  const stText = await st.page.textContent('[data-status="sats"]');
  check(stOk && Number((stText.match(/(\d+) satellites/) || [])[1]) > 100, `satellites fixture: ${stText}`);
  await sleep(1500);
  const issAt = () => st.page.evaluate(() => {
    const src = window.__rhe.map.getSource("sats-src")._data;
    const f = (src.features || src.geojson?.features || []).find((x) => x.properties.iss);
    return f ? { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], t: window.__rhe.registry.get("sats").posTime } : null;
  });
  const i0 = await issAt();
  await sleep(2100);
  const i1 = await issAt();
  check(i0 && i1 && (i0.lon !== i1.lon || i0.lat !== i1.lat), "satellites: positions update every second (worker)");
  const dots = await st.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["sats-dots"] }).length);
  check(dots > 50, `satellites: ${dots} dots rendered`);
  if (i1) {
    // Centre the map on the ISS, then click the middle of the screen.
    await st.page.evaluate((p) => window.__rhe.map.jumpTo({ center: [p.lon, p.lat] }), i1);
    await sleep(1200);
    const ipt = await st.page.evaluate(() => {
      const m = window.__rhe.map;
      const src = m.getSource("sats-src")._data;
      const f = (src.features || src.geojson?.features || []).find((x) => x.properties.iss);
      const q = m.project(f.geometry.coordinates);
      return { x: q.x, y: q.y };
    });
    await st.page.mouse.click(ipt.x, ipt.y);
    await sleep(800);
    const sd = (await st.page.textContent("#details")) || "";
    check(/ISS/.test(sd) && /Altitude/.test(sd) && /per orbit/.test(sd), `satellites: click on the ISS opens its details (${sd.slice(1, 30)})`);
    const trk = await st.page.evaluate(() => window.__rhe.map.querySourceFeatures("sats-track-src").length);
    check(trk > 0, `satellites: ground track drawn (${trk} pieces)`);
    await st.page.keyboard.press("Escape");
    await sleep(500);
    const trk2 = await st.page.evaluate(() => window.__rhe.map.querySourceFeatures("sats-track-src").length);
    check(trk2 === 0, "satellites: Esc removes the ground track");
  }
  const satBefore = Number((stText.match(/(\d+) satellites/) || [])[1]);
  await expand(st.page, "sats");
  await st.page.uncheck('input[data-group="weather"]');
  await st.page.waitForFunction((b) => Number((document.querySelector('[data-status="sats"]').textContent.match(/(\d+) satellites/) || [])[1]) < b, satBefore, { timeout: 8000 }).catch(() => {});
  const satAfter = Number(((await st.page.textContent('[data-status="sats"]')).match(/(\d+) satellites/) || [])[1]);
  check(satAfter < satBefore, `satellites: unticking Weather drops the count (${satBefore} → ${satAfter})`);
  // ISS position vs an independent tracker (wheretheiss.at) at the same instant.
  if (!process.env.NO_LIVE) {
    const me = await issAt();
    const ref = await fetch(`https://api.wheretheiss.at/v1/satellites/25544/positions?timestamps=${Math.round(me.t / 1000)}`).then((r) => r.json(), () => null);
    if (ref && ref[0]) {
      const r = Math.PI / 180;
      const a = Math.sin(((ref[0].latitude - me.lat) * r) / 2) ** 2 + Math.cos(me.lat * r) * Math.cos(ref[0].latitude * r) * Math.sin(((ref[0].longitude - me.lon) * r) / 2) ** 2;
      const km = 2 * 6371 * Math.asin(Math.sqrt(a));
      check(km < 25, `satellites: ISS within ${km.toFixed(1)} km of wheretheiss.at (limit 25 km)`);
    } else console.log("SKIP  satellites: wheretheiss.at unreachable");
  }
  check(st.errors.length === 0, `satellites: no console errors (${st.errors.join(" | ")})`);
  await st.ctx.close();
  if (process.env.LIVE_SATS) {
    const sl = await openPage(browser, "&feeds=live&layers=sats", "#1.5/20/0");
    const okl = await sl.page
      .waitForFunction(() => /\d+ satellites · downloaded \d+ min ago/.test(document.querySelector('[data-status="sats"]').textContent), null, { timeout: 30000 })
      .then(() => true, () => false);
    check(okl, `satellites live (CelesTrak): ${await sl.page.textContent('[data-status="sats"]')}`);
    const cel = sl.sat.n;
    await sl.page.reload();
    await sl.page.waitForFunction(() => /\d+ satellites/.test(document.querySelector('[data-status="sats"]')?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
    check(sl.sat.n === cel, `satellites live: reload uses the 2 h cache (${sl.sat.n - cel} new CelesTrak requests)`);
    check(sl.errors.length === 0, `satellites live: no console errors (${sl.errors.join(" | ")})`);
    await sl.ctx.close();
  }

  // 8f. LoRa gateways from the static snapshot (never Packet Broker's API from the page).
  const lo = await openPage(browser, "&layers=lora", "#4.5/48/6");
  const loOk = await lo.page
    .waitForFunction(() => /[\d,]+ gateways \([\d,]+ online\) · snapshot/.test(document.querySelector('[data-status="lora"]').textContent), null, { timeout: 15000 })
    .then(() => true, () => false);
  const loText = await lo.page.textContent('[data-status="lora"]');
  const total = Number((loText.match(/([\d,]+) gateways/) || [])[1]?.replace(/,/g, "") || 0);
  const onl = Number((loText.match(/\(([\d,]+) online/) || [])[1]?.replace(/,/g, "") || 0);
  check(loOk && total > 1000 && onl > 100, `lora: ${loText}`);
  await sleep(1500);
  const clusters = await lo.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["lora-clusters"] }).length);
  check(clusters > 5, `lora: ${clusters} clusters drawn at zoom 4.5`);
  // Click the biggest cluster near the centre: the map zooms in.
  const cpt = await lo.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["lora-clusters"] })
      .map((x) => ({ x, p: m.project(x.geometry.coordinates) }))
      .filter((o) => o.p.x > 320 && o.p.x < 950 && o.p.y > 80 && o.p.y < 640)
      .sort((a, b) => b.x.properties.point_count - a.x.properties.point_count)[0];
    return f ? { x: f.p.x, y: f.p.y } : null;
  });
  const z0 = await lo.page.evaluate(() => window.__rhe.map.getZoom());
  if (cpt) {
    await lo.page.mouse.click(cpt.x, cpt.y);
    await sleep(1500);
  }
  const z1 = await lo.page.evaluate(() => window.__rhe.map.getZoom());
  check(z1 > z0 + 0.5, `lora: clicking a cluster zooms in (${z0.toFixed(1)} → ${z1.toFixed(1)})`);
  // Zoom right in on the densest area and click a single gateway.
  await lo.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 13 }));
  await sleep(1500);
  const gpt = await lo.page.evaluate(() => {
    const m = window.__rhe.map;
    const f = m.queryRenderedFeatures({ layers: ["lora-points"] }).map((x) => m.project(x.geometry.coordinates)).find((p) => p.x > 320 && p.x < 950 && p.y > 80 && p.y < 640);
    return f ? { x: f.x, y: f.y } : null;
  });
  if (gpt) {
    await lo.page.mouse.click(gpt.x, gpt.y);
    await sleep(600);
    const gd = (await lo.page.textContent("#details")) || "";
    check(/LoRaWAN gateway/.test(gd) && /Network/.test(gd) && /rounded/.test(gd), "lora: click on a gateway opens its details");
    await lo.page.keyboard.press("Escape");
  } else console.log("SKIP  lora: no single gateway in view at zoom 13");
  await expand(lo.page, "lora");
  await lo.page.uncheck("#lora-offline");
  await sleep(800);
  const onlyText = await lo.page.textContent('[data-status="lora"]');
  check(new RegExp(`^${onl.toLocaleString("en")} gateways`).test(onlyText), `lora: 'online only' shows ${onl} (${onlyText.slice(0, 40)})`);
  await lo.page.check("#lora-offline");
  check(lo.lora.snap === 1 && lo.lora.api === 0, `lora: snapshot loaded once, Packet Broker API never called (${lo.lora.snap}/${lo.lora.api})`);
  await lo.page.uncheck('input[data-layer="lora"]');
  await sleep(500);
  const gone = await lo.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["lora-clusters", "lora-points"] }).length);
  check(gone === 0, "lora off: nothing drawn");
  check(lo.errors.length === 0, `lora: no console errors (${lo.errors.join(" | ")})`);
  await lo.ctx.close();

  // 8g. Ships: saved sample, then the live relay (worker/, `npx wrangler dev` on :8787) if running.
  const sh = await openPage(browser, "&feeds=fixtures&layers=ships", "#8/51.95/4.1");
  const shOk = await sh.page
    .waitForFunction(() => /[\d,]+ ships · saved sample/.test(document.querySelector('[data-status="ships"]').textContent), null, { timeout: 10000 })
    .then(() => true, () => false);
  check(shOk, `ships fixture: ${await sh.page.textContent('[data-status="ships"]')}`);
  await sleep(1500);
  const shPts = await sh.page.evaluate(() => {
    const m = window.__rhe.map;
    return m.queryRenderedFeatures({ layers: ["ships-icons"] }).map((f) => m.project(f.geometry.coordinates)).filter((p) => p.x > 320 && p.x < 900 && p.y > 80 && p.y < 640).map((p) => ({ x: p.x, y: p.y }));
  });
  check(shPts.length > 5, `ships fixture: ${shPts.length} ships drawn in view`);
  if (shPts[0]) {
    await sh.page.mouse.click(shPts[0].x, shPts[0].y);
    await sleep(500);
    const sc2 = (await sh.page.textContent("#details")) || "";
    check(/MMSI/.test(sc2) && /Speed/.test(sc2) && /Type/.test(sc2), "ships fixture: click opens the ship's details");
  }
  check(sh.errors.length === 0, `ships fixture: no console errors (${sh.errors.join(" | ")})`);
  await sh.ctx.close();
  if (!process.env.NO_LIVE) {
    const up = await fetch("http://localhost:8787/health").then((r) => r.ok, () => false);
    // NO_AIS=1: AISStream allows one connection per key; don't compete with a deployed relay.
    if (up && process.env.NO_AIS) console.log("SKIP  ships live: NO_AIS set");
    else if (up) {
      const sl = await openPage(browser, "&feeds=live&layers=ships", "#9/51.95/4.1");
      const slOk = await sl.page
        .waitForFunction(() => /[1-9][\d,]* ships · AISStream via relay/.test(document.querySelector('[data-status="ships"]').textContent), null, { timeout: 30000 })
        .then(() => true, () => false);
      check(slOk, `ships live (relay): ${await sl.page.textContent('[data-status="ships"]')}`);
      await sl.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 3.5 }));
      await sleep(1500);
      check(/zoom in/.test(await sl.page.textContent('[data-status="ships"]')), "ships live: wide view asks to zoom in");
      await sl.page.uncheck('input[data-layer="ships"]');
      await sleep(500);
      check(await sl.page.evaluate(() => window.__rhe.registry.get("ships").ws === undefined), "ships live: off closes the connection to the relay");
      check(sl.errors.length === 0, `ships live: no console errors (${sl.errors.join(" | ")})`);
      await sl.ctx.close();
    } else console.log("SKIP  ships live: relay not running on :8787");
    // A relay that isn't there: a clear message, no crash.
    const sx = await openPage(browser, "&feeds=live&layers=ships", "#9/51.95/4.1");
    await sx.page.evaluate(() => localStorage.setItem("rhe.relay.url", "http://localhost:9"));
    await sx.page.reload();
    await sx.page.waitForFunction(() => /not reachable/.test(document.querySelector('[data-status="ships"]')?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
    check(/not reachable/.test(await sx.page.textContent('[data-status="ships"]')), `ships: unreachable relay explained (${await sx.page.textContent('[data-status="ships"]')})`);
    await sx.ctx.close();
  }

  // 8h. Webcams (Windy via the relay) and hand-picked live video (YouTube).
  const wf = await openPage(browser, "&feeds=fixtures&layers=webcams,streams", "#8/51.95/4.1");
  await wf.page.waitForFunction(() => /webcams in view · saved sample/.test(document.querySelector('[data-status="webcams"]').textContent), null, { timeout: 10000 }).catch(() => {});
  check(/14 webcams in view/.test(await wf.page.textContent('[data-status="webcams"]')), `webcams fixture: ${await wf.page.textContent('[data-status="webcams"]')}`);
  check(/Webcams provided by windy\.com – add new webcam/.test(await wf.page.textContent("#credits")), "webcams: Windy credit with its links in the attribution line");
  check((await wf.page.$$eval('#credits a[href^="https://www.windy.com"]', (l) => l.length)) === 2, "webcams: credit links to windy.com and the add-webcam page");
  check(/24 hand-picked live webcams/.test(await wf.page.textContent('[data-status="streams"]')), `streams: ${await wf.page.textContent('[data-status="streams"]')}`);
  // Nothing from YouTube or Windy's image servers before a click.
  check(wf.requests.filter((u) => /youtube|ytimg|imgproxy\.windy/.test(u)).length === 0, "webcams/streams: no YouTube or Windy image request before a click");
  // Wait until a feature with the expected properties is drawn, then click it.
  const clickFeature = async (pg, layer, expected) => {
    const pt = await pg
      .waitForFunction(
        ([layer, expected]) => {
          const m = window.__rhe.map;
          // Only features whose spot is really the map (not under the panel or the details card).
          const canvas = m.getCanvas();
          const f = m.queryRenderedFeatures({ layers: [layer] }).find((x) => {
            if (!Object.entries(expected).every(([key, value]) => x.properties?.[key] === value)) return false;
            const pt = m.project(x.geometry.coordinates);
            return document.elementFromPoint(pt.x, pt.y) === canvas;
          });
          return f ? m.project(f.geometry.coordinates) : false;
        },
        [layer, expected],
        { timeout: 15000 },
      )
      .then((h) => h.jsonValue(), () => null);
    if (pt) await pg.mouse.click(pt.x, pt.y);
    return pt;
  };
  await clickFeature(wf.page, "webcams-dots", { n: 1, active: true });
  await sleep(500);
  const wcard = await wf.page.textContent("#details").catch(() => "");
  check(/Sample: harbour view/.test(wcard) && /updated/.test(wcard), `webcams fixture: click opens the camera card`);
  await wf.page.keyboard.press("Escape");
  await wf.page.evaluate(() => window.__rhe.map.jumpTo({ center: [-155.28, 19.41], zoom: 6 }));
  await sleep(1500);
  await clickFeature(wf.page, "streams-icons", { video: "ygQ1iv8iZr8" });
  await sleep(1000);
  const sframe = await wf.page.$eval("#details iframe", (f) => f.src).catch(() => "");
  check(/^https:\/\/www\.youtube-nocookie\.com\/embed\/ygQ1iv8iZr8\?autoplay=1&mute=1/.test(sframe), `streams: click plays the stream muted from youtube-nocookie (${sframe.slice(0, 70)})`);
  await wf.page.keyboard.press("Escape");
  check((await wf.page.$("#details iframe")) === null, "streams: closing the card removes the player");
  await wf.page.evaluate(() => window.__rhe.map.jumpTo({ center: [8.742, 41.922], zoom: 7 }));
  await sleep(800);
  await clickFeature(wf.page, "streams-icons", { video: "u89M4sHi0jA" });
  await sleep(500);
  check(
    (await wf.page.$("#details iframe")) === null && /Watch on YouTube/.test(await wf.page.textContent("#details")),
    "streams: no-embed stream (Ajaccio) offers a YouTube link instead of a player",
  );
  check(wf.errors.length === 0, `webcams/streams fixture: no console errors (${wf.errors.join(" | ")})`);
  await wf.ctx.close();

  // 8i. Driving videos (curated YouTube drives): pins drawn, nothing from YouTube before a
  // click, click opens the privacy-enhanced player.
  const dr = await openPage(browser, "&feeds=fixtures&layers=drives", "#9/51.95/4.1");
  await dr.page.waitForFunction(() => /curated drives/.test(document.querySelector('[data-status="drives"]').textContent), null, { timeout: 10000 }).catch(() => {});
  check(/3 curated drives/.test(await dr.page.textContent('[data-status="drives"]')), `drives fixture: ${await dr.page.textContent('[data-status="drives"]')}`);
  check(dr.requests.filter((u) => /youtube|ytimg/.test(u)).length === 0, "drives fixture: no YouTube request before a click");
  await clickFeature(dr.page, "drives-icons", { id: "rotterdam-sample" });
  await sleep(800);
  const dframe = await dr.page.$eval("#details iframe", (f) => f.src).catch(() => "");
  check(/^https:\/\/www\.youtube-nocookie\.com\/embed\/aqz-KE-bpKQ\?autoplay=1&mute=1/.test(dframe), `drives fixture: click plays muted from youtube-nocookie (${dframe.slice(0, 70)})`);
  check(/Rotterdam 4K drive/.test(await dr.page.textContent("#details")), "drives fixture: card names the video");
  check(/Rotterdam \(city\), Netherlands/.test(await dr.page.textContent("#details")), "drives fixture: card uses the explicit place label");
  await dr.page.keyboard.press("Escape");
  check((await dr.page.$("#details iframe")) === null, "drives fixture: closing the card removes the player");
  check(dr.errors.length === 0, `drives fixture: no console errors (${dr.errors.join(" | ")})`);
  await dr.ctx.close();
  if (!process.env.NO_LIVE && (await fetch("http://localhost:8787/health").then((r) => r.ok, () => false))) {
    const wl = await openPage(browser, "&feeds=live&layers=webcams", "#9/51.95/4.1");
    const wlOk = await wl.page
      .waitForFunction(() => /^[1-9][\d,]* webcams in view/.test(document.querySelector('[data-status="webcams"]').textContent), null, { timeout: 20000 })
      .then(() => true, () => false);
    check(wlOk, `webcams live (relay): ${await wl.page.textContent('[data-status="webcams"]')}`);
    await clickFeature(wl.page, "webcams-dots", { n: 1, active: true });
    await wl.page.waitForFunction(() => document.querySelector("#details img.media")?.complete, null, { timeout: 15000 }).catch(() => {});
    const img = await wl.page.$eval("#details img.media", (i) => ({ src: i.src, w: i.naturalWidth, shown: i.getBoundingClientRect().width })).catch(() => null);
    check(!!img && /^https:\/\/imgproxy\.windy\.com\//.test(img.src) && img.w > 0, `webcams live: card shows Windy's picture (${img && `${img.w}px wide`})`);
    check(!!img && img.shown <= img.w + 0.5, `webcams live: picture never stretched (${img && `${Math.round(img.shown)} ≤ ${img.w}`})`);
    const tl = await wl.page.$("#details .links button");
    if (tl) await tl.click();
    const player = await wl.page.$eval("#details iframe", (f) => f.src).catch(() => "");
    check(/^https:\/\/webcams\.windy\.com\/webcams\/public\/embed\/player\/\d+\/day$/.test(player), "webcams live: timelapse button opens Windy's player");
    await wl.page.keyboard.press("Escape");
    // Zoomed out over Europe: clusters with counts.
    await wl.page.evaluate(() => window.__rhe.map.jumpTo({ center: [8, 46], zoom: 4.5 }));
    await wl.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["webcams-count"] }).length > 3, null, { timeout: 20000 }).catch(() => {});
    const nClusters = await wl.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["webcams-count"] }).length);
    check(nClusters > 3, `webcams live: ${nClusters} clusters with counts over Europe (${await wl.page.textContent('[data-status="webcams"]')})`);
    await wl.page.uncheck('input[data-layer="webcams"]');
    const before = wl.requests.length;
    await wl.page.evaluate(() => window.__rhe.map.jumpTo({ center: [2.35, 48.85], zoom: 9 }));
    await sleep(2000);
    check(wl.requests.slice(before).filter((u) => /webcams\/tile/.test(u)).length === 0, "webcams off: no tile requests when moving the map");
    check(wl.errors.length === 0, `webcams live: no console errors (${wl.errors.join(" | ")})`);
    await wl.ctx.close();
  } else console.log("SKIP  webcams live: relay not running on :8787");

  // 8i. Relay picker: local relay answers; a wrong address is explained by the picker and the layers.
  if (!process.env.NO_LIVE) {
    const rp = await openPage(browser, "&feeds=live&layers=air", "#7/51.95/4.1");
    await rp.page.waitForFunction(() => /answering|not reachable|no relay/.test(document.querySelector(".relay .setting")?.textContent || ""), null, { timeout: 8000 }).catch(() => {});
    const up = await fetch("http://localhost:8787/health").then((r) => r.ok, () => false);
    check((await rp.page.$eval("#relay-select", (s) => s.value)) === "local", "relay picker: defaults to this computer in a local build");
    check(new RegExp(up ? "relay answering" : "npm run selfhost").test(await rp.page.textContent(".relay .setting")), `relay picker: ${await rp.page.textContent(".relay .setting")}`);
    await customRelay(rp.page, "http://localhost:9");
    await rp.page.waitForFunction(() => /not reachable/.test(document.querySelector(".relay .setting").textContent), null, { timeout: 8000 }).catch(() => {});
    check(/not reachable at http:\/\/localhost:9/.test(await rp.page.textContent(".relay .setting")), "relay picker: wrong address explained");
    await rp.page.waitForFunction(() => /relay not reachable/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 10000 }).catch(() => {});
    check(/relay not reachable at http:\/\/localhost:9/.test(await rp.page.textContent('[data-status="air"]')), `aircraft: unreachable relay explained (${await rp.page.textContent('[data-status="air"]')})`);
    await rp.page.selectOption("#relay-select", "local");
    if (up) {
      await rp.page.waitForFunction(() => /\d+ aircraft · adsb\.lol/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 20000 }).catch(() => {});
      check(/\d+ aircraft · adsb\.lol/.test(await rp.page.textContent('[data-status="air"]')), `relay picker: switching back reloads aircraft (${await rp.page.textContent('[data-status="air"]')})`);
    }
    await rp.ctx.close();
  }

  // 8j. A shared relay refused by the feeds (seen on Cloudflare: adsb.fi 403 "Attention Required",
  // adsb.lol 429): readable messages pointing to self-hosting, never raw HTML. Simulated relay.
  {
    const fake = await openPage(browser, "&feeds=live&layers=air", "#7/51.95/4.1");
    let answer = 403;
    await fake.page.route("http://relay.test/**", (route) => {
      const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "x-rhe-relay" };
      if (route.request().url().endsWith("/health")) return route.fulfill({ status: 200, body: "ok", headers: cors });
      const body = answer === 403 ? "<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head></html>" : "<html><head><title>429 Too Many Requests</title></head></html>";
      return route.fulfill({ status: answer, body, headers: { ...cors, "x-rhe-relay": "feed", "content-type": "text/html" } });
    });
    await customRelay(fake.page, "http://relay.test");
    await fake.page.waitForFunction(() => /blocks requests/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 10000 }).catch(() => {});
    const t403 = await fake.page.textContent('[data-status="air"]');
    check(/blocks requests from this relay's servers \(403\)/.test(t403) && /npm run selfhost/.test(t403) && !/<|DOCTYPE/.test(t403), `blocked relay explained (${t403.slice(0, 90)}…)`);
    answer = 429;
    await fake.page.selectOption("#relay-select", "local"); // relay change clears the pause
    await customRelay(fake.page, "http://relay.test");
    await fake.page.waitForFunction(() => /rate-limiting this relay/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 10000 }).catch(() => {});
    const t429 = await fake.page.textContent('[data-status="air"]');
    check(/rate-limiting this relay \(429\)/.test(t429) && /npm run selfhost/.test(t429), `rate-limited relay explained (${t429.slice(0, 90)}…)`);
    await fake.ctx.close();
  }

  {
    const protectedPage = await openPage(browser, "&feeds=live&layers=airq,fires", "#7/51.95/4.1");
    const relayRequests = [];
    await protectedPage.page.route("http://relay.test/**", (route) => {
      const url = route.request().url();
      relayRequests.push(url);
      const cors = { "access-control-allow-origin": "*", "access-control-expose-headers": "x-rhe-relay, x-rhe-data-age, retry-after" };
      if (url.endsWith("/health")) return route.fulfill({ status: 200, body: "ok", headers: cors });
      if (url.includes("/airq/obs/")) {
        return route.fulfill({ status: 429, body: JSON.stringify({ error: "busy, trying again in 42 s" }), headers: { ...cors, "content-type": "application/json", "x-rhe-relay": "error", "retry-after": "42" } });
      }
      const csv = "latitude,longitude,acq_date,acq_time,confidence,frp,satellite\n51.95,4.10,2026-12-23,1200,high,5,VIIRS\n";
      return route.fulfill({ status: 200, body: csv, headers: { ...cors, "content-type": "text/csv", "x-rhe-relay": "cache", "x-rhe-data-age": "old data" } });
    });
    await customRelay(protectedPage.page, "http://relay.test");
    for (const id of ["airq", "fires"]) {
      const toggle = `input[data-layer="${id}"]`;
      if (await protectedPage.page.isChecked(toggle)) await protectedPage.page.click(toggle);
      await protectedPage.page.click(toggle);
    }
    await protectedPage.page.waitForFunction(() => /busy, trying again in 42 s/.test(document.querySelector('[data-status="airq"]').textContent) && /old data/.test(document.querySelector('[data-status="fires"]').textContent), null, { timeout: 10000 }).catch(() => {});
    const airqStatus = await protectedPage.page.textContent('[data-status="airq"]');
    const fireStatus = await protectedPage.page.textContent('[data-status="fires"]');
    check(/busy, trying again in 42 s/.test(airqStatus), `layer shows relay Retry-After (${airqStatus})`);
    check(/1 fires in view/.test(fireStatus) && /old data/.test(fireStatus), `layer marks budget-cached data as old (${fireStatus})`);
    check(relayRequests.some((url) => /\/airq\/obs\/.*\?z=7$/.test(url)) && relayRequests.some((url) => /\/fires\/area\/csv\/.*\?z=7$/.test(url)), "browser sends zoom with normalized relay queries");
    await protectedPage.ctx.close();
  }

  // 8e. Background maps (needs internet): switching keeps the data layers and their data.
  if (!process.env.NO_LIVE) {
    const bm = await openPage(browser, "&feeds=fixtures&layers=quakes,air&map=light", "#7/51.95/4.1", true);
    await bm.page.waitForFunction(() => window.__rhe.map.queryRenderedFeatures({ layers: ["air-planes"] }).length > 3, null, { timeout: 20000 }).catch(() => {});
    const count = () => bm.page.evaluate(() => ({
      planes: window.__rhe.map.queryRenderedFeatures({ layers: ["air-planes"] }).length,
      quakes: window.__rhe.map.getLayer("quakes-circles") ? 1 : 0,
      icon: window.__rhe.map.hasImage("plane"),
    }));
    const c0 = await count();
    check(c0.planes > 3, `basemap light: ${c0.planes} aircraft drawn`);
    for (const id of ["bw", "dark", "colour", "sat", "today"]) {
      await bm.page.selectOption("#basemap-select", id);
      await bm.page.waitForFunction(() => window.__rhe.map.isStyleLoaded(), null, { timeout: 20000 }).catch(() => {});
      await sleep(2500);
      const c = await count();
      check(c.planes > 3 && c.quakes === 1 && c.icon, `basemap ${id}: data layers kept (${c.planes} aircraft, icons ${c.icon})`);
      check(bm.page.url().includes(`map=${id}`), `basemap ${id}: remembered in the URL`);
    }
    check(bm.tiles.eox > 0, `basemap sat: EOX tiles loaded (${bm.tiles.eox})`);
    check(bm.tiles.gibs > 0, `basemap today: NASA GIBS tiles loaded (${bm.tiles.gibs})`);
    check(bm.tiles.bad === 0, `basemap: no failed imagery tiles (${bm.tiles.bad})`);
    // Zoomed past what 250 m imagery resolves: the picker says so (and not when zoomed out).
    await bm.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 11 }));
    await sleep(800);
    const blur = (await bm.page.textContent("#basemap-blur")) || "";
    await bm.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 6 }));
    await sleep(800);
    const blur2 = (await bm.page.textContent("#basemap-blur")) || "";
    check(/250 m per pixel/.test(blur) && blur2 === "", `basemap today: blur note at zoom 11 only ("${blur.slice(0, 40)}…")`);
    await bm.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 7 }));
    const roads = await bm.page.evaluate(() => !!window.__rhe.map.getLayer("highway-name-major"));
    check(roads, "basemap imagery: road names drawn over the imagery");
    // Borders off, names kept.
    await bm.page.uncheck("#overlay-borders");
    await bm.page.waitForFunction(() => window.__rhe.map.isStyleLoaded() && !window.__rhe.map.getLayer("boundary_2"), null, { timeout: 15000 }).catch(() => {});
    await sleep(1500);
    const ov = await bm.page.evaluate(() => ({ b: !!window.__rhe.map.getLayer("boundary_2"), p: !!window.__rhe.map.getLayer("label_city"), pl: window.__rhe.map.queryRenderedFeatures({ layers: ["air-planes"] }).length }));
    check(!ov.b && ov.p && ov.pl > 3, `basemap imagery: borders off, names kept, data kept (${JSON.stringify(ov)})`);
    await bm.page.check("#overlay-borders");
    await sleep(1500);
    const labels = await bm.page.evaluate(() => !!window.__rhe.map.getLayer("label_city"));
    check(labels, "basemap today: place names drawn over the imagery");
    // MapTiler HD, only when a key is passed in at run time (MAPTILER_KEY env; never stored in the repo).
    if (process.env.MAPTILER_KEY) {
      let mtBad = 0;
      let mtOk = 0;
      bm.page.on("response", (r) => { if (/api\.maptiler\.com/.test(r.url())) r.status() === 200 ? mtOk++ : mtBad++; });
      await bm.page.evaluate((k) => localStorage.setItem("rhe.maptiler.key", k), process.env.MAPTILER_KEY);
      await bm.page.selectOption("#basemap-select", "sathd");
      await sleep(4000);
      const c = await count();
      check(mtOk > 0 && mtBad === 0 && c.planes > 3, `basemap sathd: MapTiler tiles load (${mtOk} ok, ${mtBad} failed), data kept`);
      await bm.page.selectOption("#basemap-select", "light");
      await sleep(1500);
    }
    // MapTiler without a key: explains, keeps the current map.
    await bm.page.evaluate(() => localStorage.removeItem("rhe.maptiler.key"));
    await bm.page.selectOption("#basemap-select", "sathd");
    await sleep(800);
    const st2 = (await bm.page.textContent(".basemap .status")) || "";
    check(/MapTiler key/.test(st2) && !!(await bm.page.$("#maptiler-key")), `basemap sathd without key: asks for a key ("${st2}")`);
    // Reload keeps the choice (URL); a bare address keeps it via localStorage.
    await bm.page.selectOption("#basemap-select", "bw");
    await sleep(2000);
    await bm.page.goto(`${BASE}#6/51.95/4.1`);
    await bm.page.waitForFunction(() => window.__rhe !== undefined, null, { timeout: 20000 });
    check((await bm.page.$eval("#basemap-select", (e) => e.value)) === "bw", "basemap: choice remembered after reload");
    check(bm.errors.length === 0, `basemap: no console errors (${bm.errors.join(" | ")})`);
    await bm.ctx.close();
    const df = await openPage(browser, "", "#6/51.95/4.1", true);
    check((await df.page.$eval("#basemap-select", (e) => e.value)) === "colour", "basemap: Colour is the default for a new visitor");
    await df.ctx.close();
  }

  // 9. Zoomed out below zoom 5: no aircraft requests at all.
  const z = await openPage(browser, "&feeds=live&layers=air", "#4/51.95/4.1");
  await sleep(4000);
  check(z.proxy.n === 0, `zoom 4: 0 aircraft requests (got ${z.proxy.n})`);
  check(/zoom in/.test(await z.page.textContent('[data-status="air"]')), "zoom 4: status says zoom in");
  if (!process.env.NO_LIVE) {
    await z.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 9 }));
    // adsb.lol can be slow, or rate-limit this test's burst (the app then pauses 30 s).
    const fast = await z.page
      .waitForFunction(() => /every 5 s/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 70000 })
      .then(() => true, () => false);
    check(fast, `zoom 9: polls every 5 s (${await z.page.textContent('[data-status="air"]')})`);
  }
  await z.ctx.close();

  // 10. Live aircraft through the relay (needs internet and the relay on :8787).
  const relayUp = await fetch("http://localhost:8787/health").then((r) => r.ok, () => false);
  if (!process.env.NO_LIVE && !relayUp) console.log("SKIP  live aircraft: relay not running on :8787");
  if (!process.env.NO_LIVE && relayUp) {
    const l = await openPage(browser, "&feeds=live&layers=air", "#6.5/51.95/4.1"); // busy airspace around Rotterdam
    const liveOk = await l.page
      .waitForFunction(() => /\d+ aircraft · adsb\.lol/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 20000 })
      .then(() => true, () => false);
    check(liveOk, `live: ${await l.page.textContent('[data-status="air"]')}`);
    // Between polls, aircraft move once a second without new requests (dead reckoning).
    await sleep(2000); // let the planes render first
    const snap = () => l.page.evaluate(() => {
      const src = window.__rhe.map.getSource("air-src")._data; // last data handed to the map
      const f = (src.features || src.geojson?.features || []).find((x) => x.properties.gs > 300);
      return f ? f.properties.hex + "@" + f.geometry.coordinates.join(",") : "";
    });
    const reqBefore = l.proxy.n;
    const s0 = await snap();
    await sleep(1600);
    const s1 = await snap();
    if (l.proxy.n === reqBefore) check(s0 !== "" && s0 !== s1, `live: aircraft move between polls (${s0 ? "moved" : "no data"})`);
    else console.log("SKIP  live: a poll landed during the motion check");
    const trails = await l.page.evaluate(() => window.__rhe.map.querySourceFeatures("air-trails-src").length);
    check(trails === 0, `live: no paths drawn while nothing is selected (got ${trails})`);
    // The details panel keeps following its aircraft on the next updates.
    const lp = await l.page.evaluate(() => {
      const m = window.__rhe.map;
      const pts = m.queryRenderedFeatures({ layers: ["air-planes"] }).filter((f) => !f.properties.ground && f.properties.gs > 150)
        .map((f) => m.project(f.geometry.coordinates));
      return pts.find((q) => q.x > 320 && q.x < 1180 && q.y > 80 && q.y < 640) || null;
    });
    if (lp) {
      await l.page.mouse.click(lp.x, lp.y);
      await sleep(500);
      const hex0 = await l.page.evaluate(() => (document.querySelector("#details .card")?.textContent.match(/ICAO hex([0-9A-F]{6})/) || [])[1] || "");
      await sleep(11000);
      const hex1 = await l.page.evaluate(() => (document.querySelector("#details .card")?.textContent.match(/ICAO hex([0-9A-F]{6})/) || [])[1] || "gone");
      check(hex0 && hex1 === hex0, `live: details panel stays on its aircraft across updates (${hex0} → ${hex1})`);
      // adsb.lol's trace server is sometimes slow: give the path up to 20 s to resolve.
      await l.page.waitForFunction(() => !/loading/.test(document.querySelector(".card")?.textContent || ""), null, { timeout: 20000 }).catch(() => {});
      const ct = (await l.page.textContent(".card").catch(() => "")) || "";
      check(/Route/.test(ct) && !/looking up/.test(ct), `live: card shows a route result (${(ct.match(/Route(.*?)ICAO/) || [])[1] || "none"})`);
      check(/Departed|Path/.test(ct) && !/loading/.test(ct), `live: card shows flight path info (${(ct.match(/(Departed|Path)(.*?)ICAO/) || [])[0] || "none"})`);
      const trails2 = await l.page.evaluate(() => window.__rhe.map.querySourceFeatures("air-trails-src").length);
      check(trails2 > 0, `live: a path is drawn for the selected aircraft (${trails2} tile pieces)`);
      // Zoomed out below 5: the selected aircraft stays (one request for just it), with its path.
      await l.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 3.5 }));
      await l.page.waitForFunction(() => /following/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 30000 }).catch(() => {});
      await sleep(1500); // let the map redraw with only the followed plane
      const fol = await l.page.textContent('[data-status="air"]');
      const folDrawn = await l.page.evaluate(() => window.__rhe.map.queryRenderedFeatures({ layers: ["air-planes"] }).length);
      const folOpen = !(await l.page.$eval("#details", (e) => e.hidden));
      check(/following/.test(fol) && folDrawn === 1 && folOpen, `live: zoomed out, the selected plane stays (${fol.slice(0, 50)}; ${folDrawn} drawn, panel ${folOpen ? "open" : "closed"})`);
      // Panned far away at a normal zoom: still followed.
      await l.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 7, center: [-60, 10] }));
      await sleep(12000);
      const far = await l.page.evaluate(() => window.__rhe.map.getSource("air-src")._data);
      const farFeats = far.features || far.geojson?.features || [];
      check(farFeats.some((f) => f.properties.sel), "live: panned far away, the selected plane is still tracked");
      await l.page.evaluate(() => window.__rhe.map.jumpTo({ zoom: 6.5, center: [4.1, 51.95] }));
      await l.page.click("#details .close").catch(() => {});
      await sleep(1500);
      const trails3 = await l.page.evaluate(() => window.__rhe.map.querySourceFeatures("air-trails-src").length);
      check(trails3 === 0, `live: path disappears when the card closes (got ${trails3})`);
    } else {
      console.log("SKIP  live: no fast aircraft in view to test card following");
    }
    // If the feed rate-limited this test's burst, the app pauses 30 s: wait that out first.
    await l.page.waitForFunction(() => !/slow down|rate-limiting/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 45000 }).catch(() => {});
    await sleep(2500);
    const beforePan = l.proxy.n;
    await l.page.evaluate(() => window.__rhe.map.panBy([300, 0], { duration: 0 }));
    await sleep(3500);
    check(l.proxy.n > beforePan, "live: panning triggers a new query");
    await expand(l.page, "air");
    await l.page.selectOption('li:has([data-layer="air"]) select', "adsbfi");
    const fiOk = await l.page
      .waitForFunction(() => /aircraft · adsb\.fi/.test(document.querySelector('[data-status="air"]').textContent), null, { timeout: 20000 })
      .then(() => true, () => false);
    check(fiOk, `live: switch to adsb.fi (${await l.page.textContent('[data-status="air"]')})`);
    check((await l.page.textContent("#credits")).includes("adsb.fi"), "live: credit line follows the source");
    await l.page.uncheck('input[data-layer="air"]');
    await sleep(500);
    const offStart = l.proxy.n;
    await sleep(11000);
    check(l.proxy.n === offStart, `live off: 0 aircraft requests in 11 s (got ${l.proxy.n - offStart})`);
    check(l.errors.length === 0, `live: no console errors (${l.errors.join(" | ")})`);
    await l.ctx.close();
  }

  // 11. "What's around here?" (step 21): pick a point (button + click, right-click), one card
  // sorted by distance with directions, rows fly and turn on their layer, a failing source
  // shows one short line and never blocks the others, and the point is never stored or put
  // in the URL. Runs in fixtures mode, so it works offline.
  {
    const nw = await openPage(browser, "&feeds=fixtures&layers=", ROTTERDAM);
    await sleep(1500);
    const urlBefore = nw.page.url();
    await nw.page.click("#nearby-btn");
    await nw.page.mouse.click(640, 420); // map centre area, clear of the panel and the card
    await nw.page.waitForFunction(() => /What's around here/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 });
    await sleep(5000); // let every fixture source answer
    const card = await nw.page.textContent("#details");
    check(/Point\s*5\d\.\d{3}, 4\.\d{3}/.test(card), `nearby: card names the picked point (${(card.match(/5\d\.\d{3}, 4\.\d{3}/) || [])[0]})`);
    const rows = await nw.page.$$eval("#details .nearby-row", (bs) => bs.map((b) => ({ km: Number(b.dataset.km), layer: b.dataset.layer, text: b.textContent || "" })));
    check(rows.length >= 3, `nearby: ${rows.length} rows listed`);
    const kms = rows.map((r) => r.km);
    check(kms.every((k, i) => i === 0 || k >= kms[i - 1]), `nearby: rows sorted by distance (${kms.join(", ")})`);
    check(rows.every((r) => /\b(N|NNE|NE|ENE|E|ESE|SE|SSE|S|SSW|SW|WSW|W|WNW|NW|NNW)\b/.test(r.text)), "nearby: every row has a direction");
    check(/Aurora chance overhead: \d+%/.test(card), "nearby: aurora chance note shown");
    check(nw.page.url() === urlBefore, "nearby: the picked point is not put in the URL");
    const stored = await nw.page.evaluate(() => Object.keys(localStorage).filter((k) => /nearby/i.test(k)));
    check(stored.length === 0, `nearby: the point is not stored (${stored.join(",") || "nothing"})`);
    // A row flies to the item and turns on its layer.
    const first = rows[0];
    if (first) {
      const target = await nw.page.$eval(`#details .nearby-row[data-layer="${first.layer}"]`, (b) => ({ lon: Number(b.dataset.lon), lat: Number(b.dataset.lat) }));
      await nw.page.click(`#details .nearby-row[data-layer="${first.layer}"]`);
      await sleep(3000); // flyTo is animated
      check(await nw.page.isChecked(`input[data-layer="${first.layer}"]`), `nearby: row click turns on the ${first.layer} layer`);
      const c = await nw.page.evaluate(() => window.__rhe.map.getCenter());
      check(Math.abs(c.lat - target.lat) < 0.1 && Math.abs(c.lng - target.lon) < 0.1, `nearby: row click flies to the item (${c.lat.toFixed(3)}, ${c.lng.toFixed(3)})`);
    }
    // Right-click picks a point too.
    await nw.page.keyboard.press("Escape");
    await sleep(300);
    await nw.page.mouse.click(700, 300, { button: "right" });
    await nw.page.waitForFunction(() => /What's around here/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 });
    check(true, "nearby: right-click picks a point");
    await sleep(4500);
    // A failing source shows one short line and never blocks the others.
    await nw.page.route("**/fixtures/ships-sample.json", (route) => route.abort());
    await nw.page.keyboard.press("Escape");
    await sleep(300);
    await nw.page.mouse.click(640, 420, { button: "right" });
    await nw.page.waitForFunction(() => /What's around here/.test(document.querySelector("#details")?.textContent || ""), null, { timeout: 10000 });
    await sleep(5000);
    const card2 = await nw.page.textContent("#details");
    const rows2 = await nw.page.$$eval("#details .nearby-row", (bs) => bs.length);
    check(/Ships:/.test(card2) && rows2 >= 3, `nearby: a failing source shows one line, the others still list (${rows2} rows)`);
    // "Use my location" refused by the browser: a short line, no crash.
    await nw.page.keyboard.press("Escape");
    await nw.page.click("#nearby-geolocate");
    await sleep(2000);
    const st = await nw.page.textContent("#nearby-status");
    check(/Location unavailable/.test(st), `nearby: geolocation refused gracefully ("${st}")`);
    check(nw.errors.length === 0, `nearby: no console errors (${nw.errors.join(" | ")})`);
    await nw.ctx.close();
  }

  await browser.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})();

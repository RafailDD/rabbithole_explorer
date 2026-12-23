// rabbithole relay: a Cloudflare Worker between the browser and AISStream.
//
// AISStream (live AIS ship positions) forbids browser connections and needs a secret key, so
// the browser talks to this Worker instead:
//
//   browser ──WebSocket /ships, sends its view box──► Worker ──► ShipsRelay (Durable Object)
//                                                                 │ one AISStream connection with
//   browser ◄── ships in its box, every 2 s ───────────────────── │ every viewer's box; closed
//                                                                 ▼ when nobody is watching
//
// A Durable Object is a single long-lived instance with memory: like one shared peripheral
// that every request is routed to. Nothing is stored on disk; ships are kept in memory for
// 30 minutes at most (no history), and no viewer data is logged.

export interface Env {
  SHIPS: DurableObjectNamespace;
  AISSTREAM_KEY: string;
  WINDY_KEY: string;
  /** NASA FIRMS MAP_KEY (free registration); relayed so browsers never see it (no CORS there). */
  FIRMS_KEY?: string;
  /** OpenAQ API key (free registration); relayed so browsers never see it (no CORS there). */
  OPENAQ_KEY?: string;
  /** OpenCaching OKAPI consumer key (free registration at opencaching.de); relayed so browsers never see it. */
  GEOCACHING_KEY?: string;
  /** Biggest view (degrees) the ships relay accepts; bigger views get "zoom in". */
  SHIPS_MAX_SPAN_DEG?: string;
  /** How long a webcam tile is kept, in seconds. */
  WEBCAM_CACHE_S?: string;
  /** Tests only: send every HTTPS upstream request through this forwarder as <proxy>/<host>/<path>. */
  UPSTREAM_PROXY?: string;
  ALLOWED_ORIGINS: string;
  /** Override for tests: a fake upstream (ws:// or http://). */
  AISSTREAM_URL?: string;
}

const UPSTREAM = "https://stream.aisstream.io/v0/stream";
const FLUSH_MS = 2000; // send updates to viewers every 2 s
const STALE_MS = 30 * 60 * 1000; // forget ships not heard for 30 min
const DEFAULT_MAX_SPAN_DEG = 20; // biggest view box we relay by default (zoom in for more)
const MAX_VIEWERS = 50;
// Name of the single relay instance. Changing it starts a fresh instance on the next deploy
// (an old instance can keep running old code, and its AISStream connection, for a while).
const INSTANCE = "ships-v2";

function allowed(origin: string | null, env: Env): boolean {
  if (!origin) return false;
  return env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).includes(origin);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const origin = req.headers.get("origin");
    if (url.pathname === "/health") {
      return new Response("ok", { headers: allowed(origin, env) ? { "access-control-allow-origin": origin! } : {} });
    }
    const air = url.pathname.match(/^\/air\/([a-z]+)(\/.*)$/);
    if (air) {
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      return airProxy(air[1], air[2], env, origin!);
    }
    const tile = url.pathname.match(/^\/webcams\/tile\/(\d+)\/(\d+)\/(\d+)$/);
    if (tile) {
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      return webcamTile(Number(tile[1]), Number(tile[2]), Number(tile[3]), env, origin!);
    }
    const fire = url.pathname.match(/^\/fires\/area\/csv\/([A-Z0-9_]+)\/(-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+)\/(\d{1,2})$/);
    if (fire) {
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      return fireArea(fire[1], fire[2], Number(fire[3]), env, origin!);
    }
    if (url.pathname === "/buoys/obs") {
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      return buoyObs(env, origin!);
    }
    const airq = url.pathname.match(/^\/airq\/obs\/(-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+)$/);
    if (airq) {
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      return airObs(airq[1], env, origin!);
    }
    const safecast = url.pathname.match(/^\/safecast\/obs\/(-?[\d.]+,-?[\d.]+,-?[\d.]+,-?[\d.]+)$/);
    if (safecast) {
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      return safecastObs(safecast[1], env, origin!);
    }
    const geo = url.pathname.match(/^\/geocache\/near\/(-?[\d.]+),(-?[\d.]+),(\d+)$/);
    if (geo) {
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      return geocacheNear(Number(geo[1]), Number(geo[2]), Number(geo[3]), env, origin!);
    }
    if (url.pathname === "/visit" || url.pathname === "/visitors") {
      // Visitor counter: page loads per country (from Cloudflare's CF-IPCountry header).
      // No IPs, cookies or IDs are stored — only per-country load counts.
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      const res = await env.SHIPS.get(env.SHIPS.idFromName(INSTANCE)).fetch(req);
      const headers = new Headers(res.headers);
      headers.set("access-control-allow-origin", origin!);
      headers.set("cache-control", "no-store");
      return new Response(res.body, { status: res.status, headers });
    }
    if (url.pathname === "/status") {
      // Diagnostics for the owner, readable in a browser: counters only, no ship or viewer data.
      return env.SHIPS.get(env.SHIPS.idFromName(INSTANCE)).fetch(req);
    }
    if (url.pathname === "/ships") {
      // Only our own pages may use this relay (protects the free quota and the key's limits).
      if (!allowed(origin, env)) return new Response("origin not allowed", { status: 403 });
      if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("expected a WebSocket", { status: 426 });
      return env.SHIPS.get(env.SHIPS.idFromName(INSTANCE)).fetch(req);
    }
    return new Response("rabbithole relay: /air/<feed>/<path>, /ships (WebSocket), /webcams/tile/z/x/y, /fires/area/csv/<source>/<w,s,e,n>/<days>, /buoys/obs, /airq/obs/<w,s,e,n>, /safecast/obs/<w,s,e,n>, /geocache/near/<lat,lon,radiusKm>, /visit, /visitors, /health, /status", { status: 404 });
  },
};

/** fetch() for HTTPS upstreams, through the test forwarder when UPSTREAM_PROXY is set. */
function upstream(url: string, env: Env, init?: RequestInit): Promise<Response> {
  if (!env.UPSTREAM_PROXY) return fetch(url, init);
  const u = new URL(url);
  return fetch(`${env.UPSTREAM_PROXY}/${u.host}${u.pathname}${u.search}`, init);
}

// ---- Aircraft (adsb.lol, adsb.fi) ----
//
// These APIs send no CORS header, so browsers may not read them directly: we fetch them for the
// page. Only the point-query, single-aircraft and trace paths below are relayed (not an open
// proxy). Identical requests within 2 s share one upstream fetch (several viewers looking at the
// same area). x-rhe-relay tells the page who answered: "error" = this relay, "feed" = upstream.

const AIR_FEEDS: Record<string, { base: string; path: RegExp; ttlMs: number }> = {
  adsblol: { base: "https://api.adsb.lol", path: /^\/v2\/(lat\/-?[\d.]+\/lon\/-?[\d.]+\/dist\/\d+|hex\/[0-9a-f]{6})$/, ttlMs: 2000 },
  // Today's full path of one aircraft (what adsb.lol's own map loads on click); undocumented.
  adsbloltrace: { base: "https://adsb.lol/data/traces", path: /^\/[0-9a-f]{2}\/trace_full_[0-9a-f]{6}\.json$/, ttlMs: 30000 },
  adsbfi: { base: "https://opendata.adsb.fi", path: /^\/api\/(v3\/lat\/-?[\d.]+\/lon\/-?[\d.]+\/dist\/\d+|v2\/hex\/[0-9a-f]{6})$/, ttlMs: 2000 },
};
// adsb.lol rejects generic User-Agents and asks for contact info.
const USER_AGENT = "rabbithole_explorer/0.1 (+https://github.com/RafailDD/rabbithole_explorer; non-commercial hobby map)";
const airCache = new Map<string, { at: number; status: number; type: string; body: ArrayBuffer }>();

async function airProxy(feedId: string, path: string, env: Env, origin: string): Promise<Response> {
  const cors = { "access-control-allow-origin": origin, "access-control-expose-headers": "x-rhe-relay", vary: "origin", "cache-control": "no-store" };
  const feed = AIR_FEEDS[feedId];
  if (!feed || !feed.path.test(path)) return new Response("unknown feed or path", { status: 404, headers: { ...cors, "x-rhe-relay": "error" } });
  const key = feedId + path;
  const hit = airCache.get(key);
  if (hit && Date.now() - hit.at < feed.ttlMs) {
    return new Response(hit.body, { status: hit.status, headers: { ...cors, "x-rhe-relay": "feed", "content-type": hit.type } });
  }
  try {
    const res = await upstream(feed.base + path, env, {
      headers: { "user-agent": USER_AGENT, accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    const body = await res.arrayBuffer();
    const type = res.headers.get("content-type") ?? "application/json";
    if (airCache.size > 2000) airCache.clear(); // bounded memory
    if (res.ok || res.status === 404) airCache.set(key, { at: Date.now(), status: res.status, type, body });
    return new Response(body, { status: res.status, headers: { ...cors, "x-rhe-relay": "feed", "content-type": type } });
  } catch (err) {
    return new Response(`upstream error: ${err instanceof Error ? err.message : String(err)}`, { status: 502, headers: { ...cors, "x-rhe-relay": "error" } });
  }
}

// ---- Webcams (Windy Webcams API, free plan) ----
//
// The page asks for one map tile at a time; we ask Windy's map/clusters endpoint for exactly
// that tile (it accepts at most one tile's height per zoom level) and keep the answer for
// 10 minutes, so panning back and forth and other viewers cost no extra Windy requests.
// Windy's terms: key kept secret, only our own pages served (origin check above), image and
// player URLs passed on unchanged, no bulk scanning (tiles only for what someone looks at).

const tileCache = new Map<string, { at: number; body: string }>();

function tileBounds(z: number, x: number, y: number): { n: number; s: number; e: number; w: number } {
  const n2 = 2 ** z;
  const lat = (yy: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * yy) / n2))) * 180) / Math.PI;
  return { w: (x / n2) * 360 - 180, e: ((x + 1) / n2) * 360 - 180, n: lat(y), s: lat(y + 1) };
}

interface WindyCam {
  webcamId: number;
  title: string;
  status: string;
  lastUpdatedOn?: string;
  clusterSize?: number;
  location?: { city?: string; region?: string; country?: string; latitude: number; longitude: number };
  images?: { current?: { thumbnail?: string; preview?: string }; sizes?: { preview?: { width: number; height: number } } };
  player?: { day?: string };
  urls?: { detail?: string; provider?: string };
}

async function webcamTile(z: number, x: number, y: number, env: Env, origin: string): Promise<Response> {
  const headers = { "content-type": "application/json", "access-control-allow-origin": origin, vary: "origin", "cache-control": "max-age=300" };
  if (z < 1 || z > 16 || x >= 2 ** z || y >= 2 ** z) return new Response('{"error":"bad tile"}', { status: 400, headers });
  if (!env.WINDY_KEY?.trim()) return new Response('{"error":"relay has no Windy key (wrangler secret put WINDY_KEY)"}', { status: 503, headers });
  const key = `${z}/${x}/${y}`;
  const hit = tileCache.get(key);
  const ttlMs = (Number(env.WEBCAM_CACHE_S) || 600) * 1000;
  if (hit && Date.now() - hit.at < ttlMs) return new Response(hit.body, { headers });
  const b = tileBounds(z, x, y);
  const q = new URLSearchParams({
    northLat: b.n.toFixed(5),
    southLat: b.s.toFixed(5),
    eastLon: b.e.toFixed(5),
    westLon: b.w.toFixed(5),
    zoom: String(z),
    include: "location,images,player,urls",
  });
  const res = await upstream(`https://api.windy.com/webcams/api/v3/map/clusters?${q}`, env, {
    headers: { "x-windy-api-key": env.WINDY_KEY.trim() },
  });
  if (!res.ok) {
    const msg = res.status === 429 ? "Windy rate limit reached: try again in a minute" : `Windy answered HTTP ${res.status}`;
    return new Response(JSON.stringify({ error: msg }), { status: 502, headers });
  }
  const cams = (await res.json()) as WindyCam[];
  // Compact rows: [id, lon, lat, clusterSize, title, place, active, updated, preview, w, h, player, detail, provider]
  const rows = cams
    .filter((c) => c.location)
    .map((c) => {
      const l = c.location!;
      const size = c.images?.sizes?.preview;
      return [
        c.webcamId, l.longitude, l.latitude, c.clusterSize ?? 1, c.title,
        [l.city, l.region, l.country].filter(Boolean).join(", "),
        c.status === "active" ? 1 : 0, c.lastUpdatedOn ?? "",
        c.images?.current?.preview ?? "", size?.width ?? 0, size?.height ?? 0,
        c.player?.day ?? "", c.urls?.detail ?? "", c.urls?.provider ?? "",
      ];
    });
  const body = JSON.stringify({ cams: rows });
  if (tileCache.size > 5000) tileCache.clear(); // bounded memory
  tileCache.set(key, { at: Date.now(), body });
  return new Response(body, { headers });
}

// ---- Wildfires (NASA FIRMS, needs a free MAP_KEY) ----
//
// FIRMS sends no CORS header, so the page cannot call it directly and the key must stay secret:
// the browser asks for one bounding box at a time, we inject the key and cache the CSV for
// 10 minutes (FIRMS NRT updates roughly hourly; their limit is 5000 transactions / 10 min).
// Only the area/csv path with an allowlisted dataset and a bbox is relayed (not an open proxy).

const FIRE_SOURCES = new Set(["VIIRS_NOAA20_NRT", "VIIRS_NOAA21_NRT", "VIIRS_SNPP_NRT", "MODIS_NRT"]);
const fireCache = new Map<string, { at: number; status: number; body: string }>();
const FIRE_CACHE_S = 600;

async function fireArea(source: string, bbox: string, days: number, env: Env, origin: string): Promise<Response> {
  const headers = { "content-type": "text/csv", "access-control-allow-origin": origin, "access-control-expose-headers": "x-rhe-relay", vary: "origin", "cache-control": "no-store" };
  if (!FIRE_SOURCES.has(source)) return new Response("unknown fire source", { status: 404, headers: { ...headers, "x-rhe-relay": "error" } });
  if (!env.FIRMS_KEY?.trim()) {
    return new Response(JSON.stringify({ error: "relay has no FIRMS key (wrangler secret put FIRMS_KEY)" }), { status: 503, headers: { ...headers, "content-type": "application/json", "x-rhe-relay": "error" } });
  }
  const key = `${source}/${bbox}/${days}`;
  const hit = fireCache.get(key);
  if (hit && Date.now() - hit.at < FIRE_CACHE_S * 1000) {
    return new Response(hit.body, { status: hit.status, headers: { ...headers, "x-rhe-relay": "feed" } });
  }
  try {
    const res = await upstream(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${env.FIRMS_KEY.trim()}/${source}/${bbox}/${days}`, env, {
      headers: { "user-agent": USER_AGENT, accept: "text/csv" },
      signal: AbortSignal.timeout(20000),
    });
    const body = await res.text();
    if (fireCache.size > 500) fireCache.clear(); // bounded memory
    if (res.ok || res.status === 404) fireCache.set(key, { at: Date.now(), status: res.status, body });
    return new Response(body, { status: res.status, headers: { ...headers, "x-rhe-relay": "feed" } });
  } catch (err) {
    return new Response(`upstream error: ${err instanceof Error ? err.message : String(err)}`, { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
  }
}

// ---- Ocean buoys (NOAA NDBC) ----
//
// NDBC sends no CORS header, so the page cannot read it directly: we fetch its "marine obs" KML
// (every station's latest reading, ~1.6 MB) and cache it for 30 min. US government work,
// public domain. No key needed.

const BUOY_CACHE_S = 1800;
let buoyCache: { at: number; body: string } | null = null;

async function buoyObs(env: Env, origin: string): Promise<Response> {
  const headers = { "content-type": "application/vnd.google-earth.kml+xml", "access-control-allow-origin": origin, "access-control-expose-headers": "x-rhe-relay", vary: "origin", "cache-control": "no-store" };
  if (buoyCache && Date.now() - buoyCache.at < BUOY_CACHE_S * 1000) {
    return new Response(buoyCache.body, { headers: { ...headers, "x-rhe-relay": "feed" } });
  }
  try {
    const res = await upstream("https://www.ndbc.noaa.gov/kml/marineobs_as_kml.php", env, {
      headers: { "user-agent": USER_AGENT, accept: "*/*" },
      signal: AbortSignal.timeout(30000),
    });
    const body = await res.text();
    if (res.ok) buoyCache = { at: Date.now(), body };
    return new Response(body, { status: res.status, headers: { ...headers, "x-rhe-relay": "feed" } });
  } catch (err) {
    return new Response(`upstream error: ${err instanceof Error ? err.message : String(err)}`, { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
  }
}
// ---- Air quality (OpenAQ, needs a free API key) ----
//
// OpenAQ sends no CORS header and requires an X-API-Key, so the page cannot call it directly:
// the browser asks for one bounding box, we inject the key, simplify to GeoJSON and cache 30 min.
// Locations in the bbox (limit 50), then the latest values per location (limit 20, parallel).

const OPENAQ = "https://api.openaq.org/v3";
const AIR_PARAMS = ["pm25", "pm10", "o3", "no2", "so2", "co"]; // OpenAQ parameter names
const AIR_CACHE_S = 1800;
const airqCache = new Map<string, { at: number; body: string }>();

async function airObs(bbox: string, env: Env, origin: string): Promise<Response> {
  const headers = { "content-type": "application/json", "access-control-allow-origin": origin, "access-control-expose-headers": "x-rhe-relay", vary: "origin", "cache-control": "no-store" };
  if (!env.OPENAQ_KEY?.trim()) {
    return new Response(JSON.stringify({ error: "relay has no OpenAQ key (wrangler secret put OPENAQ_KEY)" }), { status: 503, headers: { ...headers, "x-rhe-relay": "error" } });
  }
  const key = bbox;
  const hit = airqCache.get(key);
  if (hit && Date.now() - hit.at < AIR_CACHE_S * 1000) {
    return new Response(hit.body, { headers: { ...headers, "x-rhe-relay": "feed" } });
  }
  const api = { "x-api-key": env.OPENAQ_KEY.trim(), accept: "application/json", "user-agent": USER_AGENT };
  try {
    const locRes = await upstream(`${OPENAQ}/locations?bbox=${bbox}&limit=50`, env, { headers: api, signal: AbortSignal.timeout(20000) });
    if (!locRes.ok) return new Response(JSON.stringify({ error: `OpenAQ locations HTTP ${locRes.status}` }), { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
    const locs = (await locRes.json()) as { results?: { id: number; name?: string; locality?: string; country?: { code?: string }; coordinates?: { latitude: number; longitude: number } }[] };
    const picked = (locs.results ?? []).filter((l) => l.coordinates && Number.isFinite(l.coordinates.latitude)).slice(0, 20);
    const latest = await Promise.all(picked.map(async (l) => {
      try {
        const r = await upstream(`${OPENAQ}/locations/${l.id}/latest?limit=100`, env, { headers: api, signal: AbortSignal.timeout(15000) });
        if (!r.ok) return null;
        const j = (await r.json()) as { results?: { parameter?: { name?: string }; value?: number; date?: { utc?: string }; units?: string }[] };
        const vals: Record<string, { v: number; t: string; u: string }> = {};
        for (const m of j.results ?? []) {
          const p = m.parameter?.name;
          if (p && AIR_PARAMS.includes(p) && typeof m.value === "number") vals[p] = { v: m.value, t: m.date?.utc ?? "", u: m.units ?? "" };
        }
        return { l, vals };
      } catch { return null; }
    }));
    const features = latest.filter((x): x is { l: NonNullable<typeof x>["l"]; vals: Record<string, { v: number; t: string; u: string }> } => x !== null)
      .map(({ l, vals }) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [l.coordinates!.longitude, l.coordinates!.latitude] },
        properties: { name: l.name ?? "", locality: l.locality ?? "", country: l.country?.code ?? "", ...vals },
      }));
    const body = JSON.stringify({ type: "FeatureCollection", features });
    if (airqCache.size > 200) airqCache.clear(); // bounded memory
    airqCache.set(key, { at: Date.now(), body });
    return new Response(body, { headers: { ...headers, "x-rhe-relay": "feed" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: `upstream error: ${err instanceof Error ? err.message : String(err)}` }), { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
  }
}

// ---- Radiation (Safecast) ----
//
// api.safecast.org sends `access-control-allow-origin: safecast.org` only, so browsers on our
// origin may not read it: relay it. No key needed (public API). The view bbox becomes a
// center+radius query on /measurements.json; per device we keep only the newest measurement.

const SAFECAST = "https://api.safecast.org";
const SAFECAST_CACHE_S = 1800;
const safecastCache = new Map<string, { at: number; body: string }>();

async function safecastObs(bbox: string, env: Env, origin: string): Promise<Response> {
  const headers = { "content-type": "application/json", "access-control-allow-origin": origin, "access-control-expose-headers": "x-rhe-relay", vary: "origin", "cache-control": "no-store" };
  const hit = safecastCache.get(bbox);
  if (hit && Date.now() - hit.at < SAFECAST_CACHE_S * 1000) {
    return new Response(hit.body, { headers: { ...headers, "x-rhe-relay": "feed" } });
  }
  try {
    const [w, s, e, n] = bbox.split(",").map(Number);
    const lat = (s + n) / 2, lon = (w + e) / 2;
    const dLatKm = (n - s) * 111.2, dLonKm = (e - w) * 111.2 * Math.cos((lat * Math.PI) / 180);
    const radiusKm = Math.max(10, Math.hypot(dLatKm, dLonKm) / 2 * 1.2);
    const api = { accept: "application/json", "user-agent": USER_AGENT };
    const res = await upstream(`${SAFECAST}/measurements.json?ll=${lat.toFixed(4)},${lon.toFixed(4)}&distance=${radiusKm.toFixed(0)}&limit=300`, env, { headers: api, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return new Response(JSON.stringify({ error: `Safecast HTTP ${res.status}` }), { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
    const rows = (await res.json()) as { id: number; value?: number; unit?: string; captured_at?: string; latitude?: number; longitude?: number; device_id?: number }[];
    const latest = new Map<number, typeof rows[number]>();
    for (const m of rows) {
      if (!m.device_id || !Number.isFinite(m.latitude) || !Number.isFinite(m.longitude) || typeof m.value !== "number") continue;
      const prev = latest.get(m.device_id);
      if (!prev || String(m.captured_at ?? "") > String(prev.captured_at ?? "")) latest.set(m.device_id, m);
    }
    const features = [...latest.values()].slice(0, 100).map((m) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [m.longitude!, m.latitude!] },
      properties: { device: m.device_id, cpm: m.value, unit: m.unit ?? "cpm", captured_at: m.captured_at ?? "" },
    }));
    const body = JSON.stringify({ type: "FeatureCollection", features });
    if (safecastCache.size > 200) safecastCache.clear(); // bounded memory
    safecastCache.set(bbox, { at: Date.now(), body });
    return new Response(body, { headers: { ...headers, "x-rhe-relay": "feed" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: `upstream error: ${err instanceof Error ? err.message : String(err)}` }), { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
  }
}

/** [west, south, east, north] in degrees. */
type Box = [number, number, number, number];

interface Ship {
  mmsi: number;
  lon: number;
  lat: number;
  cog: number | null;
  sog: number | null;
  heading: number | null;
  type: number | null;
  name: string;
  dest: string;
  status: number | null;
  len: number | null;
  t: number; // last position time (ms)
  u: number; // last change of any kind (position or static data): what gets sent
}

interface Viewer {
  box: Box | null;
  /** Time of the last flush to this viewer; ships updated after it are sent next time. */
  sentAt: number;
  needsFull: boolean;
}

const inBox = (s: Ship, b: Box) => s.lon >= b[0] && s.lon <= b[2] && s.lat >= b[1] && s.lat <= b[3];
const clean = (s: unknown) => String(s ?? "").replace(/@+$/, "").trim();
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export class ShipsRelay {
  private viewers = new Map<WebSocket, Viewer>();
  private ships = new Map<number, Ship>();
  private upstream: WebSocket | null = null;
  private upstreamBoxes = "";
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastError = "";
  private connecting = false;
  private stats = { connects: 0, lastConnect: "", raw: 0, unreadable: 0, unreadableSample: "", messages: 0, lastMessageAt: 0, lastClose: "", upstreamErrors: 0 };

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(req: Request): Promise<Response> {
    const path = new URL(req.url).pathname;
    if (path === "/status") return this.statusPage();
    if (path === "/visit") return this.recordVisit(req);
    if (path === "/visitors") return this.visitors();
    if (this.viewers.size >= MAX_VIEWERS) return new Response("busy", { status: 503 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    this.viewers.set(server, { box: null, sentAt: 0, needsFull: true });
    server.addEventListener("message", (e) => this.onViewerMessage(server, e.data));
    const bye = () => this.dropViewer(server);
    server.addEventListener("close", bye);
    server.addEventListener("error", bye);
    if (!this.timer) this.timer = setInterval(() => this.flush(), FLUSH_MS);
    // Tell the page this relay's limits (a self-hosted relay may allow bigger views).
    this.send(server, { t: "hello", maxSpan: Number(this.env.SHIPS_MAX_SPAN_DEG) || DEFAULT_MAX_SPAN_DEG });
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Count one page load for the visitor's country (CF-IPCountry). Nothing else is stored. */
  private recordVisit(req: Request): Response {
    const cc = (req.cf?.ipCountry as string) || "??";
    this.state.storage.sql.exec("CREATE TABLE IF NOT EXISTS visits (country TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)");
    this.state.storage.sql.exec("INSERT INTO visits (country, n) VALUES (?, 1) ON CONFLICT(country) DO UPDATE SET n = n + 1", cc);
    return new Response(null, { status: 204 });
  }

  /** Per-country page-load counts, biggest first. Loads, not unique visitors. */
  private visitors(): Response {
    this.state.storage.sql.exec("CREATE TABLE IF NOT EXISTS visits (country TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0)");
    const rows = this.state.storage.sql.exec("SELECT country, n FROM visits ORDER BY n DESC LIMIT 25").toArray() as { country: string; n: number }[];
    const total = this.state.storage.sql.exec("SELECT COALESCE(SUM(n), 0) AS s FROM visits").one().s as number;
    return new Response(JSON.stringify({ total, countries: rows.map((r) => [r.country, r.n]) }), {
      headers: { "content-type": "application/json" },
    });
  }

  private statusPage(): Response {
    const now = Date.now();
    const st = this.stats;
    const body = {
      viewers: this.viewers.size,
      viewersWithBox: [...this.viewers.values()].filter((v) => v.box).length,
      upstream: this.upstream ? "open" : this.connecting ? "connecting" : "closed",
      key: this.env.AISSTREAM_KEY ? `set (${this.env.AISSTREAM_KEY.trim().length} characters)` : "MISSING",
      firmsKey: this.env.FIRMS_KEY?.trim() ? `set (${this.env.FIRMS_KEY.trim().length} characters)` : "MISSING (wildfires off)",
      openaqKey: this.env.OPENAQ_KEY?.trim() ? `set (${this.env.OPENAQ_KEY.trim().length} characters)` : "MISSING (air quality off)",
      connects: st.connects,
      lastConnect: st.lastConnect,
      framesReceived: st.raw,
      framesUnreadable: st.unreadable,
      unreadableSample: st.unreadableSample,
      messagesReceived: st.messages,
      lastMessageSecondsAgo: st.lastMessageAt ? Math.round((now - st.lastMessageAt) / 1000) : null,
      lastClose: st.lastClose,
      lastError: this.lastError,
      shipsInMemory: this.ships.size,
      shipsWithPosition: [...this.ships.values()].filter((s) => s.t).length,
    };
    return new Response(JSON.stringify(body, null, 2), { headers: { "content-type": "application/json" } });
  }

  private send(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      this.dropViewer(ws);
    }
  }

  private onViewerMessage(ws: WebSocket, data: unknown): void {
    let msg: { box?: unknown };
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    const b = msg.box;
    if (!Array.isArray(b) || b.length !== 4 || !b.every((x) => typeof x === "number" && Number.isFinite(x))) return;
    const box = b as Box;
    const v = this.viewers.get(ws);
    if (!v) return;
    const maxSpan = Number(this.env.SHIPS_MAX_SPAN_DEG) || DEFAULT_MAX_SPAN_DEG;
    if (box[2] - box[0] > maxSpan || box[3] - box[1] > maxSpan) {
      v.box = null;
      this.send(ws, { t: "status", msg: "zoom in to see ships" });
    } else {
      v.box = box;
      v.needsFull = true;
    }
    this.syncUpstream();
  }

  private dropViewer(ws: WebSocket): void {
    if (!this.viewers.delete(ws)) return;
    try {
      ws.close(1000, "bye");
    } catch {
      // already closed
    }
    this.syncUpstream();
  }

  /** One upstream connection subscribed to every viewer's box; none when nobody watches. */
  private syncUpstream(): void {
    const boxes = [...this.viewers.values()].filter((v) => v.box).map((v) => v.box!);
    if (boxes.length === 0) {
      this.upstream?.close(1000, "no viewers");
      this.upstream = null;
      this.upstreamBoxes = "";
      if (this.viewers.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
      return;
    }
    // AISStream wants [[lat, lon], [lat, lon]] corners.
    const subscription = boxes.slice(0, 10).map((b) => [[b[1], b[0]], [b[3], b[2]]]);
    const key = JSON.stringify(subscription);
    if (key === this.upstreamBoxes && (this.upstream || this.connecting)) return;
    this.upstreamBoxes = key;
    if (this.upstream) this.subscribe(this.upstream, subscription); // same connection, new area
    else if (!this.connecting) void this.connect(subscription); // connect() subscribes to the latest boxes
  }

  private subscribe(ws: WebSocket, boxes: number[][][]): void {
    ws.send(
      JSON.stringify({
        APIKey: this.env.AISSTREAM_KEY.trim(),
        BoundingBoxes: boxes,
        FilterMessageTypes: ["PositionReport", "StandardClassBPositionReport", "ExtendedClassBPositionReport", "ShipStaticData", "StaticDataReport"],
      }),
    );
  }

  private fail(msg: string): void {
    this.lastError = msg;
    this.broadcastStatus(msg);
  }

  private async connect(boxes: number[][][]): Promise<void> {
    if (!this.env.AISSTREAM_KEY?.trim()) {
      this.fail("relay has no AISStream key (wrangler secret put AISSTREAM_KEY)");
      this.upstreamBoxes = "";
      return;
    }
    this.connecting = true;
    this.stats.connects++;
    let ws: WebSocket;
    try {
      const res = await fetch(this.env.AISSTREAM_URL ?? UPSTREAM, { headers: { upgrade: "websocket" } });
      this.stats.lastConnect = `HTTP ${res.status} at ${new Date().toISOString()}`;
      if (!res.webSocket) throw new Error(`HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
      ws = res.webSocket;
      ws.accept();
    } catch (err) {
      this.connecting = false;
      this.upstreamBoxes = "";
      this.fail(`AISStream unreachable from the relay: ${err instanceof Error ? err.message : String(err)}; retrying in 30 s`);
      setTimeout(() => this.syncUpstream(), 30000);
      return;
    }
    this.connecting = false;
    // Never keep two: AISStream allows one connection per key and cuts the newer one.
    if (this.upstream && this.upstream !== ws) this.upstream.close(1000, "replaced");
    this.upstream = ws;
    const openedAt = Date.now();
    let received = 0;
    ws.addEventListener("message", (e) => {
      received++;
      // AISStream sends binary frames; on Cloudflare they arrive as a Blob (Node gives text).
      const d: unknown = e.data;
      if (d instanceof Blob) void d.text().then((t) => this.onUpstream(t));
      else this.onUpstream(d);
    });
    ws.addEventListener("close", (e) => {
      this.stats.lastClose = `${e.code} ${e.reason || ""} at ${new Date().toISOString()}`.trim();
      if (this.upstream !== ws) return;
      this.upstream = null;
      this.upstreamBoxes = "";
      if (this.viewers.size === 0) return;
      // Cut within seconds with nothing received: the key is in use by another connection
      // (AISStream allows one per key). Wait longer so we don't fight over it.
      const busy = received <= 1 && Date.now() - openedAt < 15000 && e.code !== 1000;
      const wait = busy ? 60000 : 5000;
      // Any close while people watch is worth showing (a refused key closes with a normal code).
      this.fail(
        busy
          ? "AISStream refused the connection: this key is already in use elsewhere (one connection per key: another relay, a local wrangler dev, or a test script); retrying in 60 s"
          : `AISStream closed the connection (${e.code}${e.reason ? " " + e.reason : ""}); retrying in 5 s`,
      );
      setTimeout(() => this.syncUpstream(), wait);
    });
    // Boxes may have changed while connecting: subscribe to the latest ones.
    // AISStream closes the connection unless the subscription arrives within 3 s.
    const latest = [...this.viewers.values()].filter((v) => v.box).map((v) => [[v.box![1], v.box![0]], [v.box![3], v.box![2]]]).slice(0, 10);
    if (latest.length) {
      this.upstreamBoxes = JSON.stringify(latest);
      this.subscribe(ws, latest);
    } else this.subscribe(ws, boxes);
  }

  private broadcastStatus(msg: string): void {
    for (const ws of this.viewers.keys()) this.send(ws, { t: "status", msg });
  }

  private onUpstream(data: unknown): void {
    let m: { MessageType?: string; MetaData?: Record<string, unknown>; Message?: Record<string, Record<string, unknown>>; error?: string };
    this.stats.raw++;
    let text = "";
    try {
      text = typeof data === "string" ? data : new TextDecoder().decode(data as ArrayBuffer);
      m = JSON.parse(text);
    } catch {
      this.stats.unreadable++;
      if (!this.stats.unreadableSample) {
        const kind = typeof data === "string" ? "text" : Object.prototype.toString.call(data);
        this.stats.unreadableSample = `${kind}: ${text.slice(0, 80)}`;
      }
      return;
    }
    this.stats.messages++;
    this.stats.lastMessageAt = Date.now();
    if (m.error) {
      this.stats.upstreamErrors++;
      this.fail(`AISStream: ${m.error}`);
      return;
    }
    if (m.MetaData) this.lastError = ""; // data flows again
    const meta = m.MetaData ?? {};
    const mmsi = num(meta.MMSI);
    const body = m.Message?.[m.MessageType ?? ""] ?? {};
    if (!mmsi) return;
    const now = Date.now();
    let s = this.ships.get(mmsi);
    if (!s) {
      s = { mmsi, lon: NaN, lat: NaN, cog: null, sog: null, heading: null, type: null, name: "", dest: "", status: null, len: null, t: 0, u: 0 };
      this.ships.set(mmsi, s);
    }
    if (clean(meta.ShipName) && clean(meta.ShipName) !== s.name) {
      s.name = clean(meta.ShipName);
      s.u = now;
    }
    switch (m.MessageType) {
      case "PositionReport":
      case "StandardClassBPositionReport":
      case "ExtendedClassBPositionReport": {
        const lat = num(body.Latitude) ?? num(meta.latitude);
        const lon = num(body.Longitude) ?? num(meta.longitude);
        if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
        s.lat = lat;
        s.lon = lon;
        s.cog = num(body.Cog) !== null && (body.Cog as number) < 360 ? (body.Cog as number) : null;
        s.sog = num(body.Sog) !== null && (body.Sog as number) < 102.3 ? (body.Sog as number) : null;
        s.heading = num(body.TrueHeading) !== null && (body.TrueHeading as number) < 360 ? (body.TrueHeading as number) : null;
        if (num(body.NavigationalStatus) !== null) s.status = body.NavigationalStatus as number;
        if (m.MessageType === "ExtendedClassBPositionReport") {
          if (clean(body.Name)) s.name = clean(body.Name);
          if (num(body.Type)) s.type = body.Type as number;
        }
        s.t = now;
        s.u = now;
        break;
      }
      case "ShipStaticData": {
        if (clean(body.Name)) s.name = clean(body.Name);
        if (num(body.Type)) s.type = body.Type as number;
        s.dest = clean(body.Destination);
        const d = body.Dimension as Record<string, number> | undefined;
        if (d && d.A + d.B > 0) s.len = d.A + d.B;
        s.u = now; // static data changed: send it even if the position didn't
        break;
      }
      case "StaticDataReport": {
        const a = body.ReportA as Record<string, unknown> | undefined;
        const b = body.ReportB as Record<string, unknown> | undefined;
        if (a?.Valid && clean(a.Name)) s.name = clean(a.Name);
        if (b?.Valid && num(b.ShipType)) s.type = b.ShipType as number;
        const d = b?.Dimension as Record<string, number> | undefined;
        if (b?.Valid && d && d.A + d.B > 0) s.len = d.A + d.B;
        s.u = now;
        break;
      }
    }
  }

  /** Every 2 s: each viewer gets the ships in its box (all of them after a box change). */
  private flush(): void {
    const now = Date.now();
    for (const [mmsi, s] of this.ships) if (now - s.t > STALE_MS && s.t > 0) this.ships.delete(mmsi);
    for (const [ws, v] of this.viewers) {
      if (!v.box) continue;
      const out: unknown[] = [];
      for (const s of this.ships.values()) {
        if (!s.t || !inBox(s, v.box)) continue;
        if (!v.needsFull && s.u <= v.sentAt) continue;
        out.push([s.mmsi, s.lon, s.lat, s.cog, s.sog, s.heading, s.type, s.name, s.dest, s.status, s.len, Math.round((now - s.t) / 1000)]);
      }
      if (out.length || v.needsFull) this.send(ws, { t: "ships", full: v.needsFull, ships: out, upstream: this.lastError || (this.upstream ? "on" : "connecting") });
      v.needsFull = false;
      v.sentAt = now;
    }
  }
}

// ---- Geocaching (OpenCaching OKAPI) ----
//
// opencaching.de's OKAPI sends `access-control-allow-origin: *`, but its search methods require
// Level 1 auth (a consumer key), which must not ship in the page: relay with the key as a secret.
// `/geocache/near/<lat>,<lon>,<radiusKm>` -> up to 50 caches around the point.

const OC_DE = "https://www.opencaching.de/okapi/services/caches/search/all";
const GEO_CACHE_S = 1800;
const geoCache = new Map<string, { at: number; body: string }>();

async function geocacheNear(lat: number, lon: number, radiusKm: number, env: Env, origin: string): Promise<Response> {
  const headers = { "content-type": "application/json", "access-control-allow-origin": origin, "access-control-expose-headers": "x-rhe-relay", vary: "origin", "cache-control": "no-store" };
  if (!env.GEOCACHING_KEY?.trim()) {
    return new Response(JSON.stringify({ error: "relay has no OpenCaching consumer key (wrangler secret put GEOCACHING_KEY)" }), { status: 503, headers: { ...headers, "x-rhe-relay": "error" } });
  }
  const key = `${lat.toFixed(3)},${lon.toFixed(3)},${radiusKm}`;
  const hit = geoCache.get(key);
  if (hit && Date.now() - hit.at < GEO_CACHE_S * 1000) {
    return new Response(hit.body, { headers: { ...headers, "x-rhe-relay": "feed" } });
  }
  try {
    const q = `lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&radius=${radiusKm}&limit=50&consumer_key=${encodeURIComponent(env.GEOCACHING_KEY.trim())}`;
    const res = await upstream(`${OC_DE}?${q}`, env, { headers: { accept: "application/json", "user-agent": USER_AGENT }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) return new Response(JSON.stringify({ error: `OpenCaching HTTP ${res.status}` }), { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
    const j = (await res.json()) as { results?: { cache_id?: string; name?: string; lon?: number; lat?: number; type?: string; status?: string; difficulty?: number; terrain?: number; size?: string; owner?: { name?: string }; founds?: number }[] };
    const features = (j.results ?? [])
      .filter((c) => c.cache_id && Number.isFinite(c.lon) && Number.isFinite(c.lat) && c.status === "Available")
      .map((c) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [c.lon!, c.lat!] },
        properties: { id: c.cache_id, name: c.name ?? "", type: c.type ?? "", difficulty: c.difficulty ?? null, terrain: c.terrain ?? null, size: c.size ?? "", owner: c.owner?.name ?? "", founds: c.founds ?? 0 },
      }));
    const body = JSON.stringify({ type: "FeatureCollection", features });
    if (geoCache.size > 200) geoCache.clear(); // bounded memory
    geoCache.set(key, { at: Date.now(), body });
    return new Response(body, { headers: { ...headers, "x-rhe-relay": "feed" } });
  } catch (err) {
    return new Response(JSON.stringify({ error: `upstream error: ${err instanceof Error ? err.message : String(err)}` }), { status: 502, headers: { ...headers, "x-rhe-relay": "error" } });
  }
}

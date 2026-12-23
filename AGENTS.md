# AGENTS.md — rabbithole_explorer

Read this first in every session, whichever coding agent you are (this file was `CLAUDE.md` until
11 Dec 2026; the project is now also worked on with other agents). Technical briefing for the project; it holds **no personal
details about the owner**. Those live in a separate **private notes repo** (`OWNER.md`: who the
owner is, how to work with him, his setup, background research). If that repo is attached to
the session (e.g. cloned next to this one), read its `OWNER.md` first; if not, ask the owner to
attach it or work from this file alone. Priority: **the owner's messages win, then `OWNER.md`,
then this file.**

## Working rules

- The coding agent writes and tests all code; the owner tests in batches and reports problems at once.
  So test every step thoroughly in the sandbox (fixtures + live, smoke test extended per
  feature) before the PR, then give a short "what's new / how to try it" note.
- Before any command or script for the owner: list what it assumes is installed (tools,
  versions, accounts, keys) and anything long-running; after each step say what he should see
  and the likely cause if not.
- One branch per step, one PR per step into `main` (only when the owner asks), labelled
  `milestone: v0.<step> <name>`. One clear commit per step; update the step table below.
  Branch names: `step-<n>-<short-name>` (older branches are `claude/…`). `main` is what the
  live site is built from: never push to it directly.
- Ask before big or hard-to-undo decisions. Be honest when something doesn't work.
- Runs on the owner's free credits: **be economical** (small steps, no unnecessary
  exploration, dependencies or huge file reads). Stop when a step is done.
- **Public repo: never commit personal details** (names, location, home or work details,
  hardware owned, emails, keys, decoder recordings, quotes attributed to the owner). Personal
  context goes in the private notes repo, never here. Never put a model or agent product name in commits, code or docs.
- Fixtures and examples use the Rotterdam area only.
- Original source code is MIT (`LICENSE`, RafailDD, 2026); **MIT does not cover third-party data**.
  Borrowed code under `vendor/<project>/` with a header naming source file + commit, listed in
  `THIRD_PARTY_NOTICES.md`. Data keeps its provider's licence.

## Product

A lightweight, free **2D** map aggregating public live "what's around me" data (aircraft,
ships, satellites, earthquakes, LoRa gateways…). Every data type is an **independent,
toggleable layer**. Signature feature: a **personal RTL-SDR overlay** — a local decoder's
`aircraft.json` drawn over the public feeds, matched by ICAO hex (MMSI later): "heard by both",
"only my antenna", "only public", with counts. Overlay data stays local, never uploaded.

Positioning vs God's Eye View (3D Cesium, maxes out integrated GPUs; has a local RTL-SDR layer since
Sep 2026 but no heard/missed diff) and GodsView AI (closed, hosted): **open source, no
tracking, smooth on integrated graphics, own-antenna vs public comparison.** The comparison
stays **draft** until tested with real hardware.

## Decisions

| Topic | Decision |
| --- | --- |
| Fork vs fresh | Fresh. May copy GEV's Cesium-free pieces (MIT): aircraft.json adapter (`src/layers/localAdsb/feeds.js`, `src/sources/adsbRecords.js`), later the WebUSB decoder (`src/sdr/`). Into `vendor/gev/` with header + `THIRD_PARTY_NOTICES.md`. `@jtarrio/webrtlsdr` / `@jtarrio/signals` are Apache-2.0: include licence text. Don't copy GEV datasets. Never copy GPL/AGPL code (tar1090, readsb, AIS-catcher, ShadowBroker); reading for ideas is OK. |
| Stack | TypeScript + Vite, no UI framework (plain DOM). Static build (`base: './'`). |
| Map | MapLibre GL JS. One GeoJSON source + symbol layer per data layer, rotated icons, **never DOM markers**. |
| Basemaps (14 Oct) | "Map:" selector: **Colour (Liberty, default since 14 Oct)**, Light (Positron), Dark, Black & white (Positron recoloured in code), Satellite (EOX Sentinel-2 cloudless 2023, 10 m, CC BY-NC-SA, no key), Satellite HD (MapTiler `satellite-v2`, **needs a free MapTiler key**, pasted in the panel, localStorage `rhe.maptiler.key` or `VITE_MAPTILER_KEY`; never committed), Satellite yesterday (NASA GIBS, 250 m, maxzoom 9; picks the first complete daily mosaic among NOAA-20 / Suomi-NPP / NOAA-21 / MODIS Terra by checking the 4 zoom-1 tiles' sizes, since single satellites sometimes have big holes). EOX uses its own tiles up to z17 (avoids client over-zoom seams). Picker shows a "~X m per pixel, zooming only blurs" note past each imagery's useful zoom. Imagery gets OFM place names / road names / borders, each toggled separately (`rhe.basemap.overlays`). **Not Esri World Imagery** (terms). `?map=<id>` + localStorage `rhe.basemap`. Switching keeps data layers via `setStyle(transformStyle)`; planes yellow on dark/imagery. |
| Layer system | Registry; each layer: enable/disable, own poll timer, `AbortController`. **Disabled layer = zero network requests.** State in URL (`?layers=a,b`) + localStorage (always try/catch). |
| Performance | Integrated graphics: no `backdrop-filter`/blur, no heavy shadows/animations, pause all timers when tab hidden, satellites in a Web Worker. |
| Aircraft | **No CORS on any aircraft feed** (probe). Relayed by the Worker (`/air/<feed>/<path>`, allowlisted paths only, descriptive User-Agent, identical requests within 2 s share one upstream fetch, `x-rhe-relay` header exposed so the page can tell relay errors from feed errors). The Vite dev proxy is gone (8a). **From Cloudflare Workers the feeds refuse us** (16 Oct, tested on the deployed relay): adsb.fi answers 403 "Attention Required! | Cloudflare" (bot protection), adsb.lol 429 after one request (per-IP limits; Workers share outgoing IPs), trace files still OK. adsb.lol has no API keys yet ("planned, for feeders"). So: hosted aircraft show a readable "blocked / rate-limiting this relay … npm run selfhost, then Relay → This computer" message (5 min pause after a 403, 30 s after a 429); self-hosted relays (home IP) work. Options later: adsb.lol permission/key, or a relay with its own IP (free-tier VM). adsb.lol `/v2/lat/{lat}/lon/{lon}/dist/{nm}` (≤250 nm) from view centre, radius = min(250 nm, half view diagonal), poll 5 s (radius ≤ 100 nm) / 10 s, icons dead-reckoned at 1 Hz between polls (no extra requests). **Path only for the clicked aircraft** (14 Oct), from adsb.lol's trace file `adsb.lol/data/traces/<last 2 hex>/trace_full_<hex>.json` (undocumented, no CORS → relay; ODbL; sometimes slow → card says "not available"), cut to the current flight (last take-off, leg marker or >20 min gap), plus our own polled positions; gone on deselect. Card shows departure time when the take-off is in the trace. **The selected aircraft is followed outside the queried area and when zoomed out** (14 Oct): one extra `/v2/hex/<hex>` (adsb.fi `/api/v2/hex/<hex>`) request per poll, only while it's outside the area. HTTP 429 → that source pauses 30 s (per source). Not used: schedule times / airline ETA (only in commercial databases like FR24/FlightAware, whose terms forbid scraping). Route on click from VRS standing data (CC0, CORS, `vrs-standing-data.adsb.lol/routes/XX/CALLSIGN.json`), checked against position; rough ETA = straight line ÷ ground speed, labelled as such. adsb.lol `/api/0/routeset` returns empty 201 (dead). "zoom in" below ~zoom 5. Fallback selectable: adsb.fi `/v3/lat/…/lon/…/dist/…`. airplanes.live **removed** (refuses apps that haven't contacted them; re-add later with permission). **Not OpenSky** (OAuth secret). |
| Earthquakes | USGS, browser-direct (whole world, no relay). Two selects (14 Oct, "like IRIS Seismic Monitor"): min magnitude (all/1/2.5/4/4.5/5/6/7) × period (hour/day/week/month/year/5 y/20 y); default M2.5+ week. Summary GeoJSON feeds when the combo exists (all/1.0/2.5/4.5 × hour–month), else FDSN `query?format=text` (GeoJSON is ~20× bigger) with `orderby=magnitude&limit=20000` + `count` → "the 20,000 biggest of N". Start time rounded (hour / day for ≥ 1 year) so USGS caches: uncached 5-year M4+ ≈ 30 s, cached ≈ 0.6 s. Poll 5 min (30 min for ≥ 1 year). Circles: radius by magnitude and zoom (dots at world zoom), colour by age (purple < 1 h, pink < 1 day, red < 1 week, orange < 1 month, amber < 1 year, yellow older), newest on top. Click → shared details panel (place, time, magnitude, depth, felt, PAGER, tsunami flag, status, USGS link restricted to usgs.gov). **Feed select added in step 12** (`rhe.quakes.feed`): "USGS (worldwide)" or "EMSC (Europe detail)" — EMSC-CSEM FDSN `seismicportal.eu/fdsnws/event/1/query?format=json` with a Europe bbox (35–71 N, 25 W–45 E), same mag × period selects, GeoJSON parsed via `unid`/`flynn_region`, event links restricted to emsc-csem.org, CORS `*` verified. |
| Ships | AISStream via free Cloudflare Worker + Durable Object `worker/` (AISStream forbids browser connections; key is a Cloudflare secret `AISSTREAM_KEY`, locally `worker/.dev.vars`, **never committed**). Browser WebSocket `<relay>/ships` sends its view box `{box:[w,s,e,n]}`, padded to ≥ 1° × 1° and snapped outwards to a zoom-dependent grid in both browser and Durable Object (step 39; AISStream has no snapshot, so a wider area keeps ships known while panning); one upstream AISStream connection shared by all viewers (≤ 10 boxes, closed when nobody watches); boxes wider than 20° → "zoom in". Relay sends changed ships every 2 s (compact arrays), drops ships silent for 30 min; origin allowlist `ALLOWED_ORIGINS`. Connect only while the layer is on. Relay URL in the panel (localStorage `rhe.relay.url`, default `VITE_RELAY_URL` or `http://localhost:8787`). Icons coloured by AIS type category (hull when moving, dot when stopped); static data (type, name, destination) arrives only every ~6 min and many small craft never send a type. No MMSI search (ethics row). Later: own AIS-catcher (`http://<host>:8100/api/ships.json`, has CORS). |
| Webcams (15 Oct: "Windy + hand-picked live streams") | **Windy Webcams API v3, free plan**, key `WINDY_KEY` in the relay (Cloudflare secret / `worker/.dev.vars`, never committed). Relay `/webcams/tile/z/x/y` → Windy `map/clusters` for exactly that tile (Windy accepts at most 360/2^z degrees of latitude per zoom z), compact rows, cached 10 min in the Worker's memory + browser `max-age=300`; origin allowlist. Rate limit 300 requests/min per key. Page asks tiles at z = floor(map zoom), max 20 tiles ("zoom in" beyond), poll 10 min + 0.6 s after moves. Circles: single cam blue (grey offline), clusters lighter with count; click cluster → zoom +2; click cam → card with the latest picture (URL exactly as Windy gives it, never wider than its own size), place, age, "Timelapse (last 24 h)" (Windy's player iframe, loaded on click), windy.com page + camera's own site. **Windy terms** (read 15 Oct): visible credit "Webcams provided by windy.com – add new webcam" linking windy.com and windy.com/webcams/add (`creditNodes()`), no key exposure, no bulk scanning, no redistribution (fixtures are made up), don't block the free plan's ads, **no publishing of graphics showing webcam images (README screenshots at step 8 must not show webcam pictures)**. Live video: `public/data/live-streams.json`, 24 hand-picked YouTube live webcams (ports, airports, volcanoes, nature, skylines; no security/CCTV cameras, no walking tours or re-streams of others' content, no daily-changing video IDs); positions approximate; `embed: false` for 4 French channels that disallow embedding (card links to YouTube). Nothing loads from YouTube until a click; player from youtube-nocookie.com, muted autoplay. `npm run streams` (`tools/check-streams.mjs`, `--write` stores the date) checks each is live and embeddable: watch page, or (datacenter IPs get "not a bot") oEmbed + the `hqdefault_live.jpg` thumbnail. Refresh the list by hand when streams die. |
| Hosted vs self-hosted (8a) | One codebase, two ways to run: **hosted** (published site built with `VITE_RELAY_URL` = the owner's relay; visitors set up nothing) and **self-hosted** (`npm run setup` writes your own keys to `worker/.dev.vars`; `npm run selfhost` starts the relay on :8787 via `wrangler dev` and Vite on :5173; no Cloudflare account). A third: own Cloudflare copy (`wrangler deploy`). "Relay:" picker in the panel (Hosted only offered when the build has one / This computer / Custom), health check line under it, layers reconnect on change (`onRelayChange`). Relay limits are vars (`SHIPS_MAX_SPAN_DEG`, `WEBCAM_CACHE_S`, overridable in `.dev.vars`); the ships relay sends `{t:"hello", maxSpan}`. Providers still limit per key/IP (AISStream 1 connection/key ≤ 10 boxes, Windy 300/min). |
| Satellites | CelesTrak OMM JSON **fetched browser-direct (CORS OK)**, cached in localStorage for 2 h per group (policy: 1 download / 2 h per data set; stale copy kept on errors). Groups: Space stations, GPS, Weather (default on), Brightest (`visual`, off). satellite.js 7.1.0 SGP4 in a Web Worker, positions at 1 Hz; worker exists only while the layer is on. Click → details (altitude, speed, period, inclination, element age) + dashed ground track ±1 orbit (split at the antimeridian). ISS drawn larger and on top. Verified: ISS within ~1–3 km of wheretheiss.at. |
| LoRa | Packet Broker Mapper `mapper.packetbroker.net/api/v2/gateways` (no filter = all 187k gateways, ~6 MB; `netID=000013` needs `&tenantID=ttn`; `distanceWithin[latitude/longitude/distance(m)]` works). The page never calls it: `tools/fetch-gateways.mjs` (`npm run gateways`) writes `public/data/lora-gateways.json` (committed; ~420 kB, ~107 kB gz): located gateways updated ≤ 7 days (~15.6k, ~3k with Packet Broker's `online` flag), positions rounded to 3 decimals, no IDs/EUIs, networks by index. Clusters (MapLibre GeoJSON `cluster`, `clusterProperties.online`), green = online, grey = seen this week, toggle to hide non-online. Refreshed daily at build time by the Pages workflow (8c); `npm run gateways` by hand for local use. |
| Weather radar (9b) | RainViewer Weather Maps API `api.rainviewer.com/public/weather-maps.json` (free for personal/educational use, attribution link required — credit line links rainviewer.com). Browser-direct, both endpoints send `Access-Control-Allow-Origin: *` (verified 11 Dec 2026): the JSON lists ~13 past frames (+ nowcast) every ~5–10 min, each frame is a 256 px tile pyramid on `tilecache.rainviewer.com`. Raster source `radar-src` (base class gained a `sourceSpec()` override; `setData` is a no-op for non-GeoJSON sources), drawn under the basemap's place labels, opacity 0.65, scheme 2. Timeline polled every 10 min (they ask apps to cache aggressively); a "play last 2 h" button swaps the tile URL at 1 fps (timer pauses with the hidden tab via the base class; persisted `rhe.radar.play`). Fixtures mode: no live requests, status says so. |
| Aurora (9c) | NOAA SWPC OVATION Prime `services.swpc.noaa.gov/json/ovation_aurora_latest.json` — US gov public domain, CORS `*` (verified 18 Dec 2026). ~0.9 MB global 1° grid `[lon,lat,probability]` both hemispheres; browser-direct, polled 30 min. Only cells ≥ the chosen min probability (select 5/10/25/50, default 10, `rhe.aurora.min`) become GeoJSON circles, green→pink by probability, click → card (prob, where, forecast/model times). Fixture `public/fixtures/ovation-sample.json` (prob ≥ 10, real public-domain capture). OVATION longitudes run 0…360 → converted to −180…180. |
| Wildfires (9d) | NASA FIRMS LANCE `/api/area/csv/<MAP_KEY>/<source>/<w,s,e,n>/<days>` — US gov public domain, **no CORS header → relayed** by the Worker as `/fires/area/csv/<source>/<bbox>/<days>` (source allowlisted: VIIRS_NOAA20_NRT/NOAA21/SNPP, MODIS_NRT; key = secret `FIRMS_KEY`, locally `.dev.vars` via `npm run setup`, never committed; 10-min in-memory cache per box; FIRMS limit 5000 transactions/10 min). Page asks its padded view box, last 24 h, poll 15 min + re-query 0.7 s after the map stops; circles sized by FRP (log), coloured by confidence, click → card. Fixtures: `public/fixtures/fires-sample.csv` (made up). |
| Volcanoes (9e) | Smithsonian GVP "Volcanoes of the World" Holocene list via its ArcGIS Online mirror `services4.arcgis.com/…/GVP_Volcano_List_Holocene_URL/FeatureServer/0/query?f=geojson` (volcano.si.edu is bot-walled; the mirror sends CORS `*`; ~0.6 MB, 1434 volcanoes) — browser-direct, localStorage cache 24 h (`rhe.volcanoes.cache`, stale on error). Current alerts: USGS VHP `volcanoes.usgs.gov/hans-public/api/volcano/getCapElevated` (CORS `*`, polled 15 min, matched by volcano number, RED/ORANGE/YELLOW override the dot colour). Click → card with GVP profile link. Fixtures: `volcanoes-sample.json` + `volcano-alerts-sample.json` (real public-domain captures). |
| Ocean buoys (9f) | NOAA NDBC marine-obs KML `www.ndbc.noaa.gov/kml/marineobs_as_kml.php` (every station's latest wind/waves/temps, ~1.6 MB) — US gov public domain, **no CORS → relayed** as `/buoys/obs` (30-min in-memory cache, no key). Page parses the KML with DOMParser (text fields only), dots coloured by significant wave height, click → card + NDBC station link, poll 30 min. Fixture `public/fixtures/buoys-sample.kml` (real capture, 12 stations). |
| Tides (11) | NOAA CO-OPS. Station list from NOAA's ArcGIS mirror `mapservices.weather.noaa.gov/.../CO_OPS_Stations/FeatureServer/0` (Waterlevel_Active_Stations, 302 stations, ~90 kB, CORS echo) — browser-direct, localStorage cache 24 h (`rhe.tides.cache`), poll 6 h. Per clicked station: datagetter `api.tidesandcurrents.noaa.gov/api/prod/datagetter` (CORS `*`, no key) for latest water level (ft above MLLW) + today's high/low predictions → card. Fixtures: `tide-stations-sample.json`, `tide-level-sample.json`, `tide-predictions-sample.json`. |
| Air quality (13) | OpenAQ v3, **no CORS + needs X-API-Key → relayed** as `/airq/obs/<w,s,e,n>`: locations in the clamped bbox (limit 50) then `/v3/locations/{id}/latest` (limit 20, parallel), simplified to GeoJSON, 30-min in-memory cache, key from the `OPENAQ_KEY` secret (503 with a clear message when unset). The locations answer's `sensors` list maps each latest result's `sensorsId` to parameter name and unit; latest uses `datetime.utc` and values older than 24 h are ignored. Page: `airq` layer queries the current view bbox on `moveend` (700 ms debounce) + 30-min poll; dots coloured by latest PM2.5 (AQI breakpoints), click → card with PM2.5/PM10/O₃/NO₂/SO₂/CO + OpenAQ link. Fixture `airq-sample.json`. |
| Radar legend (14) | RainViewer intensity scale as a gradient bar ("light → heavy", mm/h) under the play button in the radar layer settings. |
| Crime UK (15) | data.police.uk `crimes-street/all-crime?poly=…&date=…` (CORS `*`, no key, browser-direct). Ethics constraints honoured in code: UK bbox only, views > 2° refused, latest months tried newest first (via `crimes-street-dates`), street records aggregated in-page into ~1.3 km cells, cells with < 5 incidents never drawn/reported, click card shows per-category totals for the cell only. A 503 means >10,000 crimes and shows "zoom in"; 404 for every recent month is an error, not an empty feed. Fixture `crime-sample.json` (clusters incl. sub-threshold ones to prove suppression). |
| Antenna overlay | Settings field for decoder URL (dump1090-fa / readsb / tar1090 `aircraft.json`), 1 s poll, ICAO match, all client-side. Chrome 142+ shows a one-time Local Network Access prompt; decoder must send `Access-Control-Allow-Origin` (dump1090-fa SkyAware does on `/skyaware/data/*.json`; tar1090 needs a lighttpd rule). Until hardware: **fake decoder** script replaying a recorded `aircraft.json` on localhost with CORS. |
| Legal / ethics | Non-commercial, non-surveillance. **No military layer/filter, no owner names, no stored history, no search/watchlists/alerts by registration, tail or MMSI.** Short trails in memory only. Always-visible attribution line + "About the data" panel crediting every source (see `src/sources.ts`). |
| Look (7 Nov, "more fun") | Mix of three reference sites: neo-brutalist base (cream grid paper `#fff8e5`, 3 px ink borders, hard offset shadows with no blur, Archivo Black / Space Grotesk / JetBrains Mono), friendlier rounded corners + chunky yellow buttons, Windows-3.1 navy title bars with a pixel font (Press Start 2P) on the panel and About. One neon colour per layer (`li[data-accent=<layer id>]` → `--accent`: swatch checkbox + tinted row when on). Shadows turn lime on dark/imagery maps (`<html data-map="dark">`, set in `main.ts` + basemap picker). Fonts self-hosted via `@fontsource/*` (OFL, `public/fonts-LICENSE.txt`), no font CDN. Map tiles unchanged. All in `src/style.css` tokens on `:root`. |
| What's around here? (21) | Button + map click, right-click or long-press picks a point; "Use my location" asks the browser only when pressed. The point is never stored or put in the URL. One card lists what is near, sorted by distance with a compass direction: quakes ≤ 300 km, volcanoes ≤ 500 km, tide stations ≤ 200 km, LoRa gateways ≤ 30 km, satellites above the horizon (one tick in a short-lived reuse of the sat worker chunk), aurora chance overhead, aircraft ≤ 100 km and ships ≤ 50 km via the relay when it works. Rows fly to the item and turn on its layer; a failing source shows one short line and never blocks the others. All lookups are one-time (the ethics rule's button-press exception); fixtures mode reads the saved samples. Geo maths in `src/geo.ts`, unit-tested by `tools/test-geo.ts` (`npm test`). |
| Licence | Original code MIT; data, fonts, tiles, images and videos keep their own licences + `THIRD_PARTY_NOTICES.md`. CShapes 2.0 data is **CC BY-NC-SA 4.0** (attribution, non-commercial, share-alike), not CC BY 4.0; PALEOMAP is CC BY 4.0. |
| Relay protection (39) | `shared/relay-query.ts` snaps boxes/centres to zoom grids in browser and Worker; invalid/out-of-world boxes and spans >20° get 400, geocache radius ≤50 km, aircraft distance ≤250 NM, FIRMS days 1–5 (provider doc). OpenAQ [parameter-latest](https://docs.openaq.org/api/operations/parameters_latest_get_v3_parameters__parameters_id__latest_get) documents **no bbox**, so per-location latest calls remain and each is budgeted. Cloudflare's [rate-limit binding docs](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) do not confirm Free-plan availability: fallback is 120 requests/min/visitor in memory, keyed only by a per-isolate salted SHA-256 hash (raw IP never stored/logged), 429 + `Retry-After`, layer says `busy, trying again in N s`. Daily self-imposed upstream-call budgets (Windy/FIRMS/OpenCaching 1000, OpenAQ 5000; configurable in wrangler) are checked+updated synchronously in DO SQLite per UTC day. Exhaustion serves the last cached body with `x-rhe-data-age: old data` and the layer appends **old data**, or 503 if no cache. `worker/src/protection.ts` byte-caches evict oldest first and refuse oversized entries: aircraft 32 MiB, Windy 8 MiB, FIRMS/OpenAQ/Safecast/NDBC 4 MiB each, geocache 2 MiB. `/status` key values are exactly `set`/`missing`, never lengths. Pure tests `tools/test-relay-protection.ts`; real loopback Worker+DO+fake-upstream integration `worker/test/integration.mjs` (dynamic ports, no live keys), run by `cd worker && npm test` and CI. |

### Feed CORS status (step 0 probe, Chrome 155, 13 Oct 2026)

| Feed | Browser-direct? | Notes |
| --- | --- | --- |
| adsb.lol | **no** (CORS) | reachable; needs proxy |
| adsb.fi | **no** (CORS) | reachable; needs proxy |
| airplanes.live | **no** (CORS) | reachable; needs proxy |
| USGS | yes | 34 kB, 49 quakes (2.5+ day) |
| EMSC | yes | could add European detail later |
| CelesTrak | yes | contrary to the early research notes |
| Packet Broker | yes, but returned `[]` (3 B) | the 50 km `distanceWithin` filter is probably wrong; recheck at step 7 |
| OpenFreeMap | yes | |
| RainViewer | yes | for the "later" radar layer |

## Sandbox notes (cloud sandbox used until Dec 2026)

These describe the sandboxed cloud container the earlier agent ran in (egress proxy, no direct
internet for some tools). On a normal machine with direct internet, skip the proxy/forwarder
parts: `npm run dev` / `npm run selfhost` and the smoke test work as written.


- Network widened on 13 Oct 2026: the sandbox reaches the live feeds and
  OpenFreeMap. Run the smoke test against live data too; the owner only judges smoothness
  and feel on real hardware. Node's fetch needs `NODE_USE_ENV_PROXY=1` in the sandbox (egress
  proxy) (Vite itself no longer fetches anything upstream).
- workerd (`wrangler dev`) can't use the sandbox egress proxy: run a small Node `ws` bridge on :8091 (scratchpad, `NODE_USE_ENV_PROXY=1`) forwarding to `wss://stream.aisstream.io/v0/stream`, and start `npx wrangler dev --var AISSTREAM_URL:http://localhost:8091`. The smoke test's live ships checks use :8787 (`NO_AIS=1` skips them: one AISStream connection per key, don't compete with the deployed relay). For HTTPS upstreams (aircraft, Windy): a Node forwarder on :8092 (scratchpad `fwd.mjs`, `/<host>/<path>` → `https://<host>/<path>`) and `UPSTREAM_PROXY=http://localhost:8092` in `worker/.dev.vars` (test-only var; then `npm run selfhost` works in the sandbox). wrangler 4.151.1 prints "Proxy environment variables detected", so the forwarders may become unnecessary: untested.
- Stop Vite with `pkill -f "[v]ite --port"` in its **own** Bash call: any pattern matches the
  shell whose command line also started Vite.
- **airplanes.live returns 403 from the sandbox** (and from a home connection too) ("contact us with project details"). Re-add
  only after asking them for permission.
- adsb.lol rejects generic User-Agents: the proxy sends
  `rabbithole_explorer/0.1 (+repo URL)`. The hosted Worker must do the same.
- Headless Chromium via the globally installed Playwright (software WebGL: no perf
  conclusions).
- Sandbox Node is 22; the target is Node 24. Keep `engines` compatible with both.

## Code map

- `index.html`, `src/main.ts` — entry; builds map, registry, panel.
- `src/map.ts` — MapLibre setup (2D only: no pitch/rotation), worker URL, shared icons (`arrow`).
- `src/layers/base.ts` — `DataLayer`: one GeoJSON source + style layers + poll timer +
  `AbortController`; `pause()/resume()` for hidden tab; optional `frameMs`/`frame()` local
  animation (stops when off or hidden). Extra sources must be named `<id>-…` so they hide
  with the layer. New layers subclass it.
- `src/layers/registry.ts` — `LayerRegistry`: enable/disable, visibilitychange pause.
- `src/layers/aircraft.ts` — public aircraft: view-centre point query (radius = min(250 nm,
  half diagonal)), 5/10 s poll + re-query 0.7 s after the map stops (≥ 2 s apart, skipped if the
  rounded query is unchanged), none below zoom 5. In-memory `tracks` map per hex; `frame()`
  (1 Hz) dead-reckons positions and redraws points + the selected aircraft's path (`air-trails-src`). `parseTrace()` splits a day's trace into flights. Source select (adsb.lol / adsb.fi) in
  localStorage `rhe.air.feed`. Selection UI (14 Oct: popups hid the map): click → details in the
  docked `#details` panel (top-right; bottom sheet on phones), selected plane + path in orange;
  hover → small tooltip (callsign · altitude); × / Esc / click on empty map deselects.
  Registrations deliberately not shown.
- `src/layers/ships.ts` — ships layer (see Decisions); fixtures `public/fixtures/ships-sample.json`.
- `worker/` — Cloudflare Worker `rabbithole-relay` (own `package.json`, wrangler 4.151.1): `src/index.ts` = routes; `src/protection.ts` = byte-cache/rate-limit/budget primitives; `/health`, `/air/<feed>/<path>` (aircraft), `/ships` → Durable Object `ShipsRelay` (SQLite class, free plan), `/webcams/tile/z/x/y` (Windy, 10-min cache), `/fires/area/csv/<source>/<w,s,e,n>/<days>` (NASA FIRMS, 10-min cache, key `FIRMS_KEY`), `/buoys/obs` (NOAA NDBC KML, 30-min cache), `/airq/obs/<w,s,e,n>` (OpenAQ v3, 30-min cache, `OPENAQ_KEY` secret), `/safecast/obs/<w,s,e,n>` (Safecast, 30-min cache, no key), `/geocache/near/<lat,lon,km>` (OpenCaching OKAPI, 30-min cache, `GEOCACHING_KEY` secret), `/visit` + `/visitors` (visitor counter, step 10). `AISSTREAM_URL` var overrides the upstream (sandbox bridge). `/status` = JSON diagnostics (upstream state, HTTP of last connect, messages received, last close/error, ship counts; no ship or viewer data; keys only `set`/`missing`). Every upstream close or error while viewers watch is shown in the panel. **AISStream allows one connection per key** (a second one is cut with 1006 within ~2 s): never run sandbox probes or a local relay with the same key while the deployed relay is in use; the relay reports "key already in use" and waits 60 s. AISStream sends **binary frames, which arrive as a `Blob` on Cloudflare** (Node gives text): the relay reads them with `blob.text()`; the sandbox bridge forwards binary to reproduce this. Durable Object instance name `INSTANCE` (`ships-v2`): bump it to force a fresh instance (an old instance kept running old code after a deploy, 15 Oct). Commands in `worker/`: `npm run dev` (:8787), `npm test` (loopback integration), `npx wrangler secret put AISSTREAM_KEY`, `npx wrangler deploy`.
- `src/relay.ts` + `src/ui/relay-picker.ts` — relay address (localStorage `rhe.relay.url`; default `VITE_RELAY_URL`, else
  `http://localhost:8787`), change listeners, the "Relay:" picker. `tools/setup.mjs` / `tools/selfhost.mjs` — `npm run setup` /
  `npm run selfhost` (see Decisions).
- `src/layers/quakes.ts` — USGS earthquakes (see Decisions). Feed choice in localStorage `rhe.quakes.feed`.
- `src/ui/details.ts` — shared docked details panel: one owner at a time (`showDetails(owner, el)`,
  `closeDetails(owner?)`, owner's `onDetailsClosed()` drops its highlight), Esc closes,
  `buildCard()` for title + rows. Every layer with a click card uses it.
- `src/layers/antenna.ts` — antenna overlay (**draft**), layer id `mine`: polls the decoder URL
  (localStorage `rhe.antenna.url`, default `http://localhost:8090/data/aircraft.json`) at 1 Hz,
  reads `receiver.json` next to it for the station, matches by hex against
  `AircraftLayer.publicPositions()`. Both → green ring drawn by the aircraft layer
  (`setHeard()`, layer `air-heard`); only mine → magenta planes; only public = public aircraft
  inside my current max range; position-less matches counted separately. Range ring + station
  dot (`mine-range-src`). Adds a "My antenna" row to aircraft cards (`extraRows`).
- `tools/fake-decoder.mjs` — stand-in decoder on :8090 with CORS: live-derived from adsb.lol
  around a station (distance-weighted reception, ~10 % without position, two made-up
  "only mine" aircraft `fffff0/1`), or `--replay file`. Fixtures: `decoder-*.json` (synthetic).
- `src/layers/satellites.ts` + `src/layers/sat.worker.ts` — satellites (see Decisions). Groups in
  localStorage `rhe.sats.groups`, element cache in `rhe.sats.cache.<group>`. The smoke test
  uses fixtures for satellites; `LIVE_SATS=1` adds one live CelesTrak load (don't run it
  more than once per 2 h). Vite's build warns about satellite.js's optional WASM build
  (`node:worker_threads`): harmless, nothing of it is bundled.
- `src/basemaps.ts` — basemap list, `buildStyle(id)`, `switchBasemap()` (keeps every `*-src` source and
  its layers on top), black-and-white recolouring, imagery labels. `src/ui/basemap-picker.ts` — the
  "Map:" selector, labels toggle, MapTiler key field.
- `src/layers/lora.ts` — LoRa gateways from `public/data/lora-gateways.json` (see Decisions); `DataLayer.sourceOptions`
  enables clustering. Offline toggle in localStorage `rhe.lora.offline`. All styles carry `glyphs` (OFM fonts) so
  our own text (cluster counts) renders on every background.
- `src/layers/daynight.ts` — "Day / night" layer: night polygon from the sub-solar point (low-precision solar
  position, checked against the solstices), redrawn every minute, no network. Registered first = drawn underneath.
- `src/layers/radar.ts` — weather radar tiles from RainViewer (browser-direct, raster source, 10 min timeline poll, optional 1 fps playback; see Decisions). Registered second, under the basemap's place labels.
- `src/layers/aurora.ts` — NOAA OVATION aurora nowcast: probability cells as circles, min-probability select, click card (see Decisions).
- `src/layers/fires.ts` — wildfire hotspots from NASA FIRMS via the relay `/fires/area/csv/…` (view box, 24 h, 15 min poll + on map stop; see Decisions); fixture `fires-sample.csv`.
- `src/layers/volcanoes.ts` — GVP Holocene volcano list (ArcGIS mirror, 24 h cache) + USGS alert levels (see Decisions); fixtures `volcanoes-sample.json`, `volcano-alerts-sample.json`.
- `src/layers/buoys.ts` — NOAA NDBC marine-obs KML via the relay `/buoys/obs` (30-min cache server-side, 30-min poll; see Decisions); fixture `buoys-sample.kml`.
- `src/layers/tides.ts` — NOAA CO-OPS tide stations (ArcGIS mirror, 24 h cache) + per-click datagetter level/predictions (see Decisions); fixtures `tide-*.json`.
- `src/layers/airq.ts` — air-quality stations in view via the relay `/airq/obs` (step 13; see Decisions); fixture `airq-sample.json`.
- `src/layers/crime.ts` — UK crime, aggregated grid cells via data.police.uk (step 15; see Decisions); fixture `crime-sample.json`.
- `src/layers/radiation.ts` — Safecast radiation devices in view via the relay `/safecast/obs` (step 28); fixture `safecast-sample.json`.
- `src/layers/geocache.ts` — OpenCaching.de caches near the map center via the relay `/geocache/near` (step 29); fixture `geocache-sample.json`.
- `src/layers/drives.ts` — curated YouTube city-driving videos from `public/drives/manifest.json` (step 31); fixture `drives-sample.json`.
- `src/layers/webcams.ts` — Windy webcams via the relay (see Decisions); `src/layers/streams.ts` — hand-picked YouTube live
  video. `src/relay.ts` — the relay URL shared by ships and webcams (localStorage `rhe.relay.url`). `DataLayer.creditNodes()`
  lets a layer's attribution contain links.
- `src/layers/routes.ts` — route guess for a clicked callsign + plausibility (detour ratio < 1.3).
- `src/state.ts` — `?layers=` URL param + localStorage (`rhe.layers`); URL wins. Map view in `#zoom/lat/lon` hash (MapLibre).
- `src/config.ts` — home view (Western Europe), `?feeds=live|fixtures` (default live, remembered), `?basemap=none`.
- `src/sources.ts` — every data source (id, credit, terms, `planned`) for the About panel; layers report active ids via `sourceIds()`.
- `src/ui/panel.ts` — panel (fold button `#panel-fold`, remembered `rhe.ui.panel`): filter box (`#layer-filter`),
  "turn all off" (`#layers-off`) and 4 preset buttons, active layers pinned at the top (`#layers-pinned`), then the
  layer groups (Moving now / Earth / Weather and sea / Look / Radio and other) where off rows are one compact line.
  One row per layer with a ▸/▾ button folding its options (open set remembered `rhe.ui.open`; tests call
  `expand(page, id)` first); `buildPanel` returns `refresh()`, which `registry.onChange` must call. Credit line,
  About dialog (DOM built with textContent, no innerHTML). Dev-only "data: live feeds / saved samples" switch.
  First visit defaults to Earthquakes + Day/night (`initialLayerIds(["quakes", "night"])` in `main.ts`); on phones
  (≤ 600 px) the panel is a bottom sheet and the map's scale/attribution move below the navigation buttons.
- `src/ui/search.ts` — place search: coordinates (decimal or DMS) parsed locally; anything else → OSM Nominatim
  on Enter only (max 1/s, no type-ahead); red pin in `search-src`. Places only, never aircraft/registrations.
- `src/ui/nearby.ts` — "What's around here?" (see Decisions): pick button (`#nearby-btn`), right-click, long-press,
  `#nearby-geolocate`; pin in `nearby-src`; card in the shared details panel, rows are buttons that fly + enable
  the layer. `src/geo.ts` — haversine distance, bearing, compass16, ECEF look angles (no imports, so Node can
  unit-test it directly). `tools/test-geo.ts` — `npm test` (Node type-stripping, no framework).
- `src/ui/visitors.ts` — visitor counter readout under the Relay picker (step 10): one `/visit` ping per page
  load, `/visitors` polled every 60 s, pauses when the tab is hidden (see Decisions/backlog).
- `public/fixtures/` — hand-written sample data. `tools/` — feed probe, smoke test.
- `shared/providers.ts` — pure raw-provider parsers shared by browser layers, the relay and contract tests.
  `tests/contracts/raw/` — one raw answer per relay route and browser-direct source;
  `tests/contracts/sources.json` records source URL, date and live/documentation-format status.
  `tools/test-contracts.ts` runs these contracts in `npm test` and CI.

Versions pinned: maplibre-gl 6.11.2 (ESM-only; worker wired via `?worker&url` + `setWorkerUrl`),
vite 8.3.1, typescript 5.9.3. Commands: `npm run selfhost` (relay + app), `npm run setup` (keys), `npm run dev` (app only), `npm run build` (tsc + vite),
`npm run preview`, `npm test` (geo/provider/feed/drive/relay-protection tests), `npm run check` (build + Worker type check + loopback integration), `npm run smoke` / `npm run check:live` (browser suite). Sandbox test: run `npx vite` in background, then
`NODE_PATH=$(npm root -g) node tools/smoke-test.cjs` (`NO_LIVE=1` skips the live-feed checks; `MAPTILER_KEY=…` adds the HD check; start
`NODE_USE_ENV_PROXY=1 node tools/fake-decoder.mjs` first for the live antenna check).

## Step plan and status

Do one step at a time; after each: commit, update this table, give test instructions, stop.
History before the public repo (PR numbers, dates) is in the private notes repo.

| # | Step | Status |
| --- | --- | --- |
| 0 | Feed probe `tools/feed-probe.html` (status, CORS, size, time per feed) | **Done** (results above) |
| 1 | Map shell + layer framework (Vite+TS+MapLibre+Positron; registry, toggle panel, URL+localStorage, attribution line, About panel skeleton, fixture dummy layer) | **Done** |
| 2 | Aircraft layer (adsb.lol + adsb.fi via Vite dev proxy, fixtures mode), rotated icons, details panel, path of clicked plane, route + rough ETA, 1 Hz dead reckoning | **Done** |
| 3 | Earthquakes (USGS) | **Done** |
| 4 | Antenna overlay (**draft**): decoder URL, fake decoder replay, ICAO matching, both/mine/public styling + counts | **Done**, **still draft until tested with real hardware** |
| 5 | Ships: Cloudflare Worker + DO relaying AISStream; signup + deploy guide | **Done** (relay deployed on Cloudflare) |
| 5c | Cameras: Windy webcams (relay, clustered tiles, picture + timelapse card) + 24 hand-picked YouTube live streams | **Done** |
| 6 | Satellites: CelesTrak browser fetch + 2 h cache (stations, GPS, weather), Web Worker propagation 1 Hz | **Done** (built before step 5) |
| 6b | Basemaps: light / colour / dark / black & white / satellite (EOX, MapTiler, NASA) | **Done** |
| 7 | LoRa gateways: snapshot script + clustered circles | **Done** |
| 7b | UI fixes (14 Oct): follow selected plane, demo removed, collapsible panel, search bar, road names on imagery, Colour default, clearer dev switch | **Done** |
| 8e | UI revamp: brutalist / playful / retro look (see Decisions "Look") | **Merged in PR #5** (`milestone: v0.8e ui revamp`, 11 Dec 2026) and live on the site; smoke-tested in the sandbox. **Not yet tried by the owner on his hardware** — his verdict pending. Follow-up when merged: retake the 4 README screenshots in `docs/screenshots/` (same views, no webcam pictures, no home location). |
| 8 | Go public: README + screenshots, licences, Pages Action, snapshot Actions, Lighthouse. **Ask before going public.** | 8a **done** in sandbox, PR #1 (`milestone: v0.8a relay + self-host`) (aircraft through the relay, self-host mode, relay picker, wrangler 4.151.1 = 0 audit issues). 8b **done** in sandbox: README (what it is, layers, privacy, how it works, three ways to run, keys, development, credits) + 4 screenshots in `docs/screenshots/` (aircraft London, quakes Pacific, satellites + night, LoRa Europe; no webcams, no home location). 8c **done** in sandbox: `.github/workflows/site.yml` (every push/PR: `npm ci`, build, relay type-check; daily 04:17 UTC + pushes to main: fresh LoRa snapshot at build time, no daily commits; Pages deploy only when the repo is public; `VITE_RELAY_URL` from repo variable `RELAY_URL`); `https://rafaildd.github.io` added to `ALLOWED_ORIGINS` (live after the next relay deploy). Rehearsed in a clean worktree; built site checked with `vite preview` (Hosted option shown and selected, no errors). 8d **done** in sandbox: Lighthouse on the built site (desktop: accessibility 100, best practices 96, SEO 91; performance ~43 in the sandbox only because WebGL runs in software, no conclusion for real hardware); fixes: meta description, inline SVG favicon, aria-labels on the relay picker. Personal-details/key scan of every file in every commit: clean; the only finding is the owner's GitHub display name on GitHub-made merge commits (owner to change the profile name; optional history rewrite before going public). Remaining "errors": relay health check when no relay runs (expected), robots.txt (project Pages live under a subpath; only the domain root counts). **Now public** (checked 11 Dec 2026): repo public, site live at https://rafaildd.github.io/rabbithole_explorer/ built from `main`, scheduled daily build green. Still open: make sure the relay has been redeployed since 8c so `https://rafaildd.github.io` is in its live `ALLOWED_ORIGINS` (owner, `cd worker && npx wrangler deploy`; verify ships/webcams work on the live site); hosted aircraft stay blocked by the feeds (see Aircraft row). |
| 9a | Docs hygiene: 8e row corrected (merged in PR #5, live; owner's hardware verdict pending) | **Done** (this row) |
| 9b | Weather radar layer (RainViewer, browser-direct raster tiles, 10 min poll, playback) | **Done**, merged in PR #7 |
| 9c | Aurora forecast layer (NOAA OVATION, browser-direct, min-probability select) | **Done**, merged in PR #8 |
| 9d | Wildfires layer (NASA FIRMS via relay `/fires/…`, FIRMS_KEY secret) | **Done**, merged in PR #9 |
| 9e | Volcanoes layer (Smithsonian GVP via ArcGIS mirror + USGS alerts) | **Done**, merged in PR #10 |
| 9f | Ocean buoys layer (NOAA NDBC KML via relay `/buoys/obs`) | **Done**, merged in PR #11 |
| 9g | Retake the 4 README screenshots with the new (8e) look | **Done**, merged in PR #12 |
| 10 | Visitor counter: relay `/visit` + `/visitors` (per-country page-load counts from CF-IPCountry, SQLite in the DO; no IPs/cookies/IDs), panel readout + one ping per page load | **Done**, merged in PR #13 |
| 11 | Tides layer (NOAA CO-OPS stations via ArcGIS mirror + datagetter per click) | **Done**, PR #14 |
| 12 | Earthquakes: EMSC (Europe) as a second feed in the quakes layer | **Done**, merged in PR #15 |
| 13 | Air-quality relay plumbing (OpenAQ via `/airq/obs`, `OPENAQ_KEY` secret) + `airq` layer | **Done**, merged in PR #16 |
| 14 | Radar legend + retaken README screenshots | **Done**, merged in PR #17 |
| 15 | UK crime layer (data.police.uk, area-level only) + a11y/docs polish | **Done**, merged in PR #18 |
| 16 | Crime card source link as a proper row (no DOM hack) | **Done**, PR #19 (stacked on #18) |
| 17 | Relay /status showed FIRMS_KEY/OPENAQ_KEY presence (length only; replaced by set/missing without lengths in step 39) | **Done**, merged in PR #20 |
| 18 | `npm run check` = build + worker tsc; `npm run smoke` / `check:live` | **Done**, merged in PR #21 |
| 19 | Safe base: offline smoke test in CI on every PR; all fixtures, test coordinates and examples synthetic around Rotterdam (51.95, 4.10) | **Done in sandbox** (build + worker tsc + offline smoke, 118 checks), PR #22 into `develop` |
| 20 | First visit and panel: Earthquakes + Day/night on by default, layer groups, pinned actives, compact off rows, filter box, turn-all-off, 4 presets, phone bottom sheet | **Done in sandbox** (build + offline smoke, 136 checks, screenshots at 1366x768 and 390x844), PR #23 into `develop` |
| 21 | "What's around here?": pick a point (button/click, right-click, long-press, geolocation on press only), one card sorted by distance with direction, rows fly + enable their layer, geo unit tests | **Done in sandbox** (build + `npm test` 16 tests + offline smoke, 149 checks), PR #24 into `develop` |
| 22 | History timeline layer (`history`): slider over deep time. Borders 1946→2020 from cshapes 2.0 GW topojson (per-change-year GeoJSON, ~10–20 km simplified, bundled); pre-1946 shows PALEOMAP PaleoAtlas rasters (CC BY 4.0, Zenodo 10596610) as a DOM image overlay re-projected on map move (maplibre image sources don't composite in headless GL). Data pipeline `tools/fetch-history.mjs` (full payload bundled: 36 ages + 48 border years (1946–2015, ~39 MB); regenerate with `node tools/fetch-history.mjs` (HISTORY_PRECISION=0.3)). Basemap toggle unchanged. PR #26 |
| 22 | History timeline layer + fetch-history.mjs data pipeline (CShapes 2.0 data CC BY-NC-SA 4.0 + PALEOMAP CC BY 4.0; licence corrected in step 38) | **Done in sandbox** (build + 123 smoke checks + visual), PR #26 |
| 23 | Old scanned maps layer (`oldmaps`): manifest-driven georeferenced IIIF/public-domain scans as DOM image overlays (per-map toggle + shared opacity), re-projected on map move. Production manifest ships empty; curate entries from Rumsey/LOC/Old Maps Online with NW/NE/SE/SW corners (their georeferencer export); fixture `oldmaps-manifest-sample.json` + synthetic `oldmap-sample.jpg` drive the smoke test. IIIF hosts were unreachable/captcha’d from the sandbox, so no unverified entries shipped. |
| 23 | Old maps overlay engine (empty manifest + fixture) | **Done**, merged in PR #28 |
| 24 | History timeline play button | **Done**, merged in PR #29 |
| 25 | History readout names the geological era | **Done**, merged in PR #30 |
| 26 | History borders hover tooltip (country + year) | **Done**, merged in PR #31 |
| 27 | History fix: "History" panel group (history + oldmaps, "Other" fallback for unmapped ids), Old maps row hidden while its manifest is empty (manifest now prefetched while disabled), paleo/oldmap overlays z-index below controls, two-segment slider (borders 1946–2026 linear + log-scale geological ages, year/age readout), smoke tests start all-off and click each panel checkbox + panel-clickable-while-history-on check; screenshots `docs/screenshots/history-{desktop,phone}.jpg` | **Done in sandbox** (build + 164 offline smoke checks), PR #32 |
| 28 | Radiation layer (`radiation`): Safecast measurements via relay `/safecast/obs/<w,s,e,n>` using `latitude`, `longitude`, distance in metres and `per_page=300` (api.safecast.org sends `access-control-allow-origin: safecast.org` only, so relayed; no key needed; 30-min cache, per-device latest in the view bbox, measurement-level fallback when `device_id` is null), dots coloured only for CPM, click card with value, unit, full measurement date and age + hover tip. Never infer "background" from the unit. Fixture `public/fixtures/safecast-sample.json` (5 synthetic measurements, Rotterdam). Needs `cd worker && npx wrangler deploy` for the new endpoint | **Done in sandbox** (build + worker tsc + 170 offline smoke checks), PR #33 |
| 29 | Geocaches layer (`geocache`, Earth group + Earth preset): OpenCaching.de OKAPI `search_and_retrieve` near the map center via relay `/geocache/near/<lat,lon,radiusKm>` (consumer key → `GEOCACHING_KEY` secret, 30-min cache, Available caches only), dots coloured by difficulty, click card (type, D/T, size, founds, provider URL) + hover tip. Owner names are never requested or shown. Fixture `public/fixtures/geocache-sample.json` (5 synthetic caches, Rotterdam). Needs `wrangler secret put GEOCACHING_KEY` (free OKAPI consumer key) + `npx wrangler deploy` | **Done in sandbox** (build + worker tsc + 176 offline smoke checks), PR #34 |
| 30 | Docs sync: README layer table + relay paragraph now list Radiation and Geocaches; AGENTS.md code map + worker route list + backlog rows updated for steps 28–29 | **Done in sandbox** (docs only), merged in PR #35 |
| 31 | Driving videos layer (`drives`, Look group + Look preset): hand-curated manifest `public/drives/manifest.json` (54 world cities seeded from Drive & Listen's public city list, coords from dr5hn/countries-states-cities-database, every video verified embeddable via YouTube oEmbed), one pin per city, click → card with lazy `youtube-nocookie.com` player (muted, autoplay, nothing loads before click) + channel credit + YouTube link. Checker `npm run drives` (oEmbed, `--write` stamps `checked`). Fixture `drives-sample.json` (3 synthetic Rotterdam entries). Curation rule: only embedding-allowed, scenic route drives (no dashcams with faces/plates); remove on creator request | **Done in sandbox** (build + 182 offline smoke checks + `npm run drives` 54/54), merged in PR #36 |
| 32 | Drives manifest bulk-expanded 54 → 146 cities (all Drive & Listen cities with a matching ≥50k-population entry in the cities db, each oEmbed-verified; `npm run drives` 146/146) | **Done**, merged in PR #37 |
| 33 | Docs hygiene: step table no longer says "PR open" for merged work — every row now names its merged PR (#7–#37) | **Done in sandbox** (docs only), PR open |
| 34 | Drives manifest alias pass: +23 more cities (Washington DC, São Paulo, Frankfurt, Bangalore→Bengaluru, etc. matched via name aliases), 169 total, `npm run drives` 169/169 | **Done in sandbox**, PR open |
| 35 | Drives manifest final alias pass: +7 more (Honolulu, Doha, Malé, Colombo, Makhachkala, İzmir, Thessaloníki), **176 cities total**, `npm run drives` 176/176 — the rest of Drive & Listen's list is countries/regions, not cities | **Done in sandbox**, PR open |
| 36 | Real provider contracts for every relay route and browser-direct source; corrected crime, OpenAQ, OKAPI and Safecast; shared raw parsers + `tests/contracts/`; per-source documentation audit | **Live tested** for open provider captures (aircraft points, crime, NDBC, Safecast, USGS, EMSC, GVP/USGS alerts, NOAA tides, aurora, RainViewer, CelesTrak); **offline tested** for keyed/blocked routes (adsb.lol trace, Windy, FIRMS, OpenAQ, OKAPI). Build + worker tsc + 16 geo tests + 16 contract groups + 182 offline smoke checks pass; live Safecast relay + browser verified at zoom 13 (wide-view limits follow in step 39). Merged in PR #41 |
| 37 | Feed health: `npm run feeds` checks 26 direct sources and 14 relay routes with a project User-Agent, timeout, field/freshness validation and JSON/table output; relay Origin plus 404/key-503 meanings; daily/weekly/manual/non-blocking PR workflow; one consecutive-day `Feed health` issue; weekly stream/drive JSON checks; daily Pages publication; About → Data status with per-layer session success/error and no extra requests | **Live tested** on 23 Dec 2026 for 20 open direct sources (20 OK, 6 key-only SKIPPED) and open local-relay routes; **offline tested** for keyed/blocked routes, 10 checker tests, 9 issue-state tests and 185 offline browser checks. Build + worker tsc + `npm test` pass. Scheduled Actions and weekly video checks have not run yet. Merged in PR #42 |
| 38 | Correct wrong data: nine driving-video positions verified with Nominatim; Belém, João Pessoa and Querétaro names/IDs fixed; duplicate Metro Manila removed; country/region/state/island labels shown; Drive & Listen seed credit; Natural Earth 50m bounding-box table and offline validation for out-of-country pins, broken escapes, duplicate points/IDs on every PR; CShapes 2.0 licence corrected to CC BY-NC-SA 4.0 everywhere with bundled notice; MIT explicitly code-only; hosted URL live and Old maps marked “engine ready, no maps yet” | **Live tested** for nine Nominatim coordinate lookups, the ETH CShapes licence page and hosted-site HTTP 200; **offline tested** for all 175 manifest entries, 9 validator regression tests and 186 browser checks including explicit place labels. Build + worker tsc + `npm test` + `npm run drives:offline` pass. Full live YouTube recheck not run; weekly Actions covers it. Merged in PR #43 |
| 39 | Protect the relay: zoom-grid boxes/centres in browser and Worker; invalid/out-of-world/>20° views refused, geocache ≤50 km, aircraft ≤250 NM, FIRMS days 1–5; OpenAQ parameter-latest checked and has no documented bbox; 120 requests/min/visitor using only salted hashes, 429 + Retry-After and layer countdown; atomic DO SQLite daily budgets for Windy/FIRMS/OpenAQ/OpenCaching with cached `old data` fallback; byte-bounded oldest-first caches; `/status` keys exactly set/missing | **Offline tested** with the real Worker + Durable Object + fake upstreams: 32 integration checks cover every budget/fallback, validation, cache reuse, 429 and status; 12 pure protection tests and 189 browser checks pass. `npm run check` + `npm test` pass. Provider docs checked live (OpenAQ, FIRMS, Cloudflare); **no keyed live provider claimed**. PR open |

## Ideas backlog ("anything relating to a map is a candidate overlay")

Every idea becomes an independent toggleable layer like the others. Before building one,
check: a free/open source with terms that allow it, browser CORS (else relay/snapshot), and
the legal/ethics row above. Notes per idea:

| Idea | Likely source | Notes |
| --- | --- | --- |
| Visitor counter by country (overlay + full list under the toggle) | Our Cloudflare Worker (step 5): country from Cloudflare's `CF-IPCountry` header, one counter per country | Idea, parked (15 Oct). If built: count page loads only (no IPs, cookies or IDs stored, so not unique visitors), stated on the About panel. Only meaningful once public. **Built as step 10** (panel readout, not a map overlay): relay `/visit` (POST, once per page load, fire-and-forget) + `/visitors` (top 25 countries + total, SQLite `visits` table in the DO), shown under the Relay picker, polled 60 s. |
| Geocaching | OpenCaching network (opencaching.de / .pl / .us…) via its OKAPI (open, free consumer key) | geocaching.com's API is partner-only: not usable. **Built as step 29** (`geocache` layer via relay `/geocache/near`, `GEOCACHING_KEY` secret). |
| User-curated maps with messages | Community maps the owner has collected (to be listed) | Review each one before integrating: its terms/licence and API or export, and whether pins or messages identify private people or addresses (if so, not shown as such: legal/ethics row). |
| Crime reports | Official open data, aggregated: UK data.police.uk (anonymised street-level API), France data.gouv.fr crime statistics per commune (yearly), US city open-data portals | Aggregated / area-level only (choropleth by area), never incident pins tied to people or homes. |
| Camera feeds | Public scenic and traffic webcams: Windy Webcams API (key via Worker), road-authority traffic cams with open terms | **No private or unsecured cameras** (insecam-style), no CCTV/ALPR/surveillance cameras (study section H). |
| Curated list of driving videos (low priority) | A known site lets you pick a country or city and watch someone drive around it (video). How to do it: to be worked out, likely a hand-curated list of public videos (city, coordinates, link), one pin per city, the video opening in the details panel | Respect the video platform's embed terms; privacy-friendly embeds (no-cookie player); credit the creators. **Built as step 31** (`drives` layer; research: driveandlisten.app / drivefromhome.com curate public YouTube embeds — no API, so our own manifest + oEmbed check; youtube-nocookie embeds, lazy on click). |
| Weather radar | RainViewer (tiles + JSON, CORS OK in probe) | Personal/educational use, attribution with link. |
| Wildfires | NASA FIRMS (free map key) | Hotspots from satellites, near real time. |
| Volcanoes | Smithsonian GVP / USGS volcano feeds | |
| Aurora forecast | NOAA SWPC OVATION JSON | |
| Ocean buoys, tides | NOAA NDBC, national tide services | |
| Air quality / radiation | OpenAQ (key), Safecast (open) | Air quality **built as step 13** (`airq`), radiation **built as step 28** (`radiation`). |
| Own AIS-catcher overlay | An own receiver (`:8100/api/ships.json`, CORS) | After ships (step 5) and hardware. |
| In-page WebUSB decoding | GEV `src/sdr` (MIT) + webrtlsdr (Apache-2.0) | Chrome only; Linux needs a udev rule + blacklist `dvb_usb_rtl28xxu`; webrtlsdr lacks RTL-SDR Blog V4L. |

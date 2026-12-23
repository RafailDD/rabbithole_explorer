# rabbithole explorer

A lightweight, free **2D map of live public data**: aircraft, ships, earthquakes, satellites,
LoRa gateways, webcams and more. Every data type is its own layer that you switch on and off;
a layer that is off makes no network requests. Built to stay smooth on a laptop with integrated
graphics, with no accounts, no tracking and no ads.

![Aircraft over London with one flight selected: its details card](docs/screenshots/aircraft.jpg)

| Earthquakes (USGS, past month, M4.5+) | Satellites and day/night | LoRa gateways (The Things Network & peers) |
| --- | --- | --- |
| ![Earthquakes around the Pacific](docs/screenshots/earthquakes.jpg) | ![Satellites over a satellite basemap, ISS selected with its orbit](docs/screenshots/satellites.jpg) | ![LoRa gateway clusters over Europe](docs/screenshots/lora.jpg) |

## Layers

| Layer | Source | Notes |
| --- | --- | --- |
| Aircraft | [adsb.lol](https://adsb.lol) (or [adsb.fi](https://adsb.fi)) | Positions every 5–10 s, smooth movement in between. Click a plane for its route guess, rough ETA and today's path. |
| Ships (AIS) | [AISStream](https://aisstream.io) | Coloured by type; moving ships point along their course. |
| Earthquakes | [USGS](https://earthquake.usgs.gov) (worldwide) or [EMSC](https://www.emsc-csem.org/) (Europe detail) | Pick a minimum magnitude and a period from the last hour to 20 years. |
| Weather radar | [RainViewer](https://www.rainviewer.com/api.html) | Live radar tiles for 1200+ stations worldwide; play back the last 2 h. |
| Aurora forecast | [NOAA SWPC OVATION](https://www.spaceweather.gov/products/aurora-30-minute-forecast) | 30-minute aurora probability for both hemispheres; pick a minimum probability. |
| Wildfires | [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) | Near-real-time satellite fire hotspots for your current view, last 24 h; sized by fire power, coloured by confidence. Needs the relay's free FIRMS key. |
| Volcanoes | [Smithsonian GVP](https://volcano.si.edu/) + [USGS](https://volcanoes.usgs.gov/) | All 1,400+ Holocene volcanoes; those with an elevated alert are coloured by alert level. Click for the GVP profile. |
| Ocean buoys | [NOAA NDBC](https://www.ndbc.noaa.gov/) | Marine stations with their latest wind, waves and water temperature; coloured by wave height. Via the relay (NDBC has no CORS). |
| Tides | [NOAA CO-OPS](https://tidesandcurrents.noaa.gov/) | Tide stations; click one for the current water level and today's high/low tides. |
| Air quality | [OpenAQ](https://openaq.org/) | Monitoring stations in view, dots coloured by latest PM2.5; click for all pollutants. Via the relay (OpenAQ needs a key, kept server-side as `OPENAQ_KEY`). |
| Crime (UK) | [data.police.uk](https://data.police.uk/) | Latest month, aggregated to ~1 km areas; areas with fewer than 5 reported crimes are never shown. UK only, zoom to ≤ 2°. |
| Radiation | [Safecast](https://safecast.org/) | Newest measurements in view, coloured only when the unit is CPM; every card shows the measurement date and age. Via the relay (Safecast's CORS doesn't cover this site). |
| Geocaches | [OpenCaching.de](https://www.opencaching.de/) (OKAPI) | Caches near the map center, coloured by difficulty; click for type, D/T, size, founds and the provider's cache link. Owner names are never requested or shown. Via the relay (OKAPI needs a consumer key, kept server-side as `GEOCACHING_KEY`). |
| Old maps | Manifest-driven (Rumsey / LOC / Old Maps Online) | **Engine ready, no maps yet.** The overlay supports georeferenced scans, per-map toggle + opacity once maps are curated. |
| History timeline | [CShapes 2.0](https://icr.ethz.ch/data/cshapes/) + [PALEOMAP PaleoAtlas](https://www.earthbyte.org/) | A slider from today to 540 Ma: state borders 1946→today (CShapes data CC BY-NC-SA 4.0), continent maps further back (PALEOMAP CC BY 4.0), overlaid on the current basemap. |
| Satellites | [CelesTrak](https://celestrak.org) | Stations, GPS, weather and bright satellites, computed in your browser once a second. Click for the orbit track. |
| LoRa gateways | [Packet Broker](https://mapper.packetbroker.net) | Daily snapshot; green = online. |
| Webcams | [Windy](https://www.windy.com/webcams) | Latest picture and a 24 h timelapse for public webcams. |
| Live video | Hand-picked public YouTube live webcams | Ports, airports, volcanoes, nature; nothing loads until you click. |
| Driving videos | Public YouTube drives seeded from [Drive & Listen's public city list](https://driveandlisten.app/) | One labelled pin per city, country or region; click to play in privacy-enhanced mode (muted), creator credited. Nothing loads until you click. |
| Day / night | Computed locally | Where the sun is up right now. |
| My antenna (**draft**) | Your own ADS-B receiver | Compares what your own antenna hears with the public feeds ("heard by both", "only mine", "only public"). Stays on your computer. Not yet tested with real hardware. |

Background maps: colour, light, dark, black & white ([OpenFreeMap](https://openfreemap.org)),
satellite ([EOX Sentinel-2 cloudless](https://s2maps.eu)), yesterday's satellite view
([NASA GIBS](https://earthdata.nasa.gov/gibs)) and, with your own free key, sharp satellite
imagery from [MapTiler](https://www.maptiler.com). Place search uses
[Nominatim](https://nominatim.org) (only when you press Enter).

## Privacy and ethics

- No accounts, cookies, analytics or ads. Your settings stay in your own browser.
- The relay counts page loads per country for its visitor counter (Cloudflare's country header
  only): no IPs, cookies or IDs are stored, and the numbers are loads, not unique visitors.
- Nothing is stored: no history of aircraft or ships, short trails in memory only.
- No military filters, no owner names, no search or alerts by registration, tail number or
  ship ID.
- Webcams are public scenic, city and traffic cameras only: never private or unsecured cameras.
- Your own antenna's data never leaves your computer.

## How it works

The app is a static web page: once loaded, everything runs in your browser. Most sources are
fetched directly. Three cannot be: the aircraft feeds don't allow browser access (CORS), and
AISStream and Windy need secret keys. For those the page talks to a small **relay** (in
`worker/`): a Cloudflare Worker that fetches on the page's behalf and keeps the keys to itself.

```
browser ──► USGS, CelesTrak, map tiles, search, webcam pictures   (direct)
browser ──► relay ──► aircraft feeds, AISStream (ships), Windy (webcam list)
browser ──► your own ADS-B receiver on your network                (antenna overlay)
```

Relay view boxes and centres are snapped to a zoom-dependent grid in both the browser and the
Worker. Invalid/out-of-world boxes and views over 20° are refused; geocache searches are limited
to 50 km and FIRMS area requests to its documented 1–5 day range. Caches have byte limits and
evict the oldest entries first rather than clearing everything.

Each visitor gets 120 relay requests per minute. The in-memory limiter stores only a salted hash,
never a raw IP address, and answers `429` with `Retry-After`; layers show `busy, trying again in
N s`. Cloudflare's [rate-limit binding documentation](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
does not confirm Free-plan availability, so this fallback is used instead. Daily upstream-call
budgets for Windy, FIRMS, OpenAQ and OpenCaching are counted atomically in the Durable Object.
When a budget is exhausted, the last cached answer is served with **old data** in the layer; if
there is no cached answer, the relay returns an explicit 503. `/status` reports keys only as
`set` or `missing`.

## Three ways to run it

### 1. Use the hosted site

The hosted site is live at <https://rafaildd.github.io/rabbithole_explorer/>. Nothing to install;
it uses a shared relay. Limitation: the aircraft feeds refuse requests from Cloudflare's shared servers, so on the
hosted site aircraft ask you to run your own relay (option 2). Ships, webcams and everything
else work.

### 2. Run everything on your computer (recommended for aircraft)

Needs **Node.js 22.12 or newer** and **git**. No Cloudflare account.

```bash
git clone https://github.com/RafailDD/rabbithole_explorer
cd rabbithole_explorer
npm install
npm run setup      # optional: paste your own AISStream and Windy keys (see below)
npm run selfhost   # starts the relay (localhost:8787) and the app (localhost:5173)
```

Open <http://localhost:5173> and choose **Relay: This computer** in the panel. `Ctrl+C` stops
both. The first run also installs the relay's tools (about a minute).

Keys (free, optional; each one only enables its own layer):

| Key | Enables | Where |
| --- | --- | --- |
| AISStream | Ships | <https://aisstream.io> (sign in with GitHub, then API Keys) |
| Windy Webcams | Webcams | <https://api.windy.com> (Webcams API, free plan) |
| MapTiler | Sharp satellite map | <https://cloud.maptiler.com/account/keys/>, pasted in the panel |

Aircraft, earthquakes, weather radar, aurora, volcanoes, tides, satellites, LoRa, live video and day/night need no key. Wildfires, ships, webcams, ocean buoys, air quality, radiation and geocaches go through the relay (air quality and geocaches only once the relay has an `OPENAQ_KEY` / `GEOCACHING_KEY` secret). `npm run setup`
writes the relay keys to `worker/.dev.vars`, which never leaves your computer and is ignored
by git.

### 3. Your own always-on relay on Cloudflare

For your own relay on the internet (for example to use it from your phone), deploy the
same relay to your own free Cloudflare account:

```bash
cd worker
npm install
npx wrangler login
npx wrangler secret put AISSTREAM_KEY   # paste your key
npx wrangler secret put WINDY_KEY       # paste your key
npx wrangler secret put FIRMS_KEY       # paste your NASA FIRMS MAP_KEY (wildfires)
npx wrangler secret put OPENAQ_KEY      # optional: air quality
npx wrangler secret put GEOCACHING_KEY  # optional: OpenCaching OKAPI
npx wrangler deploy                     # prints https://rabbithole-relay.<you>.workers.dev
```

Add the address of the page that will use it to `ALLOWED_ORIGINS` in `worker/wrangler.toml`
(the relay only answers pages listed there), then pick **Relay: Custom address** in the
panel and paste the workers.dev address. The same aircraft limitation as option 1 applies.

Provider limits still apply to your own keys: AISStream allows one connection per key, and
Windy's free plan allows 300 requests per minute, which is plenty for one person. The relay's
separate self-imposed daily budgets default to 1,000 calls each for Windy, FIRMS and OpenCaching,
and 5,000 for OpenAQ (whose location-latest requests use more calls). Adjust
`DAILY_WINDY_BUDGET`, `DAILY_FIRMS_BUDGET`, `DAILY_OPENAQ_BUDGET` and `DAILY_GEOCACHING_BUDGET`
in `worker/wrangler.toml` or `.dev.vars`; these are relay settings, not provider quotas. OpenAQ's
[parameter-latest reference](https://docs.openaq.org/api/operations/parameters_latest_get_v3_parameters__parameters_id__latest_get)
documents no `bbox` parameter, so the relay keeps the documented per-location latest calls and
counts each one.

## Development status

| Step | Status |
| --- | --- |
| 36 — real provider contracts | **Live tested** for open provider captures and zoomed-in Safecast in the browser; **offline tested** for keyed/blocked routes. Contract tests and 182 offline browser checks pass. Merged in PR #41. |
| 37 — feed health | **Live tested** for 20 open direct sources (20 OK, 6 key-only SKIPPED on 23 Dec 2026) and open local-relay routes; **offline tested** for keyed/blocked routes, issue transitions and the browser Data status table. Build, worker type check, all unit/contract tests and 185 offline browser checks pass. Scheduled Actions and weekly video checks have not run yet. Merged in PR #42. |
| 38 — correct data and credits | **Live tested** for nine Nominatim coordinate corrections, the ETH CShapes licence page and the hosted URL; **offline tested** for all 175 drive entries, 9 manifest-validator tests and 186 browser checks. CShapes is now credited as CC BY-NC-SA 4.0; MIT covers code only. Build, worker type check, all tests and offline manifest validation pass. Full live YouTube recheck not run. Merged in PR #43. |
| 39 — relay protection | **Offline tested** end to end with the real Worker/Durable Object and fake upstreams: 32 integration checks cover all four daily budgets, old-data fallback, query validation, cache reuse, 429 and `/status`; 12 protection tests and 189 browser checks pass. Provider documentation was checked live, but no keyed live provider is claimed. `npm run check` and `npm test` pass. |

## Development

```bash
npm run dev        # the app only (http://localhost:5173), using whichever relay is selected
npm run build      # type-check + static build into dist/
npm run check      # build + Worker type check + loopback Worker integration tests
npm run gateways   # refresh the LoRa snapshot (public/data/lora-gateways.json)
npm run feeds      # check every source and write public/data/feed-status.json
npm run streams    # check that the hand-picked live streams are still live
npm run drives     # validate the manifest, then check that videos exist and allow embedding
npm run drives:offline  # validate positions, names, IDs and duplicate pins without network
npm test           # geo, provider, feed/issue, drive-manifest and relay-protection tests
```

`.github/workflows/site.yml` type-checks and builds every push and pull request. Once the repository
is public, `.github/workflows/feeds.yml` publishes the site to GitHub Pages daily with a fresh LoRa
snapshot and `public/data/feed-status.json`, even when a feed check fails. It also runs weekly stream
and drive checks and keeps one automated **Feed health** issue up to date; pull-request feed checks
are informational only. The repository variable `RELAY_URL` sets the hosted relay. The in-app
**About the data → Data status** table shows the published check date and each layer's last success
and error in the current browser session without making extra requests. `?feeds=fixtures` runs the
app on saved sample data (offline, repeatable).
`tools/smoke-test.cjs` is a headless browser test (Playwright); `tools/fake-decoder.mjs` is a
stand-in ADS-B receiver for the antenna overlay. `worker/test/integration.mjs` starts a Worker and
fake upstream on loopback-only dynamic ports, then removes them; it uses no live provider keys.
`tests/contracts/raw/` holds raw provider answers;
`tests/contracts/sources.json` records each source URL, capture date and whether it was captured
live or copied in documentation format. The same parsers run in the app, relay and `npm test`.
TypeScript + Vite + MapLibre GL JS, no UI framework. `AGENTS.md` holds the detailed design notes
(and is the briefing for coding agents).

## Credits and licences

Original source code: **MIT** (see `LICENSE`). **MIT covers the code, not the data.** Third-party
code, data, fonts, map tiles, images and videos retain their own licences; stored materials are
listed in `THIRD_PARTY_NOTICES.md`.

Data belongs to its providers and is shown with their attribution in the map's credit line and
the in-app **About the data** panel. Notably: aircraft data © adsb.lol contributors (ODbL),
map data © OpenStreetMap contributors (ODbL), Sentinel-2 cloudless by EOX (CC BY-NC-SA 4.0,
non-commercial), and historical borders from [CShapes 2.0](https://icr.ethz.ch/data/cshapes/)
(Schvitz et al., 2022), licensed **CC BY-NC-SA 4.0** — attribution, non-commercial use and
share-alike required (<https://creativecommons.org/licenses/by-nc-sa/4.0/>). PALEOMAP rasters
are CC BY 4.0. Webcams are provided by [windy.com](https://www.windy.com/)
([add a webcam](https://www.windy.com/webcams/add)); webcam pictures and videos belong to their
operators and channels. The driving-video list was seeded from
[Drive & Listen's public city list](https://driveandlisten.app/), then selected and checked here;
its videos and creator credits remain with their respective channels. This is a non-commercial
hobby project.

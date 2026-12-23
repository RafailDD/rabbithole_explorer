# Third-party notices

rabbithole_explorer's original source code is MIT-licensed (see `LICENSE`). **The MIT licence
covers code only, not third-party data, fonts, map tiles, images or videos.** Those materials
retain their own licences. This file lists copied code and stored third-party data; copied code
lives under `vendor/`, and each file starts with a header naming its source file and commit.

## Copied code

_None yet._

<!--
Template for each entry:

### <project> — <files>
- Source: <repo URL>, commit <sha>, files <paths>
- Copied to: vendor/<dir>/
- Licence: <SPDX id>; full text below or in vendor/<dir>/LICENSE
-->

## npm dependencies (bundled into the build)

| Package | Licence |
| --- | --- |
| maplibre-gl | BSD-3-Clause |
| satellite.js | MIT |
| @fontsource/space-grotesk (Space Grotesk font) | OFL-1.1 |
| @fontsource/jetbrains-mono (JetBrains Mono font) | OFL-1.1 |
| @fontsource/archivo-black (Archivo Black font) | OFL-1.1 |
| @fontsource/press-start-2p (Press Start 2P font) | OFL-1.1 |

The fonts' copyright lines and the full SIL Open Font License text ship with the site as
`public/fonts-LICENSE.txt`.

## Data and map tiles

`public/data/lora-gateways.json` is a snapshot of the Packet Broker Mapper
(https://mapper.packetbroker.net), The Things Network and peering networks, made by
`tools/fetch-gateways.mjs`: gateways with a location updated in the last 7 days, positions
rounded to ~100 m, no gateway IDs. Courtesy of Packet Broker / The Things Network.


Data sources are credited in the app (attribution line and "About the data" panel) and here.
Third-party data stored in this repo includes test fixtures, the LoRa snapshot, historical
borders and rasters, and public video metadata. None of it is relicensed under MIT.

Small test fixtures under `public/fixtures/` include:

- `quakes-usgs-2.5_week.geojson`: one USGS summary feed (US public domain), trimmed.
- `sats-*.json`: CelesTrak GP element sets (OMM JSON) for the stations, gps-ops, weather and
  visual groups, downloaded once on 14 Oct 2026. Orbital data courtesy of CelesTrak
  (https://celestrak.org/), based on public US Space Force data.

The following fixtures contain no third-party data: they are entirely made up, around
Rotterdam (fixtures and examples use the Rotterdam area only):

- `aircraft-adsblol.json`: synthetic adsb.lol-style response (made-up aircraft, callsigns
  and positions; not a real capture, so no ODbL data).
- `decoder-aircraft.json`, `decoder-receiver.json`: synthetic "my decoder" data for the
  antenna overlay (made-up aircraft plus two invented "only mine" aircraft `fffff0`,
  `fffff1`). Not a real recording.
- `ships-sample.json`: synthetic AIS positions (made-up vessels with unassigned MMSIs).
- `airq-sample.json`: made-up air-quality stations.
- `webcams-sample.json`: made-up webcams (no Windy data is stored in this repo).

### Historical and boundary data

- `public/history/borders/` contains adapted **CShapes 2.0** data by Schvitz, Rüegger,
  Girardin, Cederman, Weidmann and Gleditsch (2022), from
  <https://icr.ethz.ch/data/cshapes/>. It is licensed **CC BY-NC-SA 4.0**
  (<https://creativecommons.org/licenses/by-nc-sa/4.0/>), not CC BY 4.0. The files were
  decoded from the CRAN R package TopoJSON, grouped by change year, converted to GeoJSON and
  simplified; the adapted data remains under the same licence. See
  `public/history/borders/LICENSE.txt`.
- `public/history/paleo/` contains downscaled **PALEOMAP PaleoAtlas for GPlates** rasters
  (Scotese), from Zenodo record 10596610, licensed **CC BY 4.0**. The provider's licence is
  stored as `public/history/paleo/LICENSE.txt`.
- `tools/country-bounding-boxes.json` is computed from **Natural Earth 1:50m Admin 0
  Countries**, <https://github.com/nvkelso/natural-earth-vector>. Natural Earth data is in
  the public domain; see <https://www.naturalearthdata.com/about/terms-of-use/>.

`public/data/live-streams.json` lists public YouTube live streams by video ID, with titles
and approximate positions written by hand; the videos belong to their channels and are only
linked or embedded with YouTube's player. `public/drives/manifest.json` is seeded from
[Drive & Listen's public city list](https://driveandlisten.app/) and lists public YouTube
videos with creator credits; no video files are stored in this repository.

## Relay Worker (`worker/`)

Dev-only dependencies (not bundled into the app): wrangler (MIT OR Apache-2.0),
typescript (Apache-2.0).

## Screenshots (`docs/screenshots/`)

Screenshots of the app showing third-party map tiles and data, each with its attribution in the
image: OpenFreeMap / OpenMapTiles / © OpenStreetMap contributors (ODbL), Sentinel-2 cloudless
2023 by EOX (CC BY-NC-SA 4.0), aircraft © adsb.lol contributors (ODbL) with routes from VRS
standing data, earthquakes by USGS (public domain), satellites from the saved CelesTrak sample,
LoRa gateways from the Packet Broker snapshot. No webcam pictures (Windy's terms).

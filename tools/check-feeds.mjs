#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const USER_AGENT = "rabbithole_explorer/0.1 (+https://github.com/RafailDD/rabbithole_explorer; feed health check)";
export const SITE_ORIGIN = "https://rafaildd.github.io";

class FormatError extends Error {}

const expect = (condition, message) => {
  if (!condition) throw new FormatError(message);
};
const object = (value) => value && typeof value === "object" && !Array.isArray(value);
const array = (value) => Array.isArray(value);
const time = (value) => {
  const parsed = typeof value === "number" ? value : Date.parse(String(value));
  expect(Number.isFinite(parsed), "missing or invalid timestamp");
  return parsed;
};
const validTime = (value, now) => {
  const parsed = time(value);
  return parsed <= now + 300000 ? parsed : null;
};
const latest = (values, now) => values.flatMap((value) => {
  if (value === undefined || value === null || value === "") return [];
  const parsed = typeof value === "number" ? value : Date.parse(String(value));
  return Number.isFinite(parsed) && parsed <= now + 300000 ? [parsed] : [];
}).sort((a, b) => b - a)[0];
const json = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    throw new FormatError("invalid JSON");
  }
};
const featureCollection = (text) => {
  const data = json(text);
  expect(object(data) && data.type === "FeatureCollection" && array(data.features), "expected a GeoJSON FeatureCollection");
  return data;
};
const aircraft = (text, now) => {
  const data = json(text);
  expect(object(data) && array(data.ac ?? data.aircraft), "expected an ac or aircraft array");
  const rows = data.ac ?? data.aircraft;
  expect(rows.every((row) => typeof row.hex === "string"), "aircraft row has no hex");
  return { detail: `${rows.length} aircraft`, time: latest([data.now, data.ctime], now) };
};
const firms = (text, now) => {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  expect(lines.length > 0, "empty FIRMS answer");
  const headers = lines[0].split(",");
  for (const name of ["latitude", "longitude", "acq_date", "acq_time", "confidence", "frp"]) expect(headers.includes(name), `FIRMS column missing: ${name}`);
  if (lines.length === 1) return { detail: "valid CSV, no fires in the test area" };
  const row = lines[1].split(",");
  const date = row[headers.indexOf("acq_date")];
  const rawTime = row[headers.indexOf("acq_time")].padStart(4, "0");
  return { detail: `${lines.length - 1} fire rows`, time: time(`${date}T${rawTime.slice(0, 2)}:${rawTime.slice(2, 4)}:00Z`) };
};
const kmlTime = (text, now) => {
  const match = text.match(/(\d{2})\/(\d{2})\/(\d{4}) (\d{2})(\d{2}) UTC/);
  return match ? validTime(`${match[3]}-${match[1]}-${match[2]}T${match[4]}:${match[5]}:00Z`, now) : undefined;
};

export const DIRECT_SOURCES = [
  { id: "nominatim", url: "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=Rotterdam", validate: (text) => { const data = json(text); expect(array(data) && data[0]?.lat && data[0]?.lon && data[0]?.display_name, "expected a named place with lat/lon"); return { detail: data[0].display_name }; } },
  { id: "openfreemap", url: "https://tiles.openfreemap.org/styles/liberty", validate: (text) => { const data = json(text); expect(object(data) && object(data.sources) && typeof data.glyphs === "string", "expected style sources and glyphs"); return { detail: "Liberty style" }; } },
  { id: "eox", url: "https://tiles.maps.eox.at/wmts/1.0.0/WMTSCapabilities.xml", format: "text", validate: (text) => { expect(/Capabilities/i.test(text) && /sentinel-2/i.test(text), "expected Sentinel-2 WMTS capabilities"); return { detail: "Sentinel-2 WMTS" }; } },
  { id: "nasagibs", url: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/wmts.cgi?SERVICE=WMTS&REQUEST=GetCapabilities", format: "text", validate: (text) => { expect(/Capabilities/i.test(text) && /VIIRS/i.test(text), "expected VIIRS WMTS capabilities"); return { detail: "GIBS WMTS" }; } },
  { id: "maptiler", url: "https://api.maptiler.com/maps/satellite-v2/style.json", requiresKey: true },
  { id: "adsblol", url: "https://api.adsb.lol/v2/lat/51.95/lon/4.10/dist/25", maxAgeSeconds: 120, validate: aircraft },
  { id: "adsbfi", url: "https://opendata.adsb.fi/api/v3/lat/51.95/lon/4.10/dist/25", maxAgeSeconds: 120, validate: aircraft },
  { id: "vrsroutes", url: "https://vrs-standing-data.adsb.lol/routes/XX/BAW97ED.json", allow404: true, validate: (text) => { const data = json(text); expect(object(data), "expected a route object"); return { detail: "route standing data" }; } },
  { id: "usgs", url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson", maxAgeSeconds: 3600, validate: (text, now) => { const data = featureCollection(text); expect(object(data.metadata) && Number.isFinite(data.metadata.generated), "missing USGS metadata.generated"); return { detail: `${data.features.length} earthquakes`, time: validTime(data.metadata.generated, now) }; } },
  { id: "emsc", url: "https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minlatitude=35&maxlatitude=71&minlongitude=-25&maxlongitude=45&minmagnitude=2.5&limit=1", maxAgeSeconds: 7 * 86400, validate: (text, now) => { const data = featureCollection(text); expect(data.features.length > 0 && data.features[0].properties?.unid && data.features[0].properties?.flynn_region, "expected an EMSC event"); return { detail: data.features[0].properties.unid, time: validTime(data.features[0].properties.time, now) }; } },
  { id: "celestrak", url: "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json", maxAgeSeconds: 7 * 86400, validate: (text, now) => { const data = json(text); expect(array(data) && data.length > 0 && data[0].OBJECT_NAME && Number.isFinite(data[0].NORAD_CAT_ID) && Number.isFinite(data[0].MEAN_MOTION), "expected OMM records"); return { detail: `${data.length} stations`, time: latest(data.map((row) => row.EPOCH), now) }; } },
  { id: "packetbroker", url: "https://mapper.packetbroker.net/api/v2/gateways?distanceWithin%5Blatitude%5D=51.95&distanceWithin%5Blongitude%5D=4.10&distanceWithin%5Bdistance%5D=10000", maxAgeSeconds: 8 * 86400, validate: (text, now) => { const data = json(text); expect(array(data), "expected a gateway array"); const located = data.filter((row) => Number.isFinite(row.location?.latitude) && Number.isFinite(row.location?.longitude)); return { detail: `${located.length} nearby gateways`, time: latest(data.map((row) => row.updatedAt), now) }; } },
  { id: "aisstream", url: "https://stream.aisstream.io/v0/stream", requiresKey: true },
  { id: "windy", url: "https://api.windy.com/webcams/api/v3/map/clusters?northLat=52&eastLon=4.2&southLat=51.8&westLon=4&zoom=9", requiresKey: true },
  { id: "nasafirms", url: "https://firms.modaps.eosdis.nasa.gov/api/area/csv/VIIRS_NOAA20_NRT/4.0,51.8,4.2,52.0/1", requiresKey: true },
  { id: "noaa-ndbc", url: "https://www.ndbc.noaa.gov/kml/marineobs_as_kml.php", format: "text", maxAgeSeconds: 3 * 3600, validate: (text, now) => { expect(text.includes("<Placemark") && text.includes("<coordinates>"), "expected station placemarks"); return { detail: `${(text.match(/<Placemark>/g) ?? []).length} stations`, time: kmlTime(text, now) }; } },
  { id: "openaq", url: "https://api.openaq.org/v3/locations?bbox=4.0,51.8,4.2,52.0&limit=1", requiresKey: true },
  { id: "safecast", url: "https://api.safecast.org/measurements.json?latitude=51.95&longitude=4.10&distance=10000&per_page=5", maxAgeSeconds: 400 * 86400, validate: (text, now) => { const data = json(text); expect(array(data) && data.length > 0 && Number.isFinite(data[0].value) && data[0].unit && Number.isFinite(data[0].latitude) && Number.isFinite(data[0].longitude), "expected radiation measurements"); return { detail: `${data.length} measurements`, time: latest(data.map((row) => row.captured_at), now) }; } },
  { id: "geocaching", url: "https://www.opencaching.de/okapi/services/caches/shortcuts/search_and_retrieve", requiresKey: true },
  { id: "policeuk", url: "https://data.police.uk/api/crimes-street-dates", maxAgeSeconds: 100 * 86400, validate: (text) => { const data = json(text); expect(array(data) && data.length > 0 && /^\d{4}-\d{2}$/.test(data[0].date), "expected publication months"); return { detail: `latest month ${data[0].date}`, time: Date.parse(`${data[0].date}-01T00:00:00Z`) }; } },
  { id: "smithsonian-gvp", url: "https://services4.arcgis.com/QdHwhlbx61LR3TWb/arcgis/rest/services/GVP_Volcano_List_Holocene_URL/FeatureServer/0/query?where=1%3D1&outFields=Volcano_Number,Volcano_Name,Country,Primary_Volcano_Type,Elevation__m_,Last_Known_Eruption,Region,Subregion,URL&f=geojson&resultRecordCount=1", validate: (text) => { const data = featureCollection(text); expect(data.features.length > 0 && data.features[0].properties?.Volcano_Number && data.features[0].properties?.Volcano_Name, "expected a volcano record"); return { detail: data.features[0].properties.Volcano_Name }; } },
  { id: "usgs-vhp", url: "https://volcanoes.usgs.gov/hans-public/api/volcano/getCapElevated", maxAgeSeconds: 3 * 86400, validate: (text, now) => { const data = json(text); expect(array(data) && data.length > 0 && data[0].vnum && data[0].color_code, "expected volcano alerts"); return { detail: `${data.length} elevated alerts`, time: latest(data.map((row) => row.pubDate ?? row.sent_date_cap), now) }; } },
  { id: "noaa-coops-stations", url: "https://mapservices.weather.noaa.gov/static/rest/services/NOS_Observations/CO_OPS_Stations/FeatureServer/0/query?where=1%3D1&outFields=id,name,state,latitude,longitude,data&f=geojson&resultRecordCount=1", validate: (text) => { const data = featureCollection(text); expect(data.features.length > 0 && data.features[0].properties?.id && Number.isFinite(data.features[0].properties?.latitude), "expected a tide station"); return { detail: data.features[0].properties.name }; } },
  { id: "noaa-coops-level", url: "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?station=8443970&datum=MLLW&units=english&format=json&time_zone=gmt&application=rabbithole_explorer&range=1&product=water_level", maxAgeSeconds: 3 * 3600, validate: (text, now) => { const data = json(text); expect(array(data.data) && data.data.length > 0 && data.data[0].t && data.data[0].v, "expected water-level data"); const last = data.data[data.data.length - 1]; return { detail: `level ${last.v}`, time: validTime(`${last.t.replace(" ", "T")}Z`, now) }; } },
  { id: "noaa-ovation", url: "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json", maxAgeSeconds: 2 * 3600, validate: (text, now) => { const data = json(text); expect(array(data.coordinates) && data.coordinates.length > 0 && data["Observation Time"] && data["Forecast Time"], "expected an OVATION grid"); return { detail: `${data.coordinates.length} grid cells`, time: validTime(data["Observation Time"], now) }; } },
  { id: "rainviewer", url: "https://api.rainviewer.com/public/weather-maps.json", maxAgeSeconds: 1800, validate: (text, now) => { const data = json(text); expect(typeof data.host === "string" && array(data.radar?.past) && data.radar.past.length > 0 && Number.isFinite(data.radar.past[0].time) && data.radar.past[0].path, "expected radar frames"); return { detail: `${data.radar.past.length} past frames`, time: validTime(data.generated * 1000, now) }; } },
];

export const RELAY_ROUTES = [
  { id: "relay-health", path: "/health", format: "text", validate: (text) => { expect(text.trim() === "ok", "unexpected health answer"); return { detail: "relay healthy" }; } },
  { id: "relay-adsblol", path: "/air/adsblol/v2/lat/51.95/lon/4.10/dist/25", maxAgeSeconds: 120, validate: aircraft },
  { id: "relay-adsbfi", path: "/air/adsbfi/api/v3/lat/51.95/lon/4.10/dist/25", maxAgeSeconds: 120, validate: aircraft },
  { id: "relay-adsblol-trace", path: "/air/adsbloltrace/40/trace_full_407462.json", validate: (text) => { const data = json(text); expect(Number.isFinite(data.timestamp) && array(data.trace), "expected a readsb trace"); return { detail: `${data.trace.length} trace points` }; } },
  { id: "relay-ships", path: "/ships", expectedStatus: 426, format: "text", validate: () => ({ detail: "WebSocket endpoint present" }) },
  { id: "relay-windy", path: "/webcams/tile/9/261/167", validate: (text) => { const data = json(text); expect(array(data.cams), "expected webcam rows"); return { detail: `${data.cams.length} webcam rows` }; } },
  { id: "relay-firms", path: "/fires/area/csv/VIIRS_NOAA20_NRT/4.0,51.8,4.2,52.0/1", format: "text", maxAgeSeconds: 26 * 3600, validate: firms },
  { id: "relay-buoys", path: "/buoys/obs", format: "text", maxAgeSeconds: 3 * 3600, validate: (text, now) => { expect(text.includes("<Placemark") && text.includes("<coordinates>"), "expected station placemarks"); return { detail: "NDBC KML", time: kmlTime(text, now) }; } },
  { id: "relay-openaq", path: "/airq/obs/4.0,51.8,4.2,52.0", maxAgeSeconds: 25 * 3600, validate: (text, now) => { const data = featureCollection(text); const measurements = data.features.flatMap((feature) => Object.values(feature.properties ?? {}).filter((value) => object(value) && Number.isFinite(value.v) && value.t)); return { detail: `${data.features.length} stations`, time: latest(measurements.map((value) => value.t), now) }; } },
  { id: "relay-safecast", path: "/safecast/obs/4.0,51.8,4.2,52.0", maxAgeSeconds: 400 * 86400, validate: (text, now) => { const data = featureCollection(text); return { detail: `${data.features.length} measurements`, time: latest(data.features.map((feature) => feature.properties?.captured_at), now) }; } },
  { id: "relay-geocaching", path: "/geocache/near/51.95,4.10,10", validate: (text) => { const data = featureCollection(text); expect(data.features.every((feature) => !("owner" in (feature.properties ?? {}))), "owner name returned by relay"); return { detail: `${data.features.length} geocaches` }; } },
  { id: "relay-status", path: "/status", validate: (text) => { const data = json(text); expect(object(data) && typeof data.viewers === "number", "unexpected status answer"); return { detail: "relay diagnostics" }; } },
  { id: "relay-visitors", path: "/visitors", validate: (text) => { const data = json(text); expect(Number.isFinite(data.total) && array(data.countries), "unexpected visitor counters"); return { detail: `${data.total} page loads` }; } },
  { id: "relay-visit", path: "/visit", method: "GET", expectedStatus: 405, format: "text", validate: () => ({ detail: "visit endpoint present; no counter increment" }) },
];

const sanitize = (value) => String(value ?? "").replace(/([?&](?:consumer_key|key|token|api_key)=)[^&\s]+/gi, "$1[redacted]").replace(/\b(?:consumer_key|api_key|token|key)=([^\s&]+)/gi, "[redacted]").slice(0, 300);

export async function runChecks({ fetchImpl = fetch, now = () => Date.now(), relayUrl = process.env.RELAY_URL ?? "", direct = true, relay = Boolean(relayUrl), slowMs = 7000, sources } = {}) {
  const definitions = sources ?? [
    ...(direct ? DIRECT_SOURCES.map((source) => ({ ...source, kind: "direct", url: source.url })) : []),
    ...(relay && relayUrl ? RELAY_ROUTES.map((source) => ({ ...source, kind: "relay", url: `${relayUrl.replace(/\/$/, "")}${source.path}` })) : []),
  ];
  const results = [];
  for (const source of definitions) {
    const started = now();
    const checkedAt = new Date(started).toISOString();
    let result;
    if (source.requiresKey) {
      result = { verdict: "SKIPPED", message: "needs a key; use the relay check", status: null, durationMs: 0 };
    } else {
      try {
        const response = await fetchImpl(source.url, {
          method: source.method ?? "GET",
          headers: { "user-agent": USER_AGENT, accept: source.format === "text" ? "*/*" : "application/json", ...(source.kind === "relay" ? { origin: SITE_ORIGIN } : {}) },
          signal: AbortSignal.timeout(20000),
        });
        const durationMs = now() - started;
        const body = await response.text();
        if (source.kind === "relay" && response.status === 404) {
          result = { verdict: "DOWN", message: "relay needs deploying or this route is missing", status: response.status, durationMs };
        } else if (response.status === 503 && /key|consumer|map_key/i.test(body)) {
          result = { verdict: "SKIPPED", message: "key missing on relay", status: response.status, durationMs };
        } else if (response.status === 429) {
          result = { verdict: "SLOW", message: "provider rate limit reached", status: response.status, durationMs };
        } else if (source.expectedStatus ? response.status !== source.expectedStatus : !response.ok && !(source.allow404 && response.status === 404)) {
          result = { verdict: "DOWN", message: `HTTP ${response.status}`, status: response.status, durationMs };
        } else if (source.allow404 && response.status === 404) {
          result = { verdict: "OK", message: "no record for the test identifier (valid response)", status: response.status, durationMs };
        } else {
          try {
            const validated = source.validate(body, now()) ?? {};
            const timestamp = validated.time;
            const ageSeconds = Number.isFinite(timestamp) ? Math.max(0, Math.round((now() - timestamp) / 1000)) : null;
            const stale = source.maxAgeSeconds && ageSeconds !== null && ageSeconds > source.maxAgeSeconds;
            result = {
              verdict: stale ? "STALE" : durationMs > (source.slowMs ?? slowMs) ? "SLOW" : "OK",
              message: `${validated.detail ?? "valid answer"}${stale ? `; latest data is ${Math.round(ageSeconds / 3600)} h old` : ""}`,
              status: response.status,
              durationMs,
              ...(ageSeconds === null ? {} : { ageSeconds }),
            };
          } catch (error) {
            result = { verdict: error instanceof FormatError ? "CHANGED FORMAT" : "DOWN", message: sanitize(error.message), status: response.status, durationMs };
          }
        }
      } catch (error) {
        result = { verdict: "DOWN", message: sanitize(error.message), status: null, durationMs: now() - started };
      }
    }
    results.push({ id: source.id, kind: source.kind, url: sanitize(source.url), checkedAt, ...result });
  }
  return { generated: new Date(now()).toISOString(), results };
}

export function printReport(report) {
  const widths = [24, 8, 15, 10, 80];
  const rows = report.results.map((result) => [result.id, result.kind, result.verdict, `${result.durationMs} ms`, result.message]);
  for (const row of [["SOURCE", "KIND", "VERDICT", "TIME", "DETAIL"], ...rows]) {
    console.log(row.map((value, index) => String(value).padEnd(widths[index])).join(" ").trimEnd());
  }
  const counts = {};
  for (const result of report.results) counts[result.verdict] = (counts[result.verdict] ?? 0) + 1;
  console.log(JSON.stringify(counts));
}

async function main() {
  const outputIndex = process.argv.indexOf("--output");
  const output = outputIndex >= 0 ? process.argv[outputIndex + 1] : new URL("../public/data/feed-status.json", import.meta.url);
  const report = await runChecks();
  printReport(report);
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  const failed = report.results.some((result) => !["OK", "SKIPPED"].includes(result.verdict));
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  aggregateCrime,
  allCrimeMonthsMissing,
  clampBox,
  crimeHttpError,
  crimeStreetUrl,
  geocacheSearchUrl,
  openAQLatest,
  openAQLocations,
  parseAircraftResponse,
  parseAurora,
  parseBuoys,
  parseEmscGeoJson,
  parseFirmsCsv,
  parseGeocaches,
  parseOmm,
  parseSafecast,
  parseTideLevel,
  parseTidePredictions,
  parseTideStations,
  parseTrace,
  parseUsgsGeoJson,
  parseUsgsText,
  parseVolcanoAlerts,
  parseVolcanoes,
  parseWeatherMaps,
  parseWindyCams,
  safecastMeasurementsUrl,
} from "../shared/providers.ts";

const rawUrl = (name: string) => new URL(`../tests/contracts/raw/${name}`, import.meta.url);
const rawText = (name: string) => readFileSync(rawUrl(name), "utf8");
const rawJson = (name: string) => JSON.parse(rawText(name));
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${(error as Error).message}`);
  }
}

await test("contract corpus has source links and dates for every raw answer", () => {
  const sources = rawJson("../sources.json") as { capturedOn: string; fixtures: Record<string, { source: string; capture: string }> };
  assert.match(sources.capturedOn, /^\d{4}-\d{2}-\d{2}$/);
  const files = readdirSync(new URL("../tests/contracts/raw/", import.meta.url)).sort();
  assert.deepEqual(Object.keys(sources.fixtures).sort(), files);
  for (const name of files) {
    assert.ok(sources.fixtures[name].source.startsWith("https://"), name);
    assert.ok(["live", "live-redacted", "documentation-format"].includes(sources.fixtures[name].capture), name);
  }
});

await test("UK crime uses all-crime and parses the live central-London answer", () => {
  const url = crimeStreetUrl("https://data.police.uk/api", "51.5,-0.1:51.6,-0.1", "2026-10");
  assert.ok(url.includes("/crimes-street/all-crime?"));
  assert.ok(!url.includes("all-crimes"));
  const aggregated = aggregateCrime(rawJson("crime.json"));
  assert.ok(aggregated.features.length > 0);
  assert.ok(aggregated.features.every((feature) => feature.properties.total >= 5));
  assert.equal(crimeHttpError(503), "more than 10,000 crimes in this area; zoom in");
  assert.equal(crimeHttpError(404), null);
  assert.equal(allCrimeMonthsMissing(3, 3), true);
  assert.equal(allCrimeMonthsMissing(2, 3), false);
});

await test("OpenAQ maps sensorsId through the location sensors and ignores stale values", () => {
  const locations = openAQLocations(rawJson("openaq-locations.json"));
  assert.equal(locations.length, 1);
  const feature = openAQLatest(rawJson("openaq-latest.json"), locations[0], Date.parse("2026-12-23T12:30:00Z"));
  assert.ok(feature);
  assert.equal(feature.properties.pm25.v, 8.4);
  assert.equal(feature.properties.pm25.u, "µg/m³");
  assert.equal(feature.properties.pm25.t, "2026-12-23T12:00:00Z");
  assert.equal(feature.properties.co.u, "ppm");
  assert.equal(openAQLatest(rawJson("openaq-latest.json"), locations[0], Date.parse("2026-12-24T13:00:00Z")), null);
  assert.equal(clampBox("-200,-100,200,100"), "-180,-90,180,90");
});

await test("OKAPI shortcut parameters and keyed-object response match the documentation", () => {
  const url = new URL(geocacheSearchUrl(51.95, 4.1, 12, "contract"));
  assert.equal(url.pathname, "/okapi/services/caches/shortcuts/search_and_retrieve");
  assert.equal(url.searchParams.get("search_method"), "services/caches/search/nearest");
  assert.deepEqual(JSON.parse(url.searchParams.get("search_params")!), { center: "51.95|4.1", radius: 12, limit: 50, status: "Available" });
  assert.equal(url.searchParams.get("retr_method"), "services/caches/geocaches");
  assert.deepEqual(JSON.parse(url.searchParams.get("retr_params")!), { fields: "code|name|location|type|status|difficulty|terrain|size2|founds|url" });
  assert.equal(url.searchParams.get("wrap"), "false");
  const parsed = parseGeocaches(rawJson("geocache.json"));
  assert.equal(parsed.features.length, 1);
  assert.deepEqual(parsed.features[0].geometry.coordinates, [4.479, 51.923]);
  assert.equal(parsed.features[0].properties.size, "small");
  assert.equal(parsed.features[0].properties.url, "https://www.opencaching.de/viewcache.php?wp=OP1A01");
  assert.ok(!JSON.stringify(parsed).includes("owner"));
});

await test("Safecast uses metres, filters to the view and keeps measurements without device IDs", () => {
  const url = new URL(safecastMeasurementsUrl("4.0,51.8,4.2,52.0"));
  assert.equal(url.searchParams.get("latitude"), "51.900000");
  assert.equal(url.searchParams.get("longitude"), "4.100000");
  assert.ok(Number(url.searchParams.get("distance")) >= 10000);
  assert.equal(url.searchParams.get("per_page"), "300");
  assert.equal(url.searchParams.has("limit"), false);
  assert.equal(url.searchParams.has("ll"), false);
  const parsed = parseSafecast(rawJson("safecast.json"), "4.0,51.8,4.2,52.0");
  assert.ok(parsed.features.length > 0);
  assert.ok(parsed.features.some((feature) => feature.properties.device === null));
  for (const feature of parsed.features) {
    const [lon, lat] = feature.geometry.coordinates;
    assert.ok(lon >= 4.0 && lon <= 4.2 && lat >= 51.8 && lat <= 52.0);
    assert.ok(feature.properties.captured_at);
    assert.equal(typeof feature.properties.value, "number");
  }
});

await test("aircraft point and trace routes parse provider answers", () => {
  for (const name of ["adsblol.json", "adsbfi.json"]) {
    const records = parseAircraftResponse(rawJson(name));
    assert.ok(records.length > 0, name);
    assert.ok(records.every((record) => typeof record.hex === "string"));
  }
  const path = parseTrace("fff001", rawJson("adsblol-trace.json"));
  assert.equal(path.state, "ok");
  assert.equal(path.coords.length, 2);
  assert.deepEqual(path.coords[0], [4.081, 51.921]);
  assert.equal(path.endT, (1798027200 + 60) * 1000);
  assert.ok(path.departed);
});

await test("Windy v3 map clusters parse current image fallbacks and card links", () => {
  const rows = parseWindyCams(rawJson("windy.json"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0][0], 9001);
  assert.equal(rows[0][8], "https://images.example.invalid/rotterdam-thumbnail.jpg");
  assert.equal(rows[0][9], 640);
  assert.equal(rows[0][11], "https://www.windy.com/webcams/example.invalid");
  assert.equal(rows[0][12], "https://www.windy.com/webcams/example.invalid");
});

await test("FIRMS CSV parses documented columns and rejects a changed header", () => {
  const rows = parseFirmsCsv(rawText("fires.csv"));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].lat, 51.95);
  assert.equal(rows[0].frp, 12.5);
  assert.equal(rows[0].confidence, "high");
  assert.ok(rows[0].acq.includes("12:00 UTC"));
  assert.throws(() => parseFirmsCsv("latitude,longitude\n51.95,4.1"), /columns changed/);
});

await test("NDBC KML live capture parses station fields", () => {
  const parsed = parseBuoys(rawText("buoys.kml"));
  assert.ok(parsed.features.length > 100);
  const first = parsed.features.find((feature) => feature.properties.id === "46108");
  assert.ok(first);
  assert.equal(first.properties.waveFt, 3.3);
  assert.equal(first.properties.waterF, 42.6);
  assert.equal(first.properties.obsTime, "12/23/2026 1130 UTC");
});

await test("USGS GeoJSON and FDSN text live answers parse by documented fields", () => {
  const now = Date.parse("2026-12-23T12:30:00Z");
  const geo = parseUsgsGeoJson(rawJson("usgs.geojson"), now);
  assert.ok(geo.length > 0);
  assert.equal(typeof geo[0].properties.mag, "number");
  assert.equal(geo[0].properties.src, "usgs");
  const text = parseUsgsText(rawText("usgs.txt"), now);
  assert.equal(text.length, 2);
  assert.equal(text[0].properties.id, "us7000u7xj");
  assert.equal(text[0].properties.depth, 10);
  assert.ok(text[0].properties.place.includes("Akureyri"));
});

await test("EMSC live GeoJSON uses unid, flynn_region and depth", () => {
  const features = parseEmscGeoJson(rawJson("emsc.json"), Date.parse("2026-12-23T12:30:00Z"));
  assert.equal(features.length, 1);
  assert.equal(features[0].properties.id, "20261223_0000166");
  assert.equal(features[0].properties.place, "BOSNIA AND HERZEGOVINA");
  assert.equal(features[0].properties.depth, 7);
});

await test("volcano list and alert live answers parse independently", () => {
  const volcanoes = parseVolcanoes(rawJson("volcanoes.json"));
  assert.equal(volcanoes.features.length, 1);
  assert.equal(volcanoes.features[0].properties.Volcano_Name, "West Eifel Volcanic Field");
  const alerts = parseVolcanoAlerts(rawJson("volcano-alerts.json"));
  assert.ok(alerts.length > 0);
  assert.ok(alerts.every((alert) => alert.vnum !== undefined && typeof alert.color_code === "string"));
});

await test("NOAA tide station, level and prediction live answers parse", () => {
  const stations = parseTideStations(rawJson("tide-stations.json"));
  assert.equal(stations.features.length, 1);
  assert.equal(stations.features[0].properties.id, "1611400");
  assert.deepEqual(stations.features[0].geometry.coordinates, [-159.3561, 21.9544]);
  const level = parseTideLevel(rawJson("tide-level.json"));
  assert.notEqual(level.level, "—");
  assert.ok(level.when);
  const predictions = parseTidePredictions(rawJson("tide-predictions.json"));
  assert.ok(predictions.length > 0);
  assert.ok(predictions.every((prediction) => prediction.t && prediction.v && ["H", "L"].includes(prediction.type)));
});

await test("NOAA aurora live grid parses times, probabilities and longitude range", () => {
  const raw = rawJson("aurora.json") as { "Forecast Time": string };
  const parsed = parseAurora(raw, 10);
  assert.equal(parsed.forecastTime, raw["Forecast Time"]);
  assert.ok(parsed.features.length > 0);
  assert.ok(parsed.features.every((feature) => feature.properties.prob >= 10));
  assert.ok(parsed.features.every((feature) => feature.geometry.coordinates[0] >= -180 && feature.geometry.coordinates[0] <= 180));
});

await test("RainViewer live timeline parses host and frames and rejects changed formats", () => {
  const parsed = parseWeatherMaps(rawJson("radar.json"));
  assert.equal(parsed.host, "https://tilecache.rainviewer.com");
  assert.ok(parsed.frames.length > 0);
  assert.ok(parsed.frames.every((frame) => frame.path.startsWith("/v2/radar/")));
  assert.throws(() => parseWeatherMaps({ host: "https://tilecache.rainviewer.com", radar: { past: [] } }), /no frames/);
});

await test("CelesTrak live OMM answer parses required orbital fields", () => {
  const rows = parseOmm(rawJson("satellites.json"));
  assert.ok(rows.length > 0);
  assert.equal(rows[0].OBJECT_NAME, "ISS (ZARYA)");
  assert.equal(rows[0].NORAD_CAT_ID, 25544);
  assert.ok(rows[0].MEAN_MOTION > 0);
  assert.throws(() => parseOmm({}), /expected an array/);
});

if (failed) {
  console.error(`${failed} contract test(s) failed`);
  process.exitCode = 1;
} else {
  console.log("All provider contract tests passed");
}

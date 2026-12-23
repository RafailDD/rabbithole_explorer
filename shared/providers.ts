export type ProviderFeature = {
  type: "Feature";
  geometry: { type: "Point"; coordinates: number[] };
  properties: Record<string, any>;
  id?: string | number;
};

export type ProviderCollection = {
  type: "FeatureCollection";
  features: ProviderFeature[];
  [key: string]: any;
};

export type Box = [number, number, number, number];

export interface AdsbRecord {
  hex: string;
  flight?: string;
  t?: string;
  lat?: number;
  lon?: number;
  alt_baro?: number | "ground";
  alt_geom?: number;
  gs?: number;
  track?: number;
  true_heading?: number;
  mag_heading?: number;
  seen_pos?: number;
  [key: string]: unknown;
}

export interface TraceFile {
  timestamp: number;
  trace: [number, number, number, number | "ground" | null, number | null, number | null, number, ...unknown[]][];
}

export interface FlightPath {
  hex: string;
  state: "loading" | "ok" | "none";
  coords: [number, number][];
  endT: number;
  departed?: number;
  since?: number;
}

const record = (value: unknown): Record<string, any> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected an object");
  return value as Record<string, any>;
};

const array = (value: unknown): any[] => {
  if (!Array.isArray(value)) throw new Error("expected an array");
  return value;
};

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

const point = (lon: number, lat: number, properties: Record<string, any>, id?: string | number): ProviderFeature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [lon, lat] },
  properties,
  ...(id === undefined ? {} : { id }),
});

export const collection = (features: ProviderFeature[]): ProviderCollection => ({ type: "FeatureCollection", features });

export function parseBox(value: string): Box {
  const parts = value.split(",").map(Number);
  if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v))) throw new Error("invalid bounding box");
  const [w, s, e, n] = parts as Box;
  if (w < -180 || e > 180 || s < -90 || n > 90 || w > e || s > n) throw new Error("bounding box outside the world");
  return [w, s, e, n];
}

export function clampBox(value: string): string {
  const parts = value.split(",").map(Number);
  if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v))) throw new Error("invalid bounding box");
  const [w, s, e, n] = parts;
  return parseBox([Math.max(-180, w), Math.max(-90, s), Math.min(180, e), Math.min(90, n)].join(",")).join(",");
}

export function crimeStreetUrl(api: string, poly: string, month: string): string {
  return `${api}/crimes-street/all-crime?poly=${poly}&date=${encodeURIComponent(month)}`;
}

export function crimeHttpError(status: number): string | null {
  if (status === 503) return "more than 10,000 crimes in this area; zoom in";
  if ((status < 200 || status >= 300) && status !== 404) return `police.uk answered HTTP ${status}`;
  return null;
}

export function allCrimeMonthsMissing(notFound: number, total: number): boolean {
  return total > 0 && notFound === total;
}

export function aggregateCrime(input: unknown, cellDeg = 0.02, minCell = 5, selected?: string): ProviderCollection {
  const rows = array(input);
  const cells = new Map<string, { lat: number; lon: number; total: number; cats: Record<string, number> }>();
  for (const value of rows) {
    const row = record(value);
    const lat = Number(row.location?.latitude);
    const lon = Number(row.location?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const x = Math.floor(lat / cellDeg);
    const y = Math.floor(lon / cellDeg);
    const key = `${x},${y}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { lat: (x + 0.5) * cellDeg, lon: (y + 0.5) * cellDeg, total: 0, cats: {} };
      cells.set(key, cell);
    }
    cell.total++;
    const category = typeof row.category === "string" && row.category ? row.category : "unknown";
    cell.cats[category] = (cell.cats[category] ?? 0) + 1;
  }
  return collection([...cells.entries()].filter(([, cell]) => cell.total >= minCell).map(([key, cell]) =>
    point(cell.lon, cell.lat, { id: key, total: cell.total, cats: cell.cats, sel: key === selected }, key),
  ));
}

export function parseUsgsGeoJson(input: unknown, now: number, selected?: string): ProviderFeature[] {
  const data = record(input);
  return array(data.features).flatMap((value) => {
    const feature = record(value);
    const p = record(feature.properties ?? {});
    const geometry = record(feature.geometry ?? {});
    if (geometry.type !== "Point" || !Array.isArray(geometry.coordinates) || !finite(p.mag)) return [];
    const id = String(feature.id ?? p.code ?? "");
    return [{
      ...point(Number(geometry.coordinates[0]), Number(geometry.coordinates[1]), {
        id,
        mag: p.mag,
        place: p.place ?? "",
        time: p.time,
        ageH: (now - Number(p.time)) / 3600000,
        depth: finite(geometry.coordinates[2]) ? geometry.coordinates[2] : null,
        magType: p.magType ?? "",
        status: p.status ?? "",
        tsunami: p.tsunami ?? 0,
        felt: p.felt ?? null,
        alert: p.alert ?? null,
        kind: p.type ?? "earthquake",
        url: p.url ?? "",
        src: "usgs",
        sel: id === selected,
      }, id),
      geometry: { type: "Point" as const, coordinates: geometry.coordinates.map(Number) },
    }];
  });
}

export function parseEmscGeoJson(input: unknown, now: number, selected?: string): ProviderFeature[] {
  const data = record(input);
  return array(data.features).flatMap((value) => {
    const feature = record(value);
    const p = record(feature.properties ?? {});
    const geometry = record(feature.geometry ?? {});
    if (geometry.type !== "Point" || !Array.isArray(geometry.coordinates) || !finite(p.mag)) return [];
    const id = String(p.unid ?? feature.id ?? "");
    const time = Date.parse(String(p.time));
    if (!Number.isFinite(time)) return [];
    const depth = Number(p.depth);
    return [point(Number(geometry.coordinates[0]), Number(geometry.coordinates[1]), {
      id,
      mag: p.mag,
      place: p.flynn_region ?? "",
      time,
      ageH: (now - time) / 3600000,
      depth: Number.isFinite(depth) ? depth : null,
      magType: p.magtype ?? "",
      status: "",
      tsunami: 0,
      felt: null,
      alert: null,
      kind: "earthquake",
      url: `https://www.emsc-csem.org/Earthquake/earthquake.php?id=${encodeURIComponent(id)}`,
      src: "emsc",
      sel: id === selected,
    }, id)];
  });
}

export function parseUsgsText(input: string, now: number, selected?: string): ProviderFeature[] {
  const lines = input.split(/\r?\n/).filter((line) => line && !line.startsWith("#"));
  const headerLine = input.split(/\r?\n/).find((line) => line.startsWith("#EventID|"));
  if (!headerLine) throw new Error("USGS text answer has no header");
  const headers = headerLine.slice(1).split("|");
  const column = (name: string) => headers.indexOf(name);
  const required = ["EventID", "Time", "Latitude", "Longitude", "Depth/km", "MagType", "Magnitude", "EventLocationName"];
  if (required.some((name) => column(name) < 0)) throw new Error("USGS text columns changed");
  const out: ProviderFeature[] = [];
  for (const line of lines) {
    const c = line.split("|");
    const lat = Number(c[column("Latitude")]);
    const lon = Number(c[column("Longitude")]);
    const mag = Number(c[column("Magnitude")]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(mag)) continue;
    const rawTime = c[column("Time")];
    const time = Date.parse(/(?:Z|[+-]\d\d:?\d\d)$/.test(rawTime) ? rawTime : `${rawTime}Z`);
    const id = c[column("EventID")];
    const rawDepth = c[column("Depth/km")];
    out.push(point(lon, lat, {
      id,
      mag,
      place: c[column("EventLocationName")] ?? "",
      time,
      ageH: (now - time) / 3600000,
      depth: rawDepth === "" ? null : Number(rawDepth),
      magType: c[column("MagType")] ?? "",
      url: `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(id)}`,
      kind: "earthquake",
      src: "usgs",
      sel: id === selected,
    }, id));
  }
  return out;
}

export function parseAircraftResponse(input: unknown): AdsbRecord[] {
  const data = record(input);
  const rows = data.ac ?? data.aircraft;
  return array(rows).flatMap((value) => {
    const row = record(value);
    return typeof row.hex === "string" && row.hex ? [row as AdsbRecord] : [];
  });
}

export function parseTrace(hex: string, input: unknown): FlightPath {
  const file = record(input) as unknown as TraceFile;
  if (!finite(file.timestamp) || !Array.isArray(file.trace)) throw new Error("invalid trace answer");
  const pts = file.trace.filter((q) => Array.isArray(q) && finite(q[1]) && finite(q[2]));
  if (pts.length === 0) return { hex, state: "none", coords: [], endT: 0 };
  const time = (q: (typeof pts)[number]) => (file.timestamp + q[0]) * 1000;
  let start = 0;
  let tookOff = false;
  for (let i = pts.length - 1; i > 0; i--) {
    if (pts[i - 1][3] === "ground" && pts[i][3] !== "ground") {
      start = i;
      tookOff = true;
      break;
    }
    if ((Number(pts[i][6]) & 2) || pts[i][0] - pts[i - 1][0] > 20 * 60) {
      start = i;
      break;
    }
  }
  const leg = pts.slice(start);
  const first = leg[0];
  const lowStart = finite(first[3]) && first[3] < 8000;
  return {
    hex,
    state: "ok",
    coords: leg.map((q) => [q[2], q[1]]),
    endT: time(leg[leg.length - 1]),
    departed: tookOff || lowStart ? time(first) : undefined,
    since: time(first),
  };
}

const AIR_PARAMS = new Set(["pm25", "pm10", "o3", "no2", "so2", "co"]);

export function openAQLocations(input: unknown): Record<string, any>[] {
  const data = record(input);
  return array(data.results).flatMap((value) => {
    const location = record(value);
    if (!finite(location.id) || !finite(location.coordinates?.latitude) || !finite(location.coordinates?.longitude)) return [];
    if (!Array.isArray(location.sensors)) throw new Error("OpenAQ location has no sensors list");
    return [location];
  });
}

export function openAQLatest(input: unknown, location: Record<string, any>, now: number): ProviderFeature | null {
  const data = record(input);
  const sensors = new Map<number, Record<string, any>>();
  for (const value of location.sensors) {
    const sensor = record(value);
    if (finite(sensor.id)) sensors.set(sensor.id, sensor);
  }
  const values: Record<string, { v: number; t: string; u: string; at: number }> = {};
  let lon = location.coordinates.longitude;
  let lat = location.coordinates.latitude;
  for (const value of array(data.results)) {
    const measurement = record(value);
    const sensor = sensors.get(Number(measurement.sensorsId));
    const parameter = sensor?.parameter?.name;
    const time = Date.parse(String(measurement.datetime?.utc ?? ""));
    if (!sensor || typeof parameter !== "string" || !AIR_PARAMS.has(parameter) || !finite(measurement.value) || !Number.isFinite(time)) continue;
    if (now - time > 24 * 3600000 || time - now > 5 * 60000) continue;
    if (finite(measurement.coordinates?.latitude) && finite(measurement.coordinates?.longitude)) {
      lat = measurement.coordinates.latitude;
      lon = measurement.coordinates.longitude;
    }
    const previous = values[parameter];
    if (!previous || time > previous.at) {
      values[parameter] = { v: measurement.value, t: measurement.datetime.utc, u: String(sensor.parameter.units ?? ""), at: time };
    }
  }
  const properties: Record<string, any> = {
    id: String(location.id),
    name: location.name ?? "",
    locality: location.locality ?? "",
    country: location.country?.code ?? "",
  };
  for (const [name, measurement] of Object.entries(values)) {
    properties[name] = { v: measurement.v, t: measurement.t, u: measurement.u };
  }
  return Object.keys(values).length ? point(lon, lat, properties, String(location.id)) : null;
}

export function geocacheSearchUrl(lat: number, lon: number, radiusKm: number, consumerKey: string): string {
  const q = new URLSearchParams({
    search_method: "services/caches/search/nearest",
    search_params: JSON.stringify({ center: `${lat}|${lon}`, radius: radiusKm, limit: 50, status: "Available" }),
    retr_method: "services/caches/geocaches",
    retr_params: JSON.stringify({ fields: "code|name|location|type|status|difficulty|terrain|size2|founds|url" }),
    wrap: "false",
    consumer_key: consumerKey,
  });
  return `https://www.opencaching.de/okapi/services/caches/shortcuts/search_and_retrieve?${q}`;
}

export function parseGeocaches(input: unknown): ProviderCollection {
  const data = record(input);
  const features: ProviderFeature[] = [];
  for (const [key, value] of Object.entries(data)) {
    if (value === null) continue;
    const cache = record(value);
    if (cache.status && cache.status !== "Available") continue;
    const location = String(cache.location ?? "").split("|");
    const lat = Number(location[0]);
    const lon = Number(location[1]);
    if (location.length !== 2 || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const id = String(cache.code ?? key);
    features.push(point(lon, lat, {
      id,
      name: cache.name ?? "",
      type: cache.type ?? "",
      status: cache.status ?? "Available",
      difficulty: finite(cache.difficulty) ? cache.difficulty : null,
      terrain: finite(cache.terrain) ? cache.terrain : null,
      size: cache.size2 ?? "",
      founds: finite(cache.founds) ? cache.founds : 0,
      url: typeof cache.url === "string" ? cache.url : "",
    }, id));
  }
  return collection(features);
}

export function safecastMeasurementsUrl(input: string): string {
  const [w, s, e, n] = parseBox(input);
  const lat = (s + n) / 2;
  const lon = (w + e) / 2;
  const dLatM = (n - s) * 111200;
  const dLonM = (e - w) * 111200 * Math.cos((lat * Math.PI) / 180);
  const distance = Math.max(10000, Math.round(Math.hypot(dLatM, dLonM) / 2 * 1.2));
  const q = new URLSearchParams({ latitude: lat.toFixed(6), longitude: lon.toFixed(6), distance: String(distance), per_page: "300" });
  return `https://api.safecast.org/measurements.json?${q}`;
}

export function parseSafecast(input: unknown, bbox: string): ProviderCollection {
  const [w, s, e, n] = parseBox(bbox);
  const latest = new Map<string, Record<string, any>>();
  for (const value of array(input)) {
    const measurement = record(value);
    const lat = Number(measurement.latitude);
    const lon = Number(measurement.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < w || lon > e || lat < s || lat > n || !finite(measurement.value)) continue;
    const device = finite(measurement.device_id) ? measurement.device_id : null;
    const id = finite(measurement.id) ? measurement.id : null;
    const key = device !== null ? `device:${device}` : `measurement:${id ?? `${lon},${lat},${measurement.captured_at}`}`;
    const previous = latest.get(key);
    if (!previous || String(measurement.captured_at ?? "") > String(previous.captured_at ?? "")) latest.set(key, measurement);
  }
  const features = [...latest.values()].sort((a, b) => String(b.captured_at ?? "").localeCompare(String(a.captured_at ?? ""))).slice(0, 100).map((m) => {
    const device = finite(m.device_id) ? m.device_id : null;
    const id = finite(m.id) ? m.id : null;
    return point(Number(m.longitude), Number(m.latitude), {
      id: String(device ?? id ?? ""),
      device,
      measurement: id,
      value: m.value,
      unit: typeof m.unit === "string" ? m.unit : "",
      captured_at: m.captured_at ?? "",
    }, String(device ?? id ?? ""));
  });
  return collection(features);
}

export function parseFirmsCsv(input: string): Record<string, any>[] {
  const lines = input.trim().split(/\r?\n/).filter(Boolean);
  if (!lines.length) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  const required = ["latitude", "longitude", "frp", "confidence", "acq_date", "acq_time", "satellite"];
  if (required.some((name) => !headers.includes(name))) throw new Error("FIRMS CSV columns changed");
  const column = (name: string) => headers.indexOf(name);
  const out: Record<string, any>[] = [];
  for (const line of lines.slice(1)) {
    const c = line.split(",");
    const lat = Number(c[column("latitude")]);
    const lon = Number(c[column("longitude")]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const rawTime = (c[column("acq_time")] ?? "").padStart(4, "0");
    out.push({
      lat,
      lon,
      frp: Number(c[column("frp")]) || 0,
      confidence: (c[column("confidence")] ?? "").toLowerCase() || "nominal",
      acq: `${c[column("acq_date")] ?? ""} ${rawTime.slice(0, 2)}:${rawTime.slice(2, 4)} UTC`.trim(),
      satellite: c[column("satellite")] ?? "",
    });
  }
  return out;
}

export function parseAurora(input: unknown, min: number, selected?: string): { features: ProviderFeature[]; forecastTime: string; observationTime: string } {
  const data = record(input);
  const forecastTime = String(data["Forecast Time"] ?? "");
  const observationTime = String(data["Observation Time"] ?? "");
  const features: ProviderFeature[] = [];
  array(data.coordinates).forEach((value, i) => {
    const row = array(value);
    const rawLon = Number(row[0]);
    const lat = Number(row[1]);
    const probability = Number(row[2]);
    if (![rawLon, lat, probability].every(Number.isFinite) || probability < min) return;
    let lon = rawLon;
    if (lon > 180) lon -= 360;
    if (lon < -180) lon += 360;
    const id = String(i);
    features.push(point(lon, lat, { id, prob: Math.round(probability), sel: id === selected }, id));
  });
  return { features, forecastTime, observationTime };
}

export function parseWeatherMaps(input: unknown): { host: string; frames: { time: number; path: string }[] } {
  const data = record(input);
  if (typeof data.host !== "string" || !data.host.startsWith("https://")) throw new Error("RainViewer host changed");
  const radar = record(data.radar);
  const frames = [...array(radar.past), ...(radar.nowcast ? array(radar.nowcast) : [])].flatMap((value) => {
    const frame = record(value);
    return finite(frame.time) && typeof frame.path === "string" ? [{ time: frame.time, path: frame.path }] : [];
  });
  if (!frames.length) throw new Error("RainViewer returned no frames");
  return { host: data.host, frames };
}

export function parseOmm(input: unknown): Record<string, any>[] {
  return array(input).flatMap((value) => {
    const row = record(value);
    if (typeof row.OBJECT_NAME !== "string" || typeof row.OBJECT_ID !== "string" || !finite(row.NORAD_CAT_ID) || typeof row.EPOCH !== "string" || !finite(row.MEAN_MOTION) || row.MEAN_MOTION <= 0 || !finite(row.INCLINATION)) return [];
    return [row];
  });
}

export function parseVolcanoes(input: unknown): ProviderCollection {
  const data = record(input);
  const features = array(data.features).flatMap((value) => {
    const feature = record(value);
    const p = record(feature.properties ?? {});
    const geometry = record(feature.geometry ?? {});
    if (geometry.type !== "Point" || !Array.isArray(geometry.coordinates) || p.Volcano_Number === undefined) return [];
    return [point(Number(geometry.coordinates[0]), Number(geometry.coordinates[1]), { ...p }, String(p.Volcano_Number))];
  });
  return collection(features);
}

export function parseVolcanoAlerts(input: unknown): Record<string, any>[] {
  return array(input).flatMap((value) => {
    const row = record(value);
    return row.vnum !== undefined && typeof row.color_code === "string" ? [row] : [];
  });
}

export function parseTideStations(input: unknown): ProviderCollection {
  const data = record(input);
  const features = array(data.features).flatMap((value) => {
    const feature = record(value);
    const p = record(feature.properties ?? {});
    const geometry = record(feature.geometry ?? {});
    const coordinates = Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    const lat = Number(p.latitude ?? coordinates[1]);
    const lon = Number(p.longitude ?? coordinates[0]);
    if (p.id === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    return [point(lon, lat, { id: String(p.id), name: p.name ?? "", state: p.state ?? "", data: p.data ?? "" }, String(p.id))];
  });
  return collection(features);
}

export function parseTideLevel(input: unknown): { level: string; when: string; error: string } {
  const data = record(input);
  const rows = data.data ? array(data.data) : [];
  const last = rows.length ? record(rows[rows.length - 1]) : null;
  return { level: last?.v ?? "—", when: last?.t ?? "", error: data.error?.message ?? "" };
}

export function parseTidePredictions(input: unknown): { t: string; v: string; type: string }[] {
  const data = record(input);
  if (data.error) return [];
  return (data.predictions ? array(data.predictions) : []).flatMap((value) => {
    const row = record(value);
    return typeof row.t === "string" && typeof row.v === "string" ? [{ t: row.t, v: row.v, type: String(row.type ?? "") }] : [];
  });
}

export type WebcamRow = [number, number, number, number, string, string, number, string, string, number, number, string, string, string];

export function parseWindyCams(input: unknown): WebcamRow[] {
  return array(input).flatMap((value) => {
    const cam = record(value);
    const location = record(cam.location ?? {});
    if (!finite(cam.webcamId) || !finite(location.latitude) || !finite(location.longitude)) return [];
    const images = record(cam.images ?? {});
    const current = record(images.current ?? {});
    const sizes = record(images.sizes ?? {});
    const preview = String(current.preview ?? current.thumbnail ?? current.icon ?? "");
    const sizeKey = current.preview ? "preview" : current.thumbnail ? "thumbnail" : "icon";
    const size = record(sizes[sizeKey] ?? {});
    const player = record(cam.player ?? {});
    const urls = record(cam.urls ?? {});
    const row: WebcamRow = [
      cam.webcamId,
      location.longitude,
      location.latitude,
      finite(cam.clusterSize) ? cam.clusterSize : 1,
      String(cam.title ?? ""),
      [location.city, location.region, location.country].filter(Boolean).join(", "),
      cam.status === "active" ? 1 : 0,
      String(cam.lastUpdatedOn ?? ""),
      preview,
      finite(size.width) ? size.width : 0,
      finite(size.height) ? size.height : 0,
      String(player.day ?? ""),
      String(urls.detail ?? ""),
      String(urls.provider ?? ""),
    ];
    return [row];
  });
}

const xmlDecode = (value: string) => value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
  const lower = entity.toLowerCase();
  if (lower === "amp") return "&";
  if (lower === "lt") return "<";
  if (lower === "gt") return ">";
  if (lower === "quot") return '"';
  if (lower === "apos") return "'";
  const code = lower.startsWith("#x") ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
  return Number.isFinite(code) ? String.fromCodePoint(code) : match;
});

const xmlTag = (block: string, name: string) => {
  const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  if (!match) return "";
  return xmlDecode(match[1].replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
};

export function parseBuoys(input: string, selected?: string): ProviderCollection {
  const features: ProviderFeature[] = [];
  for (const match of input.matchAll(/<Placemark\b[\s\S]*?<\/Placemark>/gi)) {
    const block = match[0];
    const id = xmlTag(block, "name");
    const snippet = xmlTag(block, "Snippet");
    const rawDescription = block.match(/<description(?:\s[^>]*)?>([\s\S]*?)<\/description>/i)?.[1] ?? "";
    const description = xmlDecode(rawDescription.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "));
    const coordinates = xmlTag(block, "coordinates").split(",");
    const lon = Number(coordinates[0]);
    const lat = Number(coordinates[1]);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const field = (label: string) => {
      const found = description.match(new RegExp(`${label}:\\s*([\\d.]+)`, "i"));
      return found ? Number(found[1]) : null;
    };
    const wind = description.match(/Winds:[^\d]*([\d.]+)\s*kts/i);
    const time = description.match(/(\d{2}\/\d{2}\/\d{4} \d{4} UTC)/);
    features.push(point(lon, lat, {
      id,
      name: snippet.replace(/^Station [^-]+- /, "") || id,
      org: description.split("\n")[0]?.trim() ?? "",
      obsTime: time?.[1] ?? "",
      waveFt: field("Significant Wave Height"),
      waterF: field("Water Temperature"),
      windKt: wind ? Number(wind[1]) : null,
      sel: id === selected,
    }, id));
  }
  return collection(features);
}

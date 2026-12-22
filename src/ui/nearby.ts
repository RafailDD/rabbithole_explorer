import type { GeoJSONSource, Map as MlMap } from "maplibre-gl";
import type { OMMJsonObject } from "satellite.js";
import SatWorker from "../layers/sat.worker?worker";
import { FEED_MODE, fixtureUrl } from "../config";
import { bearingDeg, compass16, distanceKm, lookAngles } from "../geo";
import type { LayerRegistry } from "../layers/registry";
import { relayUrl } from "../relay";
import { loadString } from "../storage";
import { buildCard, showDetails } from "./details";

// "What's around here?" (step 21): pick a point (button + map click, right-click, long-press,
// or "Use my location" which asks the browser only when pressed) and get one card listing
// what is near it, sorted by distance with a direction. The picked point stays in memory:
// never stored, never put in the URL. Each source is a one-time lookup (the ethics rule's
// exception for a button press); a failing source shows one short line and never blocks the
// others. Fixtures mode reads the saved samples, so the card works offline.

interface Item {
  layer: string; // layer to switch on when the row is clicked
  label: string;
  lon: number;
  lat: number;
  km: number;
  bearing: number;
  extra?: string;
}

interface SourceResult {
  items: Item[];
  note?: string; // e.g. the aurora chance overhead
  none?: string; // shown when a source found nothing nearby
}

interface Source {
  id: string;
  run: (lat: number, lon: number, signal: AbortSignal) => Promise<SourceResult>;
}

const SAT_GROUPS_KEY = "rhe.sats.groups";
const SAT_DEFAULT_GROUPS = ["stations", "gps-ops", "weather"];
const SAT_CACHE_MS = 2 * 3600 * 1000;
const CELESTRAK = "https://celestrak.org/NORAD/elements/gp.php";
const GVP_URL =
  "https://services4.arcgis.com/QdHwhlbx61LR3TWb/arcgis/rest/services/GVP_Volcano_List_Holocene_URL/FeatureServer/0/query" +
  "?where=1%3D1&outFields=Volcano_Number,Volcano_Name,Country,Primary_Volcano_Type,Elevation__m_,Last_Known_Eruption,Region,Subregion,URL&f=geojson";
const TIDES_URL =
  "https://mapservices.weather.noaa.gov/static/rest/services/NOS_Observations/CO_OPS_Stations/FeatureServer/0/query" +
  "?where=1%3D1&outFields=id,name,state,latitude,longitude,data&f=geojson";
const OVATION_URL = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json";

async function fetchJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Short, single-line error text for a failing source. */
function shortMsg(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/\s+/g, " ").trim().slice(0, 90);
}

function mkItem(layer: string, label: string, lon: number, lat: number, lat0: number, lon0: number, extra?: string): Item {
  return { layer, label, lon, lat, km: distanceKm(lat0, lon0, lat, lon), bearing: bearingDeg(lat0, lon0, lat, lon), extra };
}

const byDistance = (a: Item, b: Item) => a.km - b.km;
const fmtKm = (km: number) => (km < 10 ? km.toFixed(1) : String(Math.round(km)));

// ---- the sources, one per data type ----

const quakes: Source = {
  id: "Earthquakes",
  run: async (lat, lon, signal) => {
    let feats: { properties?: Record<string, unknown>; geometry?: { coordinates?: number[] } }[] = [];
    if (FEED_MODE === "fixtures") {
      const fc = await fetchJson<{ features?: typeof feats }>(fixtureUrl("quakes-usgs-2.5_week.geojson"), signal);
      feats = fc.features ?? [];
    } else {
      const start = new Date(Date.now() - 7 * 3600 * 1000 * 24).toISOString();
      const url =
        "https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson" +
        `&latitude=${lat}&longitude=${lon}&maxradiuskm=300&minmagnitude=2.5&starttime=${encodeURIComponent(start)}&orderby=time&limit=10`;
      const fc = await fetchJson<{ features?: typeof feats }>(url, signal);
      feats = fc.features ?? [];
    }
    const items: Item[] = [];
    for (const f of feats) {
      const c = f.geometry?.coordinates;
      const p = f.properties ?? {};
      if (!c || typeof c[0] !== "number" || typeof c[1] !== "number") continue;
      const km = distanceKm(lat, lon, c[1], c[0]);
      if (km > 300) continue;
      const place = String(p.place ?? "earthquake").slice(0, 60);
      items.push(mkItem("quakes", `M${Number(p.mag ?? 0).toFixed(1)} · ${place}`, c[0], c[1], lat, lon));
    }
    items.sort(byDistance);
    return { items: items.slice(0, 5), none: "no M2.5+ earthquakes within 300 km this week" };
  },
};

const volcanoes: Source = {
  id: "Volcanoes",
  run: async (lat, lon, signal) => {
    const fc = await fetchJson<{ features?: { properties?: Record<string, unknown>; geometry?: { coordinates?: number[] } }[] }>(
      FEED_MODE === "fixtures" ? fixtureUrl("volcanoes-sample.json") : GVP_URL,
      signal,
    );
    const items: Item[] = [];
    for (const f of fc.features ?? []) {
      const c = f.geometry?.coordinates;
      const p = f.properties ?? {};
      if (!c || typeof c[0] !== "number" || typeof c[1] !== "number") continue;
      const km = distanceKm(lat, lon, c[1], c[0]);
      if (km > 500) continue;
      items.push(mkItem("volcanoes", `${String(p.Volcano_Name ?? "volcano")} (${String(p.Country ?? "")})`, c[0], c[1], lat, lon));
    }
    items.sort(byDistance);
    return { items: items.slice(0, 5), none: "no volcanoes within 500 km" };
  },
};

const tides: Source = {
  id: "Tide stations",
  run: async (lat, lon, signal) => {
    const fc = await fetchJson<{ features?: { properties?: Record<string, unknown>; geometry?: { coordinates?: number[] } }[] }>(
      FEED_MODE === "fixtures" ? fixtureUrl("tide-stations-sample.json") : TIDES_URL,
      signal,
    );
    const items: Item[] = [];
    for (const f of fc.features ?? []) {
      const c = f.geometry?.coordinates;
      const p = f.properties ?? {};
      if (!c || typeof c[0] !== "number" || typeof c[1] !== "number") continue;
      const km = distanceKm(lat, lon, c[1], c[0]);
      if (km > 200) continue;
      items.push(mkItem("tides", `Tide station · ${String(p.name ?? "")}`, c[0], c[1], lat, lon));
    }
    items.sort(byDistance);
    return { items: items.slice(0, 3), none: "no tide stations within 200 km (NOAA covers the US)" };
  },
};

const lora: Source = {
  id: "LoRa gateways",
  run: async (lat, lon, signal) => {
    const url = new URL("data/lora-gateways.json", document.baseURI).href;
    const snap = await fetchJson<{ rows?: [number, number, number, ...unknown[]][] }>(url, signal);
    const items: Item[] = [];
    for (const r of snap.rows ?? []) {
      const km = distanceKm(lat, lon, r[1], r[0]);
      if (km > 30) continue;
      items.push(mkItem("lora", `LoRa gateway${r[2] ? " (online)" : ""}`, r[0], r[1], lat, lon));
    }
    items.sort(byDistance);
    return { items: items.slice(0, 5), none: "no LoRa gateways within 30 km" };
  },
};

const satellites: Source = {
  id: "Satellites",
  run: async (lat, lon, signal) => {
    const groups = (loadString(SAT_GROUPS_KEY) ?? SAT_DEFAULT_GROUPS.join(",")).split(",").filter(Boolean);
    const sats: { id: string; name: string; omm: OMMJsonObject }[] = [];
    for (const group of groups) {
      let data: OMMJsonObject[] = [];
      if (FEED_MODE === "fixtures") {
        data = await fetchJson(fixtureUrl(`sats-${group}.json`), signal);
      } else {
        const cacheKey = `rhe.sats.cache.${group}`;
        let cached: { t: number; data: OMMJsonObject[] } | undefined;
        try {
          const raw = loadString(cacheKey);
          if (raw) cached = JSON.parse(raw) as { t: number; data: OMMJsonObject[] };
        } catch {
          cached = undefined;
        }
        if (cached && Array.isArray(cached.data) && Date.now() - cached.t < SAT_CACHE_MS) data = cached.data;
        else {
          // Same cache the layer uses, so CelesTrak's one-download-per-2-hours policy holds.
          data = await fetchJson(`${CELESTRAK}?GROUP=${encodeURIComponent(group)}&FORMAT=json`, signal);
          try {
            localStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), data }));
          } catch {
            /* full or blocked: the lookup still works */
          }
        }
      }
      for (const omm of data) {
        sats.push({ id: String(omm.NORAD_CAT_ID), name: String(omm.OBJECT_NAME ?? "satellite").trim(), omm });
      }
    }
    if (!sats.length) return { items: [], none: "no satellites above the horizon right now" };
    // Propagate in the same worker chunk the layer uses (no extra bundle), one tick, then gone.
    const positions = await tickOnce(sats, signal);
    const items: Item[] = [];
    for (const s of sats) {
      const p = positions.get(s.id);
      if (!p) continue;
      const la = lookAngles(lat, lon, 0, p[1], p[0], p[2]);
      if (la.elevationDeg <= 5) continue; // above the horizon only
      items.push({ layer: "sats", label: s.name, lon: p[0], lat: p[1], km: la.rangeKm, bearing: la.azimuthDeg, extra: `${Math.round(la.elevationDeg)}° up` });
    }
    items.sort(byDistance);
    return { items: items.slice(0, 5), none: "no satellites above the horizon right now" };
  },
};

/** One propagation tick in a short-lived satellite worker; resolves id → [lon, lat, altKm]. */
function tickOnce(sats: { id: string; name: string; omm: OMMJsonObject }[], signal: AbortSignal): Promise<Map<string, [number, number, number]>> {
  return new Promise((resolve, reject) => {
    const worker = new SatWorker();
    const timer = setTimeout(() => done(() => reject(new Error("satellite worker timed out"))), 15000);
    const onAbort = () => done(() => reject(new Error("aborted")));
    function done(fn: () => void) {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      worker.terminate();
      fn();
    }
    signal.addEventListener("abort", onAbort);
    worker.onmessage = (e: MessageEvent) => {
      const m = e.data as { type?: string; ids?: string[]; data?: Float64Array };
      if (m?.type !== "positions" || !m.ids || !m.data) return;
      const out = new Map<string, [number, number, number]>();
      m.ids.forEach((id, i) => out.set(id, [m.data![i * 4], m.data![i * 4 + 1], m.data![i * 4 + 2]]));
      done(() => resolve(out));
    };
    worker.onerror = () => done(() => reject(new Error("satellite worker failed")));
    worker.postMessage({ type: "set", sats });
    worker.postMessage({ type: "tick", time: Date.now() });
  });
}

const aurora: Source = {
  id: "Aurora",
  run: async (lat, lon, signal) => {
    const data = await fetchJson<{ coordinates?: [number, number, number][] }>(
      FEED_MODE === "fixtures" ? fixtureUrl("ovation-sample.json") : OVATION_URL,
      signal,
    );
    let best = -1;
    let bestKm = Infinity;
    for (const [lon0, clat, prob] of data.coordinates ?? []) {
      const clon = lon0 > 180 ? lon0 - 360 : lon0;
      const km = distanceKm(lat, lon, clat, clon);
      if (km < bestKm) {
        bestKm = km;
        best = prob;
      }
    }
    const prob = bestKm <= 250 && best >= 0 ? best : 0;
    return { items: [], note: `Aurora chance overhead: ${prob}% (OVATION nowcast)` };
  },
};

const aircraft: Source = {
  id: "Aircraft",
  run: async (lat, lon, signal) => {
    let ac: Record<string, unknown>[] = [];
    if (FEED_MODE === "fixtures") {
      const data = await fetchJson<{ ac?: Record<string, unknown>[] }>(fixtureUrl("aircraft-adsblol.json"), signal);
      ac = data.ac ?? [];
    } else {
      const feed = loadString("rhe.air.feed") === "adsbfi" ? "adsbfi/api/v3" : "adsblol/v2";
      const data = await fetchJson<{ ac?: Record<string, unknown>[] }>(
        `${relayUrl()}/air/${feed}/lat/${lat}/lon/${lon}/dist/54`, // 54 nm ≈ 100 km
        signal,
      );
      ac = data.ac ?? [];
    }
    const items: Item[] = [];
    for (const a of ac) {
      if (typeof a.lat !== "number" || typeof a.lon !== "number") continue;
      const km = distanceKm(lat, lon, a.lat, a.lon);
      if (km > 100) continue;
      const flight = String(a.flight ?? "").trim();
      const alt = a.alt_baro === "ground" ? "on the ground" : `FL${Math.round(Number(a.alt_baro ?? 0) / 100)}`;
      items.push(mkItem("air", `${flight || String(a.hex ?? "aircraft").toUpperCase()} · ${alt}`, a.lon, a.lat, lat, lon));
    }
    items.sort(byDistance);
    return { items: items.slice(0, 5), none: "no aircraft within 100 km" };
  },
};

const ships: Source = {
  id: "Ships",
  run: async (lat, lon, signal) => {
    let rows: [number, number, number, ...unknown[]][] = [];
    if (FEED_MODE === "fixtures") {
      const data = await fetchJson<{ ships?: typeof rows }>(fixtureUrl("ships-sample.json"), signal);
      rows = data.ships ?? [];
    } else {
      rows = await oneTimeShips(lat, lon, signal);
    }
    const items: Item[] = [];
    for (const r of rows) {
      const km = distanceKm(lat, lon, r[2], r[1]);
      if (km > 50) continue;
      const name = String(r[7] ?? "").trim();
      items.push(mkItem("ships", name ? `Ship · ${name}` : `Ship · MMSI ${r[0]}`, r[1], r[2], lat, lon));
    }
    items.sort(byDistance);
    return { items: items.slice(0, 5), none: "no ships within 50 km" };
  },
};

/** One-time ship lookup: open the relay's socket, ask for a small box, collect ~4 s, close. */
function oneTimeShips(lat: number, lon: number, signal: AbortSignal): Promise<[number, number, number, ...unknown[]][]> {
  return new Promise((resolve, reject) => {
    const relay = relayUrl();
    let ws: WebSocket;
    try {
      ws = new WebSocket(`${relay.replace(/^http/, "ws")}/ships`);
    } catch {
      reject(new Error("bad relay address"));
      return;
    }
    const rows = new Map<number, [number, number, number, ...unknown[]]>();
    const timer = setTimeout(() => finish(new Error("no answer from the relay")), 9000);
    let collect: number | undefined;
    let done = false;
    function finish(err?: Error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (collect !== undefined) clearTimeout(collect);
      signal.removeEventListener("abort", onAbort);
      try {
        ws.close(1000, "lookup done");
      } catch {
        /* already closed */
      }
      if (err) reject(err);
      else resolve([...rows.values()]);
    }
    function onAbort() {
      finish(new Error("aborted"));
    }
    signal.addEventListener("abort", onAbort);
    const box = [Math.max(-180, lon - 0.5), Math.max(-90, lat - 0.5), Math.min(180, lon + 0.5), Math.min(90, lat + 0.5)];
    ws.onopen = () => {
      ws.send(JSON.stringify({ box }));
      collect = window.setTimeout(() => finish(), 4500); // collect reports for ~4 s, then close
    };
    ws.onmessage = (e) => {
      let m: { t?: string; ships?: [number, number, number, ...unknown[]][] };
      try {
        m = JSON.parse(String(e.data));
      } catch {
        return;
      }
      if (m.t === "hello") ws.send(JSON.stringify({ box }));
      else if (m.t === "ships" && m.ships) for (const r of m.ships) rows.set(r[0], r);
      else if (m.t === "status" && rows.size === 0) finish(new Error("relay has no ship data"));
    };
    ws.onerror = () => finish(new Error(`relay not reachable at ${relay}`));
    ws.onclose = () => finish(rows.size ? undefined : new Error(`relay not reachable at ${relay}`));
  });
}

const SOURCES: Source[] = [quakes, volcanoes, tides, lora, satellites, aurora, aircraft, ships];

// ---- the UI ----

export function buildNearby(map: MlMap, registry: LayerRegistry): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "nearby";
  const pickBtn = document.createElement("button");
  pickBtn.id = "nearby-btn";
  pickBtn.textContent = "What's around here?";
  pickBtn.title = "Pick a point on the map (or right-click / long-press it)";
  const locBtn = document.createElement("button");
  locBtn.id = "nearby-geolocate";
  locBtn.textContent = "Use my location";
  locBtn.title = "Ask the browser for your location, once, only when pressed";
  const status = document.createElement("div");
  status.id = "nearby-status";
  status.className = "nearby-status";
  wrap.append(pickBtn, locBtn, status);

  // The picked point's pin (a GeoJSON source, like the search pin: no DOM markers).
  map.addSource("nearby-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "nearby-pin",
    type: "circle",
    source: "nearby-src",
    paint: { "circle-radius": 7, "circle-color": "#ff0080", "circle-stroke-width": 2, "circle-stroke-color": "#0a0a0a" },
  });
  const setPin = (lon: number, lat: number) => {
    (map.getSource("nearby-src") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: [{ type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] }, properties: {} }],
    });
  };
  const clearPin = () => {
    (map.getSource("nearby-src") as GeoJSONSource).setData({ type: "FeatureCollection", features: [] });
  };

  let armed = false;
  let suppressClickUntil = 0;
  let controller: AbortController | undefined;
  const owner = { onDetailsClosed: () => clearPin() };

  const setArmed = (on: boolean) => {
    armed = on;
    pickBtn.textContent = on ? "Click the map…" : "What's around here?";
    pickBtn.classList.toggle("armed", on);
    map.getCanvas().style.cursor = on ? "crosshair" : "";
    status.textContent = on ? "Click anywhere on the map to pick that point." : "";
  };

  const pick = (lon: number, lat: number) => {
    setArmed(false);
    setPin(lon, lat);
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    const card = buildCard("What's around here?", [["Point", `${lat.toFixed(3)}, ${lon.toFixed(3)}`]]);
    const list = document.createElement("div");
    list.className = "nearby-list";
    const notes = document.createElement("div");
    notes.className = "nearby-notes";
    card.append(notes, list);
    showDetails(owner, card);
    list.append(child("div", "nearby-note", "Looking around…"));

    interface Row {
      item?: Item;
      text: string;
      cls: string;
      km?: number;
    }
    const rows: Row[] = [];
    const render = () => {
      list.replaceChildren();
      const items = rows.filter((r) => r.item).sort((a, b) => (a.km ?? 0) - (b.km ?? 0));
      const others = rows.filter((r) => !r.item);
      if (!items.length && !others.length) list.append(child("div", "nearby-note", "Looking around…"));
      for (const r of items) {
        const b = document.createElement("button");
        b.className = "nearby-row";
        b.dataset.layer = r.item!.layer;
        b.dataset.km = (r.km ?? 0).toFixed(2);
        b.dataset.lon = String(r.item!.lon);
        b.dataset.lat = String(r.item!.lat);
        b.textContent = `${r.item!.label} — ${fmtKm(r.item!.km)} km ${compass16(r.item!.bearing)}${r.item!.extra ? ` · ${r.item!.extra}` : ""}`;
        b.title = `Fly there and turn on ${r.item!.layer}`;
        b.addEventListener("click", () => {
          registry.setEnabled(r.item!.layer, true);
          map.flyTo({ center: [r.item!.lon, r.item!.lat], zoom: Math.max(map.getZoom(), 8) });
        });
        list.append(b);
      }
      for (const r of others) list.append(child("div", r.cls, r.text));
    };

    for (const src of SOURCES) {
      src
        .run(lat, lon, signal)
        .then((res) => {
          if (signal.aborted) return;
          if (res.note) notes.append(child("div", "nearby-note", res.note));
          if (!res.items.length && res.none) rows.push({ text: `${src.id}: ${res.none}`, cls: "nearby-note" });
          for (const item of res.items) rows.push({ item, text: item.label, cls: "", km: item.km });
          render();
        })
        .catch((err: unknown) => {
          if (signal.aborted) return;
          rows.push({ text: `${src.id}: ${shortMsg(err)}`, cls: "nearby-error" });
          render();
        });
    }
  };

  pickBtn.addEventListener("click", () => setArmed(!armed));

  locBtn.addEventListener("click", () => {
    status.textContent = "Asking the browser for your location…";
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        status.textContent = "";
        pick(pos.coords.longitude, pos.coords.latitude);
      },
      (err) => {
        status.textContent = `Location unavailable: ${err.message}`;
      },
      { timeout: 15000, maximumAge: 60000 },
    );
  });

  // Picking on the map: an armed left-click, a right-click, or a long-press. The capture-phase
  // listener runs before MapLibre's own handlers, so a pick never also selects a layer item.
  const canvas = map.getCanvas();
  const lngLatAt = (e: MouseEvent | Touch): [number, number] => {
    const rect = canvas.getBoundingClientRect();
    const p = map.unproject([e.clientX - rect.left, e.clientY - rect.top]);
    return [p.lng, p.lat];
  };
  canvas.addEventListener(
    "click",
    (e) => {
      if (Date.now() < suppressClickUntil) {
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      if (!armed) return;
      e.stopPropagation();
      e.preventDefault();
      pick(...lngLatAt(e));
    },
    true,
  );
  canvas.addEventListener(
    "contextmenu",
    (e) => {
      e.stopPropagation();
      e.preventDefault();
      pick(...lngLatAt(e));
    },
    true,
  );
  let pressTimer: number | undefined;
  let pressStart: [number, number] | undefined;
  canvas.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    pressStart = [t.clientX, t.clientY];
    pressTimer = window.setTimeout(() => {
      suppressClickUntil = Date.now() + 800;
      pick(...lngLatAt(t));
    }, 600);
  });
  canvas.addEventListener("touchmove", (e) => {
    if (pressStart && Math.hypot(e.touches[0].clientX - pressStart[0], e.touches[0].clientY - pressStart[1]) > 10) {
      window.clearTimeout(pressTimer);
      pressStart = undefined;
    }
  });
  canvas.addEventListener("touchend", () => {
    window.clearTimeout(pressTimer);
    pressStart = undefined;
  });

  return wrap;
}

function child(tag: string, cls: string, text: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
}

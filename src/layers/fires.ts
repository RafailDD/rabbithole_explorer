import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, HttpError, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { relayUrl } from "../relay";
import { loadString, saveString } from "../storage";
import { buildCard, closeDetails, showDetails } from "../ui/details";

// Active wildfire hotspots from NASA FIRMS (LANCE), near real time (NRT, within ~1 h of the
// satellite overpass). FIRMS sends no CORS header and needs a free MAP_KEY, so the request
// goes through our relay (worker/), which holds the key as a secret and caches each bounding
// box for 10 min. The page asks for its current view (padded), last 24 h, and re-asks when the
// map stops moving. US government work (public domain); courtesy credit.

const SRC_KEY = "rhe.fires.source";
const SOURCES: [string, string][] = [
  ["VIIRS_NOAA20_NRT", "VIIRS NOAA-20"],
  ["VIIRS_NOAA21_NRT", "VIIRS NOAA-21"],
  ["VIIRS_SNPP_NRT", "VIIRS S-NPP"],
  ["MODIS_NRT", "MODIS"],
];

interface FireRow {
  lat: number;
  lon: number;
  frp: number;
  confidence: string;
  acq: string; // "YYYY-MM-DD HH:MM"
  satellite: string;
}

export class FiresLayer extends DataLayer {
  readonly id = "fires";
  readonly label = "Wildfires";
  readonly credit = "Wildfires: NASA FIRMS";
  protected readonly pollMs = 15 * 60 * 1000;

  private source = loadString(SRC_KEY) ?? "VIIRS_NOAA20_NRT";
  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["nasafirms"];
  }

  renderSettings(changed: () => void): HTMLElement | null {
    const wrap = document.createElement("div");
    wrap.className = "setting";
    const sel = document.createElement("select");
    sel.id = "fires-source";
    for (const [value, text] of SOURCES) {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = text;
      o.selected = value === this.source;
      sel.append(o);
    }
    sel.addEventListener("change", () => {
      this.source = sel.value;
      saveString(SRC_KEY, sel.value);
      closeDetails(this);
      this.refreshSoon(0);
      changed();
    });
    wrap.append("satellite ", sel, " · last 24 h");
    return wrap;
  }

  /** Current view as a FIRMS bounding box "w,s,e,n", padded to at least 1° × 1°. */
  private viewBox(): string {
    const b = this.map.getBounds();
    const w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth();
    const cw = Math.max(1, e - w), ch = Math.max(1, n - s);
    const padW = (cw - (e - w)) / 2, padS = (ch - (n - s)) / 2;
    return [w - padW, s - padS, e + padW, n + padS].map((v) => v.toFixed(3)).join(",");
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    let rows: FireRow[];
    if (FEED_MODE === "fixtures") {
      rows = parseCsv(await (await fetch(fixtureUrl("fires-sample.csv"), { signal })).text());
    } else {
      const relay = relayUrl();
      const res = await fetch(`${relay}/fires/area/csv/${this.source}/${this.viewBox()}/1`, { signal });
      if (!res.ok) {
        let msg = `relay answered HTTP ${res.status}`;
        if (res.headers.get("x-rhe-relay") === "error" || res.status === 503) {
          try {
            msg = (await res.json() as { error?: string }).error ?? msg;
          } catch { /* not JSON */ }
        }
        throw new HttpError(res.status, msg, res.headers.get("x-rhe-relay") === "error" ? "relay" : "feed");
      }
      rows = parseCsv(await res.text());
    }
    const features: GeoJSON.Feature[] = rows.map((r, i) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [r.lon, r.lat] },
      properties: { id: String(i), frp: r.frp, confidence: r.confidence, acq: r.acq, satellite: r.satellite, sel: String(i) === this.selected },
    }));
    this.last = { type: "FeatureCollection", features };
    if (this.selected && !features.some((f) => f.properties?.id === this.selected)) closeDetails(this);
    return this.last;
  }

  protected describe(fc: FeatureCollection): string {
    return `${fc.features.length.toLocaleString("en")} fires in view · ${this.source.replace(/_/g, " ")} · 24 h`;
  }

  onDetailsClosed(): void {
    if (this.selected === undefined) return;
    this.selected = undefined;
    this.redrawSelection();
  }

  private redrawSelection(): void {
    if (!this.last) return;
    for (const f of this.last.features) if (f.properties) f.properties.sel = f.properties.id === this.selected;
    this.setData(this.last);
  }

  protected addStyleLayers(map: MlMap): void {
    const layerId = `${this.id}-points`;
    map.addLayer({
      id: layerId,
      type: "circle",
      source: this.sourceId,
      paint: {
        // Bigger + redder with more power (FRP in MW; most hotspots are < 100 MW).
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, ["interpolate", ["linear"], ["get", "frp"], 0, 1.5, 10, 4, 100, 8], 6, ["interpolate", ["linear"], ["get", "frp"], 0, 3, 10, 6, 100, 12]],
        "circle-color": ["match", ["get", "confidence"], "high", "#e5281e", "nominal", "#ff9500", "#ffd166"],
        "circle-opacity": 0.75,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "sel"], 2.5, 0.5], 6, ["case", ["get", "sel"], 2.5, 1]],
      },
    });

    // Re-query when the map stops moving (the box changed), like the aircraft layer.
    map.on("moveend", () => {
      if (this.isEnabled) this.refreshSoon(700);
    });

    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      this.selected = String(f.properties?.id ?? "");
      this.redrawSelection();
      const p = f.properties ?? {};
      showDetails(
        this,
        buildCard("Fire hotspot", [
          ["Power (FRP)", `${Number(p.frp).toFixed(1)} MW`],
          ["Confidence", String(p.confidence)],
          ["Detected", String(p.acq)],
          ["Satellite", String(p.satellite)],
          ["Source", "NASA FIRMS (LANCE), near real time"],
        ]),
      );
    });
    map.on("click", (e) => {
      if (!this.selected || !this.isEnabled) return;
      if (map.queryRenderedFeatures(e.point, { layers: [layerId] }).length === 0) closeDetails(this);
    });
    map.on("mousemove", layerId, (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const p = e.features?.[0]?.properties;
      if (!p) return;
      this.tip ??= new Popup({ closeButton: false, closeOnClick: false, className: "hover-tip", offset: 10 });
      this.tip.setLngLat(e.lngLat).setText(`${Number(p.frp).toFixed(1)} MW · ${String(p.confidence)}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

/** Parse the FIRMS area CSV (header: latitude,longitude,…,acq_date,acq_time,satellite,confidence,…,frp). */
function parseCsv(text: string): FireRow[] {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const head = lines[0].split(",").map((h) => h.trim());
  const col = (name: string) => head.indexOf(name);
  const iLat = col("latitude"), iLon = col("longitude"), iFrp = col("frp"), iConf = col("confidence");
  const iDate = col("acq_date"), iTime = col("acq_time"), iSat = col("satellite");
  const out: FireRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(",");
    const lat = Number(c[iLat]), lon = Number(c[iLon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const t = c[iTime]?.padStart(4, "0") ?? "";
    out.push({
      lat,
      lon,
      frp: Number(c[iFrp]) || 0,
      confidence: (c[iConf] ?? "").toLowerCase() || "nominal",
      acq: `${c[iDate] ?? ""} ${t.slice(0, 2)}:${t.slice(2)} UTC`.trim(),
      satellite: c[iSat] ?? "",
    });
  }
  return out;
}

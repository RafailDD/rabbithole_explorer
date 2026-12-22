import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, fetchJson, HttpError, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { buildCard, closeDetails, showDetails } from "../ui/details";

// UK crime (step 15), built to the ethics constraints: data.police.uk street-level records are
// aggregated in-page into ~1.3 km grid cells, and cells with fewer than MIN_CELLS incidents are
// never drawn or reported. No individual incidents, no pins, latest month only, UK bbox only.
// data.police.uk sends CORS * and needs no key — browser-direct.

const API = "https://data.police.uk/api";
const CELL_DEG = 0.02; // ~1.3 km N-S
const MIN_CELL = 5; // incidents per cell before the cell is shown at all
const MAX_SPAN_DEG = 2; // street-level data: refuse bigger views
const UK_BBOX: [number, number, number, number] = [-8.5, 49.5, 2.0, 61.0]; // w,s,e,n

interface CrimeRec {
  category: string;
  location?: { latitude?: string; longitude?: string };
}

interface CrimeCell {
  cell: string;
  lat: number;
  lon: number;
  total: number;
  cats: Record<string, number>;
}

export class CrimeLayer extends DataLayer {
  readonly id = "crime";
  readonly label = "Crime (UK)";
  readonly credit = "Crime: data.police.uk";
  protected readonly pollMs = 6 * 3600 * 1000;

  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;
  private month = "";

  sourceIds(): string[] {
    return ["policeuk"];
  }

  /** Latest months the API lists, newest first (the newest can still be empty in places). */
  private async months(signal: AbortSignal): Promise<string[]> {
    const dates = await fetchJson<{ date: string }[]>(`${API}/crimes-street-dates`, signal);
    return dates.map((d) => d.date).filter(Boolean).sort().reverse().slice(0, 3);
  }

  private viewPoly(): string | null {
    const b = this.map.getBounds();
    const w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth();
    if (e - w > MAX_SPAN_DEG || n - s > MAX_SPAN_DEG) return null;
    if (w < UK_BBOX[0] || s < UK_BBOX[1] || e > UK_BBOX[2] || n > UK_BBOX[3]) return null;
    // police.uk poly format: "lat,lng:lat,lng:…" (colons, commas raw — the API 404s on %2C/%20).
    const r3 = (v: number) => v.toFixed(3);
    return `${r3(s)},${r3(w)}:${r3(n)},${r3(w)}:${r3(n)},${r3(e)}:${r3(s)},${r3(e)}`;
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    if (FEED_MODE === "fixtures") {
      const recs = await fetchJson<CrimeRec[]>(fixtureUrl("crime-sample.json"), signal);
      this.month = "2026-10 (sample)";
      return this.aggregate(recs);
    }
    const poly = this.viewPoly();
    if (!poly) {
      this.month = "";
      return { type: "FeatureCollection", features: [] };
    }
    const months = await this.months(signal);
    if (!months.length) throw new Error("no months available");
    let recs: CrimeRec[] = [];
    for (const m of months) {
      const res = await fetch(`${API}/crimes-street/all-crimes?poly=${poly}&date=${m}`, { signal });
      if (res.status === 404) continue; // month not published for this area yet
      if (!res.ok) throw new HttpError(res.status, `police.uk answered HTTP ${res.status}`, "feed");
      recs = (await res.json()) as CrimeRec[];
      if (recs.length) {
        this.month = m;
        break;
      }
      this.month = m; // remember the newest tried even if empty
    }
    return this.aggregate(recs);
  }

  /** Aggregate street records into grid cells; drop cells below MIN_CELL. */
  private aggregate(recs: CrimeRec[]): FeatureCollection {
    const cells = new Map<string, CrimeCell>();
    for (const r of recs) {
      const lat = Number(r.location?.latitude), lon = Number(r.location?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const key = `${Math.floor(lat / CELL_DEG)},${Math.floor(lon / CELL_DEG)}`;
      let c = cells.get(key);
      if (!c) {
        c = { cell: key, lat: (Math.floor(lat / CELL_DEG) + 0.5) * CELL_DEG, lon: (Math.floor(lon / CELL_DEG) + 0.5) * CELL_DEG, total: 0, cats: {} };
        cells.set(key, c);
      }
      c.total++;
      c.cats[r.category] = (c.cats[r.category] ?? 0) + 1;
    }
    const features: GeoJSON.Feature[] = [...cells.values()]
      .filter((c) => c.total >= MIN_CELL)
      .map((c) => ({
        type: "Feature" as const,
        geometry: { type: "Point", coordinates: [c.lon, c.lat] },
        properties: { id: c.cell, total: c.total, cats: c.cats, sel: c.cell === this.selected },
      }));
    this.last = { type: "FeatureCollection", features };
    if (this.selected && !features.some((f) => f.properties?.id === this.selected)) closeDetails(this);
    return this.last;
  }

  protected describe(fc: FeatureCollection): string {
    if (!this.month) return "UK only, zoom to ≤ 2° — street data aggregated to ~1 km cells, cells with < 5 hidden";
    return `${fc.features.length} areas · ${fc.features.reduce((a, f) => a + Number(f.properties?.total ?? 0), 0).toLocaleString("en")} crimes · ${this.month} · < ${MIN_CELL} per area hidden`;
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
    const layerId = `${this.id}-cells`;
    map.addLayer({
      id: layerId,
      type: "circle",
      source: this.sourceId,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 6, 8, 22, 12, 60],
        "circle-color": ["step", ["get", "total"], "#f7d154", 20, "#f29900", 60, "#e0342b", 200, "#a21caf"],
        "circle-opacity": 0.55,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["case", ["get", "sel"], 2.5, 1],
      },
    });
    map.on("moveend", () => {
      if (this.isEnabled) this.refreshSoon(900);
    });
    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = f.properties ?? {};
      this.selected = String(p.id ?? "");
      this.redrawSelection();
      const cats = (p.cats ?? {}) as Record<string, number>;
      const rows: [string, string][] = [
        ["Area", `~${(CELL_DEG * 111).toFixed(1)} km cell (${String(p.id).split(",").join(", ")})`],
        ["Month", this.month || "—"],
        ["Total reported", String(p.total)],
        ["By category", Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k.replace(/-/g, " ")}: ${v}`).join(" · ")],
      ];
      const a = document.createElement("a");
      a.href = "https://data.police.uk/";
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "data.police.uk";
      rows.push(["Source", ""]);
      const card = buildCard("Crime in this area (aggregated)", rows);
      card.lastElementChild?.append(a);
      showDetails(this, card);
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
      this.tip.setLngLat(e.lngLat).setText(`${p.total} reported · ${this.month}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

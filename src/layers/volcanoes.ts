import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, fetchJson, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { loadString, saveString } from "../storage";
import { buildCard, closeDetails, showDetails } from "../ui/details";
import { parseVolcanoAlerts, parseVolcanoes } from "../../shared/providers";

// Volcanoes of the World (Holocene): Smithsonian GVP list, read from its ArcGIS Online mirror
// (services4.arcgis.com, CORS *, f=geojson, ~0.6 MB, 1434 volcanoes) — volcano.si.edu itself is
// behind a bot check. Cached in localStorage for 24 h (the list barely changes; stale copy is
// kept on errors). Current alert levels come from the USGS Volcano Hazards Program
// getCapElevated (CORS *), polled every 15 min and matched by volcano number. Both US public
// domain / Smithsonian, courtesy credit.

const GVP_URL =
  "https://services4.arcgis.com/QdHwhlbx61LR3TWb/arcgis/rest/services/GVP_Volcano_List_Holocene_URL/FeatureServer/0/query" +
  "?where=1%3D1&outFields=Volcano_Number,Volcano_Name,Country,Primary_Volcano_Type,Elevation__m_,Last_Known_Eruption,Region,Subregion,URL&f=geojson";
const CAP_URL = "https://volcanoes.usgs.gov/hans-public/api/volcano/getCapElevated";
const CACHE_KEY = "rhe.volcanoes.cache";
const CACHE_MS = 24 * 3600 * 1000;

const ALERT_COLOR: Record<string, string> = { RED: "#e5281e", ORANGE: "#ff9500", YELLOW: "#ffee00" };

interface CapEntry {
  vnum: string;
  volcano_name_appended: string;
  alert_level: string;
  color_code: string;
  elevation_meters?: number;
}

export class VolcanoesLayer extends DataLayer {
  readonly id = "volcanoes";
  readonly label = "Volcanoes";
  readonly credit = "Volcanoes: Smithsonian GVP · alerts: USGS VHP";
  protected readonly pollMs = 15 * 60 * 1000; // alert poll; the GVP list itself is cached 24 h

  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["smithsonian-gvp", "usgs-vhp"];
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    let fc: FeatureCollection;
    if (FEED_MODE === "fixtures") {
      fc = parseVolcanoes(await fetchJson<unknown>(fixtureUrl("volcanoes-sample.json"), signal));
    } else {
      fc = await this.gvp(signal);
    }
    // Current alert levels, matched by volcano number.
    let caps: CapEntry[] = [];
    try {
      caps = parseVolcanoAlerts(await fetchJson<unknown>(FEED_MODE === "fixtures" ? fixtureUrl("volcano-alerts-sample.json") : CAP_URL, signal)) as CapEntry[];
    } catch { /* alerts are optional; the list alone still works */ }
    const byVnum = new Map(caps.map((c) => [String(c.vnum), c]));
    for (const f of fc.features) {
      const p = f.properties ?? {};
      const cap = byVnum.get(String(p.Volcano_Number));
      p.alert = cap ? cap.color_code : "";
      p.alertLevel = cap ? cap.alert_level : "";
      p.alertColor = cap ? (ALERT_COLOR[cap.color_code] ?? "#e5281e") : null;
      p.sel = String(p.Volcano_Number) === this.selected;
    }
    this.last = fc;
    if (this.selected && !fc.features.some((f) => String(f.properties?.Volcano_Number) === this.selected)) closeDetails(this);
    return fc;
  }

  /** GVP list with a 24 h localStorage cache; stale copy on errors. */
  private async gvp(signal: AbortSignal): Promise<FeatureCollection> {
    const cached = loadString(CACHE_KEY);
    if (cached) {
      try {
        const c = JSON.parse(cached) as { at: number; fc: FeatureCollection };
        if (Date.now() - c.at < CACHE_MS) return c.fc;
      } catch { /* corrupted cache: refetch */ }
    }
    const fc = parseVolcanoes(await fetchJson<unknown>(GVP_URL, signal));
    saveString(CACHE_KEY, JSON.stringify({ at: Date.now(), fc }));
    return fc;
  }

  protected describe(fc: FeatureCollection): string {
    const active = fc.features.filter((f) => f.properties?.alert).length;
    return `${fc.features.length.toLocaleString("en")} volcanoes · ${active} with elevated alert`;
  }

  onDetailsClosed(): void {
    if (this.selected === undefined) return;
    this.selected = undefined;
    this.redrawSelection();
  }

  private redrawSelection(): void {
    if (!this.last) return;
    for (const f of this.last.features) if (f.properties) f.properties.sel = String(f.properties.Volcano_Number) === this.selected;
    this.setData(this.last);
  }

  protected addStyleLayers(map: MlMap): void {
    const layerId = `${this.id}-points`;
    map.addLayer({
      id: layerId,
      type: "circle",
      source: this.sourceId,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 2.5, 6, 5, 10, 9],
        // Elevated alert colour wins; otherwise a muted brown.
        "circle-color": ["coalesce", ["get", "alertColor"], "#8a5a44"],
        "circle-opacity": 0.85,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "sel"], 2.5, 0.5], 6, ["case", ["get", "sel"], 2.5, 1]],
      },
    });
    // (alertColor is set per feature in load() from the USGS alert level.)
    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = f.properties ?? {};
      this.selected = String(p.Volcano_Number ?? "");
      this.redrawSelection();
      const rows: [string, string | HTMLElement][] = [
        ["Name", String(p.Volcano_Name ?? "—")],
        ["Country / region", [p.Country, p.Region].filter(Boolean).join(" · ") || "—"],
        ["Type", String(p.Primary_Volcano_Type ?? "—")],
        ["Elevation", p.Elevation__m_ ? `${Number(p.Elevation__m_).toLocaleString("en")} m` : "—"],
        ["Last known eruption", String(p.Last_Known_Eruption ?? "unknown")],
      ];
      if (p.alert) rows.push(["Alert now", `${p.alertLevel} (${p.alert})`]);
      if (p.URL) {
        const a = document.createElement("a");
        a.href = String(p.URL);
        a.target = "_blank";
        a.rel = "noopener";
        a.textContent = "Smithsonian GVP profile";
        rows.push(["Profile", a]);
      }
      showDetails(this, buildCard("Volcano", rows));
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
      this.tip.setLngLat(e.lngLat).setText(`${String(p.Volcano_Name ?? "")}${p.alert ? ` · ${p.alert}` : ""}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

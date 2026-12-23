import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, fetchJson, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { loadString, saveString } from "../storage";
import { buildCard, closeDetails, showDetails } from "../ui/details";
import { parseTideLevel, parseTidePredictions, parseTideStations } from "../../shared/providers";

// Tide stations (NOAA CO-OPS): the active water-level station list comes from NOAA's ArcGIS
// mirror of the CO-OPS stations (mapservices.weather.noaa.gov, CORS echo) — 302 stations,
// ~90 kB — cached in localStorage for 24 h. Current level and today's high/low predictions are
// fetched per clicked station from api.tidesandcurrents.noaa.gov datagetter (CORS *, no key).
// US government work, public domain; courtesy credit.

const STATIONS_URL =
  "https://mapservices.weather.noaa.gov/static/rest/services/NOS_Observations/CO_OPS_Stations/FeatureServer/0/query" +
  "?where=1%3D1&outFields=id,name,state,latitude,longitude,data&f=geojson";
const DATAGETTER = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter";
const CACHE_KEY = "rhe.tides.cache";
const CACHE_MS = 24 * 3600 * 1000;

export class TidesLayer extends DataLayer {
  readonly id = "tides";
  readonly label = "Tides";
  readonly credit = "Tides: NOAA CO-OPS";
  protected readonly pollMs = 6 * 3600 * 1000; // the station list itself is cached 24 h

  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["noaa-coops"];
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    let fc: FeatureCollection;
    if (FEED_MODE === "fixtures") {
      fc = parseTideStations(await fetchJson<unknown>(fixtureUrl("tide-stations-sample.json"), signal));
    } else {
      fc = await this.stations(signal);
    }
    const features: GeoJSON.Feature[] = fc.features.map((f) => ({
      ...f,
      properties: { ...f.properties, sel: String(f.properties?.id ?? "") === this.selected },
    }));
    this.last = { type: "FeatureCollection", features };
    if (this.selected && !features.some((f) => f.properties?.id === this.selected)) closeDetails(this);
    return this.last;
  }

  /** Station list with a 24 h localStorage cache; stale copy on errors. */
  private async stations(signal: AbortSignal): Promise<FeatureCollection> {
    const cached = loadString(CACHE_KEY);
    if (cached) {
      try {
        const c = JSON.parse(cached) as { at: number; fc: FeatureCollection };
        if (Date.now() - c.at < CACHE_MS) return c.fc;
      } catch { /* corrupted cache: refetch */ }
    }
    const fc = parseTideStations(await fetchJson<unknown>(STATIONS_URL, signal));
    saveString(CACHE_KEY, JSON.stringify({ at: Date.now(), fc }));
    return fc;
  }

  protected describe(fc: FeatureCollection): string {
    return `${fc.features.length} tide stations · click one for its level and today's tides`;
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

  /** Latest measured water level (ft above MLLW) + today's high/low predictions for a station. */
  private async stationDetail(id: string, signal: AbortSignal): Promise<{ level: string; when: string; hilo: { t: string; v: string; type: string }[] }> {
    const q = `station=${encodeURIComponent(id)}&datum=MLLW&units=english&format=json&time_zone=gmt&application=rabbithole_explorer`;
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    if (FEED_MODE === "fixtures") {
      const level = parseTideLevel(await fetchJson<unknown>(fixtureUrl("tide-level-sample.json"), signal));
      const hilo = parseTidePredictions(await fetchJson<unknown>(fixtureUrl("tide-predictions-sample.json"), signal));
      return { level: level.level, when: level.when, hilo };
    }
    const [levelRaw, predRaw] = await Promise.all([
      fetchJson<unknown>(`${DATAGETTER}?${q}&range=1&product=water_level`, signal),
      fetchJson<unknown>(`${DATAGETTER}?${q}&begin_date=${today}&range=24&product=predictions&interval=hilo`, signal),
    ]);
    const level = parseTideLevel(levelRaw);
    const hilo = parseTidePredictions(predRaw);
    const predError = (predRaw as { error?: { message?: string } }).error?.message ?? "";
    const errMsg = level.error || predError;
    return { level: errMsg ? `n/a (${errMsg})` : level.level, when: level.when, hilo };
  }

  protected addStyleLayers(map: MlMap): void {
    const layerId = `${this.id}-points`;
    map.addLayer({
      id: layerId,
      type: "circle",
      source: this.sourceId,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 2.5, 6, 4.5, 10, 8],
        "circle-color": "#5eead4",
        "circle-opacity": 0.8,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "sel"], 2.5, 0.5], 6, ["case", ["get", "sel"], 2.5, 1]],
      },
    });

    map.on("click", layerId, async (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = f.properties ?? {};
      this.selected = String(p.id ?? "");
      this.redrawSelection();
      const rows: [string, string | HTMLElement][] = [
        ["Station", `${p.name ?? "—"}${p.state ? `, ${p.state}` : ""} (${p.id})`],
        ["Loading", "…"],
      ];
      showDetails(this, buildCard("Tide station", rows));
      try {
        const d = await this.stationDetail(String(p.id), new AbortController().signal);
        const hilo = d.hilo.map((h) => `${h.type === "H" ? "high" : "low"} ${h.v} ft at ${h.t.slice(11, 16)} UTC`).join(" · ");
        rows.splice(1, 1,
          ["Water level now", `${d.level} ft above MLLW (${d.when} UTC)`],
          ["Today's tides", hilo || "no predictions"],
        );
        if (p.data) {
          const a = document.createElement("a");
          a.href = String(p.data);
          a.target = "_blank";
          a.rel = "noopener";
          a.textContent = "NOAA station page";
          rows.push(["More", a]);
        }
        showDetails(this, buildCard(`Tide station — ${p.name ?? p.id}`, rows));
      } catch (err) {
        rows.splice(1, 1, ["Error", err instanceof Error ? err.message : String(err)]);
        showDetails(this, buildCard(`Tide station — ${p.name ?? p.id}`, rows));
      }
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
      this.tip.setLngLat(e.lngLat).setText(`${p.name ?? ""}${p.state ? `, ${p.state}` : ""}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

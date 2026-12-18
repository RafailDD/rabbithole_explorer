import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, fetchJson, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { loadString, saveString } from "../storage";
import { buildCard, closeDetails, showDetails } from "../ui/details";

// NOAA SWPC OVATION Prime aurora nowcast: one public JSON (~0.9 MB, 1° global grid of
// [lon, lat, probability 0–100]) for both hemispheres, US government work (public domain).
// Browser-direct: services.swpc.noaa.gov sends Access-Control-Allow-Origin: * (verified).
// Polled every 30 min; only cells at or above the chosen probability are drawn.

const API = "https://services.swpc.noaa.gov/json/ovation_aurora_latest.json";
const MIN_KEY = "rhe.aurora.min";
const MINS: [string, string][] = [["5", "≥ 5%"], ["10", "≥ 10%"], ["25", "≥ 25%"], ["50", "≥ 50%"]];

interface Ovation {
  "Observation Time": string;
  "Forecast Time": string;
  coordinates: [number, number, number][]; // [lon, lat, probability]
}

export class AuroraLayer extends DataLayer {
  readonly id = "aurora";
  readonly label = "Aurora forecast";
  readonly credit = "Aurora forecast: NOAA SWPC OVATION";
  protected readonly pollMs = 30 * 60 * 1000;

  private min = Number(loadString(MIN_KEY) ?? 10);
  private forecastTime = "";
  private observationTime = "";
  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["noaa-ovation"];
  }

  renderSettings(changed: () => void): HTMLElement | null {
    const wrap = document.createElement("div");
    wrap.className = "setting";
    const sel = document.createElement("select");
    sel.id = "aurora-min";
    for (const [value, text] of MINS) {
      const o = document.createElement("option");
      o.value = value;
      o.textContent = `probability ${text}`;
      o.selected = Number(value) === this.min;
      sel.append(o);
    }
    sel.addEventListener("change", () => {
      this.min = Number(sel.value);
      saveString(MIN_KEY, sel.value);
      closeDetails(this);
      this.refreshSoon(0);
      changed();
    });
    wrap.append("show cells ", sel);
    return wrap;
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    const data = await fetchJson<Ovation>(FEED_MODE === "fixtures" ? fixtureUrl("ovation-sample.json") : API, signal);
    this.forecastTime = data["Forecast Time"];
    this.observationTime = data["Observation Time"];
    const features: GeoJSON.Feature[] = [];
    data.coordinates.forEach(([lon0, lat, prob], i) => {
      if (prob < this.min) return;
      const lon = lon0 > 180 ? lon0 - 360 : lon0; // OVATION longitudes run 0…360
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: [lon, lat] },
        properties: { id: String(i), prob: Math.round(prob), sel: String(i) === this.selected },
      });
    });
    this.last = { type: "FeatureCollection", features };
    if (this.selected && !features.some((f) => f.properties?.id === this.selected)) closeDetails(this);
    return this.last;
  }

  protected describe(): string {
    const n = this.last?.features.length ?? 0;
    const fc = this.forecastTime ? ` · forecast ${this.forecastTime.slice(11, 16)} UTC` : "";
    return `${n.toLocaleString("en")} cells · prob ≥ ${this.min}%${fc}`;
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
        "circle-radius": [
          "interpolate", ["linear"], ["zoom"],
          1, ["interpolate", ["linear"], ["get", "prob"], 0, 1.5, 50, 3, 100, 5],
          6, ["interpolate", ["linear"], ["get", "prob"], 0, 3, 50, 6, 100, 11],
        ],
        "circle-color": ["interpolate", ["linear"], ["get", "prob"], 0, "#166534", 40, "#4ade80", 75, "#bef264", 100, "#f0abfc"],
        "circle-opacity": 0.6,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": [
          "interpolate", ["linear"], ["zoom"],
          1, ["case", ["get", "sel"], 2.5, 0],
          4, ["case", ["get", "sel"], 2.5, 0.5],
          6, ["case", ["get", "sel"], 2.5, 1],
        ],
      },
      layout: { "circle-sort-key": ["get", "prob"] }, // highest probability on top
    });

    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      this.selected = String(f.properties?.id ?? "");
      this.redrawSelection();
      const p = f.properties ?? {};
      const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
      showDetails(
        this,
        buildCard("Aurora probability", [
          ["Probability", `${Number(p.prob).toFixed(0)}%`],
          ["Where", `${lat.toFixed(1)}°, ${lon.toFixed(1)}°`],
          ["Forecast for", this.forecastTime ? `${this.forecastTime.replace("T", " ").slice(0, 16)} UTC` : "—"],
          ["Model run", this.observationTime ? `${this.observationTime.replace("T", " ").slice(0, 16)} UTC` : "—"],
          ["Source", "NOAA SWPC OVATION Prime (30-min nowcast)"],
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
      this.tip.setLngLat(e.lngLat).setText(`aurora ${Number(p.prob).toFixed(0)}%`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

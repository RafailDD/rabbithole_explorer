import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, fetchJson, responseHttpError, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { relayUrl } from "../relay";
import { buildCard, closeDetails, showDetails } from "../ui/details";
import { formatCoord, MAX_GEOCACHE_RADIUS_KM, normalizeCenter, validateGeocacheRadius } from "../../shared/relay-query";

// Geocaches (step 29): OpenCaching.de caches near the map center, via the relay
// `/geocache/near/<lat>,<lon>,<radiusKm>` (OKAPI search needs a consumer key, which stays on
// the relay as the GEOCACHING_KEY secret; 30-min cache server-side). Dots are coloured by
// difficulty, click a cache for its card.

interface Geocache {
  id: string;
  name: string;
  type: string;
  difficulty: number | null;
  terrain: number | null;
  size: string;
  founds: number;
  url: string;
}

const TYPE_LABEL: Record<string, string> = {
  Traditional: "Traditional",
  Multi: "Multi",
  Mystery: "Mystery",
  Quiz: "Mystery",
  Moving: "Moving",
  Other: "Other",
  Event: "Event",
  Virtual: "Virtual",
  Webcam: "Webcam",
  Letterbox: "Letterbox",
};

export class GeocacheLayer extends DataLayer {
  readonly id = "geocache";
  readonly label = "Geocaches";
  readonly credit = "Geocaches: OpenCaching.de (OKAPI, CC BY-NC 3.0)";
  protected readonly pollMs = 30 * 60 * 1000;

  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["geocache"];
  }

  /** Map center + radius covering the view, in km. */
  private viewQuery(): string {
    const c = this.map.getCenter();
    const b = this.map.getBounds();
    const dLatKm = (b.getNorth() - b.getSouth()) * 111.2;
    const dLonKm = (b.getEast() - b.getWest()) * 111.2 * Math.cos((c.lat * Math.PI) / 180);
    const radius = Math.max(5, Math.round(Math.hypot(dLatKm, dLonKm) / 2 * 1.2));
    if (radius > MAX_GEOCACHE_RADIUS_KM) throw new Error(`zoom in: geocache radius is limited to ${MAX_GEOCACHE_RADIUS_KM} km`);
    const zoom = this.map.getZoom();
    const center = normalizeCenter(c.lat, c.lng, zoom);
    return `${formatCoord(center.lat, zoom)},${formatCoord(center.lon, zoom)},${validateGeocacheRadius(radius)}`;
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    let fc: FeatureCollection;
    if (FEED_MODE === "fixtures") {
      fc = await fetchJson<FeatureCollection>(fixtureUrl("geocache-sample.json"), signal);
    } else {
      const res = await fetch(`${relayUrl()}/geocache/near/${this.viewQuery()}?z=${Math.round(this.map.getZoom())}`, { signal });
      this.markDataAge(res);
      if (!res.ok) throw await responseHttpError(res, true);
      fc = await res.json() as FeatureCollection;
    }
    const features: GeoJSON.Feature[] = (fc.features ?? [])
      .filter((f) => f.geometry?.type === "Point")
      .map((f, i) => {
        const p = (f.properties ?? {}) as Geocache & { id?: string };
        const id = p.id ?? String(i);
        return {
          type: "Feature" as const,
          geometry: f.geometry,
          properties: { ...p, id, sel: id === this.selected },
        };
      });
    this.last = { type: "FeatureCollection", features };
    if (this.selected && !features.some((f) => f.properties?.id === this.selected)) closeDetails(this);
    return this.last;
  }

  protected describe(fc: FeatureCollection): string {
    return `${fc.features.length} geocaches in view · dots coloured by difficulty`;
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
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 3, 6, 5, 10, 9],
        "circle-color": ["case", ["==", ["get", "difficulty"], null], "#9ca3af", ["step", ["get", "difficulty"], "#22c55e", 2.5, "#eab308", 3.5, "#f97316", 4.5, "#ef4444"]],
        "circle-opacity": 0.85,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "sel"], 2.5, 0.5], 6, ["case", ["get", "sel"], 2.5, 1]],
      },
    });

    // Re-query when the map stops moving (the center/radius changed), like the radiation layer.
    map.on("moveend", () => {
      if (this.isEnabled) this.refreshSoon(700);
    });

    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = (f.properties ?? {}) as Geocache;
      this.selected = p.id;
      this.redrawSelection();
      const rows: [string, string | HTMLElement][] = [
        ["Cache", p.name || p.id],
        ["Type", TYPE_LABEL[p.type] ?? p.type],
        ["Difficulty / terrain", `${p.difficulty ?? "?"} / ${p.terrain ?? "?"}`],
        ["Size", p.size || "—"],
        ["Founds", String(p.founds)],
      ];
      try {
        const url = new URL(p.url);
        if (url.protocol === "https:" || url.protocol === "http:") {
          const a = document.createElement("a");
          a.href = url.href;
          a.target = "_blank";
          a.rel = "noopener";
          a.textContent = "OpenCaching.de cache page";
          rows.push(["Source", a]);
        }
      } catch {
        rows.push(["Source", "OpenCaching.de (link unavailable)"]);
      }
      showDetails(this, buildCard("Geocache", rows));
    });
    map.on("click", (e) => {
      if (!this.selected || !this.isEnabled) return;
      if (map.queryRenderedFeatures(e.point, { layers: [layerId] }).length === 0) closeDetails(this);
    });
    map.on("mousemove", layerId, (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const p = e.features?.[0]?.properties as Geocache | undefined;
      if (!p) return;
      this.tip ??= new Popup({ closeButton: false, closeOnClick: false, className: "hover-tip", offset: 10 });
      this.tip.setLngLat(e.lngLat).setText(`${p.name ?? p.id} · D${p.difficulty ?? "?"}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

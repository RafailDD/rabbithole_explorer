import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, fetchJson, HttpError, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { relayUrl } from "../relay";
import { buildCard, closeDetails, showDetails } from "../ui/details";
import { clampBox } from "../../shared/providers";

// Air quality (step 13): OpenAQ monitoring stations in the current view, via the relay
// `/airq/obs/<w,s,e,n>` (OpenAQ has no CORS and needs an X-API-Key, which stays on the relay as the
// OPENAQ_KEY secret; 30-min cache server-side). Dots are coloured by the latest PM2.5
// (US AQI breakpoints), click a station for all its latest values.

interface AirStation {
  name: string;
  locality: string;
  country: string;
  pm25?: { v: number; t: string; u: string };
  pm10?: { v: number; t: string; u: string };
  o3?: { v: number; t: string; u: string };
  no2?: { v: number; t: string; u: string };
  so2?: { v: number; t: string; u: string };
  co?: { v: number; t: string; u: string };
}

export class AirQualityLayer extends DataLayer {
  readonly id = "airq";
  readonly label = "Air quality";
  readonly credit = "Air quality: OpenAQ";
  protected readonly pollMs = 30 * 60 * 1000;

  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["openaq"];
  }

  /** Current view as a bbox "w,s,e,n", padded to at least 1° × 1° (same as wildfires). */
  private viewBox(): string {
    const b = this.map.getBounds();
    const w = b.getWest(), s = b.getSouth(), e = b.getEast(), n = b.getNorth();
    const cw = Math.max(1, e - w), ch = Math.max(1, n - s);
    const padW = (cw - (e - w)) / 2, padS = (ch - (n - s)) / 2;
    return clampBox([w - padW, s - padS, e + padW, n + padS].map((v) => v.toFixed(3)).join(","));
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    let fc: FeatureCollection;
    if (FEED_MODE === "fixtures") {
      fc = await fetchJson<FeatureCollection>(fixtureUrl("airq-sample.json"), signal);
    } else {
      const res = await fetch(`${relayUrl()}/airq/obs/${this.viewBox()}`, { signal });
      if (!res.ok) {
        let msg = `relay answered HTTP ${res.status}`;
        if (res.headers.get("x-rhe-relay") === "error" || res.status === 503) {
          try {
            msg = (await res.json() as { error?: string }).error ?? msg;
          } catch { /* not JSON */ }
        }
        throw new HttpError(res.status, msg, res.headers.get("x-rhe-relay") === "error" ? "relay" : "feed");
      }
      fc = await res.json() as FeatureCollection;
    }
    const features: GeoJSON.Feature[] = (fc.features ?? [])
      .filter((f) => f.geometry?.type === "Point")
      .map((f, i) => {
        const p = (f.properties ?? {}) as AirStation & { id?: string };
        const id = String(p.id ?? i);
        return {
          type: "Feature" as const,
          geometry: f.geometry,
          properties: { ...p, id, pm25v: p.pm25?.v ?? null, sel: id === this.selected },
        };
      });
    this.last = { type: "FeatureCollection", features };
    if (this.selected && !features.some((f) => f.properties?.id === this.selected)) closeDetails(this);
    return this.last;
  }

  protected describe(fc: FeatureCollection): string {
    return `${fc.features.length} air-quality stations in view · dots coloured by PM2.5`;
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
        "circle-color": ["case", ["==", ["get", "pm25v"], null], "#9ca3af", ["step", ["get", "pm25v"], "#22c55e", 12.1, "#eab308", 35.5, "#f97316", 55.5, "#ef4444", 150.5, "#a21caf"]],
        "circle-opacity": 0.85,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "sel"], 2.5, 0.5], 6, ["case", ["get", "sel"], 2.5, 1]],
      },
    });

    // Re-query when the map stops moving (the bbox changed), like the wildfires layer.
    map.on("moveend", () => {
      if (this.isEnabled) this.refreshSoon(700);
    });

    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = (f.properties ?? {}) as AirStation & { id: string };
      this.selected = p.id;
      this.redrawSelection();
      const fmt = (m?: { v: number; t: string; u: string }) => (m ? `${m.v} ${m.u}${m.t ? ` (${m.t.slice(11, 16)} UTC)` : ""}` : "—");
      const rows: [string, string | HTMLElement][] = [
        ["Station", `${p.name || "—"}${p.locality ? `, ${p.locality}` : ""}${p.country ? ` (${p.country})` : ""}`],
        ["PM2.5", fmt(p.pm25)],
        ["PM10", fmt(p.pm10)],
        ["O₃", fmt(p.o3)],
        ["NO₂", fmt(p.no2)],
        ["SO₂", fmt(p.so2)],
        ["CO", fmt(p.co)],
      ];
      const a = document.createElement("a");
      a.href = "https://openaq.org/";
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "OpenAQ";
      rows.push(["Source", a]);
      showDetails(this, buildCard("Air quality station", rows));
    });
    map.on("click", (e) => {
      if (!this.selected || !this.isEnabled) return;
      if (map.queryRenderedFeatures(e.point, { layers: [layerId] }).length === 0) closeDetails(this);
    });
    map.on("mousemove", layerId, (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const p = e.features?.[0]?.properties as (AirStation & { pm25v?: number }) | undefined;
      if (!p) return;
      this.tip ??= new Popup({ closeButton: false, closeOnClick: false, className: "hover-tip", offset: 10 });
      const pm = Number.isFinite(p.pm25v) ? ` · PM2.5 ${p.pm25v} µg/m³` : "";
      this.tip.setLngLat(e.lngLat).setText(`${p.name ?? "station"}${pm}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

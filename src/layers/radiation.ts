import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, fetchJson, HttpError, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { relayUrl } from "../relay";
import { buildCard, closeDetails, showDetails } from "../ui/details";
import { clampBox } from "../../shared/providers";

// Radiation (step 28): Safecast devices with their newest measurement, via the relay
// `/safecast/obs/<w,s,e,n>` (api.safecast.org sends no usable CORS header for our origin;
// 30-min cache server-side). Dots are coloured by the latest count rate (CPM), click a
// device for details.

interface RadDevice {
  device: number | null;
  measurement: number | null;
  value: number;
  unit: string;
  captured_at: string;
}

export class RadiationLayer extends DataLayer {
  readonly id = "radiation";
  readonly label = "Radiation";
  readonly credit = "Radiation: Safecast (CC BY-SA 3.0)";
  protected readonly pollMs = 30 * 60 * 1000;

  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["safecast"];
  }

  private viewBox(): string {
    const b = this.map.getBounds();
    return clampBox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((v) => v.toFixed(3)).join(","));
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    let fc: FeatureCollection;
    if (FEED_MODE === "fixtures") {
      fc = await fetchJson<FeatureCollection>(fixtureUrl("safecast-sample.json"), signal);
    } else {
      const res = await fetch(`${relayUrl()}/safecast/obs/${this.viewBox()}`, { signal });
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
    const bounds = this.map.getBounds();
    const features: GeoJSON.Feature[] = (fc.features ?? [])
      .filter((f) => {
        if (f.geometry?.type !== "Point") return false;
        const [lon, lat] = f.geometry.coordinates;
        return lon >= bounds.getWest() && lon <= bounds.getEast() && lat >= bounds.getSouth() && lat <= bounds.getNorth();
      })
      .map((f, i) => {
        const p = (f.properties ?? {}) as RadDevice & { id?: string };
        const id = String(p.id ?? i);
        const cpmv = (p.unit ?? "").toLowerCase() === "cpm" && typeof p.value === "number" ? p.value : null;
        return {
          type: "Feature" as const,
          geometry: f.geometry,
          properties: { ...p, id, cpmv, sel: id === this.selected },
        };
      });
    this.last = { type: "FeatureCollection", features };
    if (this.selected && !features.some((f) => f.properties?.id === this.selected)) closeDetails(this);
    return this.last;
  }

  protected describe(fc: FeatureCollection): string {
    return `${fc.features.length} radiation devices in view · dots coloured by count rate`;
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
        "circle-color": ["case", ["==", ["get", "cpmv"], null], "#9ca3af", ["step", ["get", "cpmv"], "#22c55e", 100, "#eab308", 300, "#f97316", 1000, "#ef4444", 5000, "#a21caf"]],
        "circle-opacity": 0.85,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "sel"], 2.5, 0.5], 6, ["case", ["get", "sel"], 2.5, 1]],
      },
    });

    // Re-query when the map stops moving (the bbox changed), like the air-quality layer.
    map.on("moveend", () => {
      if (this.isEnabled) this.refreshSoon(700);
    });

    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = (f.properties ?? {}) as RadDevice & { id: string };
      this.selected = p.id;
      this.redrawSelection();
      const measured = Date.parse(p.captured_at);
      const age = Number.isFinite(measured) ? ` · ${Math.max(0, Math.floor((Date.now() - measured) / 86400000))} days old` : "";
      const rows: [string, string | HTMLElement][] = [
        ["Device", p.device == null ? "not reported" : `#${p.device}`],
        ["Measurement", p.measurement == null ? "—" : `#${p.measurement}`],
        ["Value", `${p.value} ${p.unit}`],
        ["Measured (UTC)", p.captured_at ? `${p.captured_at.replace("T", " ").slice(0, 16)} UTC${age}` : "—"],
      ];
      const a = document.createElement("a");
      a.href = "https://safecast.org/";
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "Safecast";
      rows.push(["Source", a]);
      showDetails(this, buildCard("Radiation device", rows));
    });
    map.on("click", (e) => {
      if (!this.selected || !this.isEnabled) return;
      if (map.queryRenderedFeatures(e.point, { layers: [layerId] }).length === 0) closeDetails(this);
    });
    map.on("mousemove", layerId, (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const p = e.features?.[0]?.properties as RadDevice | undefined;
      if (!p) return;
      this.tip ??= new Popup({ closeButton: false, closeOnClick: false, className: "hover-tip", offset: 10 });
      const value = Number.isFinite(p.value) ? ` · ${p.value} ${p.unit}` : "";
      const label = p.device == null ? `measurement #${p.measurement ?? "?"}` : `device #${p.device}`;
      this.tip.setLngLat(e.lngLat).setText(`${label}${value} · ${p.captured_at.slice(0, 10)}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { DataLayer, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";
import { relayUrl } from "../relay";
import { buildCard, closeDetails, showDetails } from "../ui/details";

// Ocean buoys / weather stations at sea: NOAA NDBC "marine obs" KML — every station's latest
// reading (wind, waves, temperatures) as one KML (~1.6 MB). NDBC sends no CORS header, so the
// request goes through our relay (/buoys/obs), which caches it for 30 min. US government work,
// public domain. The page parses the KML with DOMParser and only ever reads text fields.
// Dots are coloured by significant wave height; click for the station card.

const POLL_MS = 30 * 60 * 1000;

interface BuoyProps {
  id: string;
  name: string;
  org: string;
  obsTime: string;
  waveFt: number | null;
  waterF: number | null;
  windKt: number | null;
  sel: boolean;
}

export class BuoysLayer extends DataLayer {
  readonly id = "buoys";
  readonly label = "Ocean buoys";
  readonly credit = "Ocean buoys: NOAA NDBC";
  protected readonly pollMs = POLL_MS;

  private selected: string | undefined;
  private last: FeatureCollection | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["noaa-ndbc"];
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    const url = FEED_MODE === "fixtures" ? fixtureUrl("buoys-sample.kml") : `${relayUrl()}/buoys/obs`;
    const res = await fetch(url, { signal });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      if (res.headers.get("x-rhe-relay") === "error" || res.status === 503) {
        try { msg = (await res.json() as { error?: string }).error ?? msg; } catch { /* not JSON */ }
      }
      throw new Error(res.headers.get("x-rhe-relay") === "error" ? `relay: ${msg}` : msg);
    }
    const kml = await res.text();
    const fc = parseBuoys(kml, this.selected);
    this.last = fc;
    if (this.selected && !fc.features.some((f) => (f.properties as BuoyProps).id === this.selected)) closeDetails(this);
    return fc;
  }

  protected describe(fc: FeatureCollection): string {
    const withWaves = fc.features.filter((f) => (f.properties as BuoyProps).waveFt !== null).length;
    return `${fc.features.length.toLocaleString("en")} stations · ${withWaves} reporting waves · 30 min`;
  }

  onDetailsClosed(): void {
    if (this.selected === undefined) return;
    this.selected = undefined;
    this.redrawSelection();
  }

  private redrawSelection(): void {
    if (!this.last) return;
    for (const f of this.last.features) if (f.properties) (f.properties as BuoyProps).sel = (f.properties as BuoyProps).id === this.selected;
    this.setData(this.last);
  }

  protected addStyleLayers(map: MlMap): void {
    const layerId = `${this.id}-points`;
    map.addLayer({
      id: layerId,
      type: "circle",
      source: this.sourceId,
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 2, 2.5, 6, 5, 10, 8],
        // Calm (blue) → rough (red) by significant wave height in feet.
        "circle-color": ["interpolate", ["linear"], ["coalesce", ["get", "waveFt"], 0], 0, "#38b6ff", 3, "#4ade80", 6, "#ffee00", 12, "#ff9500", 20, "#e5281e"],
        "circle-opacity": 0.8,
        "circle-stroke-color": ["case", ["get", "sel"], "#1d2329", "#ffffff"],
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 2, ["case", ["get", "sel"], 2.5, 0.5], 6, ["case", ["get", "sel"], 2.5, 1]],
      },
    });

    map.on("click", layerId, (e: MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = f.properties as BuoyProps;
      this.selected = p.id;
      this.redrawSelection();
      const rows: [string, string | HTMLElement][] = [
        ["Station", `${p.name} (${p.id})`],
        ["Operator", p.org || "—"],
        ["Observed", p.obsTime || "—"],
      ];
      if (p.waveFt !== null) rows.push(["Significant wave height", `${p.waveFt.toFixed(1)} ft`]);
      if (p.windKt !== null) rows.push(["Wind", `${p.windKt.toFixed(1)} kt`]);
      if (p.waterF !== null) rows.push(["Water temp", `${p.waterF.toFixed(1)} °F`]);
      const a = document.createElement("a");
      a.href = `https://www.ndbc.noaa.gov/station_page.php?station=${encodeURIComponent(p.id)}`;
      a.target = "_blank";
      a.rel = "noopener";
      a.textContent = "NDBC station page";
      rows.push(["More", a]);
      showDetails(this, buildCard("Ocean station", rows));
    });
    map.on("click", (e) => {
      if (!this.selected || !this.isEnabled) return;
      if (map.queryRenderedFeatures(e.point, { layers: [layerId] }).length === 0) closeDetails(this);
    });
    map.on("mousemove", layerId, (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const p = e.features?.[0]?.properties as BuoyProps | undefined;
      if (!p) return;
      this.tip ??= new Popup({ closeButton: false, closeOnClick: false, className: "hover-tip", offset: 10 });
      this.tip.setLngLat(e.lngLat).setText(`${p.name}${p.waveFt !== null ? ` · ${p.waveFt.toFixed(1)} ft` : ""}`).addTo(map);
    });
    map.on("mouseleave", layerId, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }
}

/** Parse the NDBC marine-obs KML into points. Only text fields are read (never innerHTML). */
function parseBuoys(kml: string, selected: string | undefined): FeatureCollection {
  const doc = new DOMParser().parseFromString(kml, "application/xml");
  const features: GeoJSON.Feature[] = [];
  for (const pm of Array.from(doc.getElementsByTagName("Placemark"))) {
    const id = pm.getElementsByTagName("name")[0]?.textContent?.trim() ?? "";
    const snippet = pm.getElementsByTagName("Snippet")[0]?.textContent?.trim() ?? "";
    // CDATA keeps the markup as literal text: normalise to plain lines before matching.
    const desc = (pm.getElementsByTagName("description")[0]?.textContent ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " ");
    const coords = pm.getElementsByTagName("coordinates")[0]?.textContent?.trim().split(",") ?? [];
    const lon = Number(coords[0]), lat = Number(coords[1]);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const field = (label: string) => {
      const m = desc.match(new RegExp(label + ":\\s*([\\d.]+)"));
      return m ? Number(m[1]) : null;
    };
    const windM = desc.match(/Winds:[^\d]*([\d.]+)\s*kts/);
    const timeM = desc.match(/(\d{2}\/\d{2}\/\d{4} \d{4} UTC)/);
    const org = desc.split("\n")[0]?.trim() ?? "";
    const name = snippet.replace(/^Station [^-]+- /, "") || id;
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [lon, lat] },
      properties: {
        id,
        name,
        org,
        obsTime: timeM ? timeM[1] : "",
        waveFt: field("Significant Wave Height"),
        waterF: field("Water Temperature"),
        windKt: windM ? Number(windM[1]) : null,
        sel: id === selected,
      } as BuoyProps,
    });
  }
  return { type: "FeatureCollection", features };
}

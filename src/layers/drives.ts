import { Popup, type Map as MlMap, type MapLayerMouseEvent } from "maplibre-gl";
import { buildCard, closeDetails, showDetails } from "../ui/details";
import { DataLayer, fetchJson, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";

// Driving videos (step 31): public YouTube drives seeded from Drive & Listen's public city list
// (public/drives/manifest.json, checked with `npm run drives`), one pin per entry. Nothing is
// loaded from YouTube until a pin is clicked; the player then uses YouTube's privacy-enhanced
// domain (youtube-nocookie.com) and starts muted. In fixtures mode a synthetic Rotterdam list
// is used.

interface Drive {
  id: string;
  city: string;
  country: string;
  label?: string;
  lat: number;
  lng: number;
  youtubeId: string;
  title: string;
  channel: string;
}

function a(text: string, href: string): HTMLAnchorElement {
  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = text;
  return link;
}

export class DrivesLayer extends DataLayer {
  readonly id = "drives";
  readonly label = "Driving videos";
  readonly credit = "Driving videos: curated YouTube drives (see manifest credits)";
  protected readonly pollMs = 0; // a fixed list, loaded once

  private drives: Drive[] = [];
  private selected: string | undefined;
  private tip: Popup | undefined;

  sourceIds(): string[] {
    return ["drives"];
  }

  disable(): void {
    closeDetails(this);
    super.disable();
  }

  onDetailsClosed(): void {
    this.selected = undefined;
    if (this.isEnabled) this.setData(this.render());
  }

  protected describe(): string {
    return `${this.drives.length} curated drives · nothing loads until you click a pin`;
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    const data = await fetchJson<{ drives: Drive[] }>(
      FEED_MODE === "fixtures" ? fixtureUrl("drives-sample.json") : new URL("drives/manifest.json", document.baseURI).href,
      signal,
    );
    this.drives = data.drives;
    return this.render();
  }

  private render(): FeatureCollection {
    return {
      type: "FeatureCollection",
      features: this.drives.map((d) => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: [d.lng, d.lat] },
        properties: { id: d.id, sel: d.id === this.selected },
      })),
    };
  }

  protected addStyleLayers(map: MlMap): void {
    const icons = `${this.id}-icons`;
    map.addLayer({
      id: icons,
      type: "symbol",
      source: this.sourceId,
      layout: {
        "icon-image": ["case", ["get", "sel"], "play-selected", "play"],
        "icon-size": ["interpolate", ["linear"], ["zoom"], 2, 0.8, 8, 1.1],
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
      },
    });
    map.on("click", icons, (e: MapLayerMouseEvent) => {
      const d = this.drives.find((x) => x.id === e.features?.[0]?.properties?.id);
      if (!d) return;
      this.selected = d.id;
      showDetails(this, this.card(d));
      this.setData(this.render());
    });
    map.on("click", (e) => {
      if (this.selected !== undefined && map.queryRenderedFeatures(e.point, { layers: [icons] }).length === 0) closeDetails(this);
    });
    map.on("mousemove", icons, (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const d = this.drives.find((x) => x.id === e.features?.[0]?.properties?.id);
      if (!d) return;
      this.tip ??= new Popup({ closeButton: false, closeOnClick: false, className: "hover-tip", offset: 12 });
      this.tip.setLngLat(e.lngLat).setText(`▶ ${d.label ?? d.city}: ${d.title}`).addTo(map);
    });
    map.on("mouseleave", icons, () => {
      map.getCanvas().style.cursor = "";
      this.tip?.remove();
    });
  }

  private card(d: Drive): HTMLElement {
    const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(d.youtubeId)}`;
    const card = buildCard(d.label ?? `${d.city}, ${d.country}`, [
      ["Video", d.title],
      ["Channel", d.channel],
    ]);
    card.classList.add("media-card");
    const frame = document.createElement("iframe");
    frame.className = "media";
    frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(d.youtubeId)}?autoplay=1&mute=1&playsinline=1&rel=0`;
    frame.title = d.title;
    frame.allow = "autoplay; fullscreen; picture-in-picture";
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    card.insertBefore(frame, card.querySelector("dl"));
    const links = document.createElement("p");
    links.className = "links";
    links.append(a("Open on YouTube", watch));
    const note = document.createElement("p");
    note.className = "small";
    note.textContent = "Recorded drive from YouTube (privacy-enhanced mode, starts muted).";
    card.append(links, note);
    return card;
  }
}

import type { Map as MlMap } from "maplibre-gl";
import { DataLayer, EMPTY, fetchJson, type FeatureCollection } from "./base";
import { FEED_MODE, fixtureUrl } from "../config";

// Old scanned maps (step 23): georeferenced historical maps draped over the live map.
// A manifest (public/oldmaps/manifest.json) lists maps with their image URL and the four
// corner coordinates (lng/lat). Each map is a checkbox in the layer settings plus one opacity
// slider; images are drawn as <img> overlays re-projected on every map move (maplibre "image"
// sources don't composite reliably in headless GL). Images are fetched client-side from
// IIIF/public-domain hosts (CORS *), so no relay or key is involved.

interface OldMapEntry {
  id: string;
  title: string;
  year: number | string;
  url: string; // image URL (IIIF image endpoint or direct file)
  source: string; // human-readable source page
  corners: [[number, number], [number, number], [number, number], [number, number]]; // NW, NE, SE, SW
  enabled?: boolean;
}

interface OldMapsManifest {
  maps: OldMapEntry[];
  credits: string;
}

export class OldMapsLayer extends DataLayer {
  readonly id = "oldmaps";
  readonly label = "Old maps";
  readonly credit = "Old maps: see manifest credits";
  protected readonly pollMs = 0;

  private manifest: OldMapsManifest | null = null;
  private on = new Set<string>();
  private opacity = 0.75;
  private overlays = new Map<string, HTMLImageElement>();

  constructor() {
    super();
    // Fetch the manifest even while disabled, so isPanelVisible() can unhide the row
    // as soon as the manifest is known to have maps (panel hook is wired after build).
    void fetchJson<OldMapsManifest>(
      FEED_MODE === "fixtures" ? fixtureUrl("oldmaps-manifest-sample.json") : "oldmaps/manifest.json",
      new AbortController().signal,
    )
      .then((m) => {
        if (!this.manifest) {
          this.manifest = m;
          this.onPanelRefresh?.();
        }
      })
      .catch(() => {});
  }

  sourceIds(): string[] {
    return ["oldmaps"];
  }

  /** No maps curated yet → no panel row (avoids an empty "Old maps" entry). */
  isPanelVisible(): boolean {
    return (this.manifest?.maps.length ?? 0) > 0;
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    this.manifest ??= await fetchJson<OldMapsManifest>(
      FEED_MODE === "fixtures" ? fixtureUrl("oldmaps-manifest-sample.json") : "oldmaps/manifest.json",
      signal,
    );
    for (const m of this.manifest.maps) if (m.enabled) this.on.add(m.id);
    this.syncOverlays();
    this.populateSettings(); // panel rendered before the manifest arrived
    return EMPTY;
  }

  protected describe(_fc: FeatureCollection): string {
    return `${this.on.size}/${this.manifest?.maps.length ?? 0} old maps shown`;
  }

  disable(): void {
    for (const el of this.overlays.values()) el.remove();
    this.overlays.clear();
    super.disable();
  }

  private syncOverlays(): void {
    if (!this.manifest || !this.map) return;
    for (const m of this.manifest.maps) {
      const show = this.on.has(m.id) && this.isEnabled;
      let el = this.overlays.get(m.id);
      if (show && !el) {
        el = document.createElement("img");
        el.className = "oldmap-overlay";
        el.alt = m.title;
        el.draggable = false;
        el.src = m.url;
        el.addEventListener("load", () => this.project(el!, m));
        this.map.getContainer().appendChild(el);
        this.overlays.set(m.id, el);
        if (el.complete && el.naturalWidth) this.project(el, m);
      }
      if (el) {
        el.style.display = show ? "block" : "none";
        el.style.opacity = String(this.opacity);
        if (show) this.project(el, m);
      }
    }
  }

  /** Project an overlay image from its corner coordinates onto the current view. */
  private project(el: HTMLImageElement, m: OldMapEntry): void {
    if (!el.naturalWidth || !el.naturalHeight) return;
    const map = this.map;
    const [nw, ne, , sw] = m.corners;
    const pNw = map.project(nw), pNe = map.project(ne), pSw = map.project(sw);
    const dx1 = pNe.x - pNw.x, dy1 = pNe.y - pNw.y; // image +x direction
    const dx2 = pSw.x - pNw.x, dy2 = pSw.y - pNw.y; // image +y direction
    el.style.left = `${pNw.x}px`;
    el.style.top = `${pNw.y}px`;
    el.style.width = `${Math.hypot(dx1, dy1)}px`;
    el.style.height = `${Math.hypot(dx2, dy2)}px`;
    // rotate so the image's x-axis aligns with the projected NE-NW vector
    const angle = Math.atan2(dy1, dx1) * 180 / Math.PI;
    el.style.transform = `rotate(${angle}deg)`;
    el.style.transformOrigin = "0 0";
  }

  private settingsEl: HTMLElement | null = null;
  private onChanged: (() => void) | null = null;

  renderSettings(changed: () => void): HTMLElement | null {
    this.settingsEl = document.createElement("div");
    this.settingsEl.className = "setting";
    this.onChanged = changed;
    this.populateSettings();
    return this.settingsEl;
  }

  private populateSettings(): void {
    const wrap = this.settingsEl;
    if (!wrap || !this.manifest) return;
    wrap.textContent = "";
    const changed = this.onChanged ?? (() => {});
    for (const m of this.manifest.maps) {
      const row = document.createElement("label");
      row.className = "group";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = this.on.has(m.id);
      cb.addEventListener("change", () => {
        if (cb.checked) this.on.add(m.id); else this.on.delete(m.id);
        this.syncOverlays();
        this.status(this.describe(EMPTY));
        changed();
      });
      row.append(cb, ` ${m.title} (${m.year})`);
      wrap.append(row);
    }
    const op = document.createElement("input");
    op.type = "range";
    op.min = "10"; op.max = "100"; op.value = String(this.opacity * 100);
    op.id = "oldmaps-opacity";
    op.setAttribute("aria-label", "Old map overlay opacity");
    op.addEventListener("input", () => {
      this.opacity = Number(op.value) / 100;
      this.syncOverlays();
      changed();
    });
    const cap = document.createElement("div");
    cap.className = "legend-cap";
    cap.textContent = "overlay opacity";
    wrap.append(op, cap);
  }

  protected addStyleLayers(_map: MlMap): void {
    // overlays are DOM elements; nothing to add to the map style
    this.map.on("move", () => this.reprojectAll());
    this.map.on("zoom", () => this.reprojectAll());
    this.map.on("resize", () => this.reprojectAll());
  }

  private reprojectAll(): void {
    if (!this.manifest) return;
    for (const m of this.manifest.maps) {
      const el = this.overlays.get(m.id);
      if (el && el.style.display !== "none") this.project(el, m);
    }
  }
}

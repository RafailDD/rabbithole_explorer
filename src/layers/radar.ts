import type { Map as MlMap, RasterTileSource, SourceSpecification } from "maplibre-gl";
import { DataLayer, EMPTY, fetchJson, type FeatureCollection } from "./base";
import { FEED_MODE } from "../config";
import { loadString, saveString } from "../storage";
import { parseWeatherMaps } from "../../shared/providers";

// RainViewer Weather Maps API: free for personal/educational use, attribution with a link
// required (credit line below). One JSON lists the recent radar frames; each frame is a 256 px
// tile pyramid on tilecache.rainviewer.com. Both endpoints send Access-Control-Allow-Origin: *,
// so the browser fetches them directly (no relay). The timeline is polled every 10 min (their
// frames refresh every ~5–10 min; they ask apps to cache aggressively) and the last ~2 h can be
// played back by swapping the tile URL once per second.

const API = "https://api.rainviewer.com/public/weather-maps.json";
const PLAY_KEY = "rhe.radar.play";

interface Frame {
  time: number; // unix seconds
  path: string; // e.g. "/v2/radar/8087eae6eda0"
}

export class RadarLayer extends DataLayer {
  readonly id = "radar";
  readonly label = "Weather radar";
  readonly credit = "Weather radar by RainViewer";
  protected readonly pollMs = 10 * 60 * 1000;
  protected readonly frameMs = 1000; // playback step; only advances while playing

  private host = "";
  private frames: Frame[] = [];
  private frameIndex = 0;
  private playing = false;
  private sampled = false;
  private loaded = false;

  creditNodes(): (string | Node)[] {
    const a = document.createElement("a");
    a.href = "https://www.rainviewer.com/";
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "RainViewer";
    return ["Weather radar by ", a, " – rainviewer.com"];
  }

  sourceIds(): string[] {
    return ["rainviewer"];
  }

  protected sourceSpec(): SourceSpecification {
    // Tiles are set on the first load; until then the source is empty.
    return { type: "raster", tiles: [], tileSize: 256 };
  }

  protected addStyleLayers(map: MlMap): void {
    // Under the basemap's place-name labels, above its background.
    const before = map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
    map.addLayer(
      {
        id: `${this.id}-tiles`,
        type: "raster",
        source: this.sourceId,
        paint: { "raster-opacity": 0.65, "raster-fade-duration": 0 },
      },
      before,
    );
  }

  renderSettings(changed: () => void): HTMLElement | null {
    const wrap = document.createElement("div");
    wrap.className = "setting";
    const btn = document.createElement("button");
    btn.id = "radar-play";
    const sync = () => {
      btn.textContent = this.playing ? "⏸ pause" : "▶ play last 2 h";
      btn.title = this.playing ? "Pause the radar animation" : "Play the recent radar frames (one per second)";
    };
    btn.addEventListener("click", () => {
      this.playing = !this.playing;
      saveString(PLAY_KEY, this.playing ? "1" : "");
      sync();
      changed();
    });
    this.playing = loadString(PLAY_KEY) === "1";
    sync();
    wrap.append(btn);
    // RainViewer intensity scale (mm/h), same palette as the tiles.
    const legend = document.createElement("div");
    legend.className = "legend";
    const bar = document.createElement("div");
    bar.className = "legend-bar";
    bar.style.background =
      "linear-gradient(90deg,#b2d8f7 0%,#6fa8dc 20%,#3f7fbf 35%,#2e8b57 50%,#f7d154 65%,#f29900 78%,#e0342b 90%,#a21caf 100%)";
    const cap = document.createElement("div");
    cap.className = "legend-cap";
    cap.textContent = "rain intensity (mm/h): light → heavy";
    legend.append(bar, cap);
    wrap.append(legend);
    return wrap;
  }

  protected async load(signal: AbortSignal): Promise<FeatureCollection> {
    if (FEED_MODE === "fixtures") {
      this.sampled = true;
      this.frames = [];
      return EMPTY;
    }
    this.sampled = false;
    const parsed = parseWeatherMaps(await fetchJson<unknown>(API, signal));
    const host = new URL(parsed.host);
    if (host.origin !== "https://tilecache.rainviewer.com") throw new Error("RainViewer changed its tile host");
    this.host = host.origin;
    this.frames = parsed.frames;
    // First load shows the newest frame; later polls keep the current position (playback).
    if (!this.loaded || this.frameIndex >= this.frames.length) this.frameIndex = Math.max(0, this.frames.length - 1);
    this.loaded = true;
    this.applyFrame();
    return EMPTY; // raster source: nothing to setData
  }

  protected frame(): void {
    if (!this.playing || this.frames.length < 2) return;
    this.frameIndex = (this.frameIndex + 1) % this.frames.length;
    this.applyFrame();
  }

  protected describe(): string {
    if (this.sampled || !this.frames.length) return "saved samples: radar tiles need the live feed";
    const t = new Date(this.frames[this.frameIndex].time * 1000);
    return `${this.frames.length} frames · showing ${t.toLocaleTimeString()} · poll 10 min`;
  }

  private applyFrame(): void {
    const src = this.map.getSource(this.sourceId) as RasterTileSource | undefined;
    const f = this.frames[this.frameIndex];
    if (!src || !f) return;
    // Color scheme 2 (universal blue), 256 px tiles.
    src.setTiles([`${this.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`]);
  }
}

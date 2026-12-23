import type { Map as MlMap } from "maplibre-gl";
import type { DataLayer } from "./base";

export interface LayerDefinition {
  id: string;
  label: string;
  load: (registry: LayerRegistry) => Promise<DataLayer>;
  panelVisible?: () => boolean;
}

/**
 * Holds layer descriptors and loads their implementations on first use. Also pauses all
 * loaded layers while the browser tab is hidden, so a background tab makes no requests.
 */
export class LayerRegistry {
  readonly definitions: LayerDefinition[] = [];
  readonly layers: DataLayer[] = [];
  onChange: () => void = () => {};
  private readonly enabled = new Set<string>();
  private readonly loading = new Map<string, Promise<DataLayer>>();
  private readonly errors = new Map<string, string>();
  private readonly styleLayers = new Map<string, string[]>();

  constructor(private readonly map: MlMap) {
    document.addEventListener("visibilitychange", () => {
      const hidden = document.visibilityState === "hidden";
      for (const layer of this.layers) {
        if (hidden) layer.pause();
        else layer.resume();
      }
    });
  }

  register(definition: LayerDefinition): void {
    this.definitions.push(definition);
  }

  get(id: string): DataLayer | undefined {
    return this.layers.find((layer) => layer.id === id);
  }

  definition(id: string): LayerDefinition | undefined {
    return this.definitions.find((layer) => layer.id === id);
  }

  label(id: string): string {
    return this.definition(id)?.label ?? id;
  }

  isEnabled(id: string): boolean {
    return this.enabled.has(id);
  }

  isPanelVisible(id: string): boolean {
    return this.get(id)?.isPanelVisible() ?? this.definition(id)?.panelVisible?.() ?? true;
  }

  loadError(id: string): string | undefined {
    return this.errors.get(id);
  }

  async ensureLoaded(id: string): Promise<DataLayer> {
    const existing = this.get(id);
    if (existing) return existing;
    const pending = this.loading.get(id);
    if (pending) return pending;
    const definition = this.definition(id);
    if (!definition) throw new Error(`Unknown layer: ${id}`);
    const request = definition.load(this).then((layer) => {
      if (layer.id !== id) throw new Error(`Layer ${id} loaded as ${layer.id}`);
      const before = new Set((this.map.getStyle().layers ?? []).map((item) => item.id));
      layer.attach(this.map);
      this.styleLayers.set(id, (this.map.getStyle().layers ?? []).map((item) => item.id).filter((layerId) => !before.has(layerId)));
      this.layers.push(layer);
      this.restoreDrawOrder();
      if (document.visibilityState === "hidden") layer.pause();
      this.loading.delete(id);
      return layer;
    });
    this.loading.set(id, request);
    try {
      return await request;
    } catch (error) {
      this.loading.delete(id);
      throw error;
    }
  }

  async setEnabled(id: string, on: boolean): Promise<void> {
    if (!this.definition(id)) return;
    if (!on) {
      this.enabled.delete(id);
      this.errors.delete(id);
      this.get(id)?.disable();
      this.onChange();
      return;
    }
    if (this.enabled.has(id)) return;
    this.enabled.add(id);
    this.errors.delete(id);
    this.onChange();
    try {
      const layer = await this.ensureLoaded(id);
      if (!this.enabled.has(id)) return;
      layer.enable();
      this.onChange();
    } catch (error) {
      this.enabled.delete(id);
      this.errors.set(id, error instanceof Error ? error.message : String(error));
      this.onChange();
    }
  }

  enabledIds(): string[] {
    return this.definitions.filter((layer) => this.enabled.has(layer.id)).map((layer) => layer.id);
  }

  private restoreDrawOrder(): void {
    for (const definition of this.definitions) {
      for (const id of this.styleLayers.get(definition.id) ?? []) {
        if (this.map.getLayer(id)) this.map.moveLayer(id);
      }
    }
  }
}

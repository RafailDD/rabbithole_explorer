import { FEED_MODE, fixtureUrl } from "../config";
import { fetchJson } from "./base";

export interface OldMapEntry {
  id: string;
  title: string;
  year: number | string;
  url: string;
  source: string;
  corners: [[number, number], [number, number], [number, number], [number, number]];
  enabled?: boolean;
}

export interface OldMapsManifest {
  maps: OldMapEntry[];
  credits: string;
}

let cached: OldMapsManifest | undefined;
let pending: Promise<OldMapsManifest> | undefined;

export function oldMapsManifest(signal?: AbortSignal): Promise<OldMapsManifest> {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    const url = FEED_MODE === "fixtures" ? fixtureUrl("oldmaps-manifest-sample.json") : "oldmaps/manifest.json";
    pending = fetchJson<OldMapsManifest>(url, signal ?? new AbortController().signal)
      .then((manifest) => {
        cached = manifest;
        return manifest;
      })
      .catch((error) => {
        pending = undefined;
        throw error;
      });
  }
  return pending;
}

export function oldMapsPanelVisible(): boolean {
  return (cached?.maps.length ?? 0) > 0;
}

export function prefetchOldMapsManifest(changed: () => void): void {
  void oldMapsManifest().then(changed).catch(() => {});
}

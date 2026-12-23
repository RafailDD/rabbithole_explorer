// Fonts are bundled with the site (no requests to font CDNs).
import "@fontsource/space-grotesk/latin-400.css";
import "@fontsource/space-grotesk/latin-500.css";
import "@fontsource/space-grotesk/latin-700.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "@fontsource/jetbrains-mono/latin-700.css";
import "@fontsource/archivo-black/latin-400.css";
import "@fontsource/press-start-2p/latin-400.css";
import "./style.css";
import { LAYER_CATALOG } from "./layers/catalog";
import { prefetchOldMapsManifest } from "./layers/oldmaps-manifest";
import { LayerRegistry } from "./layers/registry";
import { BASEMAPS, buildStyle, isDarkBasemap } from "./basemaps";
import { BASEMAP_ENABLED, FEED_MODE } from "./config";
import { addIcons, createMap } from "./map";
import { initialBasemap, initialLayerIds, saveLayerIds } from "./state";
import { buildBasemapPicker } from "./ui/basemap-picker";
import { buildRelayPicker } from "./ui/relay-picker";
import { buildSearch } from "./ui/search";
import { buildVisitors } from "./ui/visitors";
import { buildAbout, buildPanel, updateCredits } from "./ui/panel";
import { buildNearby } from "./ui/nearby";

// Background map: from the URL / localStorage; "none" (plain) for the offline tests. If the
// chosen one can't be built (e.g. MapTiler without a key), fall back to Colour.
const basemapId = BASEMAP_ENABLED ? initialBasemap(BASEMAPS.map((b) => b.id)) : "none";
const style = await buildStyle(basemapId).catch(() => buildStyle("colour"));
document.documentElement.dataset.map = isDarkBasemap(basemapId) ? "dark" : "light";
const map = createMap(document.getElementById("map")!, style);

map.on("error", (e) => console.warn("map:", e.error?.message ?? e));

map.on("load", () => {
  addIcons(map, isDarkBasemap(basemapId));

  const registry = new LayerRegistry(map);
  for (const definition of LAYER_CATALOG) registry.register(definition);
  prefetchOldMapsManifest(() => registry.onChange());

  const panel = document.getElementById("panel")!;
  const credits = document.getElementById("credits")!;
  const openAbout = buildAbout(document.getElementById("about") as HTMLDialogElement, registry);

  // First visit: Earthquakes and Day/night (no key or relay needed). Returning visitors
  // keep their saved layers (URL ?layers= wins, then localStorage, then these defaults).
  for (const id of initialLayerIds(["quakes", "night"])) void registry.setEnabled(id, true);
  const panelView = buildPanel(panel, registry, openAbout);
  const tools = panel.querySelector("#layer-tools")!;
  tools.before(buildSearch(map));
  tools.before(buildNearby(map, registry));
  if (BASEMAP_ENABLED) tools.before(buildBasemapPicker(map, basemapId, () => updateCredits(credits, registry, openAbout)));
  // Which relay serves aircraft, ships, webcams, fires and buoys (hosted, this computer, or custom).
  if (FEED_MODE === "live") {
    tools.before(buildRelayPicker());
    tools.before(buildVisitors());
  }

  const sync = () => {
    saveLayerIds(registry.enabledIds());
    updateCredits(credits, registry, openAbout);
  };
  registry.onChange = () => {
    panelView.refresh();
    sync();
  };
  sync();

  // Exposed for the automated browser test only (tools/smoke-test.cjs).
  if (import.meta.env.DEV) Object.assign(window, { __rhe: { map, registry } });
});

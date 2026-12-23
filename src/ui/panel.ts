import { currentBasemapSources } from "../basemaps";
import { BASEMAP_ENABLED, FEED_MODE } from "../config";
import type { DataLayer } from "../layers/base";
import type { LayerRegistry } from "../layers/registry";
import { SOURCES } from "../sources";
import { loadString, saveString } from "../storage";
import feedStatusRaw from "../../public/data/feed-status.json?raw";

const publishedFeedStatus = JSON.parse(feedStatusRaw) as { generated: string | null; results: { verdict: string }[] };

/** Small helper: create an element with optional class and text. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const OPEN_KEY = "rhe.ui.open";
const FOLD_KEY = "rhe.ui.panel";

/** Layer groups in the panel, in order. Every layer id appears exactly once. */
const GROUPS: [string, string[]][] = [
  ["Moving now", ["air", "ships", "sats"]],
  ["Earth", ["quakes", "volcanoes", "fires", "geocache"]],
  ["Weather and sea", ["radar", "aurora", "buoys", "tides", "airq", "radiation", "night"]],
  ["Look", ["webcams", "streams", "drives"]],
  ["Radio and other", ["lora", "mine", "crime"]],
  ["History", ["history", "oldmaps"]],
];

/** Preset buttons: each switches on a set of layers (other layers keep their state). */
const PRESETS: [string, string, string[]][] = [
  ["moving", "Moving now", ["air", "ships", "sats"]],
  ["earth", "Earth", ["quakes", "volcanoes", "fires", "geocache"]],
  ["weather", "Weather & sea", ["radar", "aurora", "buoys", "tides", "airq", "radiation", "night"]],
  ["look", "Look & radio", ["webcams", "streams", "drives", "lora"]],
];

/**
 * Left-hand panel: title with a fold button, then (in the body) a filter box, a "turn all
 * off" button and presets; active layers pinned at the top under "On"; then the layer
 * groups, where rows that are off are one compact line. Each row has its checkbox, a ▸/▾
 * button that shows or hides the layer's options, and its status line. Which sections are
 * open, and whether the whole panel is folded, is remembered. Returns a refresh function
 * the registry's onChange handler must call after any enable/disable.
 */
export function buildPanel(root: HTMLElement, registry: LayerRegistry, openAbout: () => void): { refresh: () => void } {
  root.replaceChildren();
  const open = new Set((loadString(OPEN_KEY) ?? "").split(",").filter(Boolean));
  const saveOpen = () => saveString(OPEN_KEY, [...open].join(","));

  const head = el("div", "panel-head");
  const title = el("h1", undefined, "rabbithole explorer");
  if (FEED_MODE === "fixtures") title.append(" ", el("span", "badge", "SAMPLES"));
  const fold = el("button", "fold");
  fold.id = "panel-fold";
  const body = el("div", "panel-body");
  body.id = "panel-body";
  const setFolded = (folded: boolean) => {
    body.hidden = folded;
    fold.textContent = folded ? "+" : "−";
    fold.title = folded ? "Show the panel" : "Fold the panel";
    saveString(FOLD_KEY, folded ? "folded" : "open");
  };
  fold.addEventListener("click", () => setFolded(!body.hidden));
  head.append(title, fold);
  root.append(head, body);
  setFolded(loadString(FOLD_KEY) === "folded");

  // Toolbar: filter box, "turn all off", presets.
  const tools = el("div", "layer-tools");
  tools.id = "layer-tools";
  const filter = el("input", "layer-filter");
  filter.type = "search";
  filter.id = "layer-filter";
  filter.placeholder = "Filter layers…";
  filter.setAttribute("aria-label", "Filter layers");
  const off = el("button", "layers-off", "Turn all off");
  off.id = "layers-off";
  off.title = "Switch every layer off";
  off.addEventListener("click", () => {
    for (const id of registry.enabledIds()) void registry.setEnabled(id, false);
  });
  const presets = el("div", "presets");
  for (const [id, label, ids] of PRESETS) {
    const b = el("button", "preset", label);
    b.dataset.preset = id;
    b.title = `Switch on: ${ids.map((i) => registry.label(i)).join(", ")}`;
    b.addEventListener("click", () => {
      for (const layerId of ids) void registry.setEnabled(layerId, true);
    });
    presets.append(b);
  }
  tools.append(filter, off, presets);
  body.append(tools);

  // Active layers pinned at the top.
  const pinnedSection = el("section", "layer-group pinned-section");
  pinnedSection.id = "pinned-section";
  pinnedSection.append(el("h2", undefined, "On"));
  const pinnedList = el("ul", "layers");
  pinnedList.id = "layers-pinned";
  pinnedSection.append(pinnedList);
  body.append(pinnedSection);

  // One row per layer, built once and moved between the pinned list and its group.
  const rows = new Map<string, HTMLLIElement>();
  const groupList = new Map<string, HTMLUListElement>();
  const groups = el("div", "layer-groups");
  groups.id = "layer-groups";
  for (const [name, ids] of GROUPS) {
    const section = el("section", "layer-group");
    section.dataset.group = name;
    section.append(el("h2", undefined, name));
    const list = el("ul", "layers");
    for (const id of ids) groupList.set(id, list);
    section.append(list);
    groups.append(section);
  }
  // Any registered layer missing from GROUPS still gets a row, under "Other".
  const mapped = new Set(GROUPS.flatMap(([, ids]) => ids));
  const rest = registry.definitions.map((layer) => layer.id).filter((id) => !mapped.has(id));
  if (rest.length) {
    const section = el("section", "layer-group");
    section.dataset.group = "Other";
    section.append(el("h2", undefined, "Other"));
    const list = el("ul", "layers");
    for (const id of rest) groupList.set(id, list);
    section.append(list);
    groups.append(section);
  }
  body.append(groups);

  const statusNodes = new Map<string, HTMLElement>();
  for (const definition of registry.definitions) {
    const id = definition.id;
    const li = el("li");
    li.dataset.accent = id;
    const row = el("div", "layer-row");
    const label = el("label");
    const box = el("input");
    box.type = "checkbox";
    box.dataset.layer = id;
    box.checked = registry.isEnabled(id);
    box.addEventListener("change", () => void registry.setEnabled(id, box.checked));
    label.append(box, ` ${definition.label}`);
    row.append(label);
    const status = el("div", "status", registry.isEnabled(id) ? "loading…" : "off");
    status.dataset.status = id;
    statusNodes.set(id, status);
    li.append(row, status);
    rows.set(id, li);
  }

  const setStatus = (id: string, text: string, error = false) => {
    const status = statusNodes.get(id);
    if (!status) return;
    status.textContent = text;
    status.classList.toggle("error", error);
  };

  const bindLayer = (layer: DataLayer) => {
    const li = rows.get(layer.id);
    if (!li || li.dataset.bound === "true") return;
    li.dataset.bound = "true";
    layer.onStatus = (status) => setStatus(layer.id, status.text, status.error);
    layer.onPanelRefresh = () => refresh();
    const settings = layer.renderSettings(() => registry.onChange());
    if (!settings) return;
    const toggle = el("button", "expand");
    toggle.dataset.expand = layer.id;
    toggle.setAttribute("aria-label", `Options for ${layer.label}`);
    const show = (on: boolean) => {
      settings.hidden = !on;
      toggle.textContent = on ? "▾" : "▸";
      toggle.title = on ? "Hide options" : "Show options";
      toggle.setAttribute("aria-expanded", String(on));
    };
    toggle.addEventListener("click", () => {
      const on = settings.hidden;
      if (on) open.add(layer.id);
      else open.delete(layer.id);
      saveOpen();
      show(on);
    });
    show(open.has(layer.id));
    li.querySelector(".layer-row")?.append(toggle);
    li.insertBefore(settings, statusNodes.get(layer.id) ?? null);
  };

  const noMatch = el("p", "no-match", "No layers match the filter.");
  noMatch.hidden = true;
  body.append(noMatch);

  /** Move each row to the pinned list (on) or its group (off), sync the checkbox, apply the filter. */
  const refresh = () => {
    for (const definition of registry.definitions) {
      const id = definition.id;
      const li = rows.get(id)!;
      const layer = registry.get(id);
      if (layer) bindLayer(layer);
      const on = registry.isEnabled(id);
      const box = li.querySelector("input");
      if (box) box.checked = on;
      li.classList.toggle("compact", !on);
      const target = on ? pinnedList : groupList.get(id);
      if (target && li.parentElement !== target) target.append(li);
      li.classList.toggle("panel-hidden", !registry.isPanelVisible(id));
      if (!layer) {
        const error = registry.loadError(id);
        setStatus(id, error ? `error: ${error}` : on ? "loading…" : "off", Boolean(error));
      }
    }
    applyFilter();
  };

  const applyFilter = () => {
    const q = filter.value.trim().toLowerCase();
    for (const [id, li] of rows) {
      li.hidden = !registry.isPanelVisible(id) || (q !== "" && !registry.label(id).toLowerCase().includes(q));
    }
    const visible = (ul: HTMLElement) => [...ul.children].some((li) => !(li as HTMLElement).hidden);
    pinnedSection.hidden = pinnedList.children.length === 0 || !visible(pinnedList);
    for (const section of groups.children) {
      const ul = section.querySelector("ul");
      (section as HTMLElement).hidden = !ul || ul.children.length === 0 || !visible(ul);
    }
    noMatch.hidden = [...rows.values()].some((li) => !li.hidden);
  };
  filter.addEventListener("input", applyFilter);
  refresh();

  const about = el("button", "link", "About the data");
  about.addEventListener("click", openAbout);
  body.append(about);

  // Developer switch (only in `npm run dev`, never in the published site): read the real
  // feeds, or the saved sample files in public/fixtures/ used for offline testing.
  if (import.meta.env.DEV) {
    const dev = el("div", "dev");
    const sel = el("select");
    for (const [mode, text] of [["live", "live feeds"], ["fixtures", "saved samples"]]) {
      const o = el("option", undefined, text);
      o.value = mode;
      o.selected = mode === FEED_MODE;
      sel.append(o);
    }
    sel.addEventListener("change", () => {
      const url = new URL(window.location.href);
      url.searchParams.set("feeds", sel.value);
      window.location.replace(url.href);
    });
    dev.title = "Developer option: test with saved sample data instead of the live feeds";
    dev.append("dev · data: ", sel);
    body.append(dev);
  }
  return { refresh };
}

/** Always-visible credit line for the data layers that are on (basemap credit is MapLibre's). */
export function updateCredits(root: HTMLElement, registry: LayerRegistry, openAbout: () => void): void {
  const on = registry.layers.filter((layer) => layer.isEnabled);
  const link = el("button", "link", "About the data");
  link.addEventListener("click", openAbout);
  const parts: (string | Node)[] = on.length ? ["Data: "] : [];
  on.forEach((l, i) => parts.push(...(i ? [" · "] : []), ...l.creditNodes()));
  if (on.length) parts.push(" · ");
  root.replaceChildren(...parts, link);
}

/** "About the data" dialog: every source, its credit and terms, and whether it is in use. */
export function buildAbout(dialog: HTMLDialogElement, registry: LayerRegistry): () => void {
  const render = () => {
    dialog.replaceChildren();
    dialog.append(el("h2", undefined, "About the data"));
    dialog.append(
      el(
        "p",
        undefined,
        "Each layer is fetched directly by your browser from the sources below. No tracking, no accounts, no stored history. " +
          "Data from your own receiver (when added) never leaves your browser.",
      ),
    );
    const dl = el("dl");
    for (const s of SOURCES) {
      const dt = el("dt");
      const a = el("a", undefined, s.name);
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener";
      const inUse = (BASEMAP_ENABLED && currentBasemapSources().includes(s.id)) || registry.layers.some((l) => l.isEnabled && l.sourceIds().includes(s.id));
      dt.append(a, " ", el("span", inUse ? "badge on" : "badge", inUse ? "in use" : s.planned ? "planned" : "off"));
      dl.append(dt, el("dd", undefined, `${s.credit}. ${s.terms}`));
    }
    dialog.append(dl);
    const dataStatus = el("section", "data-status");
    dataStatus.append(el("h3", undefined, "Data status"));
    const generated = publishedFeedStatus.generated;
    const ok = publishedFeedStatus.results.filter((result) => result.verdict === "OK").length;
    const skipped = publishedFeedStatus.results.filter((result) => result.verdict === "SKIPPED").length;
    const attention = publishedFeedStatus.results.length - ok - skipped;
    dataStatus.append(el("p", undefined, generated ? `Feed health file: checked ${generated.slice(0, 10)} · ${ok} OK · ${attention} need attention · ${skipped} skipped` : "Feed health file: not checked yet"));
    const tableWrap = el("div", "data-status-table");
    const table = el("table");
    const head = el("thead");
    const headRow = el("tr");
    for (const label of ["Layer", "Last successful update", "Last error in this browser session"]) {
      const th = el("th", undefined, label);
      th.scope = "col";
      headRow.append(th);
    }
    head.append(headRow);
    const body = el("tbody");
    for (const definition of registry.definitions) {
      const layer = registry.get(definition.id);
      const loadError = registry.loadError(definition.id);
      const row = el("tr");
      row.dataset.statusLayer = definition.id;
      const layerHead = el("th", undefined, definition.label);
      layerHead.scope = "row";
      row.append(layerHead);
      row.append(el("td", undefined, layer?.lastSuccessfulUpdate ? new Date(layer.lastSuccessfulUpdate).toLocaleString() : "not yet this session"));
      const error = loadError ?? layer?.lastError?.message;
      const at = layer?.lastError?.at;
      row.append(el("td", undefined, error ? `${error}${at ? ` (${new Date(at).toLocaleString()})` : ""}` : "none this session"));
      body.append(row);
    }
    table.append(head, body);
    tableWrap.append(table);
    dataStatus.append(tableWrap);
    dialog.append(dataStatus);
    const close = el("button", undefined, "Close");
    close.addEventListener("click", () => dialog.close());
    dialog.append(close);
  };
  return () => {
    render();
    dialog.showModal();
  };
}

// Checks public/drives/manifest.json: offline integrity, then whether each video exists and allows embedding.
// Usage: npm run drives (--offline for manifest only; --write stamps "checked" after a fully live pass).
// oEmbed answers 200 only for an existing, embeddable video; 401/403 mean embedding is off.
import { readFileSync, writeFileSync } from "node:fs";
import { validateDrives } from "./drive-manifest.mjs";

const FILE = new URL("../public/drives/manifest.json", import.meta.url);
const BOXES = new URL("./country-bounding-boxes.json", import.meta.url);
const data = JSON.parse(readFileSync(FILE, "utf8"));
const boundingBoxes = JSON.parse(readFileSync(BOXES, "utf8"));
const jsonIndex = process.argv.indexOf("--json");
const jsonOutput = jsonIndex >= 0 ? process.argv[jsonIndex + 1] : null;
if (jsonIndex >= 0 && !jsonOutput) throw new Error("--json needs a path");
const offline = process.argv.includes("--offline");
const offlineErrors = validateDrives(data, boundingBoxes);
let bad = offlineErrors.length;
const results = offlineErrors.map((error) => ({ id: error.id, title: error.id, verdict: "INVALID MANIFEST", message: error.message, ok: false }));
for (const error of offlineErrors) console.log(`INVALID  ${error.id}  ${error.message}`);

let liveChecked = 0;
if (!offline && offlineErrors.length === 0) {
  for (const d of data.drives) {
    let verdict;
    try {
      const o = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${d.youtubeId}`)}`, { signal: AbortSignal.timeout(20000) });
      if (o.status === 401 || o.status === 403) verdict = "NO EMBED";
      else if (!o.ok) verdict = "GONE";
      else verdict = "ok";
    } catch (err) {
      verdict = `ERROR ${err.message}`;
    }
    if (verdict !== "ok") bad++;
    liveChecked++;
    const title = `${d.label ?? d.city} — ${d.title}`;
    results.push({ id: d.id ?? d.youtubeId, title, verdict, ok: verdict === "ok" });
    console.log(`${verdict.padEnd(9)} ${d.youtubeId}  ${title}`);
  }
} else if (!offline) {
  console.log("Live video checks skipped until the manifest passes offline validation");
}

if (offline) console.log(`\n${data.drives.length - new Set(offlineErrors.map((error) => error.id)).size}/${data.drives.length} entries passed offline validation`);
else if (liveChecked) console.log(`\n${liveChecked - bad}/${liveChecked} embeddable`);
if (jsonOutput) writeFileSync(jsonOutput, `${JSON.stringify({ generated: new Date().toISOString(), mode: offline ? "offline" : "live", offlineErrors, results }, null, 2)}\n`);
if (process.argv.includes("--write") && !offline && bad === 0 && liveChecked === data.drives.length) {
  data.checked = new Date().toISOString().slice(0, 10);
  writeFileSync(FILE, JSON.stringify(data, null, 1) + "\n");
}
process.exitCode = bad ? 1 : 0;

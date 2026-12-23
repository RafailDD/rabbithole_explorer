// Checks public/drives/manifest.json: is each driving video still existing and embeddable?
// Usage: npm run drives  (add --write to store today's date in "checked" when all pass)
// oEmbed answers 200 only for an existing, embeddable video; 401/403 mean embedding is off.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../public/drives/manifest.json", import.meta.url);
const data = JSON.parse(readFileSync(FILE, "utf8"));
const jsonIndex = process.argv.indexOf("--json");
const jsonOutput = jsonIndex >= 0 ? process.argv[jsonIndex + 1] : null;
if (jsonIndex >= 0 && !jsonOutput) throw new Error("--json needs a path");
let bad = 0;
const results = [];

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
  results.push({ id: d.id ?? d.youtubeId, title: `${d.city} — ${d.title}`, verdict, ok: verdict === "ok" });
  console.log(`${verdict.padEnd(9)} ${d.youtubeId}  ${d.city} — ${d.title}`);
}
console.log(`\n${data.drives.length - bad}/${data.drives.length} embeddable`);
if (jsonOutput) writeFileSync(jsonOutput, `${JSON.stringify({ generated: new Date().toISOString(), results }, null, 2)}\n`);
if (process.argv.includes("--write") && bad === 0) {
  data.checked = new Date().toISOString().slice(0, 10);
  writeFileSync(FILE, JSON.stringify(data, null, 1) + "\n");
}
process.exitCode = bad ? 1 : 0;

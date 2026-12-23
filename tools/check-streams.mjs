// Checks public/data/live-streams.json: is each YouTube stream still live and embeddable?
// Usage: npm run streams  (add --write to store today's date in "checked" when all pass)
// Reads the public watch page once per stream; run it by hand now and then, not on a timer.
import { readFileSync, writeFileSync } from "node:fs";

const FILE = new URL("../public/data/live-streams.json", import.meta.url);
const data = JSON.parse(readFileSync(FILE, "utf8"));
const jsonIndex = process.argv.indexOf("--json");
const jsonOutput = jsonIndex >= 0 ? process.argv[jsonIndex + 1] : null;
if (jsonIndex >= 0 && !jsonOutput) throw new Error("--json needs a path");
let bad = 0;
const results = [];

// The watch page is the best source, but YouTube asks datacenter IPs to sign in ("not a bot").
// Fallback: oEmbed answers 200 only for an existing, embeddable video, and the "_live"
// thumbnail exists only while a stream is live.
async function check(id) {
  const res = await fetch(`https://www.youtube.com/watch?v=${id}`, { headers: { "accept-language": "en", "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(20000) });
  const html = await res.text();
  if (!/not a bot/.test(html)) {
    if (/"status":"(ERROR|UNPLAYABLE)"/.test(html)) return "GONE";
    if (/"playableInEmbed":false/.test(html)) return "NO EMBED";
    return /"isLiveNow":true/.test(html) ? "live" : "NOT LIVE";
  }
  const o = await fetch(`https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${id}`, { signal: AbortSignal.timeout(20000) });
  if (o.status === 401 || o.status === 403) return "NO EMBED";
  if (!o.ok) return "GONE";
  return liveThumb(id);
}

async function liveThumb(id) {
  const t = await fetch(`https://i.ytimg.com/vi/${id}/hqdefault_live.jpg`, { method: "HEAD", signal: AbortSignal.timeout(20000) });
  return t.ok ? "live" : "NOT LIVE";
}
for (const s of data.streams) {
  let verdict;
  try {
    verdict = await check(s.video);
    // Link-only streams (owner disallows embedding) only need to be live.
    if (s.embed === false && verdict === "NO EMBED") verdict = await liveThumb(s.video);
  } catch (err) {
    verdict = `ERROR ${err.message}`;
  }
  if (verdict !== "live") bad++;
  results.push({ id: s.video, title: s.title, verdict, ok: verdict === "live" });
  console.log(`${verdict.padEnd(9)} ${s.video}  ${s.title}`);
}
console.log(`\n${data.streams.length - bad}/${data.streams.length} live and embeddable`);
if (jsonOutput) writeFileSync(jsonOutput, `${JSON.stringify({ generated: new Date().toISOString(), results }, null, 2)}\n`);
if (process.argv.includes("--write") && bad === 0) {
  data.checked = new Date().toISOString().slice(0, 10);
  writeFileSync(FILE, JSON.stringify(data, null, 2) + "\n");
}
process.exitCode = bad ? 1 : 0;

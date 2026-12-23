// Fetches the historical-map data for the "history" timeline layer:
//  1. PALEOMAP PaleoAtlas rasters (CC BY 4.0, Zenodo 10596610) -> public/history/paleo/<age>ma.jpg
//  2. CShapes 2.0 GW topojson (data CC BY-NC-SA 4.0, via the CRAN R package mirror)
//     -> public/history/borders/<year>.geojson, coordinates rounded to 0.02 deg
//  3. public/history/manifest.json listing ages, years and credits.
// Run with normal internet:  node tools/fetch-history.mjs
// PoC subset:                 HISTORY_SUBSET=1 node tools/fetch-history.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { feature } from "topojson-client";

const ROOT = new URL("..", import.meta.url).pathname;
const OUT = join(ROOT, "public", "history");
const SUBSET = process.env.HISTORY_SUBSET === "1";

const PALEO_ZIP = "https://zenodo.org/api/records/10596610/files/Scotese_PaleoAtlas_2016_v3.zip/content";
const CSHAPES_TGZ = "https://cran.r-project.org/src/contrib/cshapes_2.0.tar.gz";
const CSHAPES_CREDIT = "CShapes 2.0 (Schvitz et al., 2022), https://icr.ethz.ch/data/cshapes/, data CC BY-NC-SA 4.0, https://creativecommons.org/licenses/by-nc-sa/4.0/; simplified and reformatted, shared under the same licence";
const CSHAPES_NOTICE = `CShapes 2.0 historical boundary data

Attribution: Schvitz, Rüegger, Girardin, Cederman, Weidmann and Gleditsch (2022),
"Mapping The International System, 1886-2017: The CShapes 2.0 Dataset",
Journal of Conflict Resolution 66(1): 144-61.
Source: https://icr.ethz.ch/data/cshapes/
Licence: Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International
(CC BY-NC-SA 4.0), https://creativecommons.org/licenses/by-nc-sa/4.0/

Changes: decoded from the CRAN R package TopoJSON, grouped by change year,
converted to GeoJSON and simplified. The adapted data remains under CC BY-NC-SA 4.0.
The project's MIT licence covers source code only, not this data.
`;

// Ages (Ma) to extract from the atlas. Full set is every map in the zip; subset keeps the PR small.
const AGES = [0, 1, 4, 6, 10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 120, 130, 145, 150, 165, 180, 200, 220, 250, 300, 350, 400, 450, 500, 540, 600, 750];
const SUBSET_AGES = [0, 10, 25, 50, 100, 150, 200, 300, 540];
const BORDER_YEARS = []; // filled from cshapes change-years
const SUBSET_YEARS = [1946, 1960, 1975, 1991, 2000, 2010, 2026];
const FIRST_BORDER_YEAR = 1946;

const fetchBuf = (url) => {
  const tmp = `/tmp/history-${Math.random().toString(36).slice(2)}`;
  execFileSync("curl", ["-sL", "--max-time", "300", "-A", "rabbithole_explorer-history-fetch/0.1", "-o", tmp, url]);
  const b = readFileSync(tmp);
  execFileSync("rm", ["-f", tmp]);
  return b;
};

async function main() {
  mkdirSync(join(OUT, "paleo"), { recursive: true });
  mkdirSync(join(OUT, "borders"), { recursive: true });
  writeFileSync(join(OUT, "borders", "LICENSE.txt"), CSHAPES_NOTICE);

  // ---- 1. PaleoAtlas rasters ----
  console.log("paleo: downloading PaleoAtlas (58 MB)…");
  const zipPath = "/tmp/paleoatlas.zip";
  if (!existsSync(zipPath)) writeFileSync(zipPath, fetchBuf(PALEO_ZIP));
  const { execSync } = await import("node:child_process");
  execSync(`cd /tmp && rm -rf paleoatlas && mkdir paleoatlas && cd paleoatlas && unzip -qo ${zipPath} 'PALEOMAP PaleoAtlas Rasters v3/*' 'License.txt'`);
  const manifestAges = [];
  for (const age of AGES) {
    if (SUBSET && !SUBSET_AGES.includes(age)) continue;
    const file = execSync(`ls /tmp/paleoatlas/'PALEOMAP PaleoAtlas Rasters v3' | grep -E '_0*${age}\\.jpg$' | head -1`).toString().trim();
    if (!file) { console.log(`  age ${age}: not found, skipped`); continue; }
    // downscale to 2048 px wide, jpeg q80
    const src = `/tmp/paleoatlas/PALEOMAP PaleoAtlas Rasters v3/${file}`;
    const dst = join(OUT, "paleo", `${age}ma.jpg`);
    writeFileSync("/tmp/history-resize.py", "import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1]).convert('RGB')\nw, h = im.size\nim.resize((2048, int(h * 2048 / w))).save(sys.argv[2], 'JPEG', quality=80)\n");
    execSync(`python3 /tmp/history-resize.py ${JSON.stringify(src)} ${JSON.stringify(dst)}`);
    const kb = Math.round(readFileSync(dst).length / 1024);
    console.log(`  ${age} Ma <- ${file} (${kb} KB)`);
    manifestAges.push(age);
  }
  const lic = readFileSync("/tmp/paleoatlas/License.txt", "utf8");
  writeFileSync(join(OUT, "paleo", "LICENSE.txt"), lic);

  // ---- 2. cshapes borders per change-year ----
  console.log("borders: downloading cshapes topojson…");
  const tgz = "/tmp/cshapes_2.0.tar.gz";
  if (!existsSync(tgz)) writeFileSync(tgz, fetchBuf(CSHAPES_TGZ));
  execSync(`cd /tmp && rm -rf cshapes_pkg && mkdir cshapes_pkg && tar xzf ${tgz} -C cshapes_pkg cshapes/inst/extdata/cshapes_2_gw.topojson.xz`);
  execSync(`python3 -c "import lzma,shutil; shutil.copyfileobj(lzma.open('/tmp/cshapes_pkg/cshapes/inst/extdata/cshapes_2_gw.topojson.xz','rb'), open('/tmp/cshapes_gw.topojson','wb'))"`);
  const topo = JSON.parse(readFileSync("/tmp/cshapes_gw.topojson", "utf8"));
  const all = feature(topo, topo.objects[Object.keys(topo.objects)[0]]).features;
  console.log(`  ${all.length} state-period features, ${topo.arcs.length} arcs`);
  // change-years: every year in [1946, 2026] where the active set differs from the previous year
  const yearFeatures = (year) =>
    all.filter((f) => {
      const s = String(f.properties.start), e = String(f.properties.end);
      return s <= `${year}-01-01` && (e === "9999-01-01" || e > `${year}-01-01`);
    });
  let prevKey = "";
  const years = [];
  for (let y = FIRST_BORDER_YEAR; y <= 2026; y++) {
    const feats = yearFeatures(y);
    const key = feats.map((f) => f.properties.gwcode + f.properties.start).sort().join(",");
    if (key !== prevKey) { years.push(y); prevKey = key; }
  }
  console.log(`  change-years: ${years.length} (${years[0]}–${years[years.length - 1]})`);
  const round = (n) => Math.round(n / 0.1) * 0.1; // ~10 km grid
  const isPoint = (a) => Array.isArray(a) && typeof a[0] === "number";
  const T = Number(process.env.HISTORY_PRECISION ?? 0.15); // deg; keep points further apart than this
  // keep only ring points that move > 0.08 deg from the last kept one (crude simplification)
  const simp = (coords) => {
    if (isPoint(coords)) return coords;
    if (isPoint(coords[0])) {
      const out = [];
      let lx = 0, ly = 0;
      for (const p of coords) {
        const x = round(p[0]), y = round(p[1]);
        if (out.length === 0 || Math.abs(x - lx) > T || Math.abs(y - ly) > T) { out.push([x, y]); lx = x; ly = y; }
      }
      return out;
    }
    return coords.map(simp);
  };
  const strip = (coords) => simp(coords);
  const manifestYears = [];
  for (const y of years) {
    if (SUBSET && !SUBSET_YEARS.includes(y)) continue;
    const feats = [];
    for (const f of yearFeatures(y)) {
      const g = { ...f.geometry, coordinates: strip(f.geometry.coordinates) };
      const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
      if (!polys.some((p) => p[0] && p[0].length >= 4)) continue; // drop slivers
      feats.push({
        type: "Feature",
        geometry: g,
        properties: { gwcode: f.properties.gwcode, name: f.properties.country_name },
      });
    }
    if (feats.length === 0) { console.log(`  ${y}: empty, skipped`); continue; }
    const gj = { type: "FeatureCollection", features: feats };
    writeFileSync(join(OUT, "borders", `${y}.geojson`), JSON.stringify(gj));
    const kb = Math.round(readFileSync(join(OUT, "borders", `${y}.geojson`)).length / 1024);
    console.log(`  ${y}: ${feats.length} states (${kb} KB)`);
    manifestYears.push(y);
  }

  // ---- 3. manifest ----
  const manifest = {
    paleoAges: manifestAges,
    borderYears: manifestYears,
    firstBorderYear: FIRST_BORDER_YEAR,
    credits: {
      paleo: "PALEOMAP PaleoAtlas for GPlates (Scotese), CC BY 4.0, via Zenodo 10596610",
      borders: CSHAPES_CREDIT,
    },
  };
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1));
  console.log("manifest written:", JSON.stringify({ ages: manifestAges.length, years: manifestYears.length }));
}

main().catch((e) => { console.error(e); process.exit(1); });

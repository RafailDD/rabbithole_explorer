import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateDrives } from "./drive-manifest.mjs";

let failed = 0;
const test = (name, fn) => {
  try {
    fn();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
};
const boxes = { countries: { Testland: { bbox: [0, 0, 10, 10] }, Pacific: { bbox: [170, -10, -170, 10] } } };
const drive = (overrides = {}) => ({ id: "one", city: "One", country: "Testland", lat: 5, lng: 5, youtubeId: "abcdefghijk", title: "Drive", channel: "Channel", ...overrides });
const manifest = (drives) => ({ drives });
const messages = (data, table = boxes) => validateDrives(data, table).map((error) => error.message).join("\n");

await test("valid manifest passes", () => {
  assert.deepEqual(validateDrives(manifest([drive(), drive({ id: "two", city: "Two", lat: 6, lng: 6 })]), boxes), []);
});

await test("pin outside its country bounding box fails", () => {
  assert.match(messages(manifest([drive({ lat: 20 })])), /outside Testland bounding box/);
});

await test("broken escapes in names fail", () => {
  for (const city of ["Belxe9m", "Joxe3o Pessoa", "Querxe9taro"]) assert.match(messages(manifest([drive({ city })])), /broken escape in name/);
});

await test("two pins sharing a point fail", () => {
  assert.match(messages(manifest([drive(), drive({ id: "two" })])), /duplicate point 5,5/);
});

await test("a repeated id fails", () => {
  assert.match(messages(manifest([drive(), drive({ lat: 6, lng: 6 })])), /duplicate id/);
});

await test("a country missing from the sourced table fails", () => {
  assert.match(messages(manifest([drive({ country: "Unknown" })])), /no bounding box for country/);
});

await test("antimeridian bounding boxes accept both sides and reject the gap", () => {
  assert.deepEqual(validateDrives(manifest([drive({ country: "Pacific", lng: 175 }), drive({ id: "two", country: "Pacific", lng: -175, lat: 4 })]), boxes), []);
  assert.match(messages(manifest([drive({ country: "Pacific", lng: 0 })]), boxes), /outside Pacific bounding box/);
});

await test("invalid world coordinates fail", () => {
  assert.match(messages(manifest([drive({ lat: 91 })])), /invalid coordinates/);
  assert.match(messages(manifest([drive({ lng: -181 })])), /invalid coordinates/);
});

await test("the corrected production manifest passes all offline checks", () => {
  const data = JSON.parse(readFileSync(new URL("../public/drives/manifest.json", import.meta.url), "utf8"));
  const table = JSON.parse(readFileSync(new URL("./country-bounding-boxes.json", import.meta.url), "utf8"));
  assert.deepEqual(validateDrives(data, table), []);
  assert.equal(data.drives.length, 175);
  assert.equal(data.drives.filter((entry) => ["manila", "metro-manila"].includes(entry.id)).length, 1);
  assert.equal(data.drives.find((entry) => entry.id === "belem").city, "Belém");
  assert.equal(data.drives.find((entry) => entry.id === "joao-pessoa").city, "João Pessoa");
  assert.equal(data.drives.find((entry) => entry.id === "queretaro").city, "Querétaro");
  for (const id of ["dagestan", "goa", "hawaii", "ibiza", "maldives", "qatar", "singapore", "sri-lanka"]) {
    assert.match(data.drives.find((entry) => entry.id === id).label, /country|region|state|island/);
  }
});

if (failed) {
  console.error(`${failed} drive manifest test(s) failed`);
  process.exitCode = 1;
} else {
  console.log("All drive manifest tests passed");
}

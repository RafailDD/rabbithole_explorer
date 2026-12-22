/**
 * Unit tests for the distance, bearing and elevation maths in src/geo.ts.
 * Runs in plain Node (type stripping, no test framework):  node --experimental-strip-types tools/test-geo.ts
 * Exits non-zero when a check fails. Reference values are independent of the implementation:
 * known city distances, exact cardinal bearings, and geometric limits (overhead = 90° up).
 */
import assert from "node:assert/strict";
import { bearingDeg, compass16, distanceKm, geodeticToEcef, lookAngles } from "../src/geo.ts";

let failed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`PASS  ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}: ${(err as Error).message}`);
  }
}
const near = (actual: number, expected: number, tol: number) =>
  assert.ok(Math.abs(actual - expected) <= tol, `expected ${expected} ± ${tol}, got ${actual}`);

// ---- distance ----
await test("distance: same point is zero", () => {
  assert.equal(distanceKm(51.95, 4.1, 51.95, 4.1), 0);
});
await test("distance: one degree at the equator is 111.195 km", () => {
  near(distanceKm(0, 0, 0, 1), 111.195, 0.001);
});
await test("distance: symmetric", () => {
  near(distanceKm(51.95, 4.1, 52.37, 4.9), distanceKm(52.37, 4.9, 51.95, 4.1), 1e-9);
});
await test("distance: Rotterdam–Amsterdam ≈ 71.8 km", () => {
  near(distanceKm(51.95, 4.1, 52.37, 4.9), 71.83, 0.5);
});
await test("distance: Rotterdam–London ≈ 295 km", () => {
  near(distanceKm(51.95, 4.1, 51.5074, -0.1278), 295.26, 1);
});

// ---- bearing ----
await test("bearing: cardinal directions are exact", () => {
  near(bearingDeg(0, 0, 1, 0), 0, 1e-9); // north
  near(bearingDeg(0, 0, 0, 1), 90, 1e-9); // east
  near(bearingDeg(0, 0, -1, 0), 180, 1e-9); // south
  near(bearingDeg(0, 0, 0, -1), 270, 1e-9); // west
});
await test("bearing: Rotterdam to Amsterdam points north-east", () => {
  const b = bearingDeg(51.95, 4.1, 52.37, 4.9);
  assert.ok(b > 20 && b < 60, `expected NE-ish, got ${b}`);
  assert.equal(compass16(b), "NE");
});
await test("bearing: always normalised to 0–360", () => {
  const b = bearingDeg(10, 20, -30, -150);
  assert.ok(b >= 0 && b < 360, `got ${b}`);
});

// ---- compass ----
await test("compass16: rose points", () => {
  assert.equal(compass16(0), "N");
  assert.equal(compass16(45), "NE");
  assert.equal(compass16(90), "E");
  assert.equal(compass16(135), "SE");
  assert.equal(compass16(180), "S");
  assert.equal(compass16(225), "SW");
  assert.equal(compass16(270), "W");
  assert.equal(compass16(315), "NW");
  assert.equal(compass16(359.9), "N");
  assert.equal(compass16(22.5), "NNE");
  assert.equal(compass16(202.5), "SSW");
});

// ---- ECEF ----
await test("geodeticToEcef: equator and pole match the WGS-84 axes", () => {
  const eq = geodeticToEcef(0, 0, 0);
  near(eq.x, 6378.137, 1e-6);
  near(eq.y, 0, 1e-9);
  near(eq.z, 0, 1e-9);
  const pole = geodeticToEcef(90, 0, 0);
  near(pole.z, 6356.752, 0.001); // semi-minor axis
  near(pole.x, 0, 1e-6);
});

// ---- look angles (elevation maths) ----
await test("lookAngles: a target directly overhead is at 90° elevation, at its altitude", () => {
  const la = lookAngles(0, 0, 0, 0, 0, 550);
  near(la.elevationDeg, 90, 1e-6);
  near(la.rangeKm, 550, 1e-6);
});
await test("lookAngles: a surface target due north is due north and slightly below horizontal", () => {
  const la = lookAngles(0, 0, 0, 1, 0, 0);
  near(la.azimuthDeg, 0, 1e-6);
  assert.ok(la.elevationDeg < 0 && la.elevationDeg > -1, `elevation ${la.elevationDeg} should be about -0.5° (Earth curves away)`);
});
await test("lookAngles: a target on the far side of the Earth is below the horizon", () => {
  const la = lookAngles(0, 0, 0, 0, 90, 550);
  assert.ok(la.elevationDeg < 0, `elevation ${la.elevationDeg} should be negative`);
});
await test("lookAngles: a nearby satellite is above the horizon, elevation falls with distance", () => {
  const close = lookAngles(51.95, 4.1, 0, 52.0, 4.2, 420);
  const far = lookAngles(51.95, 4.1, 0, 55.0, 7.0, 420);
  assert.ok(close.elevationDeg > 0 && close.elevationDeg <= 90, `close elevation ${close.elevationDeg}`);
  assert.ok(far.elevationDeg < close.elevationDeg, "elevation must fall as the target moves away");
  assert.ok(close.rangeKm >= 420, "range is at least the altitude");
});
await test("lookAngles: a fixed target sits lower in the sky from a higher observer (like from a plane)", () => {
  const ground = lookAngles(51.95, 4.1, 0, 52.6, 4.6, 420);
  const mountain = lookAngles(51.95, 4.1, 3, 52.6, 4.6, 420);
  assert.ok(mountain.elevationDeg < ground.elevationDeg);
  assert.ok(mountain.rangeKm < ground.rangeKm);
});
await test("lookAngles: matches satellite.js ecfToLookAngles (independent implementation)", async () => {
  const sat = await import("satellite.js");
  const cases: [number, number, number, number, number, number][] = [
    [51.95, 4.1, 0, 52.6, 4.6, 420],
    [0, 0, 0, 1, 0, 0],
    [51.95, 4.1, 3, 52.6, 4.6, 420],
    [10, 20, 0, -30, 100, 1200],
    [-33.9, 151.2, 0.1, -35.0, 149.0, 550],
  ];
  for (const [la, lo, ha, tla, tlo, tha] of cases) {
    const mine = lookAngles(la, lo, ha, tla, tlo, tha);
    const ref = sat.ecfToLookAngles(
      { longitude: (lo * Math.PI) / 180, latitude: (la * Math.PI) / 180, height: ha },
      geodeticToEcef(tla, tlo, tha),
    );
    near(mine.elevationDeg, (ref.elevation * 180) / Math.PI, 1e-6);
    near(mine.azimuthDeg, ((ref.azimuth * 180) / Math.PI + 360) % 360, 1e-6);
    near(mine.rangeKm, ref.rangeSat, 1e-6);
  }
});

if (failed) {
  console.log(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nall geo tests passed");

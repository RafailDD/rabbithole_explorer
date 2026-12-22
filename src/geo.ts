/**
 * Small spherical/ECEF geo maths shared by the "What's around here?" card, with no imports
 * so it can also be unit-tested directly in Node (tools/test-geo.ts, type-stripped).
 * WGS-84 ellipsoid; distances in km, angles in degrees.
 */

const R_KM = 6371.0; // mean Earth radius, for the haversine
const WGS84_A_KM = 6378.137; // semi-major axis
const WGS84_F = 1 / 298.257223563; // flattening
const WGS84_E2 = WGS84_F * (2 - WGS84_F); // first eccentricity squared

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Great-circle distance between two points (haversine). */
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing from point 1 to point 2, degrees clockwise from north (0–360). */
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = rad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLon);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

/** 16-point compass rose label for a bearing in degrees. */
export function compass16(bearing: number): string {
  return COMPASS[Math.round(((bearing % 360) + 360) % 360 / 22.5) % 16];
}

export interface Ecef {
  x: number;
  y: number;
  z: number;
}

/** Geodetic (lat, lon in degrees, altitude in km) to ECEF metres… kilometres, WGS-84. */
export function geodeticToEcef(latDeg: number, lonDeg: number, altKm: number): Ecef {
  const phi = rad(latDeg);
  const lambda = rad(lonDeg);
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const n = WGS84_A_KM / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  return {
    x: (n + altKm) * cosPhi * Math.cos(lambda),
    y: (n + altKm) * cosPhi * Math.sin(lambda),
    z: (n * (1 - WGS84_E2) + altKm) * sinPhi,
  };
}

export interface LookAngles {
  /** Degrees clockwise from north (0–360). */
  azimuthDeg: number;
  /** Degrees above the horizon; negative means below it. */
  elevationDeg: number;
  /** Straight-line distance to the target, km. */
  rangeKm: number;
}

/**
 * Look angles of a target (e.g. a satellite at its subpoint and altitude) from an observer
 * on the ground: ECEF difference rotated into the observer's local east/north/up frame.
 */
export function lookAngles(
  obsLat: number,
  obsLon: number,
  obsAltKm: number,
  tgtLat: number,
  tgtLon: number,
  tgtAltKm: number,
): LookAngles {
  const o = geodeticToEcef(obsLat, obsLon, obsAltKm);
  const t = geodeticToEcef(tgtLat, tgtLon, tgtAltKm);
  const dx = t.x - o.x;
  const dy = t.y - o.y;
  const dz = t.z - o.z;
  const phi = rad(obsLat);
  const lambda = rad(obsLon);
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const sinLambda = Math.sin(lambda);
  const cosLambda = Math.cos(lambda);
  const east = -sinLambda * dx + cosLambda * dy;
  const north = -sinPhi * cosLambda * dx - sinPhi * sinLambda * dy + cosPhi * dz;
  const up = cosPhi * cosLambda * dx + cosPhi * sinLambda * dy + sinPhi * dz;
  const rangeKm = Math.sqrt(east * east + north * north + up * up);
  return {
    azimuthDeg: (deg(Math.atan2(east, north)) + 360) % 360,
    elevationDeg: deg(Math.asin(Math.max(-1, Math.min(1, up / rangeKm)))),
    rangeKm,
  };
}

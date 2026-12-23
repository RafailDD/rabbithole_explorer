import type { Box } from "./providers";

export const MAX_VIEW_BOX_DEG = 20;
export const MAX_GEOCACHE_RADIUS_KM = 50;
export const MAX_AIRCRAFT_DISTANCE_NM = 250;

export function gridForZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) throw new Error("invalid zoom");
  if (zoom >= 12) return 0.001;
  if (zoom >= 9) return 0.01;
  if (zoom >= 6) return 0.1;
  if (zoom >= 3) return 1;
  return 5;
}

export function formatCoord(value: number, zoom: number): string {
  const grid = gridForZoom(zoom);
  return value.toFixed(grid >= 1 ? 0 : grid >= 0.1 ? 1 : grid >= 0.01 ? 2 : 3);
}

export function normalizeCenter(lat: number, lon: number, zoom: number): { lat: number; lon: number } {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new Error("centre outside the world");
  const grid = gridForZoom(zoom);
  return {
    lat: Math.max(-90, Math.min(90, Math.round(lat / grid) * grid)),
    lon: Math.max(-180, Math.min(180, Math.round(lon / grid) * grid)),
  };
}

export function normalizeBox(value: string | Box, zoom: number, maxSpan = MAX_VIEW_BOX_DEG, clamp = false, minSpan = 0): string {
  const parts = typeof value === "string" ? value.split(",").map(Number) : value;
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) throw new Error("invalid bounding box");
  let [w, s, e, n] = parts as Box;
  if ((!clamp && (w < -180 || e > 180 || s < -90 || n > 90)) || e < -180 || w > 180 || n < -90 || s > 90) throw new Error("bounding box outside the world");
  if (w > e || s > n) throw new Error("invalid bounding box order");
  if (clamp) {
    w = Math.max(-180, w);
    s = Math.max(-90, s);
    e = Math.min(180, e);
    n = Math.min(90, n);
  }
  if (minSpan > 0) {
    const padW = Math.max(0, minSpan - (e - w)) / 2;
    const padS = Math.max(0, minSpan - (n - s)) / 2;
    w = Math.max(-180, w - padW);
    s = Math.max(-90, s - padS);
    e = Math.min(180, e + padW);
    n = Math.min(90, n + padS);
  }
  const grid = gridForZoom(zoom);
  const rounded: Box = [
    Math.max(-180, Math.floor(w / grid) * grid),
    Math.max(-90, Math.floor(s / grid) * grid),
    Math.min(180, Math.ceil(e / grid) * grid),
    Math.min(90, Math.ceil(n / grid) * grid),
  ];
  if (rounded[0] > rounded[2] || rounded[1] > rounded[3]) throw new Error("invalid bounding box order");
  if (rounded[2] - rounded[0] > maxSpan || rounded[3] - rounded[1] > maxSpan) throw new Error(`zoom in: view exceeds ${maxSpan}°`);
  return rounded.map((part) => formatCoord(part, zoom)).join(",");
}

export function normalizeAircraftDistance(value: number, zoom: number): number {
  if (!Number.isFinite(value) || value < 1 || value > MAX_AIRCRAFT_DISTANCE_NM) throw new Error(`aircraft distance must be 1–${MAX_AIRCRAFT_DISTANCE_NM} nautical miles`);
  const step = zoom >= 9 ? 1 : zoom >= 6 ? 5 : 10;
  return Math.min(MAX_AIRCRAFT_DISTANCE_NM, Math.max(step, Math.ceil(value / step) * step));
}

export function normalizeAircraftPath(path: string, zoom: number): string | null {
  const point = path.match(/^(\/v2|\/api\/v3)\/lat\/([^/]+)\/lon\/([^/]+)\/dist\/([^/]+)$/);
  if (point) {
    try {
      const center = normalizeCenter(Number(point[2]), Number(point[3]), zoom);
      const distance = normalizeAircraftDistance(Number(point[4]), zoom);
      return `${point[1]}/lat/${formatCoord(center.lat, zoom)}/lon/${formatCoord(center.lon, zoom)}/dist/${distance}`;
    } catch {
      return null;
    }
  }
  if (/^\/v2\/hex\/[0-9a-f]{6}$/.test(path) || /^\/api\/v2\/hex\/[0-9a-f]{6}$/.test(path) || /^\/[0-9a-f]{2}\/trace_full_[0-9a-f]{6}\.json$/.test(path)) return path;
  return null;
}

export function validateFireDays(days: number): number {
  if (!Number.isInteger(days) || days < 1 || days > 5) throw new Error("FIRMS day range must be 1–5");
  return days;
}

export function validateGeocacheRadius(radius: number): number {
  if (!Number.isInteger(radius) || radius < 1 || radius > MAX_GEOCACHE_RADIUS_KM) throw new Error(`geocache radius must be 1–${MAX_GEOCACHE_RADIUS_KM} km`);
  return radius;
}

export function zoomForBox(value: string | Box): number {
  const parts = typeof value === "string" ? value.split(",").map(Number) : value;
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) throw new Error("invalid bounding box");
  const span = Math.max(parts[2] - parts[0], parts[3] - parts[1]);
  return span <= 0.02 ? 12 : span <= 0.2 ? 9 : span <= 2 ? 6 : span <= 20 ? 3 : 0;
}

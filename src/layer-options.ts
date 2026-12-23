export const QUAKE_MAGS: [string, string, number][] = [
  ["all", "all magnitudes", -9],
  ["1.0", "M1+", 1],
  ["2.5", "M2.5+", 2.5],
  ["4.0", "M4+", 4],
  ["4.5", "M4.5+", 4.5],
  ["5.0", "M5+", 5],
  ["6.0", "M6+", 6],
  ["7.0", "M7+", 7],
];

export const QUAKE_PERIODS: [string, string, number][] = [
  ["hour", "past hour", 1],
  ["day", "past day", 24],
  ["week", "past week", 24 * 7],
  ["month", "past month", 24 * 30],
  ["year", "past year", 24 * 365],
  ["5y", "past 5 years", 24 * 365 * 5],
  ["20y", "past 20 years", 24 * 365 * 20],
];

export const QUAKE_MAG_KEY = "rhe.quakes.mag";
export const QUAKE_PERIOD_KEY = "rhe.quakes.period";

export const SAT_GROUPS: Record<string, { label: string; color: string }> = {
  stations: { label: "Space stations", color: "#7048e8" },
  "gps-ops": { label: "GPS", color: "#0c8599" },
  weather: { label: "Weather", color: "#e67700" },
  visual: { label: "Brightest", color: "#495057" },
};
export const SAT_DEFAULT_GROUPS = ["stations", "gps-ops", "weather"];
export const SAT_GROUPS_KEY = "rhe.sats.groups";

export const HISTORY_PRESENT = 2026;
export const HISTORY_MAX_YEARS_AGO = 540_000_000;
export const HISTORY_YEAR_KEY = "rhe.history.year";

export function validateDrives(data, boundingBoxes) {
  const errors = [];
  const add = (id, message) => errors.push({ id, message });
  if (!data || !Array.isArray(data.drives)) {
    add("manifest", "drives must be an array");
    return errors;
  }
  const countries = boundingBoxes?.countries ?? {};
  const ids = new Map();
  const points = new Map();
  for (const [index, drive] of data.drives.entries()) {
    const id = typeof drive?.id === "string" && drive.id ? drive.id : `entry ${index + 1}`;
    for (const field of ["id", "city", "country", "youtubeId", "title", "channel"]) {
      if (typeof drive?.[field] !== "string" || !drive[field].trim()) add(id, `${field} is required`);
    }
    if (typeof drive?.label === "string" && !drive.label.trim()) add(id, "label must not be empty");
    for (const name of [drive?.city, drive?.label]) {
      if (typeof name === "string" && /x[0-9a-f]{2}/i.test(name)) add(id, `broken escape in name: ${name}`);
    }
    if (ids.has(drive?.id)) add(id, `duplicate id; first used by ${ids.get(drive.id)}`);
    else if (drive?.id) ids.set(drive.id, id);
    const validLat = Number.isFinite(drive?.lat) && drive.lat >= -90 && drive.lat <= 90;
    const validLng = Number.isFinite(drive?.lng) && drive.lng >= -180 && drive.lng <= 180;
    if (!validLat || !validLng) {
      add(id, `invalid coordinates: ${drive?.lat},${drive?.lng}`);
      continue;
    }
    const point = `${drive.lat},${drive.lng}`;
    if (points.has(point)) add(id, `duplicate point ${point}; first used by ${points.get(point)}`);
    else points.set(point, id);
    const country = countries[drive?.country];
    if (!country) {
      add(id, `no bounding box for country: ${drive?.country}`);
      continue;
    }
    const box = country.bbox;
    if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) {
      add(id, `invalid bounding box for country: ${drive.country}`);
      continue;
    }
    const [west, south, east, north] = box;
    const longitudeInside = west <= east ? drive.lng >= west && drive.lng <= east : drive.lng >= west || drive.lng <= east;
    if (!longitudeInside || drive.lat < south || drive.lat > north) {
      add(id, `point ${point} lies outside ${drive.country} bounding box ${box.join(",")}`);
    }
  }
  return errors;
}

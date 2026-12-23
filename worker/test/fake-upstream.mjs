import http from "node:http";
const port = Number(process.env.FAKE_UPSTREAM_PORT || 18092);
const calls = [];
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  if (url.pathname === "/__counts") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(calls));
    return;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const host = parts.shift() ?? "";
  const path = `/${parts.join("/")}`;
  calls.push({ host, path });
  res.setHeader("content-type", "application/json");
  if (host === "api.windy.com") {
    res.end("[]");
    return;
  }
  if (host === "firms.modaps.eosdis.nasa.gov") {
    res.setHeader("content-type", "text/csv");
    res.end("latitude,longitude,acq_date,acq_time,confidence,frp,satellite\n51.95,4.10,2026-12-23,1200,high,5,VIIRS\n");
    return;
  }
  if (host === "api.openaq.org" && path === "/v3/locations") {
    res.end(JSON.stringify({ results: [{ id: 1, name: "Test station", locality: "Rotterdam", country: { code: "NL" }, coordinates: { latitude: 51.95, longitude: 4.1 }, sensors: [{ id: 11, parameter: { id: 2, name: "pm25", units: "µg/m³" } }] }] }));
    return;
  }
  if (host === "api.openaq.org" && path === "/v3/locations/1/latest") {
    res.end(JSON.stringify({ results: [{ datetime: { utc: new Date().toISOString() }, value: 5, coordinates: { latitude: 51.95, longitude: 4.1 }, sensorsId: 11, locationsId: 1 }] }));
    return;
  }
  if (host === "www.opencaching.de") {
    res.end(JSON.stringify({ TEST1: { code: "TEST1", name: "Test cache", location: "51.95|4.10", type: "Traditional", status: "Available", difficulty: 1, terrain: 1, size2: "small", founds: 0, url: "https://www.opencaching.de/viewcache.php?wp=TEST1" } }));
    return;
  }
  if (host === "api.adsb.lol") {
    res.end(JSON.stringify({ ac: [] }));
    return;
  }
  res.writeHead(404);
  res.end(JSON.stringify({ error: "unexpected fake upstream", host, path }));
});
server.listen(port, "127.0.0.1", () => console.log(`fake upstream on 127.0.0.1:${port}`));

(() => {
  const connect = [
    "'self'",
    "ws://localhost:5173",
    "http://localhost:8787",
    "ws://localhost:8787",
    "http://127.0.0.1:8787",
    "ws://127.0.0.1:8787",
    "http://localhost:8090",
    "http://127.0.0.1:8090",
    "https://tiles.openfreemap.org",
    "https://gibs.earthdata.nasa.gov",
    "https://api.maptiler.com",
    "https://tiles.maps.eox.at",
    "https://nominatim.openstreetmap.org",
    "https://earthquake.usgs.gov",
    "https://www.seismicportal.eu",
    "https://celestrak.org",
    "https://services4.arcgis.com",
    "https://volcanoes.usgs.gov",
    "https://services.swpc.noaa.gov",
    "https://api.rainviewer.com",
    "https://tilecache.rainviewer.com",
    "https://mapservices.weather.noaa.gov",
    "https://api.tidesandcurrents.noaa.gov",
    "https://data.police.uk",
    "https://vrs-standing-data.adsb.lol",
  ];
  const images = [
    "'self'",
    "data:",
    "blob:",
    "https://tiles.openfreemap.org",
    "https://gibs.earthdata.nasa.gov",
    "https://api.maptiler.com",
    "https://tiles.maps.eox.at",
    "https://tilecache.rainviewer.com",
    "https://imgproxy.windy.com",
  ];
  const frames = ["'self'", "https://www.youtube-nocookie.com", "https://webcams.windy.com"];

  const addOrigin = (value, webSocket) => {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" && url.protocol !== "http:") return;
      connect.push(url.origin);
      if (webSocket) connect.push(`${url.protocol === "https:" ? "wss" : "ws"}://${url.host}`);
    } catch {}
  };
  const addSaved = (key, webSocket) => {
    try {
      const value = localStorage.getItem(key);
      if (value) addOrigin(value, webSocket);
    } catch {}
  };

  addSaved("rhe.relay.url", true);
  addSaved("rhe.antenna.url", false);
  addOrigin(document.querySelector('meta[name="rhe-relay"]')?.getAttribute("content") || "", true);

  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${[...new Set(images)].join(" ")}`,
    "font-src 'self' data:",
    `connect-src ${[...new Set(connect)].join(" ")}`,
    "worker-src 'self' blob:",
    "child-src 'self' blob:",
    `frame-src ${[...new Set(frames)].join(" ")}`,
    "media-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
  const meta = document.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("data-csp-full", "");
  meta.setAttribute("content", `${policy};`);
  document.head.appendChild(meta);
})();

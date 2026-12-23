// Every data source the app uses or plans to use, for the "About the data" panel.
// Layers report which source ids they currently use (DataLayer.sourceIds()).

export interface DataSource {
  id: string;
  name: string;
  url: string;
  credit: string;
  terms: string;
  /** Not wired into any layer yet. */
  planned?: boolean;
}

export const SOURCES: DataSource[] = [
  {
    id: "openfreemap",
    name: "OpenFreeMap",
    url: "https://openfreemap.org/",
    credit: "OpenFreeMap © OpenMapTiles © OpenStreetMap contributors",
    terms: "Basemap tiles. Free, attribution required. OpenStreetMap data under ODbL.",
  },
  {
    id: "nominatim",
    name: "OpenStreetMap Nominatim (place search)",
    url: "https://nominatim.org/",
    credit: "Search: Nominatim, © OpenStreetMap contributors (ODbL)",
    terms: "Used only when you search a place name and press Enter (max 1 search per second). Coordinates are handled locally.",
  },
  {
    id: "eox",
    name: "Sentinel-2 cloudless by EOX",
    url: "https://s2maps.eu",
    credit: "Sentinel-2 cloudless 2023 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2023)",
    terms: "Satellite background map. CC BY-NC-SA 4.0: non-commercial use with attribution.",
  },
  {
    id: "maptiler",
    name: "MapTiler",
    url: "https://www.maptiler.com/copyright/",
    credit: "© MapTiler © OpenStreetMap contributors",
    terms: "Sharp satellite background map. Free plan with your own key, attribution required.",
  },
  {
    id: "nasagibs",
    name: "NASA EOSDIS GIBS",
    url: "https://earthdata.nasa.gov/gibs",
    credit: "Imagery: NASA EOSDIS GIBS (VIIRS true colour)",
    terms: "Yesterday's satellite imagery, about 250 m per pixel. Free; credit NASA.",
  },
  {
    id: "adsblol",
    name: "adsb.lol",
    url: "https://adsb.lol/",
    credit: "Aircraft data: adsb.lol (ODbL 1.0)",
    terms: "Open Database Licence: attribution, share-alike on derived databases.",
  },
  {
    id: "adsbfi",
    name: "adsb.fi",
    url: "https://adsb.fi/",
    credit: "Aircraft data: adsb.fi",
    terms: "Personal, non-commercial use; cite adsb.fi with a link.",
  },
  {
    id: "airplaneslive",
    name: "airplanes.live",
    url: "https://airplanes.live/",
    credit: "Aircraft data: airplanes.live",
    terms: "Non-commercial use, no SLA. Not used yet: asks apps to contact them first.",
    planned: true,
  },
  {
    id: "vrsroutes",
    name: "Virtual Radar Server standing data (via adsb.lol)",
    url: "https://github.com/vradarserver/standing-data",
    credit: "Flight routes: VRS standing data (CC0)",
    terms: "Public domain (CC0). Crowd-sourced routes by callsign; can be outdated. Fetched only for the aircraft you click.",
  },
  {
    id: "decoder",
    name: "Your own ADS-B decoder (optional)",
    url: "https://github.com/flightaware/dump1090",
    credit: "My antenna: your local decoder",
    terms: "Read directly by this browser tab from the address you enter; never uploaded or stored.",
  },
  {
    id: "usgs",
    name: "USGS Earthquake Hazards Program",
    url: "https://earthquake.usgs.gov/",
    credit: "Earthquakes: USGS",
    terms: "US public domain; courtesy credit.",
  },
  {
    id: "emsc",
    name: "EMSC-CSEM (European-Mediterranean Seismological Centre)",
    url: "https://www.emsc-csem.org/",
    credit: "Earthquakes (Europe): EMSC-CSEM",
    terms: "FDSN event query (GeoJSON, open CORS, no key), restricted to a Europe bounding box, same magnitude × period selects as USGS. Reviewed European catalog; courtesy credit.",
  },
  {
    id: "celestrak",
    name: "CelesTrak",
    url: "https://celestrak.org/",
    credit: "Satellite orbits: CelesTrak",
    terms: "Free; citation requested. One download per 2 h per data set (cached in your browser).",
  },
  {
    id: "packetbroker",
    name: "Packet Broker / The Things Network",
    url: "https://www.thethingsnetwork.org/",
    credit: "LoRa gateways: Packet Broker / TTN",
    terms: "Courtesy credit. Daily snapshot made by tools/fetch-gateways.mjs (they ask users to cache); positions rounded to ~100 m.",
  },
  {
    id: "aisstream",
    name: "AISStream",
    url: "https://aisstream.io/",
    credit: "Ships: AISStream",
    terms: "Free, no SLA. Relayed through our Cloudflare Worker, which holds the API key; the relay keeps ships in memory for 30 min at most and stores nothing.",
  },
  {
    id: "windy",
    name: "Windy Webcams API",
    url: "https://www.windy.com/webcams/add",
    credit: "Webcams provided by windy.com – add new webcam",
    terms: "Free plan. Public webcams listed through our Cloudflare Worker, which holds the API key and caches each map tile for 10 minutes. Pictures and timelapse players come straight from Windy and load only when you click a camera. Pictures belong to the camera operators; not to be republished.",
  },
  {
    id: "noaa-ovation",
    name: "NOAA SWPC OVATION Prime aurora nowcast",
    url: "https://www.spaceweather.gov/products/aurora-30-minute-forecast",
    credit: "Aurora forecast: NOAA SWPC OVATION",
    terms: "US government work (public domain); courtesy credit. Global 1° grid of aurora probability for both hemispheres, fetched directly by your browser (open CORS) and polled every 30 minutes; only cells above the chosen probability are drawn.",
  },
  {
    id: "smithsonian-gvp",
    name: "Smithsonian Global Volcanism Program (Volcanoes of the World)",
    url: "https://volcano.si.edu/",
    credit: "Volcanoes: Smithsonian GVP",
    terms: "Holocene volcano list (1434 volcanoes), read from GVP's ArcGIS Online mirror (open CORS, GeoJSON); cached in your browser for 24 h. Cite: Global Volcanism Program, 2026, Volcanoes of the World (v5.4.1), Smithsonian Institution.",
  },
  {
    id: "usgs-vhp",
    name: "USGS Volcano Hazards Program (current alerts)",
    url: "https://volcanoes.usgs.gov/",
    credit: "Volcano alerts: USGS VHP",
    terms: "US public domain; courtesy credit. Current CAP alert levels for elevated volcanoes, fetched directly by your browser (open CORS), polled every 15 minutes.",
  },
  {
    id: "noaa-coops",
    name: "NOAA CO-OPS (tide stations, water levels, predictions)",
    url: "https://tidesandcurrents.noaa.gov/",
    credit: "Tides: NOAA CO-OPS",
    terms: "US government work (public domain); courtesy credit. Active water-level station list from NOAA's ArcGIS mirror (cached in your browser 24 h); current level and today's high/low predictions fetched per clicked station from the datagetter API. Both endpoints send CORS headers; no key needed.",
  },
  {
    id: "openaq",
    name: "OpenAQ (air quality stations)",
    url: "https://openaq.org/",
    credit: "Air quality: OpenAQ",
    terms: "OpenAQ API v3 via our relay (no CORS there, key kept server-side as the OPENAQ_KEY secret): stations in the current view with their latest PM2.5/PM10/O₃/NO₂/SO₂/CO. 30-min cache on the relay. CC BY 4.0 data, courtesy credit.",
  },
  {
    id: "policeuk",
    name: "data.police.uk (UK street-level crime)",
    url: "https://data.police.uk/",
    credit: "Crime (UK): data.police.uk",
    terms: "UK only, latest month. Street-level records are aggregated into ~1 km grid cells in your browser; areas with fewer than 5 reported crimes are never shown. No individual incidents or locations are displayed. Open data (OGL), courtesy credit.",
  },
  {
    id: "cshapes",
    name: "CShapes 2.0 — historical state boundaries (1946→today)",
    url: "https://icr.ethz.ch/data/cshapes/",
    credit: "Historical borders: CShapes 2.0 (Schvitz et al., 2022)",
    terms: "Bundled, simplified per-change-year GeoJSON from CShapes 2.0. Data CC BY-NC-SA 4.0: attribution, non-commercial use and share-alike required; https://creativecommons.org/licenses/by-nc-sa/4.0/. Coordinates simplified to ~10 km — world-scale overlay only.",
  },
  {
    id: "paleomap",
    name: "PALEOMAP PaleoAtlas for GPlates — continents through deep time",
    url: "https://www.earthbyte.org/",
    credit: "Continents: PALEOMAP PaleoAtlas (Scotese)",
    terms: "Per-age world rasters bundled in the app (public/history/paleo), from the PaleoAtlas for GPlates (CC BY 4.0, Zenodo 10596610), downscaled to 2048 px. Shown as an overlay; the current basemap can be switched off separately.",
  },
  {
    id: "oldmaps",
    name: "Old scanned maps (manifest-driven, public domain / IIIF)",
    url: "https://www.davidrumsey.com/",
    credit: "Old maps: per-map sources in the manifest",
    terms: "Georeferenced historical map scans draped over the live map, each with its own toggle and a shared opacity slider. Manifest format in public/oldmaps/manifest.json; curate from public-domain IIIF collections (Rumsey, LOC, Old Maps Online).",
  },
  {
    id: "noaa-ndbc",
    name: "NOAA National Data Buoy Center (ocean buoys / marine stations)",
    url: "https://www.ndbc.noaa.gov/",
    credit: "Ocean buoys: NOAA NDBC",
    terms: "US government work (public domain); courtesy credit. Latest reading of every marine station (wind, waves, temperatures) as one KML. NDBC sends no CORS header, so the page reads it through our relay, which caches it for 30 minutes; polled every 30 min. Station pages link to ndbc.noaa.gov.",
  },
  {
    id: "nasafirms",
    name: "NASA FIRMS (LANCE) active fires",
    url: "https://firms.modaps.eosdis.nasa.gov/",
    credit: "Wildfires: NASA FIRMS",
    terms: "US government work (public domain); courtesy credit. Near-real-time satellite fire hotspots (MODIS/VIIRS). Free MAP_KEY held as a secret by our Cloudflare Worker (FIRMS sends no CORS header); the page asks the relay for its current view, last 24 h, and the relay caches each box for 10 minutes.",
  },
  {
    id: "rainviewer",
    name: "RainViewer Weather Maps API",
    url: "https://www.rainviewer.com/api.html",
    credit: "Weather radar: RainViewer",
    terms: "Free for personal, non-commercial use; attribution with a link to rainviewer.com is required (shown in the credit line while the layer is on). The frame timeline and the map tiles are fetched directly by your browser (open CORS); the timeline is polled every 10 minutes.",
  },
  {
    id: "visitors",
    name: "Visitor counter (this relay)",
    url: "https://github.com/RafailDD/rabbithole_explorer",
    credit: "Visitor counter: our relay",
    terms: "Counts page loads per country (Cloudflare CF-IPCountry header) when a page loads. No IPs, cookies or IDs are stored, so these are loads, not unique visitors. Shown in the panel, not on the map.",
    planned: true,
  },
  {
    id: "youtube",
    name: "YouTube live webcams (hand-picked)",
    url: "https://www.youtube.com/",
    credit: "Live video: YouTube channels",
    terms: "A short list of public live webcams chosen by hand (no security or private cameras). The player loads only when you click a stream, from youtube-nocookie.com, muted. Each stream belongs to its channel.",
  },
];

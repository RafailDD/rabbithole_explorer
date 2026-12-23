import type { AircraftLayer } from "./aircraft";
import type { LayerDefinition } from "./registry";
import { oldMapsPanelVisible } from "./oldmaps-manifest";

export const LAYER_CATALOG: LayerDefinition[] = [
  { id: "night", label: "Day / night", load: async () => new (await import("./daynight")).DayNightLayer() },
  { id: "radar", label: "Weather radar", load: async () => new (await import("./radar")).RadarLayer() },
  { id: "aurora", label: "Aurora forecast", load: async () => new (await import("./aurora")).AuroraLayer() },
  { id: "fires", label: "Wildfires", load: async () => new (await import("./fires")).FiresLayer() },
  { id: "volcanoes", label: "Volcanoes", load: async () => new (await import("./volcanoes")).VolcanoesLayer() },
  { id: "airq", label: "Air quality", load: async () => new (await import("./airq")).AirQualityLayer() },
  { id: "radiation", label: "Radiation", load: async () => new (await import("./radiation")).RadiationLayer() },
  { id: "geocache", label: "Geocaches", load: async () => new (await import("./geocache")).GeocacheLayer() },
  { id: "drives", label: "Driving videos", load: async () => new (await import("./drives")).DrivesLayer() },
  { id: "crime", label: "Crime (UK)", load: async () => new (await import("./crime")).CrimeLayer() },
  { id: "history", label: "History timeline", load: async () => new (await import("./history")).HistoryLayer() },
  { id: "oldmaps", label: "Old maps", panelVisible: oldMapsPanelVisible, load: async () => new (await import("./oldmaps")).OldMapsLayer() },
  { id: "buoys", label: "Ocean buoys", load: async () => new (await import("./buoys")).BuoysLayer() },
  { id: "tides", label: "Tides", load: async () => new (await import("./tides")).TidesLayer() },
  { id: "quakes", label: "Earthquakes", load: async () => new (await import("./quakes")).QuakesLayer() },
  { id: "lora", label: "LoRa gateways (TTN & peers)", load: async () => new (await import("./lora")).LoraLayer() },
  {
    id: "sats",
    label: "Satellites",
    load: async () => new (await import("./satellites")).SatellitesLayer(),
  },
  { id: "webcams", label: "Webcams (Windy)", load: async () => new (await import("./webcams")).WebcamsLayer() },
  { id: "streams", label: "Live video (YouTube)", load: async () => new (await import("./streams")).StreamsLayer() },
  { id: "ships", label: "Ships (AIS)", load: async () => new (await import("./ships")).ShipsLayer() },
  { id: "air", label: "Aircraft (public feed)", load: async () => new (await import("./aircraft")).AircraftLayer() },
  {
    id: "mine",
    label: "My antenna (draft)",
    load: async (registry) => {
      const [{ AntennaLayer }, air] = await Promise.all([import("./antenna"), registry.ensureLoaded("air")]);
      return new AntennaLayer(air as AircraftLayer);
    },
  },
];

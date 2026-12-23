import { loadString, saveString } from "./storage";
import { cspAllowsRelay } from "./csp";

// Address of the rabbithole relay (worker/), shared by every layer that needs one (aircraft,
// ships, webcams). Two ways to run the app:
// - hosted: the published site uses the relay it was built with (VITE_RELAY_URL);
// - self-hosted: `npm run selfhost` runs the relay on this computer (localhost:8787) with
//   your own keys.
// Chosen in the panel ("Relay:"), remembered in this browser.

const KEY = "rhe.relay.url";
/** The relay this build was made for (empty in a plain local build). */
export const HOSTED_RELAY = ((import.meta.env.VITE_RELAY_URL as string | undefined) || "").replace(/\/+$/, "");
export const LOCAL_RELAY = "http://localhost:8787";

const listeners: (() => void)[] = [];

export function relayUrl(): string {
  return loadString(KEY) || HOSTED_RELAY || LOCAL_RELAY;
}

export function setRelayUrl(v: string): "ok" | "reload" | "invalid" {
  const url = v.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/]+/.test(url)) return "invalid";
  if (url === relayUrl()) return "ok";
  const allowed = cspAllowsRelay(url);
  saveString(KEY, url);
  if (!allowed) {
    window.location.reload();
    return "reload";
  }
  for (const fn of listeners) fn();
  return "ok";
}

/** Called after the relay address changes (layers reconnect / refetch). */
export function onRelayChange(fn: () => void): void {
  listeners.push(fn);
}

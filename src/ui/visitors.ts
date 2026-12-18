import { FEED_MODE } from "../config";
import { onRelayChange, relayUrl } from "../relay";

// Visitor counter (step 10): the page tells the relay "one page load" once per load, and the
// panel shows the per-country page-load counts the relay has seen. The relay stores only
// counts per country (Cloudflare's CF-IPCountry header) — no IPs, cookies or IDs — so these are
// loads, not unique visitors. Stated in the About panel.

/** Tell the relay about this page load (fire and forget; no response needed). Once per load. */
let pinged = false;
function pingVisit(): void {
  if (pinged) return;
  pinged = true;
  void fetch(`${relayUrl()}/visit`, { method: "POST", mode: "no-cors", keepalive: true }).catch(() => {});
}

/** Panel readout under the relay picker: "page loads seen by this relay: N (top: …)". */
export function buildVisitors(): HTMLElement {
  const el = document.createElement("div");
  el.className = "visitors";
  el.id = "visitors";
  const render = (text: string, error = false) => {
    el.textContent = text;
    el.classList.toggle("error", error);
  };
  const tick = async () => {
    if (FEED_MODE !== "live") return; // samples mode: no relay, nothing to count
    try {
      const res = await fetch(`${relayUrl()}/visitors`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { total: number; countries: [string, number][] };
      const top = data.countries.slice(0, 5).map(([cc, n]) => `${cc} ${n.toLocaleString("en")}`).join(", ");
      render(`page loads seen by this relay: ${data.total.toLocaleString("en")}${top ? ` (top: ${top})` : ""}`);
    } catch {
      render("visitor counter: relay not reachable", true);
    }
  };
  pingVisit();
  void tick();
  let timer = window.setInterval(tick, 60_000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") window.clearInterval(timer);
    else {
      timer = window.setInterval(tick, 60_000);
      void tick();
    }
  });
  onRelayChange(() => {
    pingVisit();
    void tick();
  });
  return el;
}

export type CspDirective = "connect-src" | "img-src" | "frame-src";

export function cspHasOrigin(policy: string, directive: CspDirective, origin: string): boolean {
  const entry = policy.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${directive} `));
  return entry?.split(/\s+/).includes(origin) ?? false;
}

export function cspAllowsUrl(value: string, directive: CspDirective = "connect-src"): boolean {
  try {
    const url = new URL(value, window.location.href);
    if (url.protocol !== "https:" && url.protocol !== "http:" && url.protocol !== "wss:" && url.protocol !== "ws:") return false;
    const policy = document.querySelector<HTMLMetaElement>("meta[data-csp-full]")?.content ?? "";
    return cspHasOrigin(policy, directive, url.origin);
  } catch {
    return false;
  }
}

export function cspAllowsRelay(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const webSocket = `${url.protocol === "https:" ? "wss" : "ws"}://${url.host}`;
    return cspAllowsUrl(url.origin) && cspAllowsUrl(webSocket);
  } catch {
    return false;
  }
}

import ipaddr from "ipaddr.js";

/**
 * Which addresses the server is willing to fetch from.
 *
 * "Save this URL" makes the server request whatever a user types, so without this check a
 * user could point it at http://localhost:5432 or the cloud metadata address 169.254.169.254
 * (server-side request forgery). Only globally routable unicast addresses are allowed.
 */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  // process() unwraps IPv4-mapped IPv6 (::ffff:127.0.0.1), which would otherwise slip through.
  return ipaddr.process(address).range() === "unicast";
}

export type UrlProblem = "invalid" | "scheme" | "credentials" | "private_address";

/**
 * Checks that need no network access, so a bad URL is rejected in the request itself (422)
 * instead of becoming a failed item later. Hostnames that *resolve* to a private address are
 * caught at fetch time, when DNS is consulted.
 */
export function checkUrlSyntax(
  rawUrl: string,
  isAllowedAddress: (address: string) => boolean = isPublicAddress,
): { ok: true; url: URL } | { ok: false; problem: UrlProblem } {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, problem: "invalid" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, problem: "scheme" };
  if (url.username || url.password) return { ok: false, problem: "credentials" };

  const host = hostnameOf(url);
  // The URL parser has already normalised numeric tricks: http://2130706433/ arrives as 127.0.0.1.
  if (host === "localhost" || host.endsWith(".localhost")) return { ok: false, problem: "private_address" };
  if (ipaddr.isValid(host) && !isAllowedAddress(host)) return { ok: false, problem: "private_address" };
  return { ok: true, url };
}

/** URL.hostname keeps the brackets around IPv6 literals; strip them. */
export function hostnameOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
}

const TRACKING_PARAMS = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid)$/i;

/**
 * The identity of a saved URL for duplicate detection: fragment and tracking parameters
 * removed (host is already lower-cased and default ports dropped by the URL parser).
 */
export function normalizeUrl(url: URL): string {
  const normalized = new URL(url.href);
  normalized.hash = "";
  for (const name of [...normalized.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(name)) normalized.searchParams.delete(name);
  }
  return normalized.href;
}

import dns from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";
import { IngestError } from "../errors.js";
import { checkUrlSyntax, hostnameOf, isPublicAddress } from "./urlPolicy.js";

export interface FetchedPage {
  finalUrl: string;
  status: number;
  /** The raw Content-Type header, e.g. "text/html; charset=utf-8" ("" when absent). */
  contentTypeHeader: string;
  /** Just the media type, lower-cased: "text/html". */
  mediaType: string;
  body: Buffer;
  redirects: number;
}

export interface SafeFetchOptions {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  /** Overridable so tests can fetch from a local server; production uses isPublicAddress. */
  isAllowedAddress?: (address: string) => boolean;
}

export type PageFetcher = (url: string) => Promise<FetchedPage>;

const ALLOWED_MEDIA_TYPES = new Set(["text/html", "application/xhtml+xml", "text/plain"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * Builds the only function in the codebase that makes requests to user-supplied URLs.
 *
 * Guards, in order: http(s) only, no credentials; every address the host resolves to must be
 * public; redirects are followed by hand so each hop gets the same checks; one deadline covers
 * the whole exchange; only HTML/plain text is accepted; the body is streamed with a byte cap.
 *
 * The address check runs twice per hop. The first (resolveAndCheck) gives a clear error. The
 * second is the `lookup` hook on the connection itself, so the IP that was validated is the IP
 * that is connected to. That closes the DNS-rebinding gap where a host answers "public" for
 * the check and "127.0.0.1" for the real connection.
 */
export function createSafeFetcher(options: SafeFetchOptions): PageFetcher {
  const isAllowedAddress = options.isAllowedAddress ?? isPublicAddress;

  const guardedLookup = (
    hostname: string,
    lookupOptions: dns.LookupOptions,
    callback: (error: Error | null, address?: unknown, family?: number) => void,
  ): void => {
    dns.lookup(hostname, { ...lookupOptions, all: true }, (error, addresses) => {
      if (error) return callback(error);
      const first = addresses[0];
      if (!first || addresses.some((entry) => !isAllowedAddress(entry.address))) {
        return callback(new Error(`Blocked address for host ${hostname}`));
      }
      if (lookupOptions.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
  const dispatcher = new Agent({ connect: { lookup: guardedLookup as never } });

  async function resolveAndCheck(url: URL): Promise<void> {
    const host = hostnameOf(url);
    let addresses: dns.LookupAddress[];
    try {
      addresses = await dns.promises.lookup(host, { all: true });
    } catch {
      throw new IngestError("fetch_failed", `Could not resolve the host "${host}".`);
    }
    if (addresses.length === 0 || addresses.some((entry) => !isAllowedAddress(entry.address))) {
      throw new IngestError("url_not_allowed", "This URL points to a private or local network address.");
    }
  }

  return async function fetchPage(startUrl: string): Promise<FetchedPage> {
    const deadline = AbortSignal.timeout(options.timeoutMs);
    let currentUrl = startUrl;

    try {
      for (let redirects = 0; redirects <= options.maxRedirects; redirects += 1) {
        const checked = checkUrlSyntax(currentUrl, isAllowedAddress);
        if (!checked.ok) {
          throw new IngestError("url_not_allowed", "The URL (or a redirect from it) is not an allowed http(s) address.");
        }
        await resolveAndCheck(checked.url);

        const response = await undiciFetch(checked.url, {
          dispatcher,
          redirect: "manual", // each hop must pass the checks above
          signal: deadline,
          headers: {
            "user-agent": "KnowledgeInboxBot/1.0 (personal knowledge inbox; fetches pages its user saves)",
            accept: "text/html,application/xhtml+xml,text/plain;q=0.9",
          },
        });

        const location = response.headers.get("location");
        if (REDIRECT_STATUSES.has(response.status) && location) {
          await response.body?.cancel();
          currentUrl = new URL(location, checked.url).href;
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          throw new IngestError("fetch_failed", `The site responded with HTTP ${response.status}.`);
        }

        const contentTypeHeader = response.headers.get("content-type") ?? "";
        // A missing header is treated as HTML; extraction then decides if there is readable text.
        const mediaType = contentTypeHeader.split(";")[0]?.trim().toLowerCase() || "text/html";
        if (!ALLOWED_MEDIA_TYPES.has(mediaType)) {
          await response.body?.cancel();
          throw new IngestError(
            "unsupported_content_type",
            `Only HTML and plain-text pages can be saved; this URL returned "${mediaType}".`,
          );
        }

        const body = await readWithLimit(response, options.maxBytes);
        return { finalUrl: checked.url.href, status: response.status, contentTypeHeader, mediaType, body, redirects };
      }
      throw new IngestError("fetch_failed", `The URL redirected more than ${options.maxRedirects} times.`);
    } catch (error) {
      if (error instanceof IngestError) throw error;
      if (deadline.aborted) {
        throw new IngestError("fetch_timeout", `The site did not respond within ${options.timeoutMs / 1000} seconds.`);
      }
      throw new IngestError("fetch_failed", "Could not connect to the site.");
    }
  };
}

async function readWithLimit(response: Awaited<ReturnType<typeof undiciFetch>>, maxBytes: number): Promise<Buffer> {
  const tooLarge = () =>
    new IngestError("too_large", `The page is larger than the ${Math.round(maxBytes / 1_000_000)} MB limit.`);

  if (Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return Buffer.alloc(0);

  // Content-Length can be absent or wrong, so count the bytes actually received.
  const parts: Uint8Array[] = [];
  let received = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

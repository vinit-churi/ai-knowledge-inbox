import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSafeFetcher } from "../src/ingestion/safeFetch.js";

/**
 * A real HTTP server on 127.0.0.1. The default address policy must refuse it; the other
 * behaviours are tested with the policy relaxed so the local server can stand in for a site.
 */
let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    switch (req.url) {
      case "/page":
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<html><body><p>Hello</p></body></html>");
        break;
      case "/redirect":
        res.writeHead(302, { location: "/page" }).end();
        break;
      case "/loop":
        res.writeHead(302, { location: "/loop" }).end();
        break;
      case "/to-metadata":
        res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data/" }).end();
        break;
      case "/pdf":
        res.writeHead(200, { "content-type": "application/pdf" }).end("%PDF-1.7");
        break;
      case "/big":
        res.writeHead(200, { "content-type": "text/html" }).end("x".repeat(5_000)); // chunked: no Content-Length
        break;
      case "/slow":
        setTimeout(() => res.writeHead(200, { "content-type": "text/html" }).end("late"), 1_000);
        break;
      default:
        res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const limits = { timeoutMs: 300, maxBytes: 1_000, maxRedirects: 3 };
const localFetch = () => createSafeFetcher({ ...limits, isAllowedAddress: (address) => address === "127.0.0.1" });

describe("createSafeFetcher", () => {
  it("refuses a loopback address under the default policy", async () => {
    const fetchPage = createSafeFetcher(limits);
    await expect(fetchPage(`${base}/page`)).rejects.toMatchObject({ code: "url_not_allowed" });
  });

  it("returns the body, media type and final URL", async () => {
    const page = await localFetch()(`${base}/page`);
    expect(page.status).toBe(200);
    expect(page.mediaType).toBe("text/html");
    expect(page.body.toString()).toContain("<p>Hello</p>");
    expect(page.finalUrl).toBe(`${base}/page`);
  });

  it("follows a redirect and reports where it ended", async () => {
    const page = await localFetch()(`${base}/redirect`);
    expect(page.finalUrl).toBe(`${base}/page`);
    expect(page.redirects).toBe(1);
  });

  it("re-checks every redirect hop, so a public page cannot bounce the server to a private address", async () => {
    await expect(localFetch()(`${base}/to-metadata`)).rejects.toMatchObject({ code: "url_not_allowed" });
  });

  it("gives up on a redirect loop", async () => {
    await expect(localFetch()(`${base}/loop`)).rejects.toMatchObject({ code: "fetch_failed" });
  });

  it("reports an HTTP error status", async () => {
    await expect(localFetch()(`${base}/missing`)).rejects.toMatchObject({
      code: "fetch_failed",
      message: "The site responded with HTTP 404.",
    });
  });

  it("rejects content that is not HTML or plain text", async () => {
    await expect(localFetch()(`${base}/pdf`)).rejects.toMatchObject({ code: "unsupported_content_type" });
  });

  it("stops reading at the byte cap", async () => {
    await expect(localFetch()(`${base}/big`)).rejects.toMatchObject({ code: "too_large" });
  });

  it("times out a slow site", async () => {
    await expect(localFetch()(`${base}/slow`)).rejects.toMatchObject({ code: "fetch_timeout" });
  });

  it("reports a connection failure without leaking internals", async () => {
    await expect(localFetch()("http://127.0.0.1:1/")).rejects.toMatchObject({
      code: "fetch_failed",
      message: "Could not connect to the site.",
    });
  });
});

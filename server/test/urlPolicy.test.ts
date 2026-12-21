import { describe, expect, it } from "vitest";
import { checkUrlSyntax, isPublicAddress, normalizeUrl } from "../src/ingestion/urlPolicy.js";

describe("isPublicAddress", () => {
  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("allows public address %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    ["127.0.0.1", "loopback"],
    ["10.0.0.5", "private"],
    ["172.16.0.1", "private"],
    ["192.168.1.10", "private"],
    ["169.254.169.254", "link-local (cloud metadata)"],
    ["100.64.0.1", "carrier-grade NAT"],
    ["0.0.0.0", "unspecified"],
    ["224.0.0.1", "multicast"],
    ["::1", "IPv6 loopback"],
    ["fe80::1", "IPv6 link-local"],
    ["fd00::1", "IPv6 unique local"],
    ["::ffff:127.0.0.1", "IPv4-mapped loopback"],
    ["::ffff:10.0.0.1", "IPv4-mapped private"],
    ["not-an-ip", "garbage"],
  ])("blocks %s (%s)", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("checkUrlSyntax", () => {
  const problemOf = (url: string) => {
    const result = checkUrlSyntax(url);
    return result.ok ? null : result.problem;
  };

  it("accepts ordinary http and https URLs", () => {
    expect(problemOf("https://example.com/post?id=1")).toBeNull();
    expect(problemOf("http://example.com:8080/")).toBeNull();
  });

  it("rejects non-http schemes", () => {
    expect(problemOf("file:///etc/passwd")).toBe("scheme");
    expect(problemOf("ftp://example.com/x")).toBe("scheme");
    expect(problemOf("javascript:alert(1)")).toBe("scheme");
  });

  it("rejects text that is not a URL", () => {
    expect(problemOf("example dot com")).toBe("invalid");
  });

  it("rejects embedded credentials", () => {
    expect(problemOf("https://user:pass@example.com/")).toBe("credentials");
  });

  it("rejects local and private addresses, including disguised numeric forms", () => {
    expect(problemOf("http://localhost:5432/")).toBe("private_address");
    expect(problemOf("http://api.localhost/")).toBe("private_address");
    expect(problemOf("http://127.0.0.1/")).toBe("private_address");
    expect(problemOf("http://2130706433/")).toBe("private_address"); // decimal for 127.0.0.1
    expect(problemOf("http://0x7f.1/")).toBe("private_address"); // hex for 127.0.0.1
    expect(problemOf("http://169.254.169.254/latest/meta-data/")).toBe("private_address");
    expect(problemOf("http://[::1]/")).toBe("private_address");
    expect(problemOf("http://[::ffff:10.0.0.1]/")).toBe("private_address");
  });
});

describe("normalizeUrl", () => {
  it("drops the fragment and tracking parameters, keeps real ones", () => {
    const url = new URL("https://Example.com:443/post?utm_source=x&id=7&fbclid=abc#comments");
    expect(normalizeUrl(url)).toBe("https://example.com/post?id=7");
  });
});

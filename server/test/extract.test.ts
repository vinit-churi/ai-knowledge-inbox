import { describe, expect, it } from "vitest";
import { extractReadableText } from "../src/ingestion/extract.js";
import { htmlPage } from "./support/testApp.js";

const paragraph = (seed: string) => `${seed} `.repeat(30).trim();

describe("extractReadableText", () => {
  it("keeps the article and drops navigation, scripts and the footer", () => {
    const html = `<!doctype html><html><head><title>Sourdough basics - Bread Blog</title>
      <script>window.tracking = "do not index me";</script></head>
      <body>
        <nav><a href="/">Home</a> <a href="/about">About us</a></nav>
        <article>
          <h1>Sourdough basics</h1>
          <p>${paragraph("Feed the starter twice a day with equal parts flour and water.")}</p>
          <h2>Baking</h2>
          <p>${paragraph("Bake in a covered pot at 230 degrees for twenty minutes.")}</p>
          <ul><li>Flour</li><li>Water</li></ul>
        </article>
        <footer>Copyright Bread Blog. Subscribe to our newsletter.</footer>
      </body></html>`;
    const result = extractReadableText(htmlPage("https://bread.example/sourdough", html), 200);

    expect(result.method).toBe("readability");
    expect(result.title).toContain("Sourdough basics");
    expect(result.text).toContain("Feed the starter twice a day");
    expect(result.text).toContain("## Baking\n\nBake in a covered pot");
    expect(result.text).toContain("- Flour\n- Water");
    expect(result.text).not.toContain("do not index me");
    expect(result.text).not.toContain("About us");
    expect(result.text).not.toContain("newsletter");
  });

  it("separates paragraphs with a blank line so the chunker can split on them", () => {
    const html = `<html><body><article><p>${paragraph("First paragraph.")}</p><p>${paragraph("Second paragraph.")}</p></article></body></html>`;
    const { text } = extractReadableText(htmlPage("https://example.com/a", html), 200);
    expect(text).toMatch(/First paragraph\.\n\nSecond paragraph\./);
  });

  it("keeps a bullet with its text and keeps the lines of a highlighted code block apart", () => {
    const html = `<html><body><article>
      <p>${paragraph("Steps to follow.")}</p>
      <ul><li><p>First step</p></li><li><p>Second step</p></li></ul>
      <pre><code><div class="line">const a = 1;</div><div class="line">const b = 2;</div></code></pre>
      <pre>x = 1<br>y = 2</pre>
    </article></body></html>`;
    const { text } = extractReadableText(htmlPage("https://example.com/a", html), 200);
    expect(text).toContain("- First step\n\n- Second step");
    expect(text).toContain("const a = 1;\nconst b = 2;");
    expect(text).toContain("x = 1\ny = 2");
  });

  it("returns almost nothing for a JavaScript-rendered shell, which the caller turns into a failure", () => {
    const html = `<html><head><title>App</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`;
    const result = extractReadableText(htmlPage("https://spa.example/", html), 200);
    expect(result.text.length).toBeLessThan(200);
  });

  it("passes plain text through with whitespace tidied", () => {
    const page = { ...htmlPage("https://example.com/notes.txt", "line one\r\n\r\n\r\n\r\nline   two\n"), mediaType: "text/plain", contentTypeHeader: "text/plain" };
    expect(extractReadableText(page, 200)).toEqual({ title: null, text: "line one\n\nline two", method: "plain_text" });
  });
});

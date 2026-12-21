import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import type { FetchedPage } from "./safeFetch.js";

export interface ExtractedPage {
  title: string | null;
  text: string;
  /** Which path produced the text; logged so a bad extraction can be traced. */
  method: "plain_text" | "readability" | "body_fallback";
}

const NON_CONTENT_TAGS = "script, style, noscript, template, nav, header, footer, aside, form, svg, iframe";
const HEADING_LEVEL: Record<string, number> = { H1: 1, H2: 2, H3: 3, H4: 4, H5: 5, H6: 6 };
const BLOCK_TAGS = new Set([
  "P", "DIV", "SECTION", "ARTICLE", "MAIN", "UL", "OL", "DL", "DT", "DD", "BLOCKQUOTE",
  "TABLE", "FIGURE", "FIGCAPTION", "HR", "ADDRESS", "DETAILS", "SUMMARY",
]); // prettier-ignore

/**
 * Turns a fetched page into clean text. Scripts are never executed (jsdom's default), so a
 * page that renders its content with JavaScript yields little text; the caller's
 * minimum-length check turns that into a visible "no readable content" failure.
 *
 * Mozilla Readability picks out the article. If it finds less than `minChars`, fall back to
 * the whole body minus obvious chrome (nav, header, footer...), and keep whichever is longer.
 */
export function extractReadableText(page: FetchedPage, minChars: number): ExtractedPage {
  if (page.mediaType === "text/plain") {
    return { title: null, text: normalizeWhitespace(decodeText(page)), method: "plain_text" };
  }

  // Given the raw bytes, jsdom sniffs the encoding (header charset, BOM, <meta charset>).
  const dom = new JSDOM(page.body, { url: page.finalUrl, contentType: jsdomContentType(page) });
  const document = dom.window.document;
  const pageTitle = document.title.trim() || null;

  // Readability rewrites the document it is given, so it gets a copy.
  const article = new Readability(document.cloneNode(true) as Document).parse();
  const articleText = article?.content ? blockText(JSDOM.fragment(article.content)) : "";
  const title = article?.title?.trim() || pageTitle;
  if (articleText.length >= minChars) return { title, text: articleText, method: "readability" };

  document.querySelectorAll(NON_CONTENT_TAGS).forEach((element) => element.remove());
  const bodyText = document.body ? blockText(document.body) : "";
  return bodyText.length > articleText.length
    ? { title, text: bodyText, method: "body_fallback" }
    : { title, text: articleText, method: "readability" };
}

function jsdomContentType(page: FetchedPage): string {
  return page.mediaType === "application/xhtml+xml" || page.mediaType === "text/html"
    ? page.contentTypeHeader || "text/html"
    : "text/html";
}

function decodeText(page: FetchedPage): string {
  const charset = /charset=["']?([\w-]+)/i.exec(page.contentTypeHeader)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(page.body);
  } catch {
    return new TextDecoder("utf-8").decode(page.body); // unknown charset label
  }
}

/**
 * DOM to text that keeps the structure the chunker splits on: blank lines between blocks,
 * "#" prefixes on headings, "- " on list items. `textContent` alone would glue paragraphs
 * together and leave the chunker nothing but sentences to cut at.
 */
function blockText(root: Node): string {
  const parts: string[] = [];
  appendNode(root, parts);
  return normalizeWhitespace(parts.join(""));
}

function appendNode(node: Node, parts: string[]): void {
  if (node.nodeType === 3 /* text */) {
    parts.push((node.textContent ?? "").replace(/\s+/g, " "));
    return;
  }
  const isElement = node.nodeType === 1;
  const tag = isElement ? (node as Element).tagName.toUpperCase() : "";
  if (isElement && (node as Element).matches("script, style, noscript, template")) return;

  const headingLevel = HEADING_LEVEL[tag];
  if (tag === "PRE") {
    parts.push("\n\n", preformattedText(node).trimEnd(), "\n\n");
    return;
  }
  if (tag === "BR") {
    parts.push("\n");
    return;
  }

  if (headingLevel) parts.push("\n\n", "#".repeat(headingLevel), " ");
  else if (tag === "LI") parts.push("\n- ");
  else if (tag === "TR") parts.push("\n");
  else if (BLOCK_TAGS.has(tag)) parts.push("\n\n");

  node.childNodes.forEach((child) => appendNode(child, parts));

  if (tag === "TD" || tag === "TH") parts.push(" | ");
  else if (headingLevel || BLOCK_TAGS.has(tag)) parts.push("\n\n");
}

/**
 * Text of a <pre> block with its line breaks kept. Syntax highlighters often wrap each line
 * of code in its own <div> or end it with <br>, which plain textContent would glue together.
 */
function preformattedText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? "";
  const tag = node.nodeType === 1 ? (node as Element).tagName.toUpperCase() : "";
  if (tag === "BR") return "\n";
  let text = "";
  node.childNodes.forEach((child) => {
    text += preformattedText(child);
  });
  return (tag === "DIV" || tag === "P" || tag === "LI") && !text.endsWith("\n") ? `${text}\n` : text;
}

export function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^-\n+/gm, "- ") // <li><p>text</p></li> would otherwise leave the bullet on its own line
    .trim();
}

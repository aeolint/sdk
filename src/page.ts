/**
 * Page basics: what page did we just audit?
 *
 * A report that only carries a score and a list of findings answers "what is
 * wrong" but not "what is this". The reader has no way to tell whether the
 * scan looked at a landing page, a product page or a 404 — the findings are
 * the same shape either way. So the report carries a `page` block: the
 * facts about the document itself.
 *
 * This is the TypeScript half of the pair; the Rust engine has
 * `crates/aeolint/src/page.rs`. The two implementations are the
 * reconciliation contract for this block: the same input must produce the
 * same fields with the same values, so the parity test pins the output of
 * one corpus case as a literal in both engines.
 */

import { normalizeWs } from './rules/common.js';
import type { PageInfo } from './types.js';

/**
 * The markdown link pattern used by `extractLlmsLinks`.
 *
 * The shape is `[text](url)` — the text is anything but `]` and `)`, the URL
 * is anything but `)` and whitespace. The URL deliberately does **not** allow
 * parentheses: markdown itself has no escaping for them, and an llms.txt
 * that wants one writes `%28`. Keeping the pattern strict is what lets the
 * Rust and TypeScript engines agree on the same link list.
 */
const MD_LINK = /\[([^\]\n]*)\]\(([^)\s]+)\)/g;

/**
 * The links an llms.txt points at.
 *
 * An llms.txt is a markdown file, so its links are markdown links:
 * `- [Title](https://example.com/page): description`. This pulls the URLs
 * out of them — that is the list a caller wants when it wants to *check*
 * the links rather than merely judge their formatting.
 *
 * The rules are:
 * - links are taken from anywhere in the body, not only from list items —
 *   an llms.txt may mention a page in prose, and that page is still a page
 *   the file claims exists;
 * - a link inside a fenced code block is **not** a link — a code sample
 *   showing the markdown syntax is not a claim about the site;
 * - duplicates are collapsed, keeping the first occurrence: the same URL
 *   listed twice is one page, and checking it twice would be wasted work;
 * - the order of first appearance is preserved, so the result reads in the
 *   same order as the file.
 *
 * The Rust engine has the same function
 * (`crates/aeolint/src/llms.rs`); the two must return the same list for the
 * same body, because a link that one engine checks and the other does not
 * would produce two different reports for one site.
 *
 * @param body the llms.txt body
 * @returns the link targets, in order of first appearance
 */
export function extractLlmsLinks(body: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let inFence = false;

  for (const line of body.split('\n')) {
    // A fence opens with ``` or ~~~ and closes with the same marker. The
    // marker itself is not tracked — any fence toggles the state, which is
    // what a reader of the file would assume.
    const trimmed = line.trimStart();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    MD_LINK.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = MD_LINK.exec(line)) !== null) {
      // The second group is the URL. It cannot be undefined — the pattern
      // requires it — but the type says otherwise, so it is checked.
      const url = match[2] ?? '';
      if (url === '' || seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
  }

  return out;
}

/**
 * The response metadata the page block needs.
 *
 * The same shape the Rust `Page` carries: `status` is the final HTTP status
 * code after redirects (`0` when unknown), and `headers` is keyed by the
 * lowercased header name.
 */
export interface PageResponse {
  /** The final URL (after redirects). */
  url: string;
  /** The final HTTP status code. `0` when unknown. */
  status: number;
  /** The response headers, with lowercase names. */
  headers: Record<string, string>;
}

/** The parsed document the page block reads from. */
export interface PageDoc {
  /** The `<title>` text, if any. */
  title(): string | undefined;
  /** The first `content` value of a `<meta>` key, if any. */
  metaFirst(key: string): string | undefined;
  /** The `<link rel="canonical">` href, if any. */
  canonical(): string | undefined;
  /** All `<h1>` texts, in document order. */
  select(selector: string): Array<[string, string]>;
  /** The `<html lang>` attribute, if any. */
  htmlLang(): string | undefined;
  /** The `hreflang` values of `<link rel="alternate">`, in document order. */
  hreflangs(): string[];
  /** The visible text of the body. */
  visibleText(): string;
}

/**
 * Collect the basic facts of a page.
 *
 * Empty values are **omitted**, not reported as empty strings: a reader
 * cannot tell "the page has no title" from "the title is the empty string",
 * and the first is worth acting on while the second is not. The two fields
 * that are inherently lists (`h1`, `hreflang`) always exist, because "no
 * headings" and "an empty list of headings" are the same fact.
 */
export function pageInfo(doc: PageDoc, site: PageResponse): PageInfo {
  const title = doc.title();
  const description = doc.metaFirst('description');
  const canonical = doc.canonical();
  const lang = doc.htmlLang();
  const siteName = siteNameOf(doc, site.url);
  const robotsMeta = doc.metaFirst('robots');
  const contentType = site.headers['content-type'];
  const ogTitle = doc.metaFirst('og:title');
  const ogDescription = doc.metaFirst('og:description');
  const ogImage = doc.metaFirst('og:image');
  const twitterCard = doc.metaFirst('twitter:card');

  // The fields are written in the order the Rust engine writes them, so
  // the two JSON blocks come out the same way round — a reader can diff
  // them line by line.
  const out: PageInfo = {
    url: site.url,
    status: site.status,
    title: collapsed(title),
    description: collapsed(description),
    canonical: trimmed(canonical),
    h1: doc.select('h1').map(([t]) => normalizeWs(t)),
    lang: trimmed(lang),
    siteName,
    robotsMeta: trimmed(robotsMeta),
    indexable: indexable(robotsMeta, site.headers['x-robots-tag']),
    contentType: trimmed(contentType),
    ogTitle: collapsed(ogTitle),
    ogDescription: collapsed(ogDescription),
    ogImage: trimmed(ogImage),
    twitterCard: trimmed(twitterCard),
    hreflang: doc.hreflangs(),
    words: wordCount(doc.visibleText()),
  };

  // Only the fields the page actually has. An empty string is not a value.
  for (const key of Object.keys(out) as Array<keyof PageInfo>) {
    if (out[key] === undefined) delete out[key];
  }

  return out;
}

/**
 * A text value with its whitespace collapsed.
 *
 * `undefined` when there is nothing there — an empty string is not "the
 * page has no title", it is "we found something empty".
 */
function collapsed(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const normalized = normalizeWs(value);
  return normalized === '' ? undefined : normalized;
}

/**
 * A value with its whitespace trimmed.
 *
 * Same rule as `collapsed`, but the whitespace is only trimmed, not
 * collapsed: a URL or a `content-type` is one token, and collapsing its
 * inner spaces would change what it says.
 */
function trimmed(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const t = value.trim();
  return t === '' ? undefined : t;
}

/**
 * The site name, with three fallbacks.
 *
 * `og:site_name` is the most explicit statement a page makes about who it
 * belongs to; `application-name` is the same idea in the older PWA form;
 * the hostname is the last resort, because every page knows it even when
 * the site forgot to say. The `www.` prefix is dropped because it names no
 * one — `www.example.com` and `example.com` are the same site.
 */
function siteNameOf(doc: PageDoc, url: string): string | undefined {
  const og = doc.metaFirst('og:site_name');
  if (og !== undefined && normalizeWs(og) !== '') return normalizeWs(og);
  const app = doc.metaFirst('application-name');
  if (app !== undefined && normalizeWs(app) !== '') return normalizeWs(app);
  const host = hostnameOf(url);
  if (host === undefined || host === '') return undefined;
  // A host that is nothing but `www.` has no name left, so there is no
  // site name to report.
  if (host.startsWith('www.')) {
    const rest = host.slice(4);
    return rest === '' ? undefined : rest;
  }
  return host;
}

/**
 * The hostname of a URL, without its `www.` prefix.
 *
 * Parsed with the URL constructor rather than by string surgery: a URL has
 * a scheme, an authority, a path and a query, and only the constructor
 * knows where the authority ends. A URL that does not parse yields no
 * hostname — which is the honest answer for a local build's `file://` URL.
 */
function hostnameOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

/**
 * Will this page be indexed?
 *
 * Two ways to say no: the page's own `<meta name="robots">` and the
 * server's `X-Robots-Tag` header. Both are checked, because a page that
 * says "index me" while the server says "do not" is exactly the case a
 * reader of the report needs to see — the answer is no either way.
 */
function indexable(robotsMeta: string | undefined, xRobotsTag: string | undefined): boolean {
  if (robotsMeta !== undefined && robotsMeta.toLowerCase().includes('noindex')) return false;
  if (xRobotsTag !== undefined && xRobotsTag.toLowerCase().includes('noindex')) return false;
  return true;
}

/**
 * The number of words in the visible text.
 *
 * Split on whitespace — the same text the `aeo/content-thin` rule measures,
 * so the number in the report and the number in the finding are the same
 * number.
 */
function wordCount(text: string): number {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  return trimmed.split(/\s+/).length;
}

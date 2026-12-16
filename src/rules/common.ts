/**
 * Shared HTML helpers used by both rule families.
 *
 * This is the TypeScript counterpart of the Rust `rules/common.rs`.
 * Everything here exists to make the two engines behave identically:
 * the same text extraction, the same attribute lookup, the same length
 * counting.
 */

import { elementText, parseHtml, selectByTag, type Element } from '../html.js';

/** A parsed document with the accessors the rules need. */
export class Doc {
  /** All elements, in document order. */
  readonly elements: Element[];
  /** The raw source, kept for parity with the Rust `Doc`. */
  readonly raw: string;

  constructor(raw: string) {
    this.raw = raw;
    this.elements = parseHtml(raw).elements;
  }

  /**
   * All elements matching a **tag-name** selector, as `(text, openTag)`.
   *
   * The Rust version takes a full CSS selector; the rules only ever use
   * tag names and comma-separated tag lists, so that is all we support.
   */
  select(selector: string): Array<[string, string]> {
    const tags = parseTagSelector(selector);
    if (tags === null) return [];
    return selectByTag(this.elements, tags).map((el) => [
      elementText(el),
      el.openTag,
    ]);
  }

  /** The raw elements matching a tag-name selector. */
  selectElements(selector: string): Element[] {
    const tags = parseTagSelector(selector);
    if (tags === null) return [];
    return selectByTag(this.elements, tags);
  }

  /**
   * All `content` values of `<meta>` tags whose `name` or `property`
   * matches the given key (case-insensitive).
   */
  metaContent(key: string): string[] {
    const out: string[] = [];
    const wanted = key.toLowerCase();
    for (const el of this.selectElements('meta')) {
      const name = el.attrs.get('name') ?? el.attrs.get('property');
      if (name === undefined) continue;
      if (name.toLowerCase() !== wanted) continue;
      const content = el.attrs.get('content');
      if (content === undefined) continue;
      out.push(content);
    }
    return out;
  }

  /** The first `content` value for a meta key, if any. */
  metaFirst(key: string): string | undefined {
    return this.metaContent(key)[0];
  }

  /** The `<title>` text of the document. */
  title(): string | undefined {
    const el = this.selectElements('title')[0];
    return el === undefined ? undefined : elementText(el);
  }

  /** The `<link rel="canonical">` href, if any. */
  canonical(): string | undefined {
    for (const el of this.selectElements('link')) {
      const rel = el.attrs.get('rel');
      if (rel === undefined) continue;
      if (rel.toLowerCase() !== 'canonical') continue;
      const href = el.attrs.get('href');
      if (href === undefined) continue;
      return href.trim();
    }
    return undefined;
  }

  /**
   * The `<html lang>` attribute, if any.
   *
   * The language of the page — which decides the locale a search engine
   * serves it in and which the accessibility tools read it from.
   */
  htmlLang(): string | undefined {
    const el = this.selectElements('html')[0];
    if (el === undefined) return undefined;
    return el.attrs.get('lang');
  }

  /**
   * The `hreflang` values of `<link rel="alternate">`, in document order.
   *
   * Only the `alternate` relation counts: `rel="canonical"` and
   * `rel="preload"` links carry no language, and a `hreflang` on them
   * would be a mistake the reader should not have to unpick.
   */
  hreflangs(): string[] {
    const out: string[] = [];
    for (const el of this.selectElements('link')) {
      const rel = el.attrs.get('rel');
      if (rel === undefined) continue;
      if (rel.toLowerCase().trim() !== 'alternate') continue;
      const hreflang = el.attrs.get('hreflang');
      if (hreflang === undefined) continue;
      const trimmed = hreflang.trim();
      if (trimmed === '') continue;
      out.push(trimmed);
    }
    return out;
  }

  /**
   * The answer-first pairs: every `<h2>` / `<h3>` and the paragraph that
   * answers it.
   *
   * The paragraph is found by walking the heading's **siblings** — the
   * nodes that share its parent — not by searching the whole document.
   * That distinction matters: a page with two sections has two `<p>`
   * elements, and only the one right after the heading belongs to it.
   * Walking siblings is also what makes "the next heading ends the
   * section" fall out naturally.
   *
   * The walk stops at the next heading (the paragraph belongs to that
   * heading instead), at a non-empty `<p>` (that is the answer), or after
   * `maxSteps` siblings. Empty `<p>` elements are skipped — they are
   * spacing, not an answer.
   */
  answerFirstPairs(maxSteps: number): Array<[string, string | undefined]> {
    const out: Array<[string, string | undefined]> = [];
    for (const el of this.selectElements('h2, h3')) {
      const title = elementText(el);
      if (title === '') {
        // An empty heading says nothing, so there is nothing to answer.
        // Skipping it keeps the report free of findings about headings
        // the reader cannot see either.
        continue;
      }
      out.push([title, firstSiblingParagraph(el, maxSteps)]);
    }
    return out;
  }

  /**
   * The visible text of the body.
   *
   * Scripts and styles are **not** stripped. The Rust engine walks every
   * descendant text node, and the contents of `<script>` and `<style>` are
   * text nodes, so their source ends up in the result. That is the
   * behaviour both engines implement — the Rust port reproduces it exactly
   * — so the two stay reconciled.
   */
  visibleText(): string {
    let text = '';
    for (const el of this.selectElements('body')) {
      text += elementText(el);
    }
    if (text.trim() === '') {
      for (const el of this.selectElements('html')) {
        text += elementText(el);
      }
    }
    return normalizeWs(text);
  }
}

/**
 * Parse a tag-name selector such as `"h1, h2, h3"`.
 *
 * Returns `null` for anything we do not support. A selector we cannot parse
 * is a **bug in the rule**, not a fact about the page, so the failure is
 * reported on stderr — silently returning an empty set would turn a typo
 * into "the page has nothing".
 */
function parseTagSelector(selector: string): string[] | null {
  const parts = selector
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0);
  if (parts.length === 0) {
    console.error(`aeolint: unsupported CSS selector ${JSON.stringify(selector)}`);
    return null;
  }
  for (const part of parts) {
    if (!/^[a-z][a-z0-9-]*$/.test(part)) {
      console.error(`aeolint: unsupported CSS selector ${JSON.stringify(selector)}`);
      return null;
    }
  }
  return parts;
}

/**
 * Extract an attribute from a raw HTML snippet.
 *
 * The Rust version regexes over the reconstructed opening tag; we read the
 * attribute map directly, which is equivalent but exact. The `attr` name
 * is matched case-insensitively, like the Rust `eq_ignore_ascii_case`.
 */
export function attrOf(snippet: string, attr: string): string | undefined {
  const match = /^\s*<([a-zA-Z][a-zA-Z0-9:-]*)\s*([\s\S]*?)\/?>$/.exec(snippet);
  if (!match) return undefined;
  const attrs = parseAttrs(match[2] ?? '');
  return attrs.get(attr.toLowerCase());
}

/** Parse the attribute part of an opening tag into a map. */
function parseAttrs(raw: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const name = m[1]!.toLowerCase();
    if (!attrs.has(name)) attrs.set(name, m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/** Collapse all whitespace runs into single spaces. */
export function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Count the characters of a string as a user would see them in a browser.
 *
 * Rust counts `char`s (Unicode scalar values); JavaScript counts UTF-16
 * code units. They only differ for astral characters (emoji), which we
 * normalise to code points so both engines agree.
 */
export function displayLen(s: string): number {
  let count = 0;
  for (const _ of s) count++;
  return count;
}

/** A sentence-ish heading heuristic: does the heading read like a question? */
export function looksLikeQuestion(text: string): boolean {
  const t = text.trim();
  if (t === '') return false;
  if (t.endsWith('?')) return true;
  const lower = t.toLowerCase();
  return ['what ', 'how ', 'why ', 'when ', 'where ', 'which ', 'who '].some((p) =>
    lower.startsWith(p),
  );
}

/** Does the text start with one of the What / How / Why question words? */
export function questionWord(text: string): string | undefined {
  const lower = text.trim().toLowerCase();
  for (const w of ['what', 'how', 'why', 'when', 'where', 'which', 'who']) {
    if (lower.startsWith(`${w} `)) return w;
  }
  return undefined;
}

/**
 * The first non-empty `<p>` among the siblings that follow an element.
 *
 * The walk is deliberately narrow:
 *
 * - **The element itself is skipped.** `siblings` includes the element, so
 *   the walk starts after it.
 * - **Text nodes are skipped.** The whitespace between two tags is a text
 *   node; treating it as "the next thing" would spend the step budget
 *   without ever finding a paragraph.
 * - **A heading stops the walk.** The paragraph after the next heading
 *   belongs to *that* heading, so reporting it here would double-count it.
 * - **Only `<p>` counts.** A `<div>` or a `<ul>` is not the answer
 *   paragraph; we keep looking past them for the `<p>` that is.
 * - **Empty paragraphs are skipped.** They are vertical spacing, not an
 *   answer.
 *
 * `maxSteps` bounds the walk so that a heading followed by a hundred
 * `<div>`s does not cost a hundred comparisons.
 *
 * The Rust engine has the same function
 * (`first_sibling_paragraph` in `crates/aeolint/src/rules/common.rs`); the
 * two must find the same paragraph for the same page.
 */
function firstSiblingParagraph(el: Element, maxSteps: number): string | undefined {
  const siblings = el.siblings;
  // The sibling list includes the element itself; the walk starts after it.
  // Finding the index by identity (rather than by a "have I seen it yet"
  // flag) is what keeps the walk from starting at the beginning of the
  // list — the nodes *before* the element belong to the previous section.
  const start = siblings.indexOf(el);
  if (start === -1) return undefined;

  let steps = 0;
  for (let i = start + 1; i < siblings.length; i++) {
    const sibling = siblings[i]!;

    // Text nodes carry no answer, and they are not "content" either — they
    // are the whitespace between two tags. They must not spend the step
    // budget, or a heading followed by a newline and a paragraph would
    // need two of the five steps to reach its own answer.
    if (sibling.tag === '#text') continue;

    if (steps >= maxSteps) break;
    steps += 1;

    const tag = sibling.tag;
    if (isHeadingTag(tag)) {
      // The next section starts here; its paragraph is not ours.
      return undefined;
    }
    if (tag !== 'p') continue;

    // Collect the paragraph's text the same way `Doc::select` does: every
    // descendant text node, joined with a single space.
    const text = elementText(sibling);
    if (text === '') {
      // An empty paragraph is spacing, not an answer — keep looking.
      continue;
    }
    return text;
  }
  return undefined;
}

/** Is this tag a heading? */
function isHeadingTag(tag: string): boolean {
  return tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6';
}

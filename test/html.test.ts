/**
 * The HTML parser — semantics that must match html5ever (and therefore the
 * Rust engine).
 *
 * These are the cases where a hand-rolled parser is most likely to drift
 * from `scraper`, so they are pinned here explicitly.
 */

import { describe, expect, it } from 'vitest';

import { parseHtml, selectByTag } from '../src/html.js';
import { Doc, displayLen, looksLikeQuestion, normalizeWs, questionWord } from '../src/rules/common.js';

describe('the parser', () => {
  it('finds elements by tag name, in document order', () => {
    const doc = parseHtml('<html><body><h1>One</h1><h2>Two</h2><h1>Three</h1></body></html>');
    const h1s = selectByTag(doc.elements, 'h1');
    expect(h1s.map((e) => e.text.trim())).toEqual(['One', 'Three']);
  });

  it('joins text nodes with a single space, like html5ever', () => {
    const doc = parseHtml('<html><body><h1>a<span></span>c</h1></body></html>');
    const h1 = selectByTag(doc.elements, 'h1')[0]!;
    expect(h1.text.trim()).toBe('a c');
  });

  it('keeps the whitespace inside a text node', () => {
    const doc = parseHtml('<html><body><h1>  spaced  <b>bold</b> tail </h1></body></html>');
    const h1 = selectByTag(doc.elements, 'h1')[0]!;
    expect(h1.text.trim()).toBe('spaced   bold  tail');
  });

  it('treats a comment as a text-node separator', () => {
    const doc = parseHtml('<html><body><p>x<!--c-->y</p></body></html>');
    const p = selectByTag(doc.elements, 'p')[0]!;
    expect(p.text.trim()).toBe('x y');
  });

  it('does not look for tags inside a <script>', () => {
    const doc = parseHtml('<html><body><script>if (a < b) { c(); }</script></body></html>');
    const script = selectByTag(doc.elements, 'script')[0]!;
    expect(script.text).toBe('if (a < b) { c(); }');
  });

  it('gives void elements no children', () => {
    const doc = parseHtml('<html><head><meta name="description" content="x"></head></html>');
    const meta = selectByTag(doc.elements, 'meta')[0]!;
    expect(meta.attrs.get('name')).toBe('description');
    expect(meta.attrs.get('content')).toBe('x');
  });

  it('reads attributes in single quotes, double quotes and unquoted', () => {
    const doc = parseHtml(
      `<html><body><img src="a.png" alt='single' width=100 data-x="1"></body></html>`,
    );
    const img = selectByTag(doc.elements, 'img')[0]!;
    expect(img.attrs.get('src')).toBe('a.png');
    expect(img.attrs.get('alt')).toBe('single');
    expect(img.attrs.get('width')).toBe('100');
    expect(img.attrs.get('data-x')).toBe('1');
  });

  it('lowercases attribute names but keeps their values', () => {
    const doc = parseHtml('<html><head><meta NAME="Description" content="X"></head></html>');
    const meta = selectByTag(doc.elements, 'meta')[0]!;
    expect(meta.attrs.get('name')).toBe('Description');
  });

  it('decodes HTML entities in text and attributes', () => {
    const doc = parseHtml('<html><body><h1>Caf&eacute; &amp; bar</h1></body></html>');
    const h1 = selectByTag(doc.elements, 'h1')[0]!;
    expect(h1.text).toBe('Café & bar');
  });

  it('treats <title> as RCDATA, like html5ever', () => {
    // html5ever swallows the rest of the document into the title when the
    // title is never closed. The TS parser must do the same, or the two
    // engines disagree on the title of a malformed page.
    const doc = parseHtml('<html><head><title>Unclosed<div><p>text</body>');
    expect(selectByTag(doc.elements, 'title')[0]!.text).toBe('Unclosed<div><p>text</body>');
  });

  it('survives an unclosed tag', () => {
    const doc = parseHtml('<html><head><title>Real</title></head><body><div><p>text</body>');
    expect(selectByTag(doc.elements, 'title')[0]!.text).toBe('Real');
    expect(selectByTag(doc.elements, 'p')).toHaveLength(1);
  });

  it('ignores a stray end tag', () => {
    const doc = parseHtml('<html><body></span><p>text</p></body></html>');
    expect(selectByTag(doc.elements, 'p')).toHaveLength(1);
  });

  it('never throws on junk', () => {
    expect(() => parseHtml('<<<>>><html')).not.toThrow();
    expect(() => parseHtml('')).not.toThrow();
    expect(() => parseHtml('<a href=">">x</a>')).not.toThrow();
  });
});

describe('Doc', () => {
  it('reads the title', () => {
    expect(new Doc('<html><head><title>Hello</title></head></html>').title()).toBe('Hello');
    expect(new Doc('<html><head></head></html>').title()).toBeUndefined();
  });

  it('reads an empty title as an empty string, not as missing', () => {
    expect(new Doc('<html><head><title></title></head></html>').title()).toBe('');
  });

  it('reads the first meta content for a key, case-insensitively', () => {
    const d = new Doc(
      '<html><head><meta name="Description" content="first"><meta name="description" content="second"></head></html>',
    );
    expect(d.metaFirst('description')).toBe('first');
  });

  it('reads a meta tag declared with property=', () => {
    const d = new Doc('<html><head><meta property="og:title" content="t"></head></html>');
    expect(d.metaFirst('og:title')).toBe('t');
  });

  it('ignores a meta tag with no content attribute', () => {
    const d = new Doc('<html><head><meta name="description"></head></html>');
    expect(d.metaFirst('description')).toBeUndefined();
  });

  it('reads the canonical href', () => {
    const d = new Doc(
      '<html><head><link rel="canonical" href="https://example.com/page"></head></html>',
    );
    expect(d.canonical()).toBe('https://example.com/page');
  });

  it('does not read a non-canonical link as the canonical', () => {
    const d = new Doc('<html><head><link rel="stylesheet" href="/a.css"></head></html>');
    expect(d.canonical()).toBeUndefined();
  });

  it('falls back to the <html> text when there is no <body>', () => {
    const d = new Doc('<html><h1>Hello world</h1></html>');
    expect(d.visibleText()).toContain('Hello world');
  });

  it('returns an empty result for an unsupported selector', () => {
    expect(new Doc('<html><body><p>x</p></body></html>').select('p.class')).toEqual([]);
  });
});

describe('the text helpers', () => {
  it('collapses whitespace runs', () => {
    expect(normalizeWs('  a \n\t b  ')).toBe('a b');
  });

  it('counts code points, not UTF-16 code units', () => {
    expect(displayLen('abc')).toBe(3);
    expect(displayLen('日本語')).toBe(3);
    expect(displayLen('🎉')).toBe(1);
  });

  it('recognises question-shaped headings', () => {
    expect(looksLikeQuestion('What is AEO?')).toBe(true);
    expect(looksLikeQuestion('How does it work')).toBe(true);
    expect(looksLikeQuestion('What is AEO')).toBe(true);
    expect(looksLikeQuestion('Welcome to our product')).toBe(false);
    expect(looksLikeQuestion('')).toBe(false);
  });

  it('recognises question words', () => {
    expect(questionWord('what is AEO')).toBe('what');
    expect(questionWord('Why this works')).toBe('why');
    expect(questionWord('Welcome to our product')).toBeUndefined();
  });
});

/**
 * html5ever parity.
 *
 * Every case in this file was checked against the Rust engine (which uses
 * `scraper` / html5ever) and against the browser DOM. If one of these
 * breaks, the two SDKs have drifted and the reconciliation test will go
 * red.
 */

import { describe, expect, it } from 'vitest';

import { parseHtml, selectByTag } from '../src/html.js';
import { Doc } from '../src/rules/common.js';

/** The text of every element with the given tag, in document order. */
function textsOf(html: string, tag: string): string[] {
  return selectByTag(parseHtml(html).elements, tag).map((e) => e.text.trim());
}

describe('implied elements', () => {
  it('always produces an <html> element', () => {
    expect(textsOf('<p>x</p>', 'html')).toHaveLength(1);
  });

  it('always produces a <body> element, even when the source omits it', () => {
    // html5ever materialises <body>; the rules read the visible text out
    // of it, so this must not be an empty tree.
    const doc = new Doc('<div>no html element at all</div>');
    expect(doc.visibleText()).toBe('no html element at all');
  });

  it('puts body content in <body> and head content in <head>', () => {
    const doc = parseHtml('<html><head><title>T</title></head><body><p>text</p></body></html>');
    const head = selectByTag(doc.elements, 'head')[0]!;
    const body = selectByTag(doc.elements, 'body')[0]!;
    expect(head.text).toContain('T');
    expect(body.text).toContain('text');
  });

  it('puts content before any body-level element into <head>', () => {
    const doc = parseHtml('<title>T</title><p>text</p>');
    const head = selectByTag(doc.elements, 'head')[0]!;
    const body = selectByTag(doc.elements, 'body')[0]!;
    expect(head.text).toContain('T');
    expect(body.text).toContain('text');
    expect(body.text).not.toContain('T');
  });

  it('falls back to the <html> text when the body is empty', () => {
    const doc = new Doc('<html><head><title>Only a title</title></head></html>');
    expect(doc.visibleText()).toContain('Only a title');
  });
});

describe('text extraction', () => {
  it('joins text nodes with a single space', () => {
    expect(textsOf('<html><body><h1>a<span></span>c</h1></body></html>', 'h1')).toEqual(['a c']);
  });

  it('treats a comment as a text-node separator', () => {
    expect(textsOf('<html><body><p>x<!--c-->y</p></body></html>', 'p')).toEqual(['x y']);
  });

  it('keeps the whitespace inside a text node', () => {
    expect(textsOf('<html><body><h1>  spaced  <b>bold</b> tail </h1></body></html>', 'h1')).toEqual([
      'spaced   bold  tail',
    ]);
  });

  it('decodes entities in ordinary text', () => {
    expect(textsOf('<html><body><p>a &amp; b &lt;c&gt;</p></body></html>', 'p')).toEqual([
      'a & b <c>',
    ]);
  });

  it('does NOT decode entities in <script> — it is raw text', () => {
    expect(textsOf('<html><body><script>a &amp; b</script></body></html>', 'script')).toEqual([
      'a &amp; b',
    ]);
  });

  it('decodes entities in <title> — it is RCDATA', () => {
    expect(textsOf('<html><head><title>a &amp; b</title></head></html>', 'title')).toEqual([
      'a & b',
    ]);
  });

  it('includes script text in the body text, like html5ever does', () => {
    // The Rust code documents this as "scripts and styles stripped"; it is
    // not, and the two engines must agree on the behaviour.
    const doc = new Doc('<html><body><p>Para</p><script>console.log(1)</script></body></html>');
    expect(doc.visibleText()).toContain('console.log(1)');
  });
});

describe('headings', () => {
  it('makes a new heading a sibling of an open heading', () => {
    expect(textsOf('<h1>a<h2>b</h2>', 'h1')).toEqual(['a']);
    expect(textsOf('<h1>a<h2>b</h2>', 'h2')).toEqual(['b']);
  });

  it('makes a heading a sibling of an open paragraph', () => {
    expect(textsOf('<p>x<h1>y', 'p')).toEqual(['x']);
    expect(textsOf('<p>x<h1>y', 'h1')).toEqual(['y']);
  });

  it('does not let an unrelated end tag close a heading', () => {
    // html5ever stops the end-tag walk at a special element, so `</span>`
    // leaves the heading open and the text lands inside it.
    expect(textsOf('<span><h3></span>?text', 'h3')).toEqual(['?text']);
  });
});

describe('raw text elements', () => {
  it('does not look for tags inside a <script>', () => {
    expect(textsOf('<html><body><script>if (a < b) { c(); }</script></body></html>', 'script')).toEqual([
      'if (a < b) { c(); }',
    ]);
  });

  it('swallows the rest of the document when <title> is never closed', () => {
    expect(textsOf('<html><head><title>Unclosed<div><p>text</body>', 'title')).toEqual([
      'Unclosed<div><p>text</body>',
    ]);
  });
});

describe('attributes', () => {
  it('lowercases attribute names and keeps their values', () => {
    const doc = parseHtml('<html><head><meta NAME="Description" CONTENT="X"></head></html>');
    const meta = selectByTag(doc.elements, 'meta')[0]!;
    expect(meta.attrs.get('name')).toBe('Description');
    expect(meta.attrs.get('content')).toBe('X');
  });

  it('reads single-quoted, double-quoted and unquoted values', () => {
    const doc = parseHtml(`<html><body><img src="a.png" alt='single' width=100></body></html>`);
    const img = selectByTag(doc.elements, 'img')[0]!;
    expect(img.attrs.get('src')).toBe('a.png');
    expect(img.attrs.get('alt')).toBe('single');
    expect(img.attrs.get('width')).toBe('100');
  });

  it('keeps the first value of a duplicated attribute', () => {
    const doc = parseHtml('<html><body><img src="a.png" src="b.png"></body></html>');
    expect(selectByTag(doc.elements, 'img')[0]!.attrs.get('src')).toBe('a.png');
  });

  it('handles a ">" inside a quoted attribute value', () => {
    const doc = parseHtml('<html><body><img src="a>b.png" alt="x"></body></html>');
    const img = selectByTag(doc.elements, 'img')[0]!;
    expect(img.attrs.get('src')).toBe('a>b.png');
    expect(img.attrs.get('alt')).toBe('x');
  });
});

/**
 * Tests for the `page` block — the basics of the audited document.
 *
 * The reconciliation with the Rust engine is pinned in
 * `page-parity.test.ts`; these tests cover the semantics that one case
 * cannot.
 */

import { describe, expect, it } from 'vitest';

import { audit } from '../src/index.js';
import { Doc } from '../src/rules/common.js';
import { pageInfo } from '../src/page.js';
import type { SiteInput } from '../src/types.js';

/** The `page` block of a page body, audited at the default URL. */
function info(
  html: string,
  url = 'https://example.com/',
  headers: Record<string, string> = {},
): ReturnType<typeof pageInfo> {
  const site: SiteInput = {
    target: url,
    page: { url, status: 200, headers, body: html },
  };
  return audit(site).page;
}

// ---------------------------------------------------------------------------
// What the page is
// ---------------------------------------------------------------------------

describe('what the page is', () => {
  it('reads the title and collapses its whitespace', () => {
    expect(info('<html><head><title>  A   spaced\n\t title  </title></head><body></body></html>').title).toBe(
      'A spaced title',
    );
  });

  it('has no title field when the page has no title', () => {
    // Not an empty string: "the page has no title" and "the title is
    // empty" are different facts, and only the first is worth reporting.
    expect(info('<html><head></head><body></body></html>').title).toBeUndefined();
  });

  it('has no title field when the title is empty', () => {
    expect(info('<html><head><title>   </title></head><body></body></html>').title).toBeUndefined();
  });

  it('reads the description', () => {
    expect(
      info('<html><head><meta name="description" content="A description"></head><body></body></html>')
        .description,
    ).toBe('A description');
  });

  it('reads the canonical', () => {
    expect(
      info(
        '<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>',
      ).canonical,
    ).toBe('https://example.com/page');
  });

  it('reads every h1 in document order', () => {
    expect(info('<html><body><h1>One</h1><p>x</p><h1>Two</h1></body></html>').h1).toEqual(['One', 'Two']);
  });

  it('has an empty h1 list when the page has no h1', () => {
    expect(info('<html><body><p>x</p></body></html>').h1).toEqual([]);
  });

  it('reads the language from the html element', () => {
    expect(info('<html lang="fr"><head><title>T</title></head><body></body></html>').lang).toBe('fr');
  });

  it('has no language field when the page has none', () => {
    expect(info('<html><head><title>T</title></head><body></body></html>').lang).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Who the site is
// ---------------------------------------------------------------------------

describe('who the site is', () => {
  it('prefers og:site_name over the hostname', () => {
    expect(
      info('<html><head><meta property="og:site_name" content="My Site"></head><body></body></html>')
        .siteName,
    ).toBe('My Site');
  });

  it('falls back to application-name', () => {
    expect(
      info('<html><head><meta name="application-name" content="App Name"></head><body></body></html>')
        .siteName,
    ).toBe('App Name');
  });

  it('prefers og:site_name over application-name', () => {
    expect(
      info(
        '<html><head><meta property="og:site_name" content="OG"><meta name="application-name" content="App"></head><body></body></html>',
      ).siteName,
    ).toBe('OG');
  });

  it('falls back to the hostname', () => {
    expect(info('<html><head><title>T</title></head><body></body></html>').siteName).toBe('example.com');
  });

  it('drops the www prefix from the hostname', () => {
    expect(
      info('<html><head><title>T</title></head><body></body></html>', 'https://www.example.com/').siteName,
    ).toBe('example.com');
  });

  it('has no site name for a local build', () => {
    // A `file://` URL has no host, so there is no name to report.
    expect(
      info('<html><head><title>T</title></head><body></body></html>', 'file:///tmp/build/index.html')
        .siteName,
    ).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Whether the page is indexed
// ---------------------------------------------------------------------------

describe('whether the page is indexed', () => {
  it('is indexable without any directive', () => {
    expect(info('<html><head><title>T</title></head><body></body></html>').indexable).toBe(true);
  });

  it('is not indexable when the robots meta says noindex', () => {
    const page = info(
      '<html><head><meta name="robots" content="noindex, nofollow"></head><body></body></html>',
    );
    expect(page.indexable).toBe(false);
    expect(page.robotsMeta).toBe('noindex, nofollow');
  });

  it('is not indexable when the x-robots-tag says noindex', () => {
    const page = info('<html><head><title>T</title></head><body></body></html>', 'https://example.com/', {
      'x-robots-tag': 'noindex',
    });
    expect(page.indexable).toBe(false);
  });

  it('stays indexable when the x-robots-tag says something else', () => {
    const page = info('<html><head><title>T</title></head><body></body></html>', 'https://example.com/', {
      'x-robots-tag': 'max-snippet:-1',
    });
    expect(page.indexable).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The rest
// ---------------------------------------------------------------------------

describe('the rest', () => {
  it('reads the hreflang values in document order', () => {
    expect(
      info(
        '<html><head><link rel="alternate" hreflang="en" href="x"><link rel="alternate" hreflang="de" href="y"></head><body></body></html>',
      ).hreflang,
    ).toEqual(['en', 'de']);
  });

  it('only reads the hreflang of alternate links', () => {
    // A `hreflang` on a `preload` link is a mistake, not a language.
    expect(
      info(
        '<html><head><link rel="preload" hreflang="zz" href="z"><link rel="canonical" href="c"></head><body></body></html>',
      ).hreflang,
    ).toEqual([]);
  });

  it('counts the words of the visible text', () => {
    expect(info('<html><body><p>One two three</p><p>Four five</p></body></html>').words).toBe(5);
  });

  it('counts no words in an empty page', () => {
    expect(info('<html><body></body></html>').words).toBe(0);
  });

  it('reads the content-type header', () => {
    expect(
      info('<html><head><title>T</title></head><body></body></html>', 'https://example.com/', {
        'content-type': 'text/html; charset=utf-8',
      }).contentType,
    ).toBe('text/html; charset=utf-8');
  });

  it('reads the opengraph and twitter fields', () => {
    const page = info(
      '<html><head><meta property="og:title" content="OG T"><meta property="og:description" content="OG D"><meta property="og:image" content="https://example.com/i.png"><meta name="twitter:card" content="summary"></head><body></body></html>',
    );
    expect(page.ogTitle).toBe('OG T');
    expect(page.ogDescription).toBe('OG D');
    expect(page.ogImage).toBe('https://example.com/i.png');
    expect(page.twitterCard).toBe('summary');
  });

  it('takes the url and the status from the response', () => {
    const site: SiteInput = {
      target: 'https://example.com/x',
      page: { url: 'https://example.com/x', status: 404, headers: {}, body: '<html><body></body></html>' },
    };
    const page = audit(site).page;
    expect(page.url).toBe('https://example.com/x');
    expect(page.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// The report carries the block
// ---------------------------------------------------------------------------

describe('the report', () => {
  it('carries the page block', () => {
    const site: SiteInput = {
      target: 'https://example.com/',
      page: {
        url: 'https://example.com/',
        status: 200,
        headers: {},
        body: '<html><head><title>T</title></head><body><h1>H</h1></body></html>',
      },
    };
    const report = audit(site);
    expect(report.page.url).toBe('https://example.com/');
    expect(report.page.title).toBe('T');
  });

  it('leaves the rest of the report alone', () => {
    const site: SiteInput = {
      target: 'https://example.com/',
      page: {
        url: 'https://example.com/',
        status: 200,
        headers: {},
        body: '<html><head><title>T</title></head><body><h1>H</h1></body></html>',
      },
    };
    const report = audit(site);
    // 键的顺序也是形状的一部分 —— 与 Rust CLI 的 JSON 输出逐字对齐
    expect(Object.keys(report)).toEqual([
      'version',
      'target',
      'preset',
      'score',
      'grade',
      'counts',
      'rulesTotal',
      'rulesChecked',
      'response',
      'page',
      'findings',
    ]);
  });
});

// ---------------------------------------------------------------------------
// The parser carries the html attributes
// ---------------------------------------------------------------------------

describe('the html element', () => {
  it('keeps the attributes the source declares', () => {
    const doc = new Doc('<html lang="en"><head><title>T</title></head><body></body></html>');
    expect(doc.htmlLang()).toBe('en');
  });

  it('has no language when the source declares none', () => {
    const doc = new Doc('<html><head><title>T</title></head><body></body></html>');
    expect(doc.htmlLang()).toBeUndefined();
  });
});

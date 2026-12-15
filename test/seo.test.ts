/**
 * SEO rules — one hit and one miss per rule.
 *
 * The expectations are ported from the Rust integration test
 * (`aeolint/crates/aeolint/tests/rules.rs`) so that both engines are held
 * to the same standard.
 */

import { describe, expect, it } from 'vitest';

import { Doc } from '../src/rules/common.js';
import * as seo from '../src/rules/seo.js';
import type { Finding } from '../src/finding.js';

/** Does any finding carry the given rule id? */
function hasRule(findings: Finding[], ruleId: string): boolean {
  return findings.some((f) => f.rule === ruleId);
}

/** Find the first finding with the given rule id. */
function findRule(findings: Finding[], ruleId: string): Finding | undefined {
  return findings.find((f) => f.rule === ruleId);
}

function doc(html: string): Doc {
  return new Doc(html);
}

/** A minimal but complete HTML page. */
function page(title: string, description: string, body: string): string {
  return `<!DOCTYPE html>
<html>
<head>
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="https://example.com/page">
  <meta property="og:title" content="OG title">
  <meta property="og:description" content="OG description">
  <meta property="og:image" content="https://example.com/og.png">
</head>
<body>
  <h1>Main heading</h1>
  ${body}
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// SEO-01: title
// ---------------------------------------------------------------------------

describe('seo/title-missing', () => {
  it('flags a page without a <title>', () => {
    const findings = seo.titleRule(doc('<html><head></head><body></body></html>'));
    const f = findRule(findings, 'seo/title-missing');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
    expect(f!.family).toBe('seo');
  });

  it('does not flag a page with a <title>', () => {
    const findings = seo.titleRule(
      doc('<html><head><title>A perfectly reasonable title</title></head><body></body></html>'),
    );
    expect(findings).toEqual([]);
  });

  it('flags an empty <title> as too short, not as missing', () => {
    const findings = seo.titleRule(doc('<html><head><title></title></head><body></body></html>'));
    expect(hasRule(findings, 'seo/title-missing')).toBe(false);
    expect(hasRule(findings, 'seo/title-length')).toBe(true);
  });
});

describe('seo/title-length', () => {
  it('flags a 2-character title', () => {
    const findings = seo.titleRule(doc('<html><head><title>Hi</title></head><body></body></html>'));
    expect(hasRule(findings, 'seo/title-length')).toBe(true);
  });

  it('flags an 80-character title', () => {
    const long = 'A'.repeat(80);
    const findings = seo.titleRule(
      doc(`<html><head><title>${long}</title></head><body></body></html>`),
    );
    expect(hasRule(findings, 'seo/title-length')).toBe(true);
  });

  it('does not flag a 49-character title', () => {
    const title = 'AEOLint: The all-in-one SEO, AEO and GEO linter';
    const findings = seo.titleRule(
      doc(`<html><head><title>${title}</title></head><body></body></html>`),
    );
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SEO-02: description
// ---------------------------------------------------------------------------

describe('seo/description-missing', () => {
  it('flags a page without a meta description', () => {
    const findings = seo.descriptionRule(doc('<html><head></head><body></body></html>'));
    const f = findRule(findings, 'seo/description-missing');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
  });

  it('does not flag a page with a meta description', () => {
    const findings = seo.descriptionRule(
      doc(
        '<html><head><meta name="description" content="A good description that is comfortably longer than fifty characters."></head><body></body></html>',
      ),
    );
    expect(findings).toEqual([]);
  });

  it('flags a meta tag with no content attribute as missing', () => {
    const findings = seo.descriptionRule(
      doc('<html><head><meta name="description"></head><body></body></html>'),
    );
    expect(hasRule(findings, 'seo/description-missing')).toBe(true);
  });
});

describe('seo/description-length', () => {
  it('flags a 5-character description', () => {
    const findings = seo.descriptionRule(
      doc('<html><head><meta name="description" content="Short"></head><body></body></html>'),
    );
    expect(hasRule(findings, 'seo/description-length')).toBe(true);
  });

  it('flags a 200-character description', () => {
    const long = 'd'.repeat(200);
    const findings = seo.descriptionRule(
      doc(`<html><head><meta name="description" content="${long}"></head><body></body></html>`),
    );
    expect(hasRule(findings, 'seo/description-length')).toBe(true);
  });

  it('does not flag a 95-character description', () => {
    const desc =
      'AEOLint audits your site for SEO, AEO and GEO in a single pass, with actionable fixes.';
    const findings = seo.descriptionRule(
      doc(`<html><head><meta name="description" content="${desc}"></head><body></body></html>`),
    );
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SEO-03: h1
// ---------------------------------------------------------------------------

describe('seo/h1-missing', () => {
  it('flags a page without an <h1>', () => {
    const findings = seo.h1Rule(doc('<html><body><p>No heading here.</p></body></html>'));
    const f = findRule(findings, 'seo/h1-missing');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
  });

  it('does not flag a page with one <h1>', () => {
    const findings = seo.h1Rule(doc('<html><body><h1>Only one</h1></body></html>'));
    expect(findings).toEqual([]);
  });
});

describe('seo/h1-multiple', () => {
  it('flags two <h1> elements', () => {
    const findings = seo.h1Rule(doc('<html><body><h1>One</h1><h1>Two</h1></body></html>'));
    const f = findRule(findings, 'seo/h1-multiple');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('warning');
    expect(f!.message).toContain('2');
  });

  it('does not flag a single <h1>', () => {
    const findings = seo.h1Rule(doc('<html><body><h1>Only one</h1></body></html>'));
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SEO-04: heading order
// ---------------------------------------------------------------------------

describe('seo/heading-order', () => {
  it('flags an h1 -> h3 jump', () => {
    const findings = seo.headingOrderRule(
      doc('<html><body><h1>Top</h1><h3>Skipped</h3></body></html>'),
    );
    expect(hasRule(findings, 'seo/heading-order')).toBe(true);
  });

  it('does not flag consecutive heading levels', () => {
    const findings = seo.headingOrderRule(
      doc('<html><body><h1>Top</h1><h2>Second</h2><h3>Third</h3></body></html>'),
    );
    expect(findings).toEqual([]);
  });

  it('does not flag a downward step', () => {
    const findings = seo.headingOrderRule(
      doc('<html><body><h3>Top</h3><h2>Second</h2></body></html>'),
    );
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SEO-05: canonical
// ---------------------------------------------------------------------------

describe('seo/canonical-missing', () => {
  it('flags a page without a canonical link', () => {
    const findings = seo.canonicalRule(doc('<html><head><title>T</title></head><body></body></html>'));
    const f = findRule(findings, 'seo/canonical-missing');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
  });

  it('does not flag a page with a canonical link', () => {
    const findings = seo.canonicalRule(
      doc('<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
    );
    expect(findings).toEqual([]);
  });
});

describe('seo/canonical-invalid', () => {
  it('flags a relative canonical as a warning', () => {
    const findings = seo.canonicalRule(
      doc('<html><head><link rel="canonical" href="/page"></head><body></body></html>'),
    );
    const f = findRule(findings, 'seo/canonical-invalid');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('warning');
  });

  it('flags an empty canonical href as an error', () => {
    const findings = seo.canonicalRule(
      doc('<html><head><link rel="canonical" href=""></head><body></body></html>'),
    );
    const f = findRule(findings, 'seo/canonical-invalid');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
  });

  it('does not flag an absolute canonical', () => {
    const findings = seo.canonicalRule(
      doc('<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
    );
    expect(findings).toEqual([]);
  });

  it('matches rel="canonical" case-insensitively', () => {
    const findings = seo.canonicalRule(
      doc('<html><head><link rel="Canonical" href="https://example.com/page"></head><body></body></html>'),
    );
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SEO-06: robots.txt and sitemap.xml
// ---------------------------------------------------------------------------

describe('seo/robots-missing', () => {
  it('flags a missing robots.txt', () => {
    const findings = seo.robotsSitemapRule(false, true);
    expect(hasRule(findings, 'seo/robots-missing')).toBe(true);
    expect(hasRule(findings, 'seo/sitemap-missing')).toBe(false);
  });

  it('does not flag a present robots.txt', () => {
    const findings = seo.robotsSitemapRule(true, true);
    expect(findings).toEqual([]);
  });
});

describe('seo/sitemap-missing', () => {
  it('flags a missing sitemap.xml', () => {
    const findings = seo.robotsSitemapRule(true, false);
    expect(hasRule(findings, 'seo/sitemap-missing')).toBe(true);
    expect(hasRule(findings, 'seo/robots-missing')).toBe(false);
  });

  it('does not flag a present sitemap.xml', () => {
    const findings = seo.robotsSitemapRule(true, true);
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SEO-07: image alt
// ---------------------------------------------------------------------------

describe('seo/img-alt-missing', () => {
  it('flags an image without alt', () => {
    const findings = seo.imgAltRule(doc('<html><body><img src="a.png"></body></html>'));
    const f = findRule(findings, 'seo/img-alt-missing');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
    expect(f!.message).toContain('1');
  });

  it('does not flag an image with alt', () => {
    const findings = seo.imgAltRule(doc('<html><body><img src="a.png" alt="A chart"></body></html>'));
    expect(findings).toEqual([]);
  });

  it('does not flag an image with an empty alt', () => {
    // alt="" is valid for decorative images.
    const findings = seo.imgAltRule(doc('<html><body><img src="a.png" alt=""></body></html>'));
    expect(findings).toEqual([]);
  });

  it('counts every image without alt', () => {
    const findings = seo.imgAltRule(
      doc('<html><body><img src="a.png"><img src="b.png"><img src="c.png" alt="ok"></body></html>'),
    );
    expect(findRule(findings, 'seo/img-alt-missing')!.message).toContain('2');
  });
});

// ---------------------------------------------------------------------------
// SEO-08: OpenGraph
// ---------------------------------------------------------------------------

describe('seo/opengraph-missing', () => {
  it('flags a page without the og trio', () => {
    const findings = seo.opengraphRule(doc('<html><head><title>T</title></head><body></body></html>'));
    const f = findRule(findings, 'seo/opengraph-missing');
    expect(f).toBeDefined();
    expect(f!.message).toContain('og:title');
    expect(f!.message).toContain('og:description');
    expect(f!.message).toContain('og:image');
  });

  it('flags a page with an empty og:title', () => {
    const findings = seo.opengraphRule(
      doc(
        '<html><head><meta property="og:title" content=""><meta property="og:description" content="d"><meta property="og:image" content="i"></head><body></body></html>',
      ),
    );
    const f = findRule(findings, 'seo/opengraph-missing');
    expect(f).toBeDefined();
    expect(f!.message).toContain('og:title');
    expect(f!.message).not.toContain('og:description,');
  });

  it('does not flag a complete og trio', () => {
    const findings = seo.opengraphRule(
      doc(
        page(
          'A good title for the page',
          'A good description that is long enough to pass the fifty character check.',
          '<p>Body</p>',
        ),
      ),
    );
    expect(findings).toEqual([]);
  });

  it('reads og tags declared with name= as well as property=', () => {
    const findings = seo.opengraphRule(
      doc(
        '<html><head><meta name="og:title" content="t"><meta name="og:description" content="d"><meta name="og:image" content="i"></head><body></body></html>',
      ),
    );
    expect(findings).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// SEO-09..11: the response headers
// ---------------------------------------------------------------------------

describe('seo/http-status', () => {
  it('flags a non-2xx final status as an error', () => {
    const findings = seo.httpStatusRule({ status: 404, headers: {} });
    const f = findRule(findings, 'seo/http-status');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
    expect(f!.message).toContain('404');
  });

  it('flags a 3xx status too', () => {
    const findings = seo.httpStatusRule({ status: 301, headers: {} });
    expect(hasRule(findings, 'seo/http-status')).toBe(true);
  });

  it('does not flag a 2xx status', () => {
    expect(seo.httpStatusRule({ status: 200, headers: {} })).toEqual([]);
    expect(seo.httpStatusRule({ status: 204, headers: {} })).toEqual([]);
  });

  it('does not flag an unknown status (a local build has no response)', () => {
    expect(seo.httpStatusRule({ status: 0, headers: {} })).toEqual([]);
  });
});

describe('seo/x-robots-tag', () => {
  it('reports a noindex header', () => {
    const findings = seo.xRobotsTagRule(
      doc('<html><head><title>T</title></head><body></body></html>'),
      { status: 200, headers: { 'x-robots-tag': 'noindex' } },
    );
    const f = findRule(findings, 'seo/x-robots-tag');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('info');
    expect(f!.message).toContain('noindex');
  });

  it('reports a nofollow header', () => {
    const findings = seo.xRobotsTagRule(
      doc('<html><head><title>T</title></head><body></body></html>'),
      { status: 200, headers: { 'x-robots-tag': 'nofollow' } },
    );
    expect(hasRule(findings, 'seo/x-robots-tag')).toBe(true);
  });

  it('points out the contradiction with a page that claims to be indexable', () => {
    const findings = seo.xRobotsTagRule(
      doc('<html><head><title>T</title></head><body></body></html>'),
      { status: 200, headers: { 'x-robots-tag': 'noindex' } },
    );
    expect(findRule(findings, 'seo/x-robots-tag')!.message).toContain('contradicts');
  });

  it('says the markup agrees when the meta robots tag says noindex too', () => {
    const findings = seo.xRobotsTagRule(
      doc('<html><head><meta name="robots" content="noindex"></head><body></body></html>'),
      { status: 200, headers: { 'x-robots-tag': 'noindex' } },
    );
    expect(findRule(findings, 'seo/x-robots-tag')!.message).toContain('agrees');
  });

  it('does not report a header that allows indexing', () => {
    const findings = seo.xRobotsTagRule(
      doc('<html><head><title>T</title></head><body></body></html>'),
      { status: 200, headers: { 'x-robots-tag': 'max-snippet:-1' } },
    );
    expect(findings).toEqual([]);
  });

  it('does not report when there is no header at all', () => {
    const findings = seo.xRobotsTagRule(
      doc('<html><head><title>T</title></head><body></body></html>'),
      { status: 200, headers: {} },
    );
    expect(findings).toEqual([]);
  });
});

describe('seo/link-canonical-conflict', () => {
  it('flags a header and a page that name different URLs', () => {
    const findings = seo.linkCanonicalConflictRule(
      doc('<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
      { status: 200, headers: { link: '<https://example.com/other>; rel="canonical"' } },
    );
    const f = findRule(findings, 'seo/link-canonical-conflict');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
    expect(f!.message).toContain('https://example.com/other');
    expect(f!.message).toContain('https://example.com/page');
  });

  it('does not flag when the two agree', () => {
    const findings = seo.linkCanonicalConflictRule(
      doc('<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
      { status: 200, headers: { link: '<https://example.com/page>; rel="canonical"' } },
    );
    expect(findings).toEqual([]);
  });

  it('treats a trailing slash as the same URL', () => {
    const findings = seo.linkCanonicalConflictRule(
      doc('<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
      { status: 200, headers: { link: '<https://example.com/page/>; rel="canonical"' } },
    );
    expect(findings).toEqual([]);
  });

  it('does not flag when only the header names a canonical', () => {
    const findings = seo.linkCanonicalConflictRule(
      doc('<html><head><title>T</title></head><body></body></html>'),
      { status: 200, headers: { link: '<https://example.com/page>; rel="canonical"' } },
    );
    expect(findings).toEqual([]);
  });

  it('ignores a Link header that carries another relation', () => {
    const findings = seo.linkCanonicalConflictRule(
      doc('<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
      { status: 200, headers: { link: '<https://example.com/other>; rel="preload"' } },
    );
    expect(findings).toEqual([]);
  });

  it('finds the canonical among several relations', () => {
    const findings = seo.linkCanonicalConflictRule(
      doc('<html><head><link rel="canonical" href="https://example.com/page"></head><body></body></html>'),
      {
        status: 200,
        headers: {
          link: '<https://example.com/a>; rel="preload", <https://example.com/other>; rel="canonical"',
        },
      },
    );
    expect(hasRule(findings, 'seo/link-canonical-conflict')).toBe(true);
  });
});

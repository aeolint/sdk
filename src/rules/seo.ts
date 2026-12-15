/**
 * Module A — foundational technical SEO rules.
 *
 * Ported from the Rust `rules/seo.rs`. The rule ids, severities, messages
 * and locations are kept verbatim so the two SDKs can be reconciled.
 *
 * These are the "ground floor" checks. AEO/GEO builds on top of them, so a
 * page that fails these is invisible to both search engines and answer
 * engines.
 */

import { finding, withExample, withLocation, type Finding } from '../finding.js';
import { attrOf, displayLen, normalizeWs, Doc } from './common.js';

/** Rule id prefix for this family. */
export const FAMILY = 'seo' as const;

/** Run every SEO rule against the given document. */
export function run(
  doc: Doc,
  robotsPresent: boolean,
  sitemapPresent: boolean,
): Finding[] {
  const findings: Finding[] = [];
  findings.push(...titleRule(doc));
  findings.push(...descriptionRule(doc));
  findings.push(...h1Rule(doc));
  findings.push(...headingOrderRule(doc));
  findings.push(...canonicalRule(doc));
  findings.push(...robotsSitemapRule(robotsPresent, sitemapPresent));
  findings.push(...imgAltRule(doc));
  findings.push(...opengraphRule(doc));
  return findings;
}

/** SEO-01 — the page needs a `<title>`, and it should be 10-60 characters. */
export function titleRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const raw = doc.title();
  if (raw === undefined) {
    out.push(
      withLocation(
        withExample(
          finding(
            'seo/title-missing',
            FAMILY,
            'error',
            'The page has no <title> element.',
            'Add a unique <title> of 10-60 characters that describes the page.',
          ),
          '<title>AEOLint — The all-in-one SEO/AEO/GEO linter</title>',
        ),
        'head > title',
      ),
    );
    return out;
  }

  const title = normalizeWs(raw);
  const len = displayLen(title);
  if (len < 10) {
    out.push(
      withLocation(
        finding(
          'seo/title-length',
          FAMILY,
          'warning',
          `The <title> is ${len} characters long; 10-60 is recommended.`,
          `Expand the title to at least 10 characters (currently ${len}).`,
        ),
        `head > title: "${title}"`,
      ),
    );
  } else if (len > 60) {
    out.push(
      withLocation(
        finding(
          'seo/title-length',
          FAMILY,
          'warning',
          `The <title> is ${len} characters long; 10-60 is recommended.`,
          `Shorten the title to at most 60 characters (currently ${len}).`,
        ),
        `head > title: "${title}"`,
      ),
    );
  }
  return out;
}

/** SEO-02 — the page needs a meta description, 50-160 characters. */
export function descriptionRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const raw = doc.metaFirst('description');
  if (raw === undefined) {
    out.push(
      withLocation(
        withExample(
          finding(
            'seo/description-missing',
            FAMILY,
            'error',
            'The page has no meta description.',
            'Add a <meta name="description"> of 50-160 characters.',
          ),
          '<meta name="description" content="A concise 50-160 character summary of this page.">',
        ),
        'head > meta[name=description]',
      ),
    );
    return out;
  }

  const desc = normalizeWs(raw);
  const len = displayLen(desc);
  if (len < 50) {
    out.push(
      withLocation(
        finding(
          'seo/description-length',
          FAMILY,
          'warning',
          `The meta description is ${len} characters long; 50-160 is recommended.`,
          `Expand the description to at least 50 characters (currently ${len}).`,
        ),
        'head > meta[name=description]',
      ),
    );
  } else if (len > 160) {
    out.push(
      withLocation(
        finding(
          'seo/description-length',
          FAMILY,
          'warning',
          `The meta description is ${len} characters long; 50-160 is recommended.`,
          `Shorten the description to at most 160 characters (currently ${len}).`,
        ),
        'head > meta[name=description]',
      ),
    );
  }
  return out;
}

/** SEO-03 — exactly one `<h1>` per page. */
export function h1Rule(doc: Doc): Finding[] {
  const h1s = doc.select('h1');
  if (h1s.length === 0) {
    return [
      withLocation(
        withExample(
          finding(
            'seo/h1-missing',
            FAMILY,
            'error',
            'The page has no <h1> element.',
            "Add exactly one <h1> that states the page's main subject.",
          ),
          '<h1>What is AEO (Answer Engine Optimization)?</h1>',
        ),
        'body > h1',
      ),
    ];
  }
  if (h1s.length === 1) return [];
  const n = h1s.length;
  return [
    withLocation(
      finding(
        'seo/h1-multiple',
        FAMILY,
        'warning',
        `The page has ${n} <h1> elements; exactly one is recommended.`,
        'Keep a single <h1> and demote the other headings to <h2>.',
      ),
      'body > h1',
    ),
  ];
}

/** SEO-04 — heading levels must not skip (h1 -> h3). */
export function headingOrderRule(doc: Doc): Finding[] {
  const levels: Array<[number, string]> = [];
  for (const el of doc.selectElements('h1, h2, h3, h4, h5, h6')) {
    const name = el.tag.toLowerCase();
    const level =
      name === 'h1'
        ? 1
        : name === 'h2'
          ? 2
          : name === 'h3'
            ? 3
            : name === 'h4'
              ? 4
              : name === 'h5'
                ? 5
                : 6;
    const text = normalizeWs(el.text);
    levels.push([level, text]);
  }

  const out: Finding[] = [];
  for (let i = 0; i + 1 < levels.length; i++) {
    const [prev, prevText] = levels[i]!;
    const [cur, curText] = levels[i + 1]!;
    if (cur > prev + 1) {
      out.push(
        withLocation(
          finding(
            'seo/heading-order',
            FAMILY,
            'warning',
            `Heading level jumps from h${prev} to h${cur} ("${prevText}" -> "${curText}").`,
            `Use h${prev + 1} after h${prev} instead of skipping a level.`,
          ),
          'body headings',
        ),
      );
    }
  }
  return out;
}

/** SEO-05 — a valid canonical link must exist. */
export function canonicalRule(doc: Doc): Finding[] {
  const href = doc.canonical();
  if (href === undefined) {
    return [
      withLocation(
        withExample(
          finding(
            'seo/canonical-missing',
            FAMILY,
            'error',
            'The page has no <link rel="canonical"> element.',
            'Add an absolute canonical URL pointing at this page.',
          ),
          '<link rel="canonical" href="https://example.com/page">',
        ),
        'head > link[rel=canonical]',
      ),
    ];
  }

  const trimmed = href.trim();
  if (trimmed === '') {
    return [
      withLocation(
        finding(
          'seo/canonical-invalid',
          FAMILY,
          'error',
          'The canonical link has an empty href.',
          'Point the canonical link at an absolute URL of this page.',
        ),
        'head > link[rel=canonical]',
      ),
    ];
  }
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    return [
      withLocation(
        finding(
          'seo/canonical-invalid',
          FAMILY,
          'warning',
          `The canonical URL "${trimmed}" is not absolute.`,
          'Use an absolute URL (including https://) for the canonical link.',
        ),
        'head > link[rel=canonical]',
      ),
    ];
  }
  return [];
}

/** SEO-06 — robots.txt and sitemap.xml must be reachable. */
export function robotsSitemapRule(
  robotsPresent: boolean,
  sitemapPresent: boolean,
): Finding[] {
  const out: Finding[] = [];
  if (!robotsPresent) {
    out.push(
      withLocation(
        withExample(
          finding(
            'seo/robots-missing',
            FAMILY,
            'warning',
            'robots.txt could not be fetched.',
            'Publish a robots.txt at the site root so crawlers know what to fetch.',
          ),
          'User-agent: *\nAllow: /\n\nSitemap: https://example.com/sitemap.xml',
        ),
        '/robots.txt',
      ),
    );
  }
  if (!sitemapPresent) {
    out.push(
      withLocation(
        withExample(
          finding(
            'seo/sitemap-missing',
            FAMILY,
            'warning',
            'sitemap.xml could not be fetched.',
            'Publish a sitemap.xml listing the important pages of the site.',
          ),
          '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://example.com/</loc></url>\n</urlset>',
        ),
        '/sitemap.xml',
      ),
    );
  }
  return out;
}

/** SEO-07 — every `<img>` needs an alt attribute. */
export function imgAltRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const imgs = doc.select('img');
  const missing = imgs.filter(([, snippet]) => attrOf(snippet, 'alt') === undefined).length;
  if (missing > 0) {
    out.push(
      withLocation(
        withExample(
          finding(
            'seo/img-alt-missing',
            FAMILY,
            'error',
            `${missing} <img> element(s) have no alt attribute.`,
            'Give every image a descriptive alt attribute (use alt="" for decorative images).',
          ),
          '<img src="chart.png" alt="Quarterly revenue chart">',
        ),
        'body > img',
      ),
    );
  }
  return out;
}

/** SEO-08 — the OpenGraph trio: og:title, og:description, og:image. */
export function opengraphRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const missing = ['og:title', 'og:description', 'og:image'].filter((k) => {
    const v = doc.metaFirst(k);
    return v === undefined || v.trim() === '';
  });
  if (missing.length > 0) {
    out.push(
      withLocation(
        withExample(
          finding(
            'seo/opengraph-missing',
            FAMILY,
            'warning',
            `Missing OpenGraph meta tag(s): ${missing.join(', ')}.`,
            'Add all three OpenGraph tags so social and AI previews render correctly.',
          ),
          '<meta property="og:title" content="...">\n<meta property="og:description" content="...">\n<meta property="og:image" content="https://example.com/og.png">',
        ),
        'head > meta[property^=og:]',
      ),
    );
  }
  return out;
}

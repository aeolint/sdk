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

/**
 * The response metadata the header rules need.
 *
 * The same shape the Rust `Page` carries: `status` is the final HTTP status
 * code after redirects (`0` when unknown), and `headers` is keyed by the
 * lowercased header name.
 */
export interface PageResponse {
  /** The final HTTP status code. `0` when unknown. */
  status: number;
  /** The response headers, with lowercase names. */
  headers: Record<string, string>;
}

/** Run every SEO rule against the given document. */
export function run(
  doc: Doc,
  page: PageResponse,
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
  findings.push(...httpStatusRule(page));
  findings.push(...xRobotsTagRule(doc, page));
  findings.push(...linkCanonicalConflictRule(doc, page));
  findings.push(...opengraphImageSvgRule(doc));
  findings.push(...opengraphUrlMismatchRule(doc));
  findings.push(...twitterCardRule(doc));
  return findings;
}

/**
 * SEO-16 — an `og:image` that is an SVG renders as nothing.
 *
 * Facebook, X and Slack do not render SVG images: the card comes out with
 * a title and no picture. The image has to be a raster one (PNG/JPEG/GIF/WebP).
 *
 * (Found on x-cmd.com/iconbase, whose icon pages point og:image at the icon
 * itself — an SVG.)
 */
export function opengraphImageSvgRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const image = doc.metaFirst('og:image');
  if (image === undefined || image.trim() === '') return out;
  if (!/\.svg(\?|#|$)/i.test(image.trim())) return out;
  out.push(
    withLocation(
      withExample(
        finding(
          'seo/opengraph-image-svg',
          FAMILY,
          'warning',
          'The og:image is an SVG — sharing platforms do not render SVG, so the card has no picture.',
          'Point og:image at a raster image (PNG/JPEG/GIF/WebP).',
        ),
        '<meta property="og:image" content="https://example.com/og.png">',
      ),
      'head > meta[property="og:image"]',
    ),
  );
  return out;
}

/**
 * SEO-17 — `og:url` and the canonical link must be the same page.
 *
 * They are read by different consumers (the canonical by search engines, the
 * og:url by chat apps). When they disagree, the two disagree about which URL
 * is the page.
 */
export function opengraphUrlMismatchRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const ogUrl = doc.metaFirst('og:url');
  const canonical = doc.canonical();
  if (ogUrl === undefined || canonical === undefined) return out;
  const a = ogUrl.trim().replace(/\/$/, '');
  const b = canonical.trim().replace(/\/$/, '');
  if (a === '' || b === '' || a === b) return out;
  out.push(
    withLocation(
      finding(
        'seo/opengraph-url-mismatch',
        FAMILY,
        'warning',
        `og:url and the canonical link point at different URLs (${a} vs ${b}).`,
        'Make them the same URL.',
      ),
      'head > meta[property="og:url"]',
    ),
  );
  return out;
}

/**
 * SEO-18 — `twitter:card` decides whether X/Twitter shows a card at all.
 *
 * Without it the link is rendered as a bare URL.
 */
export function twitterCardRule(doc: Doc): Finding[] {
  const card = doc.metaFirst('twitter:card');
  if (card !== undefined && card.trim() !== '') return [];
  return [
    withLocation(
      withExample(
        finding(
          'seo/twitter-card-missing',
          FAMILY,
          'warning',
          'The page has no twitter:card — sharing to X/Twitter renders a bare link.',
          'Add <meta name="twitter:card" content="summary_large_image">.',
        ),
        '<meta name="twitter:card" content="summary_large_image">',
      ),
      'head > meta[name="twitter:card"]',
    ),
  ];
}

/**
 * SEO-01 — the page needs a `<title>` that says what the page is about.
 *
 * There is no character limit to check against. Google's own documentation
 * says: "While there's no limit on how long a `<title>` element can be, the
 * title link is truncated in Google Search results as needed, typically to
 * fit the device width." A hard 10-60 range would be a rule Google does not
 * have, and a rule that invents a limit teaches the wrong thing.
 *
 * What is actually wrong is a title that says nothing: too short to carry
 * the subject, or long enough that the words that distinguish the page get
 * cut off. The second one is information, not a defect — so it is reported
 * as info.
 */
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
            'Add a <title> that says what the page is about. Google will make one up from the main heading or the link text, but then you do not control what the result says.',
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
          `The <title> is ${len} characters long, too short to say what the page is about.`,
          'Write a title that names the subject of the page.',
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
          'info',
          `The <title> is ${len} characters long.`,
          'Google publishes no character limit for a title: it truncates the title link to fit the device width. Put the distinguishing words first, and shorten it if it reads badly.',
        ),
        `head > title: "${title}"`,
      ),
    );
  }
  return out;
}

/**
 * SEO-02 — the page needs a meta description that summarizes it.
 *
 * Same reasoning as the title: Google publishes no character limit ("the
 * snippet is truncated in Google Search results as needed"), so there is no
 * 50-160 range to enforce. A missing description is still worth flagging —
 * without one, Google picks the snippet from the page content, usually the
 * first paragraph, which is rarely the sentence you would have chosen.
 */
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
            'Add a <meta name="description"> that summarizes the page. When it is missing, Google takes the snippet from the page content, usually the first paragraph, which may not be the sentence you want.',
          ),
          '<meta name="description" content="A concise summary of this page, in one or two sentences.">',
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
          `The meta description is ${len} characters long, too short to summarize the page.`,
          'Write a description that says what the page is about.',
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
          'info',
          `The meta description is ${len} characters long.`,
          'Google publishes no character limit for a description: it truncates the snippet to fit the device width. Put the important part first.',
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
            "Add one <h1> that states the page's main subject. Google can fall back to other headings or link text, but a clear main heading is what it uses for the title link.",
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
        `The page has ${n} <h1> elements.`,
        'Google does not penalize this, but it picks one heading for the title link when it cannot tell which is the main title. Keep one clear <h1> and demote the rest to <h2>.',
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
            `Use h${prev + 1} after h${prev} instead of skipping a level. This is about semantics and screen readers: Google states that heading order does not affect its ranking.`,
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

/**
 * SEO-06 — robots.txt and sitemap.xml must be reachable **and look like
 * what they claim to be**.
 *
 * "The request came back" is not the same as "the file exists". A server
 * that answers every path with `200 OK` and an HTML error page would make
 * a presence-only test report a healthy robots.txt while the crawler sees
 * an HTML document. So the body is checked too: it must not be an HTML
 * document.
 *
 * The rule ids are unchanged — this is a change of what "present" means,
 * not a new rule.
 */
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
            'robots.txt could not be fetched, or the response was not a robots.txt.',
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
            'sitemap.xml could not be fetched, or the response was not a sitemap.',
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

// ---------------------------------------------------------------------------
// SEO-09..11 — the response, not just the body
// ---------------------------------------------------------------------------

/**
 * SEO-09 — the final response status must be 2xx.
 *
 * Auditing a 404 page is auditing the error page, not the site. A non-2xx
 * final status means the page a crawler got is not the page you meant to
 * publish, so every other finding on it is about the wrong document.
 *
 * A status of `0` means "unknown" — a local build, or a fetch that never
 * happened. It is not a failure, so nothing is reported.
 */
export function httpStatusRule(page: PageResponse): Finding[] {
  if (page.status === 0 || (page.status >= 200 && page.status < 300)) {
    return [];
  }
  return [
    withLocation(
      finding(
        'seo/http-status',
        FAMILY,
        'error',
        `The page was served with HTTP ${page.status} — the findings below describe an error page, not the intended content.`,
        'Fix the URL or the response so the audited page returns 2xx.',
      ),
      `HTTP ${page.status}`,
    ),
  ];
}

/**
 * SEO-10 — `X-Robots-Tag` in the response headers.
 *
 * The header is the server-side twin of `<meta name="robots">`. When it
 * says `noindex` the page will not be indexed even though its HTML may
 * look perfectly indexable — so the finding points out that contradiction
 * rather than calling it an error: `noindex` is often deliberate.
 */
export function xRobotsTagRule(doc: Doc, page: PageResponse): Finding[] {
  const raw = page.headers['x-robots-tag'];
  if (raw === undefined) return [];
  const directives = raw.toLowerCase();
  const blocked: string[] = [];
  if (directives.includes('noindex')) blocked.push('noindex');
  if (directives.includes('nofollow')) blocked.push('nofollow');
  if (blocked.length === 0) return [];

  // Does the page itself claim to be indexable?
  const metaRobots = (doc.metaFirst('robots') ?? '').toLowerCase();
  const bodySaysNoindex = metaRobots.includes('noindex');
  const contradiction = blocked.includes('noindex') && !bodySaysNoindex;

  let detail = '';
  if (contradiction) {
    detail = " The page's own markup does not say noindex, so the header contradicts it.";
  } else if (bodySaysNoindex) {
    detail = ' The page\'s <meta name="robots"> agrees.';
  }

  return [
    withLocation(
      finding(
        'seo/x-robots-tag',
        FAMILY,
        'info',
        `The response header \`X-Robots-Tag: ${raw.trim()}\` keeps this page out of the index.${detail}`,
        'If the page should be indexed, remove the `noindex` directive from the `X-Robots-Tag` header.',
      ),
      'X-Robots-Tag',
    ),
  ];
}

/**
 * SEO-11 — the `Link: rel=canonical` header must agree with the page.
 *
 * A server may send the canonical URL in a header as well as in the HTML.
 * When the two disagree, crawlers that read the header and crawlers that
 * read the markup end up with two different answers about which URL is the
 * real one — and the site splits its own signals.
 */
export function linkCanonicalConflictRule(doc: Doc, page: PageResponse): Finding[] {
  const headerCanonical = headerCanonicalUrl(page);
  if (headerCanonical === undefined) return [];
  const pageCanonical = doc.canonical();
  if (pageCanonical === undefined) {
    // Only one source of truth — no conflict.
    return [];
  }

  const headerUrl = normalizeCanonical(headerCanonical);
  const pageUrl = normalizeCanonical(pageCanonical);
  if (headerUrl === pageUrl) return [];

  return [
    withLocation(
      finding(
        'seo/link-canonical-conflict',
        FAMILY,
        'error',
        `The \`Link: rel=canonical\` header points at ${headerUrl} but the page's <link rel="canonical"> points at ${pageUrl}.`,
        'Make the `Link` header and the `<link rel="canonical">` element name the same URL.',
      ),
      'Link: rel=canonical',
    ),
  ];
}

/**
 * The canonical URL carried by the `Link` response header, if any.
 *
 * A `Link` header may carry several relations, comma-separated:
 * `Link: <https://a.example/>; rel="canonical", <https://b.example/>; rel="preload"`.
 * Only the `canonical` relation counts.
 */
export function headerCanonicalUrl(page: PageResponse): string | undefined {
  const raw = page.headers['link'];
  if (raw === undefined) return undefined;
  for (const part of splitLinkHeader(raw)) {
    const semi = part.indexOf(';');
    const target = (semi === -1 ? part : part.slice(0, semi)).trim()
      .replace(/^</, '')
      .replace(/>$/, '')
      .trim();
    if (target === '') continue;
    const params = semi === -1 ? '' : part.slice(semi + 1);
    if (paramsHaveRel(params, 'canonical')) return target;
  }
  return undefined;
}

/**
 * Split a `Link` header into its link-values.
 *
 * Commas inside `<...>` (the target URI) do not separate link-values, so
 * the split has to respect the angle brackets.
 */
export function splitLinkHeader(raw: string): string[] {
  const parts: string[] = [];
  let current = '';
  let inAngle = false;
  let inQuotes = false;
  for (const ch of raw) {
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === '<' && !inQuotes) {
      inAngle = true;
      current += ch;
    } else if (ch === '>' && !inQuotes) {
      inAngle = false;
      current += ch;
    } else if (ch === ',' && !inAngle && !inQuotes) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim() !== '') parts.push(current);
  return parts;
}

/** Does the parameter list of a link-value carry `rel="canonical"`? */
function paramsHaveRel(params: string, wanted: string): boolean {
  for (const param of params.split(';')) {
    const eq = param.indexOf('=');
    if (eq === -1) continue;
    const key = param.slice(0, eq).trim();
    if (key.toLowerCase() !== 'rel') continue;
    const value = param.slice(eq + 1).trim().replace(/^"|"$/g, '');
    for (const rel of value.split(/\s+/)) {
      if (rel.toLowerCase() === wanted) return true;
    }
  }
  return false;
}

/**
 * Normalize a canonical URL so two spellings of the same URL compare equal.
 *
 * Only the trailing slash is normalized: `https://example.com/page` and
 * `https://example.com/page/` are the same page to a crawler, but a
 * relative vs. absolute URL is a genuine difference the header rule
 * reports on its own.
 */
function normalizeCanonical(url: string): string {
  const trimmed = url.trim();
  if (trimmed.length > 1) return trimmed.replace(/\/+$/, '');
  return trimmed;
}

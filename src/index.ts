/**
 * AEOLint TypeScript SDK —— the rule engine.
 *
 * A pure-function port of the Rust `aeolint` rule engine. The two SDKs are
 * kept honest by a reconciliation test that runs the same fixture corpus
 * (`fixtures/corpus.json`) through both and compares the rule id sets.
 *
 * The rule ids, severities and messages are **verbatim** from the Rust
 * source (`crates/aeolint/src/rules/{seo,aeo}.rs`). Do not rename them.
 */

import { countBySeverity, score } from './score.js';
import { sortBySeverity, type Finding } from './finding.js';
import { extractLlmsLinks, pageInfo } from './page.js';
import { Doc } from './rules/common.js';
import * as seo from './rules/seo.js';
import * as aeo from './rules/aeo.js';
import * as siteRules from './rules/site.js';
import type { Family, Fetched, PageInfo, Preset, Report, SiteInput, SiteMap } from './types.js';

export type {
  Family,
  Fetched,
  Finding,
  PageInfo,
  Preset,
  Report,
  Severity,
  SiteInput,
  SiteMap,
  SitePage,
} from './types.js';
export { score, countBySeverity, type Score } from './score.js';

/**
 * The engine version.
 *
 * It goes into the report so a consumer can tell which engine produced it.
 * The Rust CLI reports its own crate version; the two are bumped together
 * (a test reads package.json and compares, so it cannot drift).
 */
export const VERSION = '0.2.0';
export { sortBySeverity } from './finding.js';
export { pageInfo, extractLlmsLinks } from './page.js';
export { Doc } from './rules/common.js';
export { parseHtml, type ParsedDocument, type Element } from './html.js';

/**
 * The rule registry — one entry per rule id.
 *
 * The ids are the reconciliation contract: they must stay byte-identical
 * to the Rust engine and to `aeolint.dev/src/rules.mjs`.
 */
export interface RuleInfo {
  /** Stable rule identifier, e.g. `seo/title-length`. */
  id: string;
  /** Which family the rule belongs to. */
  family: Family;
  /**
   * The severities the rule reports at.
   *
   * Almost every rule has exactly one. `seo/canonical-invalid` has two:
   * an empty `href` is an error, a relative URL is a warning.
   */
  severity: 'error' | 'warning' | 'info';
  /** The additional severities this rule can report at. */
  alsoSeverity?: 'error' | 'warning' | 'info';
  /** One-line description of what the rule checks. */
  checks: string;
}

/** Every rule the engine implements, in execution order (SEO first, then AEO). */
export const RULES: readonly RuleInfo[] = [
  // ---- SEO family: the traditional technical foundation ----
  { id: 'seo/title-missing', family: 'seo', severity: 'error', checks: 'The page has a <title> element.' },
  { id: 'seo/title-length', family: 'seo', severity: 'warning', alsoSeverity: 'info', checks: 'The title says what the page is about (too short: Warning, unusually long: Info — Google publishes no character limit).' },
  { id: 'seo/description-missing', family: 'seo', severity: 'error', checks: 'The page has a meta description.' },
  { id: 'seo/description-length', family: 'seo', severity: 'warning', alsoSeverity: 'info', checks: 'The description summarizes the page (too short: Warning, unusually long: Info — Google publishes no character limit).' },
  { id: 'seo/h1-missing', family: 'seo', severity: 'error', checks: 'The page has an <h1>.' },
  { id: 'seo/h1-multiple', family: 'seo', severity: 'warning', checks: 'The page has one clear main heading (Google does not penalize several).' },
  { id: 'seo/heading-order', family: 'seo', severity: 'warning', checks: 'Heading levels do not skip (no h1 -> h3) — semantics and screen readers, not ranking.' },
  { id: 'seo/canonical-missing', family: 'seo', severity: 'error', checks: 'A canonical link exists.' },
  { id: 'seo/canonical-invalid', family: 'seo', severity: 'error', alsoSeverity: 'warning', checks: 'The canonical URL is present and absolute (empty href -> Error, relative -> Warning).' },
  { id: 'seo/robots-missing', family: 'seo', severity: 'warning', checks: 'robots.txt is reachable and looks like a robots.txt.' },
  { id: 'seo/sitemap-missing', family: 'seo', severity: 'warning', checks: 'sitemap.xml is reachable and looks like a sitemap.' },
  { id: 'seo/img-alt-missing', family: 'seo', severity: 'error', checks: 'Every <img> has an alt attribute.' },
  { id: 'seo/opengraph-missing', family: 'seo', severity: 'warning', checks: 'og:title, og:description and og:image are all present.' },
  { id: 'seo/http-status', family: 'seo', severity: 'error', checks: 'The final response status is 2xx.' },
  { id: 'seo/x-robots-tag', family: 'seo', severity: 'info', checks: 'The X-Robots-Tag response header does not say noindex / nofollow.' },
  { id: 'seo/link-canonical-conflict', family: 'seo', severity: 'error', checks: 'The Link: rel=canonical header agrees with the page canonical.' },
  { id: 'seo/opengraph-image-svg', family: 'seo', severity: 'warning', checks: 'The og:image is a raster image (sharing platforms do not render SVG).' },
  { id: 'seo/opengraph-url-mismatch', family: 'seo', severity: 'warning', checks: 'og:url and the canonical link point at the same URL.' },
  { id: 'seo/twitter-card-missing', family: 'seo', severity: 'warning', checks: 'The page has a twitter:card.' },
  { id: 'seo/link-text', family: 'seo', severity: 'warning', checks: 'Link text describes where the link leads (not "click here").' },
  { id: 'seo/crawlable-anchors', family: 'seo', severity: 'warning', checks: 'The links a crawler cannot follow (javascript: or empty href).' },
  { id: 'seo/is-crawlable', family: 'seo', severity: 'info', checks: "The page's own robots meta does not block indexing." },
  { id: 'seo/hreflang-invalid', family: 'seo', severity: 'warning', checks: 'The hreflang values are language codes and point at absolute URLs.' },
  { id: 'seo/charset-missing', family: 'seo', severity: 'warning', checks: 'The page declares its character encoding.' },
  { id: 'seo/viewport', family: 'seo', severity: 'warning', checks: 'The page declares a viewport with width=device-width.' },
  { id: 'seo/img-dimensions-missing', family: 'seo', severity: 'warning', checks: 'Every <img> carries a width and a height.' },
  { id: 'seo/robots-blocked', family: 'seo', severity: 'error', checks: 'robots.txt does not disallow this page.' },

  // ---- AEO / GEO family: the increment for the AI era ----
  { id: 'aeo/ai-crawler-blocked', family: 'aeo', severity: 'error', alsoSeverity: 'warning', checks: 'robots.txt does not block the AI crawlers (search-citation -> Error, training -> Warning).' },
  { id: 'aeo/ai-crawler-not-allowed', family: 'aeo', severity: 'info', checks: 'The AI crawlers have an explicit User-agent group.' },
  { id: 'aeo/ai-crawlers-robots-missing', family: 'aeo', severity: 'warning', checks: 'robots.txt exists at all, so crawler access can be verified.' },
  { id: 'aeo/llms-txt-missing', family: 'aeo', severity: 'info', checks: '/llms.txt exists at the site root (optional — informational).' },
  { id: 'aeo/llms-txt-empty', family: 'aeo', severity: 'warning', checks: '/llms.txt is not empty.' },
  { id: 'aeo/llms-txt-title-missing', family: 'aeo', severity: 'info', checks: '/llms.txt has an H1 title.' },
  { id: 'aeo/llms-txt-summary-missing', family: 'aeo', severity: 'info', checks: '/llms.txt has a blockquote summary.' },
  { id: 'aeo/llms-txt-links-missing', family: 'aeo', severity: 'info', checks: '/llms.txt links to key pages.' },
  { id: 'aeo/llms-txt-link-format', family: 'aeo', severity: 'warning', checks: 'Links use the `- [Title](url): description` format.' },
  { id: 'aeo/jsonld-missing', family: 'aeo', severity: 'warning', checks: 'JSON-LD structured data exists.' },
  { id: 'aeo/jsonld-invalid', family: 'aeo', severity: 'error', checks: 'The JSON-LD block is syntactically valid JSON.' },
  { id: 'aeo/jsonld-type-suboptimal', family: 'aeo', severity: 'info', checks: 'A type Google still documents is used (Article, Organization, BreadcrumbList, Product, ...).' },
  { id: 'aeo/content-thin', family: 'aeo', severity: 'warning', checks: 'Enough text is server-rendered for a crawler to read.' },
  { id: 'aeo/question-headings-missing', family: 'aeo', severity: 'info', checks: 'Headings are phrased as What / How / Why questions.' },
  { id: 'aeo/tldr-missing', family: 'aeo', severity: 'info', checks: 'The first paragraph leads with the conclusion.' },
  { id: 'aeo/answer-first-missing', family: 'aeo', severity: 'info', checks: 'Every h2 / h3 section opens with a paragraph that answers it.' },
  { id: 'aeo/passage-self-contained', family: 'aeo', severity: 'info', checks: 'The answer paragraph names its subject instead of pointing back at the text above.' },
  { id: 'aeo/llms-txt-link-unreachable', family: 'aeo', severity: 'warning', checks: 'The links in llms.txt actually open.' },
  { id: 'aeo/llms-full-txt-missing', family: 'aeo', severity: 'info', checks: 'llms-full.txt exists next to llms.txt.' },
  { id: 'aeo/llms-full-txt-empty', family: 'aeo', severity: 'warning', checks: 'llms-full.txt is not empty.' },
  { id: 'aeo/query-coverage-missing', family: 'aeo', severity: 'warning', checks: 'The page covers the question the caller asked.' },

];


/**
 * The site-level rules, in execution order.
 *
 * They live in their own registry because they have their own denominator:
 * a page audit runs 39 rules, a site scan runs those 39 **plus** these.
 * Mixing them into one list would make "N of M rules fired" mean different
 * things depending on what was scanned.
 *
 * They only run when the caller hands in a site map — the whole site is the
 * input, and a single page cannot answer "is anything linking to this?".
 */
export const SITE_RULES: readonly RuleInfo[] = [
  { id: 'site/orphan-page', family: 'site', severity: 'warning', checks: 'Some page on the site links to this page.' },
  { id: 'site/unreachable-page', family: 'site', severity: 'warning', checks: 'This page is reachable from the home page.' },
  { id: 'site/deep-page', family: 'site', severity: 'info', checks: 'This page is not more than three clicks from the home page.' },
  { id: 'site/hub-page', family: 'site', severity: 'info', checks: 'The site has a page most of its links point to.' },
  { id: 'site/sitemap-noindex', family: 'site', severity: 'error', checks: 'Pages listed in sitemap.xml can be indexed.' },
  { id: 'site/sitemap-dead-url', family: 'site', severity: 'error', checks: 'Every URL in sitemap.xml answers with a 2xx status.' },
  { id: 'site/sitemap-unlisted', family: 'site', severity: 'info', checks: 'Indexable pages are listed in sitemap.xml.' },
  { id: 'site/soft-404', family: 'site', severity: 'error', checks: 'A 200 response does not carry an error page.' },
  { id: 'site/redirect-chain', family: 'site', severity: 'warning', checks: 'Pages are reached in one redirect, not a chain.' },
  { id: 'site/canonical-invalid-target', family: 'site', severity: 'error', checks: 'The canonical URL points at a page that exists.' },
  { id: 'site/canonical-noindex-conflict', family: 'site', severity: 'error', checks: 'A page does not have both a canonical link and a noindex.' },
  { id: 'site/hreflang-not-self-referencing', family: 'site', severity: 'warning', checks: 'Each language version canonicalises to itself.' },
  { id: 'site/duplicate-title', family: 'site', severity: 'warning', checks: 'Every page has its own title.' },
  { id: 'site/duplicate-description', family: 'site', severity: 'info', checks: 'Every page has its own meta description.' },
  { id: 'site/url-variant-duplicate', family: 'site', severity: 'warning', checks: 'One page does not live at several addresses.' },
  { id: 'site/robots-syntax', family: 'site', severity: 'error', checks: 'robots.txt only uses the four directives Google honours.' },
];

/** Total number of rules the engine implements. */
export const RULE_COUNT = RULES.length;

/** Every known rule id, in execution order. */
export const RULE_IDS: readonly string[] = RULES.map((r) => r.id);

/** Which rule families a preset enables. */
export function presetIncludesFamily(preset: Preset, family: Family): boolean {
  switch (preset) {
    case 'recommended':
      return true;
    case 'seo':
      return family === 'seo';
    case 'aeo':
      return family === 'aeo';
  }
}

/** The number of rules in a family. */
export function rulesInFamily(family: Family): number {
  return RULES.filter((r) => r.family === family).length;
}

/** The number of rules a preset actually runs. */
export function rulesForPreset(preset: Preset): number {
  return RULES.filter((r) => presetIncludesFamily(preset, r.family)).length;
}

/**
 * Was a resource actually fetched?
 *
 * The Rust engine models a site resource as `Option<String>`: `None` means
 * "could not fetch it". The TypeScript contract has the same information
 * spread over three fields — `body` is null when there is no body, and
 * `error` says why the fetch failed.
 *
 * So a resource counts as present when it was supplied, it carries no fetch
 * error, and it has a body. Note that a **404 with an error page body
 * still counts as present** — that mirrors Rust, which never inspects the
 * status code for these rules.
 */
function isPresent(resource: Fetched | undefined): resource is Fetched & {
  body: string;
} {
  if (resource === undefined) return false;
  if (resource.error !== undefined && resource.error !== '') return false;
  return resource.body !== null;
}

/**
 * Does this body look like an HTML document?
 *
 * A server that answers every path with `200 OK` and an HTML error page
 * makes "the body came back" useless as a presence test: the body says
 * `<html>404</html>`, not a robots file. So the body has to look like one —
 * it must not be an HTML document.
 *
 * The Rust engine applies the same test (`site::looks_like_html`), so the
 * two sides agree on what "present" means.
 */
export function looksLikeHtml(body: string): boolean {
  const head = body.replace(LEADING_WHITESPACE, '').toLowerCase();
  return (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<head') ||
    head.startsWith('<body')
  );
}

/**
 * The characters JavaScript's `\s` matches.
 *
 * Spelled out with explicit escapes rather than using `/\s/` so that the
 * Rust engine — whose `char::is_whitespace()` differs from JavaScript's
 * `\s` by one code point — can list the same set. The two engines must
 * agree on what "leading whitespace" means, or they would disagree on
 * whether a body is HTML.
 */
const LEADING_WHITESPACE = new RegExp(
  '^[\\t\\n\\v\\f\\r\\u0020\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]+',
);

/**
 * Audit a site. Pure function: same input, same output; no network, no clock.
 *
 * @param site the page and site-level resources to audit
 * @param opts which rule set to run, the question to check coverage of, and
 *             the outcome of any link check the caller performed
 */
export function audit(
  site: SiteInput,
  opts?: {
    preset?: Preset;
    query?: string;
    linkStatus?: Record<string, number>;
    /** The crawled site — the site-level rules need it. */
    siteMap?: SiteMap;
  },
): Report {
  const preset: Preset = opts?.preset ?? 'recommended';

  const html = site.page.body ?? '';
  const doc = new Doc(html);

  const robots = site.resources?.robots;
  const sitemap = site.resources?.sitemap;
  const llms = site.resources?.llms;

  const findings: Finding[] = [];

  if (presetIncludesFamily(preset, 'seo')) {
    findings.push(
      ...seo.run(
        doc,
        { status: site.page.status, headers: site.page.headers, url: site.page.url },
        // The robots.txt body, when it is there. "Present" means the body
        // came back **and** it is not an HTML error page wearing a 200
        // status code — the same test the Rust engine applies.
        //
        // The body itself is passed on, not just a yes/no: `seo/robots-blocked`
        // has to know what the file says about this page.
        isPresent(robots) && !looksLikeHtml(robots.body) ? robots.body : undefined,
        isPresent(sitemap) && !looksLikeHtml(sitemap.body),
      ),
    );
  }

  if (presetIncludesFamily(preset, 'aeo')) {
    findings.push(
      ...aeo.run(
        doc,
        {
          // Same presence test as the SEO rules: the body came back **and**
          // it is not an HTML error page wearing a 200 status code. The Rust
          // engine applies the same test inside `ai_crawler_rule` — if the two
          // sides judged "present" differently, they would disagree on every
          // site whose robots.txt is a 404 page.
          robotsTxt: isPresent(robots) && !looksLikeHtml(robots.body) ? robots.body : undefined,
          sitemapXml: isPresent(sitemap) ? sitemap.body : undefined,
          // Same presence test as robots and sitemap: the body came back
          // **and** it is not an HTML error page wearing a 200 status code.
          llmsTxt: isPresent(llms) && !looksLikeHtml(llms.body) ? llms.body : undefined,
          llmsFullTxt: isPresent(site.resources?.llmsFull)
            ? site.resources.llmsFull.body
            : undefined,
        },
        // The question the user asked and the outcome of the link check.
        // Both are absent unless the caller supplied them, and the rules
        // that read them stay quiet in that case.
        {
          query: opts?.query,
          linkStatus: opts?.linkStatus,
        },
      ),
    );
  }

  // 站点级规则：只有在给了整站输入时才跑。
  // 它们需要 site.json —— 单页审计给不了。没给就不跑，不是"通过"。
  const siteMap = opts?.siteMap;
  let siteInfo: { pages: number; checked: number; fired: number } | undefined;
  if (siteMap !== undefined && presetIncludesFamily(preset, 'site')) {
    const siteFindings = siteRules.run(siteMap);
    siteInfo = {
      pages: siteMap.pages.length,
      checked: SITE_RULES.length,
      fired: siteFindings.length,
    };
    findings.push(...siteFindings);
  }

  const scored = score(findings);
  return {
    version: VERSION,
    target: site.target,
    preset,
    score: scored.value,
    grade: scored.grade,
    counts: countBySeverity(findings),
    rulesTotal: rulesForPreset(preset),
    rulesChecked: rulesForPreset(preset),
    response: { status: site.page.status, headers: site.page.headers },
    // What page did we just audit? Without this the report says only what
    // is wrong with it, and the reader cannot tell which page that is.
    page: pageInfo(doc, {
      url: site.page.url,
      status: site.page.status,
      headers: site.page.headers,
    }),
    findings: sortBySeverity(findings),
    // The site-level accounting — only present when a site was scanned.
    ...(siteInfo === undefined ? {} : { site: siteInfo }),
  };
}

export { seo as seoRules, aeo as aeoRules, siteRules };
export type { Resources } from './rules/aeo.js';

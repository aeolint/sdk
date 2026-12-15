#!/usr/bin/env node
/**
 * Generate `fixtures/corpus.json`.
 *
 * The corpus is the reconciliation baseline: the Rust engine reads the same
 * file and compares its rule id sets against the TypeScript SDK's. It is
 * generated rather than hand-written so that the "clean" baseline stays
 * consistent — every case that is not about robots.txt / sitemap.xml /
 * llms.txt gets the clean versions of those three resources, so the only
 * rules that fire are the ones the case is about.
 *
 * Run: `node scripts/gen-corpus.mjs`
 */

import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// --- The clean baseline -----------------------------------------------------

const CLEAN_TITLE = 'What is AEO (Answer Engine Optimization)?';
const CLEAN_DESCRIPTION =
  'AEOLint audits your site for SEO, AEO and GEO in a single pass, with actionable fixes for every rule that fires.';
const CLEAN_CANONICAL = 'https://example.com/page';

const CLEAN_ROBOTS = `User-agent: OAI-SearchBot
Allow: /

User-agent: GPTBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /
`;

const CLEAN_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://example.com/</loc></url>
</urlset>`;

const CLEAN_LLMS = `# AEOLint

> The all-in-one linter for SEO, AEO, and GEO.

## Docs
- [Start](https://example.com/docs/start): how to install AEOLint.
- [Rules](https://example.com/docs/rules): the full rule list.
`;

/**
 * Build a page.
 *
 * @param {object} o
 * @param {string} [o.title]      the <title>; omit the element entirely when `null`
 * @param {string} [o.description] the meta description; omit when `null`
 * @param {string|null} [o.canonical] the canonical href; omit the element when `null`
 * @param {boolean} [o.opengraph] include the og: trio
 * @param {string} [o.headExtra]  extra markup for <head>
 * @param {string} [o.body]       the body markup
 */
function page(o = {}) {
  const {
    title = CLEAN_TITLE,
    description = CLEAN_DESCRIPTION,
    canonical = CLEAN_CANONICAL,
    opengraph = true,
    jsonld = true,
    headExtra = '',
    body = '',
  } = o;

  const head = [
    title === null ? '' : `<title>${title}</title>`,
    description === null ? '' : `<meta name="description" content="${description}">`,
    canonical === null ? '' : `<link rel="canonical" href="${canonical}">`,
    opengraph
      ? '<meta property="og:title" content="OG title">\n<meta property="og:description" content="OG description">\n<meta property="og:image" content="https://example.com/og.png">'
      : '',
    jsonld
      ? '<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage"}</script>'
      : '',
    headExtra,
  ]
    .filter(Boolean)
    .join('\n  ');

  return `<!DOCTYPE html>
<html>
<head>
  ${head}
</head>
<body>
  ${body}
</body>
</html>`;
}

/** A body that is long enough not to trip the thin-content rule. */
const RICH_BODY = `<h1>What is AEO (Answer Engine Optimization)?</h1>
  <p>TL;DR: AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them accurately and often.</p>
  <p>Answer engines pull short, factual passages out of a page and hand them to a reader as the answer to a question. If the page never states the answer plainly, the engine has to guess, and a guess is not a citation.</p>
  <h2>How do you structure a page for an answer engine?</h2>
  <p>Put the conclusion first, in a sentence that would still make sense if it were quoted on its own. Follow it with the supporting detail, the caveats, and the links that let a reader check the reasoning for themselves.</p>`;

// --- The cases --------------------------------------------------------------

/**
 * @typedef {object} Case
 * @property {string} id
 * @property {string} html
 * @property {string|null} robots
 * @property {string|null} sitemap
 * @property {string|null} llms
 * @property {string[]} expect
 */

/** @type {Case[]} */
const cases = [];

/** Add a case with the clean resources unless the case overrides them. */
function add(c) {
  cases.push({
    robots: CLEAN_ROBOTS,
    sitemap: CLEAN_SITEMAP,
    llms: CLEAN_LLMS,
    ...c,
  });
}

// ---- SEO family -----------------------------------------------------------

add({
  id: 'seo/title-missing',
  html: page({ title: null, body: RICH_BODY }),
  expect: ['seo/title-missing'],
});

add({
  id: 'seo/title-length-short',
  html: page({ title: 'Hi', body: RICH_BODY }),
  expect: ['seo/title-length'],
});

add({
  id: 'seo/title-length-long',
  html: page({
    title:
      'This title is deliberately far too long for the sixty character recommendation that the engine enforces on every single page',
    body: RICH_BODY,
  }),
  expect: ['seo/title-length'],
});

add({
  id: 'seo/description-missing',
  html: page({ description: null, body: RICH_BODY }),
  expect: ['seo/description-missing'],
});

add({
  id: 'seo/description-length-short',
  html: page({ description: 'Too short.', body: RICH_BODY }),
  expect: ['seo/description-length'],
});

add({
  id: 'seo/description-length-long',
  html: page({
    description:
      'This description is deliberately far longer than the one hundred and sixty character recommendation that the engine enforces on every single page that ships today, padding it out with more and more words until the limit is comfortably exceeded.',
    body: RICH_BODY,
  }),
  expect: ['seo/description-length'],
});

add({
  id: 'seo/h1-missing',
  html: page({
    body: `<p>TL;DR: AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them accurately and often.</p>
  <p>Answer engines pull short, factual passages out of a page and hand them to a reader as the answer to a question. If the page never states the answer plainly, the engine has to guess, and a guess is not a citation.</p>
  <h2>How do you structure a page for an answer engine?</h2>
  <p>Put the conclusion first, in a sentence that would still make sense if it were quoted on its own. Follow it with the supporting detail, the caveats, and the links that let a reader check the reasoning for themselves.</p>`,
  }),
  expect: ['seo/h1-missing'],
});

add({
  id: 'seo/h1-multiple',
  html: page({
    body: `<h1>What is AEO (Answer Engine Optimization)?</h1>
  <h1>Second heading</h1>
  <p>TL;DR: AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them accurately and often.</p>
  <p>Answer engines pull short, factual passages out of a page and hand them to a reader as the answer to a question. If the page never states the answer plainly, the engine has to guess.</p>
  <h2>How do you structure a page for an answer engine?</h2>
  <p>Put the conclusion first, in a sentence that would still make sense if it were quoted on its own, then follow it with the supporting detail.</p>`,
  }),
  expect: ['seo/h1-multiple'],
});

add({
  id: 'seo/heading-order',
  html: page({
    body: `<h1>What is AEO (Answer Engine Optimization)?</h1>
  <h3>Skipped a level</h3>
  <p>TL;DR: AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them accurately and often.</p>
  <p>Answer engines pull short, factual passages out of a page and hand them to a reader as the answer to a question. If the page never states the answer plainly, the engine has to guess.</p>
  <h2>How do you structure a page for an answer engine?</h2>
  <p>Put the conclusion first, in a sentence that would still make sense if it were quoted on its own, then follow it with the supporting detail.</p>`,
  }),
  expect: ['seo/heading-order'],
});

add({
  id: 'seo/canonical-missing',
  html: page({ canonical: null, body: RICH_BODY }),
  expect: ['seo/canonical-missing'],
});

add({
  id: 'seo/canonical-invalid-empty',
  html: page({ canonical: '', body: RICH_BODY }),
  expect: ['seo/canonical-invalid'],
});

add({
  id: 'seo/canonical-invalid-relative',
  html: page({ canonical: '/page', body: RICH_BODY }),
  expect: ['seo/canonical-invalid'],
});

add({
  id: 'seo/robots-missing',
  html: page({ body: RICH_BODY }),
  robots: null,
  expect: ['seo/robots-missing', 'aeo/ai-crawlers-robots-missing'],
});

add({
  id: 'seo/sitemap-missing',
  html: page({ body: RICH_BODY }),
  sitemap: null,
  expect: ['seo/sitemap-missing'],
});

add({
  id: 'seo/img-alt-missing',
  html: page({
    body: `<h1>What is AEO (Answer Engine Optimization)?</h1>
  <img src="chart.png">
  <p>TL;DR: AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them accurately and often.</p>`,
  }),
  expect: ['seo/img-alt-missing'],
});

add({
  id: 'seo/opengraph-missing',
  html: page({ opengraph: false, body: RICH_BODY }),
  expect: ['seo/opengraph-missing'],
});

// ---- AEO / GEO family -----------------------------------------------------

add({
  id: 'aeo/ai-crawler-blocked',
  html: page({ body: RICH_BODY }),
  robots: 'User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /\n\nUser-agent: Google-Extended\nAllow: /\n',
  expect: ['aeo/ai-crawler-blocked'],
});

add({
  id: 'aeo/ai-crawler-blocked-narrow',
  html: page({ body: RICH_BODY }),
  robots: 'User-agent: PerplexityBot\nDisallow: /private\n\nUser-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: Google-Extended\nAllow: /\n',
  expect: ['aeo/ai-crawler-blocked'],
});

add({
  id: 'aeo/ai-crawler-not-allowed',
  html: page({ body: RICH_BODY }),
  robots: 'User-agent: *\nAllow: /\n',
  // Fires once per crawler that has no explicit group (all five).
  expect: ['aeo/ai-crawler-not-allowed'],
});

add({
  id: 'aeo/ai-crawlers-robots-missing',
  html: page({ body: RICH_BODY }),
  robots: null,
  expect: ['aeo/ai-crawlers-robots-missing', 'seo/robots-missing'],
});

add({
  id: 'aeo/llms-txt-missing',
  html: page({ body: RICH_BODY }),
  llms: null,
  expect: ['aeo/llms-txt-missing'],
});

add({
  id: 'aeo/llms-txt-empty',
  html: page({ body: RICH_BODY }),
  llms: '   \n  \n',
  expect: ['aeo/llms-txt-empty'],
});

add({
  id: 'aeo/llms-txt-title-missing',
  html: page({ body: RICH_BODY }),
  llms: '> A summary line.\n\n- [Start](https://example.com/s): desc.\n',
  expect: ['aeo/llms-txt-title-missing'],
});

add({
  id: 'aeo/llms-txt-summary-missing',
  html: page({ body: RICH_BODY }),
  llms: '# AEOLint\n\n## Docs\n- [Start](https://example.com/s): desc.\n',
  expect: ['aeo/llms-txt-summary-missing'],
});

add({
  id: 'aeo/llms-txt-links-missing',
  html: page({ body: RICH_BODY }),
  llms: '# AEOLint\n\n> A summary line.\n',
  expect: ['aeo/llms-txt-links-missing'],
});

add({
  id: 'aeo/llms-txt-link-format',
  html: page({ body: RICH_BODY }),
  llms:
    '# AEOLint\n\n> A summary line.\n\n## Docs\n- [Start](https://example.com/s)\n- [Rules](https://example.com/r): the rules.\n',
  expect: ['aeo/llms-txt-link-format'],
});

add({
  id: 'aeo/jsonld-missing',
  html: page({ body: RICH_BODY, jsonld: false }),
  expect: ['aeo/jsonld-missing'],
});

add({
  id: 'aeo/jsonld-invalid',
  html: page({
    body: RICH_BODY,
    jsonld: false,
    headExtra:
      '<script type="application/ld+json">{"@context": "https://schema.org",}</script>',
  }),
  expect: ['aeo/jsonld-invalid'],
});

add({
  id: 'aeo/jsonld-type-suboptimal',
  html: page({
    body: RICH_BODY,
    jsonld: false,
    headExtra:
      '<script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList"}</script>',
  }),
  expect: ['aeo/jsonld-type-suboptimal'],
});

add({
  id: 'aeo/content-thin',
  html: page({
    // A client-rendered shell: almost no server-rendered text. The heading
    // and the paragraph are there so the other content rules stay quiet —
    // the paragraph starts with a question word and is long enough to count
    // as a TL;DR, while the whole body still comes in under 100 characters.
    body: `<h1>What is AEO?</h1>
  <p>What AEO means: answer engines read pages, then quote them to readers.</p>`,
  }),
  expect: ['aeo/content-thin'],
});

add({
  id: 'aeo/question-headings-missing',
  html: page({
    body: `<h1>Welcome to our product</h1>
  <p>TL;DR: This is a fairly long first paragraph that explains what the product does in detail for readers who want the whole story.</p>`,
  }),
  expect: ['aeo/question-headings-missing'],
});

add({
  id: 'aeo/tldr-missing',
  html: page({
    // The first paragraph is too short to serve as a TL;DR, but the page as
    // a whole has plenty of text and a question-shaped heading.
    body: `<h1>What is AEO (Answer Engine Optimization)?</h1>
  <p>Short.</p>
  <p>Answer engines pull short, factual passages out of a page and hand them to a reader as the answer to a question. If the page never states the answer plainly, the engine has to guess, and a guess is not a citation.</p>
  <h2>How do you structure a page for an answer engine?</h2>
  <p>Put the conclusion first, in a sentence that would still make sense if it were quoted on its own, then follow it with the supporting detail.</p>`,
  }),
  expect: ['aeo/tldr-missing'],
});

// ---- Negative cases -------------------------------------------------------

add({
  id: 'clean/page',
  html: page({ body: RICH_BODY }),
  expect: [],
});

add({
  id: 'clean/alt-empty-is-fine',
  html: page({
    body: `<h1>What is AEO (Answer Engine Optimization)?</h1>
  <img src="chart.png" alt="">
  <p>TL;DR: AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them accurately and often.</p>`,
  }),
  expect: [],
});

add({
  id: 'clean/consecutive-heading-levels',
  html: page({
    body: `<h1>What is AEO (Answer Engine Optimization)?</h1>
  <h2>How does it work?</h2>
  <h3>What about GEO?</h3>
  <p>TL;DR: AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them accurately and often.</p>`,
  }),
  expect: [],
});

add({
  id: 'clean/absolute-canonical',
  html: page({ canonical: 'https://example.com/page', body: RICH_BODY }),
  expect: [],
});

add({
  id: 'clean/explicit-ai-crawlers',
  html: page({ body: RICH_BODY }),
  robots: CLEAN_ROBOTS,
  expect: [],
});

// --- Write -----------------------------------------------------------------

const corpus = {
  $comment:
    'Reconciliation corpus. The Rust engine (aeolint/crates/aeolint) reads this exact file and compares its rule id sets against the TypeScript SDK\'s. Format: each case carries a page HTML plus optional robots.txt / sitemap.xml / llms.txt bodies; `expect` is the SET of rule ids that must fire. Order does not matter.',
  cases,
};

const out = join(root, 'fixtures', 'corpus.json');
writeFileSync(out, `${JSON.stringify(corpus, null, 2)}\n`, 'utf8');
console.log(`gen-corpus: wrote ${cases.length} cases to fixtures/corpus.json`);

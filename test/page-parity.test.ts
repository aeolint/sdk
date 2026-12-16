/**
 * The `page` block's reconciliation test.
 *
 * The rule ids are reconciled by `corpus.test.ts`; this test reconciles the
 * **page basics** — the title, the canonical, the site name, the word
 * count. Those are just as much a contract as the rule ids: a report that
 * says the page is called "Example.com" on one engine and "www.example.com"
 * on the other is two products, not one.
 *
 * TypeScript cannot call Rust, and the Rust test cannot call TypeScript.
 * So the expected value is pinned as a **literal** in both engines: the
 * TypeScript engine's output for one corpus case is copied into the Rust
 * test (`crates/aeolint/tests/page_parity.rs`), and each side asserts it
 * matches. When one side drifts, this test goes red.
 *
 * The case is `clean/page` from `fixtures/corpus.json` — the one corpus
 * case that is a healthy page, so the block is full rather than full of
 * missing fields.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { audit } from '../src/index.js';
import { siteFromCase, type Corpus } from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const corpusPath = join(here, '..', 'fixtures', 'corpus.json');

/**
 * The URL both engines audit the case at.
 *
 * The corpus does not carry a URL of its own, so the test pins one. It has
 * to be the same on both sides — the URL is part of the `page` block.
 */
const URL = 'https://example.com/';

/**
 * The `page` block the TypeScript engine produces for `clean/page`.
 *
 * The same literal is pinned in the Rust engine's test
 * (`crates/aeolint/tests/page_parity.rs`). Field presence and values must
 * match exactly.
 */
const EXPECTED = {
  url: 'https://example.com/',
  status: 200,
  title: 'What is AEO (Answer Engine Optimization)?',
  description:
    'AEOLint audits your site for SEO, AEO and GEO in a single pass, with actionable fixes for every rule that fires.',
  canonical: 'https://example.com/page',
  h1: ['What is AEO (Answer Engine Optimization)?'],
  siteName: 'example.com',
  indexable: true,
  ogTitle: 'OG title',
  ogDescription: 'OG description',
  ogImage: 'https://example.com/og.png',
  twitterCard: 'summary_large_image',
  hreflang: [],
  words: 117,
};

const corpus: Corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));

describe('the page block', () => {
  it('matches the pinned literal — and so does the Rust engine', () => {
    const c = corpus.cases.find((x) => x.id === 'clean/page');
    expect(c).toBeDefined();

    const site = siteFromCase(c!);
    // The corpus does not carry a URL; the test pins the one both sides use.
    site.page.url = URL;

    const report = audit(site);
    expect(report.page).toEqual(EXPECTED);
  });
});

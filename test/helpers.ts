/**
 * Test helpers: turn a fixture case into a `SiteInput`.
 */

import type { Fetched, SiteInput } from 'aeolint-contract';

/** One case from `fixtures/corpus.json`. */
export interface CorpusCase {
  id: string;
  html: string;
  robots: string | null;
  sitemap: string | null;
  llms: string | null;
  expect: string[];
}

/** The shape of `fixtures/corpus.json`. */
export interface Corpus {
  cases: CorpusCase[];
}

/** A `Fetched` resource carrying a body. */
export function fetched(body: string | null): Fetched {
  return {
    url: 'https://example.com/',
    status: body === null ? 404 : 200,
    headers: {},
    body,
  };
}

/** Build a `SiteInput` from a corpus case. */
export function siteFromCase(c: CorpusCase): SiteInput {
  return {
    target: 'https://example.com/',
    page: fetched(c.html),
    resources: {
      robots: fetched(c.robots),
      sitemap: fetched(c.sitemap),
      llms: fetched(c.llms),
    },
  };
}

/** The sorted, de-duplicated rule ids a report fired. */
export function firedIds(findings: Array<{ rule: string }>): string[] {
  return [...new Set(findings.map((f) => f.rule))].sort();
}

/** The sorted, de-duplicated rule ids a set of expectations contains. */
export function expectedIds(ids: string[]): string[] {
  return [...new Set(ids)].sort();
}

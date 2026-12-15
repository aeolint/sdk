/**
 * Test helpers: turn a fixture case into a `SiteInput`.
 */

import type { Fetched, Severity, SiteInput } from '../src/types.js';

/** One case from `fixtures/corpus.json`. */
export interface CorpusCase {
  id: string;
  html: string;
  robots: string | null;
  sitemap: string | null;
  llms: string | null;
  /** The HTTP status of the page response. Defaults to 200. */
  status?: number;
  /** The response headers, lowercase keys. Defaults to `{}`. */
  headers?: Record<string, string>;
  expect: string[];
  /**
   * The expected severity per rule id. When a case carries this, both
   * engines compare the severity too; when it does not, only the id set is
   * compared.
   */
  severities?: Record<string, Severity>;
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
    page: {
      url: 'https://example.com/',
      status: c.status ?? 200,
      headers: c.headers ?? {},
      body: c.html,
    },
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

/**
 * The severity each rule id fired at, as a map.
 *
 * When a rule fires more than once at different severities — as
 * `aeo/ai-crawler-blocked` does, depending on the crawler's class — the
 * map holds the **first** severity, which is the one the corpus pins down.
 */
export function firedSeverities(
  findings: Array<{ rule: string; severity: Severity }>,
): Record<string, Severity> {
  const out: Record<string, Severity> = {};
  for (const f of findings) {
    if (!(f.rule in out)) out[f.rule] = f.severity;
  }
  return out;
}

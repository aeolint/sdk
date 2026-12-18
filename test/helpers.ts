/**
 * Test helpers: turn a fixture case into a `SiteInput`.
 */

import type { Fetched, Severity, SiteInput, SiteMap } from '../src/types.js';

/** One case from `fixtures/corpus.json`. */
export interface CorpusCase {
  id: string;
  html: string;
  robots: string | null;
  sitemap: string | null;
  llms: string | null;
  /**
   * The body of llms-full.txt. When absent, the site has no llms-full.txt.
   */
  llmsFull?: string | null;
  /**
   * The question the user asked. When present, the coverage rule fires
   * against the page.
   */
  query?: string;
  /**
   * The outcome of a link check, keyed by URL. When present, the link rule
   * judges the llms.txt links against it.
   */
  linkStatus?: Record<string, number>;
  /**
   * Whether the caller asked for a missing llms-full.txt to be reported.
   */
  checkLlmsFull?: boolean;
  /** The HTTP status of the page response. Defaults to 200. */
  status?: number;
  /** The response headers, lowercase keys. Defaults to `{}`. */
  headers?: Record<string, string>;
  /**
   * The crawled site, when the case exercises the site-level rules.
   * The same shape the crawl writes to `site.json`.
   */
  site?: SiteMap;
  expect: string[];
  /**
   * The expected severity per rule id. When a case carries this, both
   * engines compare the severity too; when it does not, only the id set is
   * compared.
   */
  severities?: Record<string, Severity>;
  /**
   * The expected report, when the case carries one.
   *
   * 规则 id 对上、级别对上、消息对上 —— **报告的形状还没对账过**。
   * 这一项把两套引擎的 `--json` 输出逐字比一遍：字段名、字段顺序、值。
   * 版本号不在里面 —— 两边各自报自己的版本，不该被这件事绑住。
   */
  expectReport?: Record<string, unknown>;
  /**
   * The expected message per rule id, when the case carries one.
   *
   * 规则 id 对上、级别对上，消息还是可能不同 ——
   * 而消息是用户看到的那句话。两套引擎说的不是同一句话，
   * 报告就自相矛盾了。所以消息也要逐字比对。
   */
  messages?: Record<string, string>;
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
      llmsFull: fetched(c.llmsFull ?? null),
    },
  };
}

/**
 * The audit options a corpus case asks for.
 *
 * The three optional inputs — the question, the link check outcome and the
 * llms-full.txt opt-in — are exactly the ones the Rust parity test reads
 * off the same file, so the two engines judge the same case the same way.
 */
export function optionsFromCase(c: CorpusCase): {
  query?: string;
  linkStatus?: Record<string, number>;
  checkLlmsFull?: boolean;
  siteMap?: SiteMap;
} {
  return {
    query: c.query,
    linkStatus: c.linkStatus,
    checkLlmsFull: c.checkLlmsFull,
    siteMap: c.site,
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

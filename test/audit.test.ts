/**
 * The `audit` entry point: scoring, presets and the rule registry.
 */

import { describe, expect, it } from 'vitest';

import { audit, RULE_COUNT, RULE_IDS, RULES, presetIncludesFamily, rulesForPreset } from '../src/index.js';
import { score } from '../src/score.js';
import { fetched, type Corpus } from './helpers.js';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const corpus: Corpus = JSON.parse(
  readFileSync(join(here, '..', 'fixtures', 'corpus.json'), 'utf8'),
);

const CLEAN_CASE = corpus.cases.find((c) => c.id === 'clean/page')!;

/** A site that trips nothing. */
function cleanSite() {
  return {
    target: 'https://example.com/',
    page: fetched(CLEAN_CASE.html),
    resources: {
      robots: fetched(CLEAN_CASE.robots),
      sitemap: fetched(CLEAN_CASE.sitemap),
      llms: fetched(CLEAN_CASE.llms),
      // The clean page has an llms.txt, so it has an llms-full.txt too —
      // otherwise the llms-full rule fires and the page is not clean.
      llmsFull: fetched(CLEAN_CASE.llmsFull ?? null),
    },
  };
}

// ---------------------------------------------------------------------------
// The rule registry
// ---------------------------------------------------------------------------

describe('the rule registry', () => {
  it('implements exactly 48 rules', () => {
    expect(RULE_COUNT).toBe(48);
    expect(RULE_IDS.length).toBe(48);
  });

  it('has no duplicate rule ids', () => {
    expect(new Set(RULE_IDS).size).toBe(RULE_IDS.length);
  });

  it('uses ids of the form `<family>/<slug>`', () => {
    for (const id of RULE_IDS) {
      expect(id).toMatch(/^(seo|aeo)\/[a-z0-9-]+$/);
    }
  });

  it('splits 27 SEO rules and 21 AEO rules', () => {
    expect(RULES.filter((r) => r.family === 'seo')).toHaveLength(27);
    expect(RULES.filter((r) => r.family === 'aeo')).toHaveLength(21);
  });

  it('reports the severities the Rust source declares', () => {
    // The severities below were read out of the Rust source
    // (`crates/aeolint/src/rules/{seo,aeo}.rs`) — every `Finding::new`
    // call's third argument. If a severity is changed on one side, this
    // test and the Rust one have to change together.
    const expected: Record<string, string[]> = {
      'seo/title-missing': ['error'],
      'seo/title-length': ['info', 'warning'],
      'seo/description-missing': ['error'],
      'seo/description-length': ['info', 'warning'],
      'seo/h1-missing': ['error'],
      'seo/h1-multiple': ['warning'],
      'seo/heading-order': ['warning'],
      'seo/canonical-missing': ['error'],
      // An empty href is an error, a relative URL is a warning.
      'seo/canonical-invalid': ['error', 'warning'],
      'seo/robots-missing': ['warning'],
      'seo/sitemap-missing': ['warning'],
      'seo/img-alt-missing': ['error'],
      'seo/opengraph-missing': ['warning'],
      'seo/opengraph-image-svg': ['warning'],
      'seo/opengraph-url-mismatch': ['warning'],
      'seo/twitter-card-missing': ['warning'],
      'seo/link-text': ['warning'],
      'seo/crawlable-anchors': ['warning'],
      'seo/is-crawlable': ['info'],
      'seo/hreflang-invalid': ['warning'],
      'seo/charset-missing': ['warning'],
      'seo/viewport': ['warning'],
      'seo/img-dimensions-missing': ['warning'],
      'seo/robots-blocked': ['error'],
      'seo/http-status': ['error'],
      'seo/x-robots-tag': ['info'],
      'seo/link-canonical-conflict': ['error'],
      // A search-citation crawler that is blocked is an error; a training
      // crawler that is blocked is only a warning.
      'aeo/ai-crawler-blocked': ['error', 'warning'],
      'aeo/ai-crawler-not-allowed': ['info'],
      'aeo/ai-crawlers-robots-missing': ['warning'],
      'aeo/llms-txt-missing': ['info'],
      'aeo/llms-txt-empty': ['warning'],
      'aeo/llms-txt-title-missing': ['info'],
      'aeo/llms-txt-summary-missing': ['info'],
      'aeo/llms-txt-links-missing': ['info'],
      'aeo/llms-txt-link-format': ['warning'],
      'aeo/jsonld-missing': ['warning'],
      'aeo/jsonld-invalid': ['error'],
      'aeo/jsonld-type-suboptimal': ['info'],
      'aeo/content-thin': ['warning'],
      'aeo/question-headings-missing': ['info'],
      'aeo/tldr-missing': ['info'],
      'aeo/answer-first-missing': ['info'],
      'aeo/passage-self-contained': ['info'],
      'aeo/llms-txt-link-unreachable': ['warning'],
      'aeo/llms-full-txt-missing': ['info'],
      'aeo/llms-full-txt-empty': ['warning'],
      'aeo/query-coverage-missing': ['warning'],
    };
    for (const rule of RULES) {
      const sevs = [rule.severity, ...(rule.alsoSeverity ? [rule.alsoSeverity] : [])].sort();
      expect(sevs).toEqual(expected[rule.id]);
    }
  });
});

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

describe('presets', () => {
  it('recommended runs both families', () => {
    expect(presetIncludesFamily('recommended', 'seo')).toBe(true);
    expect(presetIncludesFamily('recommended', 'aeo')).toBe(true);
    expect(rulesForPreset('recommended')).toBe(48);
  });

  it('seo runs only the SEO family', () => {
    expect(presetIncludesFamily('seo', 'seo')).toBe(true);
    expect(presetIncludesFamily('seo', 'aeo')).toBe(false);
    expect(rulesForPreset('seo')).toBe(27);
  });

  it('aeo runs only the AEO family', () => {
    expect(presetIncludesFamily('aeo', 'seo')).toBe(false);
    expect(presetIncludesFamily('aeo', 'aeo')).toBe(true);
    expect(rulesForPreset('aeo')).toBe(21);
  });

  it('the seo preset never reports an aeo rule', () => {
    const report = audit(cleanSite(), { preset: 'seo' });
    expect(report.findings.every((f) => f.family === 'seo')).toBe(true);
  });

  it('the aeo preset never reports an seo rule', () => {
    const report = audit(cleanSite(), { preset: 'aeo' });
    expect(report.findings.every((f) => f.family === 'aeo')).toBe(true);
  });

  it('reports the number of rules it ran', () => {
    expect(audit(cleanSite(), { preset: 'seo' }).rulesChecked).toBe(27);
    expect(audit(cleanSite(), { preset: 'aeo' }).rulesChecked).toBe(21);
    expect(audit(cleanSite(), { preset: 'recommended' }).rulesChecked).toBe(48);
    expect(audit(cleanSite()).rulesTotal).toBe(48);
  });
});

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

describe('scoring', () => {
  it('gives a perfect score to an empty finding list', () => {
    const s = score([]);
    expect(s.value).toBe(100);
    expect(s.grade).toBe('A');
    expect(s.errors).toBe(0);
  });

  it('weighs errors at 8, warnings at 3 and infos at 1', () => {
    const one = (severity: 'error' | 'warning' | 'info') => [
      { rule: 'x/y', family: 'seo' as const, severity, message: '', fix: '' },
    ];
    expect(score(one('error')).value).toBe(92);
    expect(score(one('warning')).value).toBe(97);
    expect(score(one('info')).value).toBe(99);
  });

  it('caps the error penalty at 60, the warning penalty at 25 and the info penalty at 10', () => {
    const many = (severity: 'error' | 'warning' | 'info', n: number) =>
      Array.from({ length: n }, () => ({
        rule: 'x/y',
        family: 'seo' as const,
        severity,
        message: '',
        fix: '',
      }));
    expect(score(many('error', 20)).value).toBe(40);
    expect(score(many('warning', 20)).value).toBe(75);
    expect(score(many('info', 20)).value).toBe(90);
  });

  it('maps scores to grades', () => {
    // Errors cost 8 points each, so n errors land on 100 - 8n.
    const gradeFor = (errors: number) =>
      score(
        Array.from({ length: errors }, () => ({
          rule: 'x/y',
          family: 'seo' as const,
          severity: 'error' as const,
          message: '',
          fix: '',
        })),
      ).grade;
    // Rust's grade table: 90-100 A, 80-89 B, 70-79 C, 60-69 D, else F.
    expect(gradeFor(0)).toBe('A'); // 100
    expect(gradeFor(1)).toBe('A'); // 92
    expect(gradeFor(2)).toBe('B'); // 84
    expect(gradeFor(3)).toBe('C'); // 76
    expect(gradeFor(4)).toBe('D'); // 68
    expect(gradeFor(5)).toBe('D'); // 60
    expect(gradeFor(6)).toBe('F'); // 52
  });

  it('scores a clean page at 100', () => {
    const report = audit(cleanSite());
    expect(report.findings).toEqual([]);
    expect(report.score).toBe(100);
    expect(report.grade).toBe('A');
    expect(report.counts).toEqual({ error: 0, warning: 0, info: 0 });
  });
});

// ---------------------------------------------------------------------------
// The report shape
// ---------------------------------------------------------------------------

describe('the report', () => {
  it('sorts findings by severity', () => {
    const report = audit({
      target: 'https://example.com/',
      page: fetched('<html><head></head><body><p>x</p></body></html>'),
      resources: { robots: fetched(null), sitemap: fetched(null), llms: fetched(null) },
    });
    const severities = report.findings.map((f) => f.severity);
    const rank = { error: 0, warning: 1, info: 2 } as const;
    for (let i = 1; i < severities.length; i++) {
      expect(rank[severities[i]!]).toBeGreaterThanOrEqual(rank[severities[i - 1]!]);
    }
  });

  it('counts findings by severity', () => {
    const report = audit({
      target: 'https://example.com/',
      page: fetched('<html><head></head><body><p>x</p></body></html>'),
      resources: { robots: fetched(null), sitemap: fetched(null), llms: fetched(null) },
    });
    const counted = { error: 0, warning: 0, info: 0 };
    for (const f of report.findings) counted[f.severity] += 1;
    expect(report.counts).toEqual(counted);
  });

  it('is a pure function — the same input gives the same output', () => {
    const site = cleanSite();
    expect(audit(site)).toEqual(audit(site));
  });

  it('does not throw on an empty page', () => {
    const report = audit({
      target: 'https://example.com/',
      page: fetched(''),
    });
    expect(report.findings.length).toBeGreaterThan(0);
  });

  it('does not throw on a null body', () => {
    const report = audit({
      target: 'https://example.com/',
      page: fetched(null),
    });
    expect(report.score).toBeGreaterThanOrEqual(0);
  });

  it('does not throw on malformed HTML', () => {
    const report = audit({
      target: 'https://example.com/',
      page: fetched('<html><head><title>Unclosed<div><p>text</body>'),
    });
    expect(report.score).toBeGreaterThanOrEqual(0);
  });
});

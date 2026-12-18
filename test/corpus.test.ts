/**
 * The reconciliation test.
 *
 * Reads `fixtures/corpus.json` — the same file the Rust engine's
 * reconciliation test reads — and asserts that the rule ids the engine
 * fires are exactly the ones the case expects.
 *
 * A case may also carry a `severities` map. When it does, the severity the
 * engine reports for that rule is compared too — so a rule that changes
 * level on one side only cannot slip through.
 *
 * If this test and the Rust one disagree, the two SDKs have drifted.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { audit, RULE_IDS, SITE_RULE_IDS, SITE_RULES } from '../src/index.js';
import {
  expectedIds,
  firedIds,
  firedSeverities,
  optionsFromCase,
  siteFromCase,
  type Corpus,
} from './helpers.js';

const here = dirname(fileURLToPath(import.meta.url));
const corpusPath = join(here, '..', 'fixtures', 'corpus.json');

const corpus: Corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));

/** Every rule id the engine implements — page rules and site rules. */
const ALL_RULE_IDS: readonly string[] = [...RULE_IDS, ...SITE_RULES.map((r) => r.id)];

describe('fixtures/corpus.json', () => {
  it('is a well-formed corpus', () => {
    expect(Array.isArray(corpus.cases)).toBe(true);
    expect(corpus.cases.length).toBeGreaterThan(0);

    const ids = corpus.cases.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const c of corpus.cases) {
      expect(typeof c.id).toBe('string');
      expect(typeof c.html).toBe('string');
      expect(c.robots === null || typeof c.robots === 'string').toBe(true);
      expect(c.sitemap === null || typeof c.sitemap === 'string').toBe(true);
      expect(c.llms === null || typeof c.llms === 'string').toBe(true);
      expect(c.llmsFull === undefined || c.llmsFull === null || typeof c.llmsFull === 'string').toBe(true);
      expect(c.query === undefined || typeof c.query === 'string').toBe(true);
      expect(c.checkLlmsFull === undefined || typeof c.checkLlmsFull === 'boolean').toBe(true);
      if (c.linkStatus !== undefined) {
        for (const status of Object.values(c.linkStatus)) {
          expect(typeof status).toBe('number');
          expect(status).toBeGreaterThanOrEqual(0);
        }
      }
      expect(Array.isArray(c.expect)).toBe(true);
      for (const id of c.expect) {
        expect(ALL_RULE_IDS).toContain(id);
      }
      if (c.severities !== undefined) {
        for (const [id, severity] of Object.entries(c.severities)) {
          expect(ALL_RULE_IDS).toContain(id);
          expect(['error', 'warning', 'info']).toContain(severity);
        }
      }
    }
  });

  it('covers every rule the engine implements', () => {
    const covered = new Set(corpus.cases.flatMap((c) => c.expect));
    const missing = RULE_IDS.filter((id) => !covered.has(id));
    expect(missing).toEqual([]);
    const missingSite = SITE_RULES.map((r) => r.id).filter((id) => !covered.has(id));
    expect(missingSite).toEqual([]);
  });
});

describe('the engine agrees with the corpus', () => {
  for (const c of corpus.cases) {
    it(c.id, () => {
      const report = audit(siteFromCase(c), optionsFromCase(c));
      expect(firedIds(report.findings)).toEqual(expectedIds(c.expect));
    });
  }
});

describe('the engine agrees with the corpus on severities', () => {
  for (const c of corpus.cases) {
    if (c.severities === undefined) continue;
    it(c.id, () => {
      const report = audit(siteFromCase(c), optionsFromCase(c));
      const got = firedSeverities(report.findings);
      for (const [id, severity] of Object.entries(c.severities!)) {
        expect(got[id]).toBe(severity);
      }
    });
  }
});

describe('the engine agrees with the corpus on messages', () => {
  for (const c of corpus.cases) {
    if (c.messages === undefined) continue;
    it(c.id, () => {
      const report = audit(siteFromCase(c), optionsFromCase(c));
      for (const [id, message] of Object.entries(c.messages!)) {
        const found = report.findings.find((f) => f.rule === id);
        expect(found, `${id} 没有命中`).toBeDefined();
        expect(found!.message).toBe(message);
      }
    });
  }
});

describe('the engine agrees with the corpus on the report shape', () => {
  for (const c of corpus.cases) {
    if (c.expectReport === undefined) continue;
    it(c.id, () => {
      const report = audit(siteFromCase(c), optionsFromCase(c));
      const { version, ...rest } = report;
      expect(rest).toEqual(c.expectReport!);
    });
  }
});

describe('the engine agrees with the corpus (seo preset)', () => {
  for (const c of corpus.cases) {
    it(`${c.id} [seo]`, () => {
      const report = audit(siteFromCase(c), { ...optionsFromCase(c), preset: 'seo' });
      const expected = expectedIds(c.expect).filter((id) => id.startsWith('seo/'));
      expect(firedIds(report.findings)).toEqual(expected);
    });
  }
});

describe('the engine agrees with the corpus (aeo preset)', () => {
  for (const c of corpus.cases) {
    it(`${c.id} [aeo]`, () => {
      const report = audit(siteFromCase(c), { ...optionsFromCase(c), preset: 'aeo' });
      const expected = expectedIds(c.expect).filter((id) => id.startsWith('aeo/'));
      expect(firedIds(report.findings)).toEqual(expected);
    });
  }
});

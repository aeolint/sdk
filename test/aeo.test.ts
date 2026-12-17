/**
 * AEO / GEO rules — one hit and one miss per rule.
 *
 * The expectations are ported from the Rust integration test
 * (`aeolint/crates/aeolint/tests/rules.rs`) so that both engines are held
 * to the same standard.
 */

import { describe, expect, it } from 'vitest';

import { Doc } from '../src/rules/common.js';
import * as aeo from '../src/rules/aeo.js';
import type { Resources } from '../src/rules/aeo.js';
import type { Finding } from '../src/finding.js';

function hasRule(findings: Finding[], ruleId: string): boolean {
  return findings.some((f) => f.rule === ruleId);
}

function findRule(findings: Finding[], ruleId: string): Finding | undefined {
  return findings.find((f) => f.rule === ruleId);
}

function doc(html: string): Doc {
  return new Doc(html);
}

function resourcesWithRobots(robots: string): Resources {
  return { robotsTxt: robots };
}

// ---------------------------------------------------------------------------
// AEO-01: AI crawler access
// ---------------------------------------------------------------------------

describe('aeo/ai-crawler-blocked', () => {
  it('flags a search-citation crawler blocked with Disallow: / as an error', () => {
    const findings = aeo.aiCrawlerRule(
      resourcesWithRobots('User-agent: OAI-SearchBot\nDisallow: /\n'),
    );
    const f = findRule(findings, 'aeo/ai-crawler-blocked');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
    expect(f!.message).toContain('OAI-SearchBot');
    expect(f!.message).toContain('search-citation');
  });

  it('flags a training crawler blocked with Disallow: / as a warning', () => {
    const findings = aeo.aiCrawlerRule(
      resourcesWithRobots('User-agent: GPTBot\nDisallow: /\n'),
    );
    const f = findRule(findings, 'aeo/ai-crawler-blocked');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('warning');
    expect(f!.message).toContain('GPTBot');
  });

  it('flags a crawler blocked with a narrow path', () => {
    const findings = aeo.aiCrawlerRule(
      resourcesWithRobots('User-agent: PerplexityBot\nDisallow: /private\n'),
    );
    const f = findRule(findings, 'aeo/ai-crawler-blocked');
    expect(f).toBeDefined();
    expect(f!.message).toContain('PerplexityBot');
  });

  it('does not flag explicitly allowed crawlers', () => {
    const findings = aeo.aiCrawlerRule(
      resourcesWithRobots(
        'User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: Claude-SearchBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /\n\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: Google-Extended\nAllow: /\n\nUser-agent: CCBot\nAllow: /\n\nUser-agent: Bytespider\nAllow: /\n',
      ),
    );
    expect(hasRule(findings, 'aeo/ai-crawler-blocked')).toBe(false);
    expect(hasRule(findings, 'aeo/ai-crawler-not-allowed')).toBe(false);
  });

  it('does not flag a crawler with an explicit Allow: / after a narrow Disallow', () => {
    const findings = aeo.aiCrawlerRule(
      resourcesWithRobots('User-agent: GPTBot\nDisallow: /x\nAllow: /\n'),
    );
    expect(hasRule(findings, 'aeo/ai-crawler-blocked')).toBe(false);
  });

  it('never reports a user-triggered crawler — robots.txt does not govern it', () => {
    for (const bot of ['ChatGPT-User', 'Claude-User', 'Perplexity-User']) {
      const findings = aeo.aiCrawlerRule(
        resourcesWithRobots(`User-agent: ${bot}\nDisallow: /\n`),
      );
      // The user-triggered bot itself is never reported: it does not read
      // robots.txt, so a rule about it would be advice you cannot act on in
      // that file.
      expect(findings.some((f) => f.message.includes(bot))).toBe(false);
      expect(findings.some((f) => f.message.includes(bot))).toBe(false);
    }
  });
});

describe('aeo/ai-crawler-not-allowed', () => {
  it('reports a crawler with no explicit group', () => {
    const findings = aeo.aiCrawlerRule(resourcesWithRobots('User-agent: *\nAllow: /\n'));
    const f = findRule(findings, 'aeo/ai-crawler-not-allowed');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('info');
  });

  it('reports once per robots.txt-governed crawler that has no explicit group', () => {
    const findings = aeo.aiCrawlerRule(resourcesWithRobots('User-agent: *\nAllow: /\n'));
    const count = findings.filter((f) => f.rule === 'aeo/ai-crawler-not-allowed').length;
    // The eight robots.txt-governed crawlers — the three user-triggered ones
    // are not governed by robots.txt and never appear.
    expect(count).toBe(8);
  });

  it('does not report a crawler with an explicit group', () => {
    const findings = aeo.aiCrawlerRule(
      resourcesWithRobots('User-agent: ClaudeBot\nAllow: /\n'),
    );
    const bots = findings
      .filter((f) => f.rule === 'aeo/ai-crawler-not-allowed')
      .map((f) => f.message);
    expect(bots.some((m) => m.includes('ClaudeBot'))).toBe(false);
    expect(bots.length).toBe(7);
  });

  it('says which class the crawler belongs to', () => {
    const findings = aeo.aiCrawlerRule(resourcesWithRobots('User-agent: *\nAllow: /\n'));
    const messages = findings
      .filter((f) => f.rule === 'aeo/ai-crawler-not-allowed')
      .map((f) => f.message);
    expect(messages.some((m) => m.includes('search-citation crawler'))).toBe(true);
    expect(messages.some((m) => m.includes('training crawler'))).toBe(true);
  });
});

describe('aeo/ai-crawlers-robots-missing', () => {
  it('flags a missing robots.txt', () => {
    const findings = aeo.aiCrawlerRule({});
    const f = findRule(findings, 'aeo/ai-crawlers-robots-missing');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('warning');
  });

  it('does not flag a present robots.txt', () => {
    const findings = aeo.aiCrawlerRule(
      resourcesWithRobots('User-agent: *\nAllow: /\n'),
    );
    expect(hasRule(findings, 'aeo/ai-crawlers-robots-missing')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// AEO-02: llms.txt
// ---------------------------------------------------------------------------

describe('aeo/llms-txt-missing', () => {
  it('flags a missing llms.txt as informational', () => {
    const findings = aeo.llmsTxtRule({});
    const f = findRule(findings, 'aeo/llms-txt-missing');
    expect(f).toBeDefined();
    // A missing llms.txt is a fact about the site, not a defect: the
    // 29-site audit found no correlation with AI citation rate.
    expect(f!.severity).toBe('info');
  });

  it('does not flag a well-formed llms.txt', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt:
        '# AEOLint\n\n> The all-in-one linter for SEO, AEO, and GEO.\n\n## Docs\n- [Start](https://example.com/docs/start): how to install AEOLint.\n- [Rules](https://example.com/docs/rules): the full rule list.\n',
    });
    expect(findings).toEqual([]);
  });
});

describe('aeo/llms-txt-empty', () => {
  it('flags an empty llms.txt', () => {
    const findings = aeo.llmsTxtRule({ llmsTxt: '   \n  ' });
    const f = findRule(findings, 'aeo/llms-txt-empty');
    expect(f).toBeDefined();
    // The file is there but useless — that is a real problem.
    expect(f!.severity).toBe('warning');
  });

  it('does not flag a non-empty llms.txt', () => {
    const findings = aeo.llmsTxtRule({ llmsTxt: '# AEOLint\n' });
    expect(hasRule(findings, 'aeo/llms-txt-empty')).toBe(false);
  });
});

describe('aeo/llms-txt-title-missing', () => {
  it('flags an llms.txt without an H1', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt: '> A summary.\n\n- [Start](https://example.com/s): desc.\n',
    });
    expect(hasRule(findings, 'aeo/llms-txt-title-missing')).toBe(true);
  });

  it('flags an llms.txt whose H1 is too short', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt: '# A\n\n> A summary.\n\n- [Start](https://example.com/s): desc.\n',
    });
    expect(hasRule(findings, 'aeo/llms-txt-title-missing')).toBe(true);
  });

  it('does not flag an llms.txt with a proper H1', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt: '# AEOLint\n\n> A summary.\n\n- [Start](https://example.com/s): desc.\n',
    });
    expect(hasRule(findings, 'aeo/llms-txt-title-missing')).toBe(false);
  });
});

describe('aeo/llms-txt-summary-missing', () => {
  it('flags an llms.txt without a blockquote', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt: '# AEOLint\n\n- [Start](https://example.com/s): desc.\n',
    });
    expect(hasRule(findings, 'aeo/llms-txt-summary-missing')).toBe(true);
  });

  it('does not flag an llms.txt with a blockquote', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt: '# AEOLint\n\n> A summary.\n\n- [Start](https://example.com/s): desc.\n',
    });
    expect(hasRule(findings, 'aeo/llms-txt-summary-missing')).toBe(false);
  });
});

describe('aeo/llms-txt-links-missing', () => {
  it('flags an llms.txt without links', () => {
    const findings = aeo.llmsTxtRule({ llmsTxt: '# AEOLint\n\n> A summary.\n' });
    expect(hasRule(findings, 'aeo/llms-txt-links-missing')).toBe(true);
  });

  it('does not flag an llms.txt with links', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt: '# AEOLint\n\n> A summary.\n\n- [Start](https://example.com/s): desc.\n',
    });
    expect(hasRule(findings, 'aeo/llms-txt-links-missing')).toBe(false);
  });
});

describe('aeo/llms-txt-link-format', () => {
  it('flags links without a description suffix', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt:
        '# AEOLint\n\n> A summary.\n\n## Docs\n- [Start](https://example.com/s)\n- [Rules](https://example.com/r): the rules.\n',
    });
    const f = findRule(findings, 'aeo/llms-txt-link-format');
    expect(f).toBeDefined();
    // A link that exists but is malformed is a real problem.
    expect(f!.severity).toBe('warning');
    expect(f!.message).toContain('1');
  });

  it('does not flag links with a description suffix', () => {
    const findings = aeo.llmsTxtRule({
      llmsTxt:
        '# AEOLint\n\n> A summary.\n\n## Docs\n- [Start](https://example.com/s): how to start.\n',
    });
    expect(hasRule(findings, 'aeo/llms-txt-link-format')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// AEO-03: JSON-LD
// ---------------------------------------------------------------------------

describe('aeo/jsonld-missing', () => {
  it('flags a page without JSON-LD', () => {
    const findings = aeo.jsonLdRule(doc('<html><head><title>T</title></head><body></body></html>'));
    const f = findRule(findings, 'aeo/jsonld-missing');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('warning');
  });

  it('does not flag a page with a valid Article block', () => {
    const findings = aeo.jsonLdRule(
      doc(`<html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Article","headline":"What is AEO?"}
</script>
</head><body></body></html>`),
    );
    expect(findings).toEqual([]);
  });
});

describe('aeo/jsonld-invalid', () => {
  it('flags a JSON-LD block that is not valid JSON', () => {
    const findings = aeo.jsonLdRule(
      doc(
        '<html><head><script type="application/ld+json">{"@context": "https://schema.org",}</script></head><body></body></html>',
      ),
    );
    const f = findRule(findings, 'aeo/jsonld-invalid');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('error');
  });

  it('does not flag a valid JSON-LD block', () => {
    const findings = aeo.jsonLdRule(
      doc(
        '<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script></head><body></body></html>',
      ),
    );
    expect(hasRule(findings, 'aeo/jsonld-invalid')).toBe(false);
  });
});

describe('aeo/jsonld-type-suboptimal', () => {
  it('flags a JSON-LD block with a retired type', () => {
    // FAQ rich results stopped appearing in Google Search on May 7, 2026.
    // The markup is still valid and still parsed, so the rule only reports it
    // as info — it never tells anyone to delete it.
    const findings = aeo.jsonLdRule(
      doc(
        `<html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"FAQPage"}
</script>
</head><body></body></html>`,
      ),
    );
    const f = findRule(findings, 'aeo/jsonld-type-suboptimal');
    expect(f).toBeDefined();
    expect(f!.severity).toBe('info');
  });

  it('does not flag a schema type Google still documents', () => {
    for (const type of ['Article', 'Organization', 'BreadcrumbList', 'Product']) {
      const findings = aeo.jsonLdRule(
        doc(
          `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"${type}"}</script></head><body></body></html>`,
        ),
      );
      expect(hasRule(findings, 'aeo/jsonld-type-suboptimal')).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// AEO-04: AI content friendliness
// ---------------------------------------------------------------------------

describe('aeo/content-thin', () => {
  it('flags a client-rendered shell', () => {
    const findings = aeo.aiFriendlyRule(
      doc('<html><body><h1>Hi</h1><div id="root"></div></body></html>'),
    );
    expect(hasRule(findings, 'aeo/content-thin')).toBe(true);
  });

  it('does not flag a page with enough text', () => {
    const findings = aeo.aiFriendlyRule(
      doc(
        `<html><body><h1>What is AEO?</h1><p>${'A sentence of prose. '.repeat(12)}</p></body></html>`,
      ),
    );
    expect(hasRule(findings, 'aeo/content-thin')).toBe(false);
  });
});

describe('aeo/question-headings-missing', () => {
  it('recognises a What-question heading', () => {
    const findings = aeo.aiFriendlyRule(
      doc(
        '<html><body><h1>What is AEO?</h1><p>TL;DR: AEO is Answer Engine Optimization for AI answers.</p></body></html>',
      ),
    );
    expect(hasRule(findings, 'aeo/question-headings-missing')).toBe(false);
  });

  it('flags a non-question heading', () => {
    const findings = aeo.aiFriendlyRule(
      doc(
        '<html><body><h1>Welcome to our product</h1><p>TL;DR: This is a fairly long first paragraph that explains what the product does in detail for readers.</p></body></html>',
      ),
    );
    expect(hasRule(findings, 'aeo/question-headings-missing')).toBe(true);
  });

  it('flags a page with no headings at all', () => {
    const findings = aeo.aiFriendlyRule(doc('<html><body><p>Just a paragraph.</p></body></html>'));
    const f = findRule(findings, 'aeo/question-headings-missing');
    expect(f).toBeDefined();
    expect(f!.message).toContain('no headings');
  });
});

describe('aeo/tldr-missing', () => {
  it('recognises a leading TL;DR', () => {
    const findings = aeo.aiFriendlyRule(
      doc(
        '<html><body><h1>What is AEO?</h1><p><strong>TL;DR:</strong> AEO means Answer Engine Optimization, a practice of structuring pages so AI engines can quote them.</p></body></html>',
      ),
    );
    expect(hasRule(findings, 'aeo/tldr-missing')).toBe(false);
  });

  it('flags a first paragraph that is too short', () => {
    const findings = aeo.aiFriendlyRule(
      doc('<html><body><h1>What is AEO?</h1><p>Short.</p></body></html>'),
    );
    const f = findRule(findings, 'aeo/tldr-missing');
    expect(f).toBeDefined();
    expect(f!.message).toContain('too short');
  });

  it('flags a first paragraph that does not lead with the answer', () => {
    const findings = aeo.aiFriendlyRule(
      doc(
        '<html><body><h1>What is AEO?</h1><p>It is a long and winding story that begins with some background context before getting to the point eventually.</p></body></html>',
      ),
    );
    const f = findRule(findings, 'aeo/tldr-missing');
    expect(f).toBeDefined();
    expect(f!.message).toContain('does not lead');
  });

  it('flags a page with no paragraph at all', () => {
    const findings = aeo.aiFriendlyRule(doc('<html><body><h1>What is AEO?</h1></body></html>'));
    const f = findRule(findings, 'aeo/tldr-missing');
    expect(f).toBeDefined();
    expect(f!.message).toContain('no paragraph');
  });
});

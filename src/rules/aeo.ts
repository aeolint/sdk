/**
 * Module B — AEO (Answer Engine Optimization) and GEO
 * (Generative Engine Optimization) rules.
 *
 * Ported from the Rust `rules/aeo.rs`. The rule ids, severities, messages
 * and locations are kept verbatim so the two SDKs can be reconciled.
 *
 * These are the increment on top of technical SEO: they check whether AI
 * crawlers can reach the page, whether the page is machine-readable, and
 * whether its prose is shaped the way answer engines quote it.
 */

import { finding, withExample, withLocation, type Finding, type Severity } from '../finding.js';
import { extractLlmsLinks } from '../page.js';
import { displayLen, looksLikeQuestion, normalizeWs, questionWord, Doc } from './common.js';

/** Rule id prefix for this family. */
export const FAMILY = 'aeo' as const;

/**
 * Which class of AI crawler a bot belongs to.
 *
 * The three classes are treated differently because they are different kinds
 * of visitor, and only one of them is under the site's control via
 * robots.txt.
 */
export type CrawlerClass = 'training' | 'search-citation' | 'user-triggered';

/** One AI crawler the engine knows about. */
export interface AiCrawler {
  /** The bot name as it appears in a `User-agent:` line. */
  name: string;
  /** A short label for the bot itself. */
  label: string;
  /** Which class it belongs to. */
  class: CrawlerClass;
}

/**
 * The AI crawlers we care about, with a short label and a class.
 *
 * **The list and the classes are identical in the Rust engine** — the two
 * SDKs reconcile against a shared corpus, and a crawler that only one side
 * knows about would silently change how many findings a page produces.
 */
export const AI_CRAWLERS: readonly AiCrawler[] = [
  // --- search citation: blocking these hides the site from AI answers ---
  {
    name: 'OAI-SearchBot',
    label: 'OpenAI search index (ChatGPT citations)',
    class: 'search-citation',
  },
  {
    name: 'Claude-SearchBot',
    label: 'Anthropic search index (Claude citations)',
    class: 'search-citation',
  },
  {
    name: 'PerplexityBot',
    label: 'Perplexity answer engine',
    class: 'search-citation',
  },
  // --- training: blocking these is a choice, not an error ---
  { name: 'GPTBot', label: 'OpenAI model training crawler', class: 'training' },
  { name: 'ClaudeBot', label: 'Anthropic model training crawler', class: 'training' },
  { name: 'Google-Extended', label: 'Google AI/Gemini grounding', class: 'training' },
  { name: 'CCBot', label: 'Common Crawl (open training corpus)', class: 'training' },
  { name: 'Bytespider', label: 'ByteDance model training crawler', class: 'training' },
  // --- user-triggered: not governed by robots.txt at all ---
  {
    name: 'ChatGPT-User',
    label: 'ChatGPT on behalf of a user (not governed by robots.txt)',
    class: 'user-triggered',
  },
  {
    name: 'Claude-User',
    label: 'Claude on behalf of a user (not governed by robots.txt)',
    class: 'user-triggered',
  },
  {
    name: 'Perplexity-User',
    label: 'Perplexity on behalf of a user (not governed by robots.txt)',
    class: 'user-triggered',
  },
];

/**
 * The crawlers whose access robots.txt actually governs.
 *
 * User-triggered crawlers are excluded on purpose: they fetch a page
 * because a human asked for it, and they do not read robots.txt. A
 * `User-agent: ChatGPT-User` line is a no-op — to stop those requests you
 * have to block them at the CDN / WAF.
 */
export const ROBOTS_GOVERNED_CRAWLERS: readonly AiCrawler[] = AI_CRAWLERS.filter(
  (c) => c.class !== 'user-triggered',
);

/** The site-level resources the rules may consult. */
export interface Resources {
  /** body of robots.txt if reachable */
  robotsTxt?: string;
  /** body of sitemap.xml if reachable */
  sitemapXml?: string;
  /** body of llms.txt if reachable */
  llmsTxt?: string;
  /** body of llms-full.txt if reachable */
  llmsFullTxt?: string;
}

/**
 * The extra inputs a caller may hand to the engine.
 *
 * Both are optional and both are **absent in the common case** — the rules
 * that read them stay quiet when their input is missing. That is what makes
 * the rules safe to ship: a plain `aeolint check` never asks the network a
 * question and never judges a page against a question nobody asked.
 */
export interface AuditOptions {
  /**
   * The question the user wants the page to cover.
   *
   * `undefined` means "no question was asked" — the coverage rule stays
   * quiet.
   */
  query?: string;
  /**
   * The outcome of a link check, keyed by URL.
   *
   * The value is the HTTP status the URL answered with; `0` means the link
   * could not be reached at all. `undefined` means no link check was run —
   * the link rule stays quiet. A URL that is absent from the map was **not
   * checked**, and is not reported either: reporting an unchecked link as
   * broken would be a lie about a fact the engine does not have.
   */
  linkStatus?: Record<string, number>;
}

/**
 * How many siblings after a heading we are willing to walk.
 *
 * The paragraph that answers a heading is normally the very next element.
 * The budget exists for the pathological case — a heading followed by a
 * hundred `<div>`s — so that the rule costs a bounded amount of work. It is
 * deliberately generous: eight steps covers a heading, a spacer, a wrapper
 * and a paragraph without letting the walk run away.
 */
export const ANSWER_FIRST_MAX_STEPS = 8;

/**
 * How many words an answer paragraph may have and still count as a
 * one-sentence answer.
 *
 * Sixty words is roughly two sentences of English. An answer paragraph
 * longer than that is a section, not an answer — the reader (or the answer
 * engine) has to do the work of finding the point inside it.
 */
export const ANSWER_FIRST_MAX_WORDS = 60;

/**
 * Run every AEO/GEO rule.
 *
 * @param doc the parsed page
 * @param resources the site-level resources
 * @param opts the question the user asked and the outcome of the link check
 */
export function run(doc: Doc, resources: Resources, opts?: AuditOptions): Finding[] {
  const findings: Finding[] = [];
  findings.push(...aiCrawlerRule(resources));
  findings.push(...llmsTxtRule(resources));
  findings.push(...llmsFullTxtRule(resources));
  findings.push(...jsonLdRule(doc));
  findings.push(...aiFriendlyRule(doc));
  findings.push(...answerFirstRule(doc));
  findings.push(...passageSelfContainedRule(doc));
  findings.push(...llmsTxtLinkRule(resources, opts));
  findings.push(...queryCoverageRule(doc, opts));
  return findings;
}

/**
 * AEO-01 — AI crawlers must not be blocked in robots.txt.
 *
 * The severity depends on the class of the crawler:
 * - **search citation** crawlers are blocked with an **error** — blocking
 *   them removes the site from AI answers, which is the most expensive
 *   thing a robots.txt can do.
 * - **training** crawlers are blocked with a **warning** — that is a
 *   legitimate choice, but one worth making knowingly.
 * - **user-triggered** crawlers are not reported here at all: they do not
 *   read robots.txt, so a rule about them would be advice you cannot act
 *   on in that file.
 */
/**
 * 标题里有多少个词就算"标题本身就是一句结论"。
 *
 * 品牌名（"AEOLint"）一个词,不算;一句话的标题算 —— 那种页面不需要再拿
 * 首段重复一遍结论（见 skills/site-design:"在标题就把话讲明白"）。
 */
export const CONCLUSION_IN_H1_WORDS = 8;

export function aiCrawlerRule(resources: Resources): Finding[] {
  const out: Finding[] = [];
  const robots = resources.robotsTxt;
  if (robots === undefined) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/ai-crawlers-robots-missing',
            FAMILY,
            'warning',
            'robots.txt is not available, so AI crawler access cannot be verified.',
            'Publish a robots.txt that explicitly allows AI crawlers.',
          ),
          'User-agent: OAI-SearchBot\nAllow: /\n\nUser-agent: Claude-SearchBot\nAllow: /\n\nUser-agent: PerplexityBot\nAllow: /\n\nUser-agent: GPTBot\nAllow: /\n\nUser-agent: ClaudeBot\nAllow: /\n\nUser-agent: Google-Extended\nAllow: /\n',
        ),
        '/robots.txt',
      ),
    );
    return out;
  }

  const lower = robots.toLowerCase();
  for (const crawler of ROBOTS_GOVERNED_CRAWLERS) {
    const bot = crawler.name;
    const lowered = bot.toLowerCase();
    const section = robotsDirectivesFor(lower, lowered);
    if (section === undefined) {
      out.push(
        withLocation(
          withExample(
            finding(
              'aeo/ai-crawler-not-allowed',
              FAMILY,
              'info',
              `robots.txt has no explicit group for ${bot} (${crawler.label}). It is a ${crawler.class} crawler${whyExplicitMatters(crawler.class)}.`,
              `Add an explicit \`User-agent: ${bot}\` + \`Allow: /\` group so ${bot} access is unambiguous.`,
            ),
            `User-agent: ${bot}\nAllow: /`,
          ),
          `/robots.txt (${bot})`,
        ),
      );
    } else if (sectionBlocks(section)) {
      const severity: Severity =
        crawler.class === 'search-citation' ? 'error' : 'warning';
      const message =
        crawler.class === 'search-citation'
          ? `robots.txt blocks ${bot} (${crawler.label}). This is a search-citation crawler: blocking it keeps the site out of AI answers.`
          : `robots.txt blocks ${bot} (${crawler.label}). This is a model-training crawler, so blocking it is a choice — make it knowingly.`;
      const suggestion =
        crawler.class === 'search-citation'
          ? `Allow ${bot} in robots.txt — it is the crawler that brings traffic from AI answers.`
          : `If you want to allow ${bot} for training, add \`User-agent: ${bot}\` + \`Allow: /\`; if not, no change is needed.`;
      out.push(
        withLocation(
          withExample(
            finding(
              'aeo/ai-crawler-blocked',
              FAMILY,
              severity,
              message,
              suggestion,
            ),
            `User-agent: ${bot}\nAllow: /`,
          ),
          `/robots.txt (${bot})`,
        ),
      );
    }
  }
  return out;
}

/**
 * Why is an explicit `User-agent` group worth writing down?
 *
 * The wording differs per class, because "worth writing explicitly" means
 * different things for a crawler you want to invite and one you want to
 * keep out.
 */
function whyExplicitMatters(crawlerClass: CrawlerClass): string {
  switch (crawlerClass) {
    case 'search-citation':
      return ' — it is how AI answers find you, so the policy should be stated, not left to the wildcard';
    case 'training':
      return ' — the wildcard group decides for you, so the training policy is never written down';
    case 'user-triggered':
      return ' — it does not read robots.txt, so only a CDN rule can stop it';
  }
}

/** A parsed robots.txt group: the agents it names plus its directives. */
interface RobotsGroup {
  agents: string[];
  directives: Array<[string, string]>;
}

/**
 * Parse robots.txt into groups.
 *
 * A group starts at a `User-agent` line; consecutive `User-agent` lines
 * belong to the same group (that is how a group names several agents), and
 * the group ends at the next rule line or the next agent block.
 */
function parseRobotsGroups(robotsLower: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let agents: string[] = [];
  let directives: Array<[string, string]> = [];
  // True while we are still collecting agent names for the current group.
  let expectingAgents = false;

  const flush = (): void => {
    if (agents.length > 0) {
      groups.push({ agents, directives });
      agents = [];
      directives = [];
    } else {
      directives = [];
    }
  };

  for (const rawLine of robotsLower.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!expectingAgents) {
        // A rule line closed the previous group.
        flush();
        expectingAgents = true;
      }
      agents.push(value);
    } else {
      expectingAgents = false;
      directives.push([key, value]);
    }
  }
  flush();
  return groups;
}

/**
 * Find the directives that apply to the given agent.
 *
 * Exported because the SEO family needs it too: `seo/robots-blocked`
 * reads the generic (`*`) group to see whether the page itself is
 * off limits.
 */
export function robotsDirectivesFor(
  robotsLower: string,
  agent: string,
): Array<[string, string]> | undefined {
  const group = parseRobotsGroups(robotsLower).find((g) =>
    g.agents.some((a) => a === agent),
  );
  return group?.directives;
}

/**
 * Does this robots group block crawling?
 *
 * `Disallow: /` (or an empty `Disallow:`) blocks everything. A narrower
 * `Disallow:` still blocks the paths it names, and an explicit `Allow: /`
 * re-opens the site.
 */
function sectionBlocks(directives: Array<[string, string]>): boolean {
  let blocked = false;
  for (const [key, value] of directives) {
    const val = value.trim().toLowerCase();
    if (key === 'disallow') {
      if (val === '' || val === '/') return true;
      blocked = true;
    } else if (key === 'allow') {
      if (val === '/') return false;
    }
  }
  return blocked;
}

/**
 * AEO-02 — llms.txt must exist and be well-formed.
 *
 * The *missing* checks are **info**, not warning: a 29-site audit found no
 * correlation between having an llms.txt and being cited by AI, and Google
 * states that AI Overviews / AI Mode do not need one. A missing llms.txt is
 * therefore a fact about the site, not a defect to fix.
 *
 * The checks that stay at warning level are the ones where the file *is*
 * there but is broken — an empty file, or a link without its description.
 */
export function llmsTxtRule(resources: Resources): Finding[] {
  const out: Finding[] = [];
  const llms = resources.llmsTxt;
  if (llms === undefined) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/llms-txt-missing',
            FAMILY,
            'info',
            '/llms.txt is missing.',
            'Optional: publish an /llms.txt that gives AI agents a curated map of your site.',
          ),
          '# AEOLint\n\n> The all-in-one linter for SEO, AEO, and GEO.\n\n## Docs\n- [Getting started](https://example.com/docs/start): how to install and run AEOLint.',
        ),
        '/llms.txt',
      ),
    );
    return out;
  }

  const trimmed = llms.trim();
  if (trimmed === '') {
    out.push(
      withLocation(
        finding(
          'aeo/llms-txt-empty',
          FAMILY,
          'warning',
          '/llms.txt is empty.',
          'Fill /llms.txt with an H1 title, a blockquote summary and links to key pages.',
        ),
        '/llms.txt',
      ),
    );
    return out;
  }

  const lines = llms.split('\n');

  // H1 title.
  const h1Line = lines.find((l) => l.trimStart().startsWith('# '));
  const h1 = h1Line === undefined
    ? undefined
    : h1Line.trimStart().replace(/^# /, '').trim();
  if (h1 === undefined) {
    out.push(
      withLocation(
        finding(
          'aeo/llms-txt-title-missing',
          FAMILY,
          'info',
          '/llms.txt has no H1 title (a line starting with `# `).',
          'Start the file with an H1 describing the site, e.g. `# Your Site Name`.',
        ),
        '/llms.txt',
      ),
    );
  } else if (displayLen(h1) < 3) {
    out.push(
      withLocation(
        finding(
          'aeo/llms-txt-title-missing',
          FAMILY,
          'info',
          'The /llms.txt H1 title is empty or too short.',
          'Give the /llms.txt H1 a descriptive site name.',
        ),
        '/llms.txt',
      ),
    );
  }

  // Blockquote summary.
  if (!lines.some((l) => l.trimStart().startsWith('> '))) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/llms-txt-summary-missing',
            FAMILY,
            'info',
            '/llms.txt has no blockquote summary (a line starting with `> `).',
            'Add a one-line blockquote summary right under the H1.',
          ),
          '> A one-sentence summary of what this site offers.',
        ),
        '/llms.txt',
      ),
    );
  }

  // Link format: markdown links with a colon-separated description.
  const linkRe = /^\s*[-*]\s*\[([^\]]+)\]\(([^)]+)\)\s*:\s*(.+)$/;
  const bareLinkRe = /^\s*[-*]\s*\[[^\]]+\]\([^)]+\)\s*$/;
  let links = 0;
  let badLinks = 0;
  for (const rawLine of lines) {
    const l = rawLine.trim();
    if (!l.startsWith('- ') && !l.startsWith('* ')) continue;
    links += 1;
    if (linkRe.test(l)) continue;
    // A link that exists but lacks the `: description` suffix.
    if (bareLinkRe.test(l)) badLinks += 1;
  }
  if (links === 0) {
    out.push(
      withLocation(
        finding(
          'aeo/llms-txt-links-missing',
          FAMILY,
          'info',
          '/llms.txt contains no links to key pages.',
          'List the important pages as `- [Title](url): description` entries.',
        ),
        '/llms.txt',
      ),
    );
  } else if (badLinks > 0) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/llms-txt-link-format',
            FAMILY,
            'warning',
            `${badLinks} link(s) in /llms.txt lack the \`: description\` suffix.`,
            'Use the format `- [Title](https://url): short description` for every link.',
          ),
          '- [Pricing](https://example.com/pricing): plans and limits.',
        ),
        '/llms.txt',
      ),
    );
  }

  return out;
}

/**
 * The JSON-LD types Google still documents as a supported feature.
 *
 * `FAQPage` and `HowTo` are deliberately absent. FAQ rich results stopped
 * appearing in Google Search on May 7, 2026; HowTo rich results were
 * deprecated in September 2023. The markup itself is still valid Schema.org
 * and Google says there is no need to remove it — so this rule never tells
 * anyone to delete it. It only says that the types on the page no longer
 * earn anything.
 */
const IMPORTANT_SCHEMA_TYPES = [
  'Article',
  'Organization',
  'WebSite',
  'BreadcrumbList',
  'Product',
  'SoftwareApplication',
  'Event',
  'JobPosting',
  'Recipe',
  'VideoObject',
  'ProfilePage',
  'QAPage',
];

/** AEO-03 — JSON-LD structured data must exist, parse, and use useful types. */
export function jsonLdRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const jsonld: string[] = [];

  // Walk every <script> element and read its text body. JSON-LD is either
  // marked with type="application/ld+json" or is recognizable by its shape.
  for (const el of doc.selectElements('script')) {
    const body = el.text.trim();
    if (body === '') continue;
    const type = el.attrs.get('type');
    const isLd = type !== undefined && type.trim().toLowerCase() === 'application/ld+json';
    const looksLikeJson =
      body.startsWith('{') ||
      body.startsWith('[') ||
      body.includes('"@context"') ||
      body.includes('"@type"');
    if (!isLd && !looksLikeJson) continue;
    const candidate = stripJsonIslands(body);
    if (candidate === '') continue;
    if (!jsonld.some((b) => b.trim() === candidate.trim())) {
      jsonld.push(candidate);
    }
  }

  if (jsonld.length === 0) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/jsonld-missing',
            FAMILY,
            'warning',
            'No JSON-LD structured data found.',
            'Add a JSON-LD block so answer engines can classify and quote the page.',
          ),
          '<script type="application/ld+json">\n{\n  "@context": "https://schema.org",\n  "@type": "FAQPage",\n  "mainEntity": []\n}\n</script>',
        ),
        'head > script[type="application/ld+json"]',
      ),
    );
    return out;
  }

  const types: string[] = [];
  for (const block of jsonld) {
    let value: unknown;
    try {
      value = JSON.parse(block.trim());
    } catch {
      // The parser's own error text is deliberately **not** quoted here:
      // `JSON.parse` and `serde_json` word their errors differently, and the
      // two engines are reconciled against a shared corpus. The message says
      // what is wrong, not which parser said so.
      out.push(
        withLocation(
          finding(
            'aeo/jsonld-invalid',
            FAMILY,
            'error',
            'A JSON-LD block is not valid JSON.',
            'Fix the JSON syntax so the block parses as valid JSON.',
          ),
          'script[type="application/ld+json"]',
        ),
      );
      continue;
    }
    collectTypes(value, types);
  }

  const hasImportant = types.some((t) =>
    IMPORTANT_SCHEMA_TYPES.some((i) => i.toLowerCase() === t.toLowerCase()),
  );
  if (!hasImportant && types.length > 0) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/jsonld-type-suboptimal',
            FAMILY,
            'info',
            `The structured data only uses types Google no longer acts on (found: ${types.join(', ')}).`,
            'Add a type Google still documents: Article, Organization, BreadcrumbList, Product, SoftwareApplication, Event and similar. Keep the markup matching the visible text — that is the part that matters, since Google states that AI Overviews and AI Mode need no particular schema.',
          ),
          '{\n  "@context": "https://schema.org",\n  "@type": "Article",\n  "headline": "What is AEO?",\n  "author": { "@type": "Organization", "name": "AEOLint" }\n}',
        ),
        'script[type="application/ld+json"]',
      ),
    );
  }

  return out;
}

/** Collect `@type` values out of a JSON-LD document. */
function collectTypes(value: unknown, out: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectTypes(item, out);
    return;
  }
  if (value !== null && typeof value === 'object') {
    const map = value as Record<string, unknown>;
    const t = map['@type'];
    if (typeof t === 'string') out.push(t);
    for (const v of Object.values(map)) collectTypes(v, out);
  }
}

/** Some templating engines emit stray text around the JSON; strip to the JSON island. */
function stripJsonIslands(body: string): string {
  const m = /(\{[\s\S]*\}|\[[\s\S]*\])/.exec(body);
  return m?.[1] ?? body;
}

/** AEO-04 — content must be friendly to AI extraction. */
export function aiFriendlyRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  const text = doc.visibleText();
  const textLen = displayLen(text);

  // 1. Pure-HTML text ratio: a client-rendered shell leaves AI crawlers with
  //    almost no text to quote.
  if (textLen < 100) {
    out.push(
      withLocation(
        finding(
          'aeo/content-thin',
          FAMILY,
          'warning',
          `The page exposes only ${textLen} characters of server-rendered text.`,
          'Server-render the main content (or pre-render it) so crawlers can read it without JavaScript.',
        ),
        'body',
      ),
    );
  }

  // 2. Question-shaped headings (What / How / Why).
  const headings = doc.select('h1, h2, h3');
  const questionHeadings = headings.filter(([t]) => looksLikeQuestion(t)).length;
  if (headings.length === 0) {
    out.push(
      withLocation(
        finding(
          'aeo/question-headings-missing',
          FAMILY,
          'info',
          'The page has no headings to frame answers with.',
          'Add headings that phrase the reader\'s question, e.g. `What is ...?`.',
        ),
        'body headings',
      ),
    );
  } else if (questionHeadings === 0) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/question-headings-missing',
            FAMILY,
            'info',
            'No What/How/Why-style question headings were found.',
            'Phrase at least one heading as the question a reader would ask.',
          ),
          '<h2>What is AEO (Answer Engine Optimization)?</h2>',
        ),
        'body headings',
      ),
    );
  }

  // 3. First paragraph should lead with the conclusion (TL;DR).
  // 结论可以放在**标题**里,也可以放在首段里 —— 标题本身就是一句结论时,
  // 不要求首段再重复一遍(见 skills/site-design:"在标题就把话讲明白")。
  const h1Words = (doc.select('h1').map(([t]) => t).find((t) => t.trim() !== '') ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  if (h1Words >= CONCLUSION_IN_H1_WORDS) return out;

  const firstParagraph = doc
    .select('p')
    .map(([t]) => t)
    .find((t) => t.trim() !== '');
  if (firstParagraph === undefined) {
    out.push(
      withLocation(
        finding(
          'aeo/tldr-missing',
          FAMILY,
          'info',
          'The page has no paragraph to carry a TL;DR summary.',
          "Open the content with a one- or two-sentence answer to the page's question.",
        ),
        'body > p',
      ),
    );
    return out;
  }

  const p = normalizeWs(firstParagraph);
  const words = p.split(/\s+/).filter((w) => w !== '').length;
  const leadsWithAnswer =
    questionWord(p) !== undefined ||
    p.startsWith('TL;DR') ||
    p.startsWith('TL;DR:') ||
    p.startsWith('In short') ||
    p.startsWith('Summary:');
  if (words < 12) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/tldr-missing',
            FAMILY,
            'info',
            'The first paragraph is too short to serve as a TL;DR.',
            'Make the opening paragraph state the answer directly in one or two sentences.',
          ),
          '<p><strong>TL;DR:</strong> AEOLint checks SEO, AEO and GEO in one pass.</p>',
        ),
        'body > p',
      ),
    );
  } else if (!leadsWithAnswer) {
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/tldr-missing',
            FAMILY,
            'info',
            'The first paragraph does not lead with a direct answer.',
            'Start the content with the conclusion (or a `TL;DR:` line) before the details.',
          ),
          '<p><strong>TL;DR:</strong> AEOLint checks SEO, AEO and GEO in one pass.</p>',
        ),
        'body > p',
      ),
    );
  }

  return out;
}

// ---------------------------------------------------------------------------
// AEO-05: answer-first — every section leads with its answer
// ---------------------------------------------------------------------------

/**
 * AEO-05 — every `<h2>` / `<h3>` must be followed by a direct answer.
 *
 * The check is purely structural: the heading must be followed by a
 * paragraph, and that paragraph must be short enough to be a direct answer.
 * This is the per-section version of `aeo/tldr-missing` — that rule looks
 * at the page's opening, this one looks at every section.
 *
 * It is **info**, not warning: a section that buries its answer is a
 * style problem, not a technical fault. The page still ranks and still
 * gets quoted — just less often.
 */
export function answerFirstRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  for (const [heading, paragraph] of doc.answerFirstPairs(ANSWER_FIRST_MAX_STEPS)) {
    if (paragraph === undefined) {
      out.push(
        withLocation(
          withExample(
            finding(
              'aeo/answer-first-missing',
              FAMILY,
              'info',
              `The section \`${heading}\` has no answer paragraph after it.`,
              'Give this section a one-sentence answer right under the heading, then expand on it.',
            ),
            `<h2>${heading}</h2>\n<p>One sentence that answers the heading, in 60 words or fewer.</p>`,
          ),
          `h2, h3: ${heading}`,
        ),
      );
      continue;
    }
    const words = paragraph.split(/\s+/).filter((w) => w !== '').length;
    if (words > ANSWER_FIRST_MAX_WORDS) {
      out.push(
        withLocation(
          withExample(
            finding(
              'aeo/answer-first-missing',
              FAMILY,
              'info',
              `The paragraph after \`${heading}\` is ${words} words long, so it is a section rather than a direct answer.`,
              'Lead this section with an answer of 60 words or fewer, then keep the detail below it.',
            ),
            `<h2>${heading}</h2>\n<p>The direct answer, in 60 words or fewer.</p>\n<p>The detail, below.</p>`,
          ),
          `h2, h3: ${heading}`,
        ),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// AEO-06: the links in llms.txt must open
// ---------------------------------------------------------------------------

/**
 * AEO-06 — the links in llms.txt must actually open.
 *
 * The engine does **not** fetch anything: whether a link works is a fact
 * about the network, and the engine is not allowed to go and look. The
 * caller fetches and passes the outcome in as `opts.linkStatus`.
 *
 * The absence of an entry means **"not checked"**, not "unreachable". Only
 * a link the caller actually looked up and found broken is reported —
 * reporting an unchecked link as broken would be a lie about a fact the
 * engine does not have.
 */
/**
 * 指代上文的词 —— 段落开头用了它，这段就**单独读不懂**。
 *
 * 为什么这是 AEO 的事：答案引擎摘的是**段落**，不是整页。
 * 一段开头就是「它」，被摘出去单独引用时，读者（和另一个模型）看到的是
 * 一个没有主语的句子。
 *
 * 证据：PinMeTo 对 1570 万次 AI 引用的分析里，83% 的被引段落是
 * **自足**的（self-contained）—— 不依赖上文就能读懂。
 *
 * 为什么这张表这么短：中文的「这个」「那种」也是指代，但太常见 ——
 * 一篇文章里到处是「这个工具」，全报一遍就没人看了。
 * 这里只收**明确指代上文**的说法，误报比漏报更糟。
 */
const DANGLING_REFERENCES: readonly string[] = [
  // 中文
  '它',
  '上述',
  '如上所述',
  '如前所述',
  '前述',
  '该方法',
  '该功能',
  '该工具',
  '上面提到',
  '前面提到',
  // English
  'it',
  'its',
  'the above',
  'as mentioned',
  'as noted',
  'as stated',
];

/**
 * AEO-07 — the first paragraph of a section must stand on its own.
 *
 * The check is deliberately narrow: the paragraph must **start** with an
 * explicit back-reference. A paragraph that mentions "it" halfway through is
 * fine — the reader has the subject by then.
 */
export function passageSelfContainedRule(doc: Doc): Finding[] {
  const out: Finding[] = [];
  for (const [heading, paragraph] of doc.answerFirstPairs(ANSWER_FIRST_MAX_STEPS)) {
    if (paragraph === undefined) continue;
    const first = firstSentence(paragraph);
    const lower = first.toLowerCase();
    const word = DANGLING_REFERENCES.find((w) => {
      if (!/^[a-z]+$/.test(w)) return first.startsWith(w);
      // 英文按**整词**匹配 —— "it" 不能匹配 "items"
      if (!lower.startsWith(w)) return false;
      const rest = lower.slice(w.length);
      return rest === '' || !/^[a-z]/.test(rest);
    });
    if (word === undefined) continue;
    out.push(
      withLocation(
        withExample(
          finding(
            'aeo/passage-self-contained',
            FAMILY,
            'info',
            `The paragraph under \`${heading}\` starts with "${word}", so it does not stand on its own: ${first}`,
            'Name the subject in the first sentence. Answer engines quote the paragraph, not the page — a passage that begins with a back-reference reads as a sentence with no subject.',
          ),
          `<h2>${heading}</h2>\n<p>The retry queue retries failed deliveries with exponential backoff.</p>`,
        ),
        `h2, h3: ${heading}`,
      ),
    );
  }
  return out;
}

/**
 * 段落的第一句。
 *
 * 中英文的句末标点不一样：中文用「。！？」，英文用 `.!?`。
 * 找不到句末标点就整段算一句 —— 段落通常不长。
 */
function firstSentence(text: string): string {
  const match = /[.!?。！？\n]/.exec(text);
  const cut = match === null ? text.length : match.index + match[0]!.length;
  return text.slice(0, cut).trim();
}


export function llmsTxtLinkRule(
  resources: Resources,
  opts?: AuditOptions,
): Finding[] {
  const out: Finding[] = [];
  // No status map at all: nothing was checked, so there is nothing to say.
  const statuses = opts?.linkStatus;
  if (statuses === undefined) return out;
  // Without an llms.txt there are no links to check.
  if (resources.llmsTxt === undefined) return out;

  for (const url of extractLlmsLinks(resources.llmsTxt)) {
    // Not in the map: the caller did not check this one.
    const status = statuses[url];
    if (status === undefined) continue;
    if (status >= 200 && status < 300) continue;
    out.push(
      withLocation(
        finding(
          'aeo/llms-txt-link-unreachable',
          FAMILY,
          'warning',
          `The link ${url} in /llms.txt did not open (HTTP ${status}).`,
          'Fix or remove the link — an llms.txt that points at a dead page promises the reader something the site cannot deliver.',
        ),
        `/llms.txt (${url})`,
      ),
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// AEO-07: llms-full.txt
// ---------------------------------------------------------------------------

/**
 * AEO-07 — llms-full.txt is the full version of llms.txt.
 *
 * Two rules, and they are deliberately different in severity:
 *
 * - **missing** is **info**: llms-full.txt is an optional file, and the
 *   29-site audit found no correlation between having any llms.txt and
 *   being cited by AI. Its absence is a fact about the site, not a defect.
 * - **empty** is a **warning**: the file is there, so the site has decided
 *   to offer it, and it delivers nothing.
 *
 * The rules for llms-full.txt are **subordinate** to llms.txt: llms-full.txt
 * is the complete version of llms.txt, so a site with no llms.txt has no
 * llms-full.txt to complain about. In that case only the llms.txt rule
 * fires — reporting "llms-full.txt is missing" on top of "llms.txt is
 * missing" would be the same fact said twice.
 */
export function llmsFullTxtRule(resources: Resources): Finding[] {
  const out: Finding[] = [];
  // llms.txt is the parent: without it, llms-full.txt has nothing to be
  // the full version of.
  if (resources.llmsTxt === undefined) return out;

  const full = resources.llmsFullTxt;
  if (full === undefined) {
    out.push(
      withLocation(
        finding(
          'aeo/llms-full-txt-missing',
          FAMILY,
          'info',
          '/llms-full.txt is missing.',
          'Optional: publish an /llms-full.txt with the whole site as plain text, for agents that want everything rather than a map.',
        ),
        '/llms-full.txt',
      ),
    );
    return out;
  }

  if (full.trim() === '') {
    out.push(
      withLocation(
        finding(
          'aeo/llms-full-txt-empty',
          FAMILY,
          'warning',
          '/llms-full.txt is empty.',
          'Fill /llms-full.txt with the full text of the site, or remove it — an empty file is worse than no file.',
        ),
        '/llms-full.txt',
      ),
    );
  }

  return out;
}

// ---------------------------------------------------------------------------
// AEO-08: does the page cover the question?
// ---------------------------------------------------------------------------

/**
 * The words that carry no meaning in a question.
 *
 * A question is mostly function words: "what", "is", "the", "how". They
 * are dropped because a page that never says "the" has not failed to
 * cover a question.
 */
export const QUERY_STOP_WORDS: readonly string[] = [
  // English
  'the', 'a', 'an', 'of', 'to', 'for', 'is', 'are', 'was', 'were', 'be', 'been', 'in', 'on',
  'at', 'by', 'with', 'and', 'or', 'but', 'if', 'then', 'than', 'that', 'this', 'these',
  'those', 'it', 'its', 'as', 'from', 'about', 'into', 'over', 'after', 'before', 'between',
  'do', 'does', 'did', 'can', 'could', 'will', 'would', 'shall', 'should', 'may', 'might',
  'must', 'have', 'has', 'had', 'what', 'which', 'who', 'whom', 'whose', 'when', 'where',
  'why', 'how', 'there', 'here', 'i', 'you', 'we', 'they', 'he', 'she', 'me', 'him', 'her',
  'us', 'them', 'my', 'your', 'our', 'their', 'so', 'not', 'no', 'yes', 'any', 'some',
  'each', 'more', 'most', 'other', 'such', 'only', 'own', 'same', 'too', 'very', 'just',
  // Chinese — the question particles and the pronouns.
  '的', '了', '吗', '呢', '吧', '啊', '呀', '哦', '嘛', '和', '与', '或', '在', '是', '有',
  '我', '你', '他', '她', '它', '们', '这', '那', '哪', '什么', '怎', '么', '为',
  '什', '样', '如', '何', '里', '多', '少', '个', '上', '下', '中',
];

/**
 * AEO-08 — the page must cover the question the user asked.
 *
 * This is a **lexical** check, not a semantic one: the engine looks for the
 * question's words in the page's title, its headings and its body text. It
 * does not call an LLM and it does not pretend to understand the page.
 *
 * The severity is **warning** because the answer to "does this page cover
 * the question" is exactly what an answer engine needs, and a page that
 * misses the question's vocabulary is likely to miss the question.
 *
 * The rule stays silent when it has nothing to go on:
 * - no `query`, so there is no question to cover;
 * - fewer than two content words in the query — "what" or "pricing" on its
 *   own says too little to judge coverage by.
 */
export function queryCoverageRule(doc: Doc, opts?: AuditOptions): Finding[] {
  const out: Finding[] = [];
  const query = opts?.query;
  if (query === undefined) return out;

  const terms = queryTerms(query);
  if (terms.length < 2) {
    // Too short to say anything about coverage.
    return out;
  }

  // The places a term can hide. The title and the headings are listed
  // separately from the body, because "all the terms are in the headings"
  // is a stronger signal than "they are somewhere in the text".
  const titleText = doc.title() ?? '';
  const headingText = doc
    .select('h1, h2, h3')
    .map(([t]) => t)
    .join(' ');
  const bodyText = doc.visibleText();

  const titleLower = titleText.toLowerCase();
  const headingLower = headingText.toLowerCase();
  const bodyLower = bodyText.toLowerCase();

  const inTitle: string[] = [];
  const inHeadings: string[] = [];
  const inBody: string[] = [];
  const missing: string[] = [];

  for (const term of terms) {
    if (titleLower.includes(term)) {
      inTitle.push(term);
    } else if (headingLower.includes(term)) {
      inHeadings.push(term);
    } else if (bodyLower.includes(term)) {
      inBody.push(term);
    } else {
      missing.push(term);
    }
  }

  if (missing.length === 0) {
    // Every term is somewhere in the page. Nothing to report.
    return out;
  }

  // All the terms in the title is the best possible coverage: the page
  // says up front that it is about the question.
  if (inTitle.length === terms.length) {
    return out;
  }

  // Say where the terms that *are* present were found, so the reader can
  // see how far off the page is.
  const whereFound: string[] = [];
  if (inTitle.length > 0) {
    whereFound.push(`title (${inTitle.join(', ')})`);
  }
  if (inHeadings.length > 0) {
    whereFound.push(`headings (${inHeadings.join(', ')})`);
  }
  if (inBody.length > 0) {
    whereFound.push(`body (${inBody.join(', ')})`);
  }
  const found =
    whereFound.length === 0 ? 'nowhere on the page' : whereFound.join('; ');

  out.push(
    withLocation(
      withExample(
        finding(
          'aeo/query-coverage-missing',
          FAMILY,
          'warning',
          `The page does not cover the question: ${missing.join(', ')} missing. The terms that are present are in ${found}.`,
          "Put this question's keywords in the title or in one of the section headings, and answer it there.",
        ),
        `<h2>${titleText}</h2>\n<p>The direct answer to the question.</p>`,
      ),
      `query: ${query}`,
    ),
  );
  return out;
}

/**
 * The content words of a query.
 *
 * Split on whitespace, drop the stop words, lower-case the rest. Both
 * engines do the same thing, so the same query produces the same terms on
 * both sides.
 */
export function queryTerms(query: string): string[] {
  return query
    .split(/\s+/)
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w !== '')
    .filter((w) => !QUERY_STOP_WORDS.includes(w));
}

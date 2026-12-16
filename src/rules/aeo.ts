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

/** Run every AEO/GEO rule. */
export function run(doc: Doc, resources: Resources): Finding[] {
  const findings: Finding[] = [];
  findings.push(...aiCrawlerRule(resources));
  findings.push(...llmsTxtRule(resources));
  findings.push(...jsonLdRule(doc));
  findings.push(...aiFriendlyRule(doc));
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
    const section = robotsSection(lower, lowered);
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

/** Find the directives that apply to the given agent. */
function robotsSection(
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

/** The JSON-LD types we consider important for answer engines. */
const IMPORTANT_SCHEMA_TYPES = ['FAQPage', 'HowTo', 'Article', 'Organization'];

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
            `No high-value schema type found (found: ${types.join(', ')}).`,
            'Add FAQPage, HowTo, Article or Organization markup — these drive AI answers.',
          ),
          '{\n  "@context": "https://schema.org",\n  "@type": "FAQPage",\n  "mainEntity": [\n    {\n      "@type": "Question",\n      "name": "What is AEO?",\n      "acceptedAnswer": { "@type": "Answer", "text": "..." }\n    }\n  ]\n}',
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

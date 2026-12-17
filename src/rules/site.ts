/**
 * Module C — 站点级规则：内部链接图与站点一致性。
 *
 * 这些规则回答的是**站在整站的角度**才答得出的问题：
 * 哪一页没人链（爬不到）、哪一页藏得太深、sitemap 说的和实际的对不对。
 *
 * 为什么单独一族（family = `site`），而不是塞进 seo / aeo：
 * 它们需要**整站的输入**（site.json），单页审计给不了。
 * 单页审计时这些规则不存在，不是"通过" —— 是没得查。
 *
 * 与页面级规则的关系：页面级说"这一页自己说得对不对"，
 * 站点级说"这一站在结构上说得对不对"。
 *
 * 边界：**这是词面与结构层面的信号，不是判决。**
 * 引擎会怎么排、怎么抓，有它自己的规矩，我们只说站点的结构长什么样。
 *
 * 与 Rust 的 `rules/site.rs` 逐条对应 —— 规则 id、级别、消息、修法都逐字一致，
 * 两边靠共享语料对账。
 */

import { finding, withLocation, type Finding, type Severity } from '../finding.js';
import { looksLikePage, sameOrigin, siteKey, variantKey, type SiteMap, type SitePage } from '../site.js';

/** Rule id prefix for this family. */
export const FAMILY = 'site' as const;

/**
 * 点击深度超过它就算太深。
 *
 * 三层：从首页点三下才到。答案引擎的抓取预算有限，
 * 深页拿到的是"存在但没人看"的位置。
 */
const MAX_CLICK_DEPTH = 3;

/**
 * 入链数达到它才算枢纽页。
 *
 * 三个：两条入链可能是巧合，三条以上说明这是有意搭的枢纽。
 */
const HUB_MIN_INBOUND = 3;

/**
 * 软 404：标题命中这些说法。
 *
 * 为什么还要求"标题不长 / 页面很薄"：一篇讲 404 的文档，标题里当然有 404 ——
 * 但那是一篇**有内容**的页面，不是错误页。
 */
const NOT_FOUND_TITLE: readonly string[] = [
  '404',
  'not found',
  'page not found',
  '404 not found',
  'this page could not be found',
  '页面不存在',
  '页面未找到',
  '找不到页面',
  '找不到该页面',
];

/**
 * 软 404：标题**正好**是这些说法。
 *
 * 与上面的区别：上面那表是"标题里含有"，这张是"标题就是"。
 * 一篇标题是「Common HTTP errors: 404, 500」的文档含有 "404"，
 * 但它显然不是错误页 —— 只是标题里提到了 404。
 */
const NOT_FOUND_TITLE_EXACT: readonly string[] = [
  '404',
  'not found',
  'page not found',
  '404 not found',
  '页面不存在',
  '页面未找到',
  '找不到页面',
  '找不到该页面',
];

/** 软 404：正文命中这些说法。 */
const NOT_FOUND_TEXT: readonly string[] = [
  'page not found',
  '404 not found',
  'the page you are looking for',
  'sorry, this page',
  '页面不存在',
  '页面未找到',
  '找不到该页面',
];

/** 软 404 的正文长度上限（词）。 */
const SOFT_404_MAX_WORDS = 100;

/** 站点级规则的入口。 */
export function run(map: SiteMap): Finding[] {
  return [
    ...linkGraphRules(map),
    ...sitemapRules(map),
    ...pageRules(map),
    ...robotsRules(map),
  ];
}

/**
 * 内部链接图：孤儿页、够不到的页、深度、枢纽。
 *
 * 判据都是**可达性** —— 引擎爬不爬得到这一页。
 * 这跟"站内哪一篇更有权威"是两件事：站内文章的域名权威是同一个，
 * 所以权威不区分它们；但**爬不爬得到**区分得很厉害。
 */
function linkGraphRules(map: SiteMap): Finding[] {
  const out: Finding[] = [];
  if (map.pages.length < 2) return out;

  const graph = buildGraph(map);

  // 孤儿页：没有任何页面链到它
  //
  // 同一个键只报一次 —— 同一个页面的两种写法（尾斜杠、www）报两遍是噪音。
  const reported = new Set<string>();
  for (const page of map.pages) {
    const key = siteKey(page.url);
    if ((graph.inbound.get(key) ?? 0) > 0) continue;
    if (reported.has(key)) continue;
    // llms.txt / robots.txt 这类不是要收录的页面 ——
    // 它们本来就不该被链接，"没人链"不是问题
    if (!looksLikePage(page.url)) continue;
    if (sameOrigin(page.url, map.home) && siteKey(page.url) === siteKey(map.home)) continue;
    reported.add(key);
    out.push(
      withLocation(
        finding(
          'site/orphan-page',
          FAMILY,
          'warning',
          `No page on this site links to ${page.url}.`,
          'Link to it from a page that is already reachable, so crawlers can find it. A page nothing links to can still be indexed through the sitemap, but it will not be reached by following links.',
        ),
        page.url,
      ),
    );
  }

  // 够不到的页：有人链它，但那一串都跟首页断开
  for (const page of map.pages) {
    const key = siteKey(page.url);
    if ((graph.inbound.get(key) ?? 0) === 0) continue; // 孤儿页上面报过了
    if (graph.depth.has(key)) continue; // 从首页走得到
    out.push(
      withLocation(
        finding(
          'site/unreachable-page',
          FAMILY,
          'warning',
          `${page.url} is linked to, but not reachable from the home page — the pages linking to it are themselves cut off.`,
          'Link the cluster to the home page, or to a page the home page already links to.',
        ),
        page.url,
      ),
    );
  }

  // 深度：从首页点几下才到
  for (const page of map.pages) {
    const depth = graph.depth.get(siteKey(page.url));
    if (depth === undefined) continue;
    if (depth <= MAX_CLICK_DEPTH) continue;
    out.push(
      withLocation(
        finding(
          'site/deep-page',
          FAMILY,
          'info',
          `${page.url} is ${depth} clicks from the home page (over ${MAX_CLICK_DEPTH}).`,
          'Link it from a page closer to the home page, so it is closer to a crawl budget.',
        ),
        page.url,
      ),
    );
  }

  // 枢纽页：入链最多的那一页
  let hubKey: string | undefined;
  let hubCount = 0;
  for (const [key, count] of graph.inbound) {
    if (key === siteKey(map.home)) continue;
    if (count > hubCount || (count === hubCount && hubKey !== undefined && key < hubKey)) {
      hubKey = key;
      hubCount = count;
    }
  }
  const hubUrl =
    hubKey === undefined
      ? undefined
      : (map.pages.find((p) => siteKey(p.url) === hubKey)?.url ?? hubKey);
  if (hubUrl !== undefined && hubCount >= HUB_MIN_INBOUND) {
    out.push(
      withLocation(
        finding(
          'site/hub-page',
          FAMILY,
          'info',
          `${hubUrl} has the most inbound links on this site (${hubCount}).`,
          "That is where the site's internal links concentrate. Inside one site the domain authority is the same for every page, so this is a structural note, not a ranking claim.",
        ),
        hubUrl,
      ),
    );
  }

  return out;
}

/** sitemap 与实际对不对得上。 */
function sitemapRules(map: SiteMap): Finding[] {
  const out: Finding[] = [];
  const sitemapUrls = map.sitemapUrls ?? [];
  if (sitemapUrls.length === 0) return out;
  const listed = new Set(sitemapUrls.map((u) => siteKey(u)));

  // sitemap 里列了、但那页不许索引
  for (const page of map.pages) {
    if (!page.noindex) continue;
    if (!listed.has(siteKey(page.url))) continue;
    out.push(
      withLocation(
        finding(
          'site/sitemap-noindex',
          FAMILY,
          'error',
          `${page.url} is listed in sitemap.xml but asks not to be indexed.`,
          'Remove it from the sitemap. A sitemap entry is a hint to index the page; a noindex on the same page cancels it out.',
        ),
        page.url,
      ),
    );
  }

  // sitemap 里列了、但那页是坏的
  for (const page of map.pages) {
    if (!listed.has(siteKey(page.url))) continue;
    if (page.status < 400) continue;
    out.push(
      withLocation(
        finding(
          'site/sitemap-dead-url',
          FAMILY,
          'error',
          `${page.url} is listed in sitemap.xml but answers with status ${page.status}.`,
          'Drop it from the sitemap, or fix the page.',
        ),
        page.url,
      ),
    );
  }

  // 该在 sitemap 里、却不在
  for (const page of map.pages) {
    if (page.noindex || page.status >= 400 || page.status === 0) continue;
    // llms.txt / robots.txt / 图片不是要收录的页面 ——
    // 它们出现在 sitemap 里反而是错的
    if (!looksLikePage(page.url)) continue;
    if (listed.has(siteKey(page.url))) continue;
    out.push(
      withLocation(
        finding(
          'site/sitemap-unlisted',
          FAMILY,
          'info',
          `${page.url} is not listed in sitemap.xml.`,
          'List the pages you want indexed. The sitemap is a hint, not a requirement — but it is the clearest one you can give.',
        ),
        page.url,
      ),
    );
  }

  return out;
}

/** 逐页看：软 404、重定向链、canonical、重复。 */
function pageRules(map: SiteMap): Finding[] {
  const out: Finding[] = [];
  const byKey = new Map<string, SitePage>();
  for (const page of map.pages) byKey.set(siteKey(page.url), page);

  for (const page of map.pages) {
    const url = page.url;

    // 软 404：200 配一个错误页的正文
    if (page.status === 200 && looksLikeErrorPage(page)) {
      out.push(
        withLocation(
          finding(
            'site/soft-404',
            FAMILY,
            'error',
            `${url} answers 200 but the page says it does not exist.`,
            'Return a real 404 status. A 200 with an error page is a soft 404: crawlers keep the URL and spend budget on it.',
          ),
          page.url,
        ),
      );
    }

    // 重定向链
    if ((page.redirectHops ?? 0) >= 2) {
      out.push(
        withLocation(
          finding(
            'site/redirect-chain',
            FAMILY,
            'warning',
            `${url} is reached through ${page.redirectHops} redirects (${(page.redirectChain ?? []).join(' -> ')}).`,
            'Point the first link straight at the final URL.',
          ),
          page.url,
        ),
      );
    }

    // canonical 指向一个不存在的页
    if (page.canonical !== undefined && sameOrigin(page.canonical, page.url)) {
      const target = byKey.get(siteKey(page.canonical));
      if (target === undefined) {
        out.push(
          withLocation(
            finding(
              'site/canonical-invalid-target',
              FAMILY,
              'error',
              `${url} points its canonical at ${page.canonical}, which was not found on this site.`,
              'Point the canonical at a page that exists.',
            ),
            page.url,
          ),
        );
      } else if (target.status >= 400) {
        out.push(
          withLocation(
            finding(
              'site/canonical-invalid-target',
              FAMILY,
              'error',
              `${url} points its canonical at ${page.canonical}, which answers with status ${target.status}.`,
              'Point the canonical at a page that exists.',
            ),
            page.url,
          ),
        );
      }
    }

    // canonical 与 noindex 同时出现
    if (page.canonical !== undefined && page.noindex) {
      out.push(
        withLocation(
          finding(
            'site/canonical-noindex-conflict',
            FAMILY,
            'error',
            `${url} has both a canonical link and a noindex.`,
            'Drop one of them. They are two different instructions about the same page, and they contradict each other.',
          ),
          page.url,
        ),
      );
    }

    // 多语言页面：canonical 应当指向自己
    if ((page.hreflang ?? []).length > 0 && page.canonical !== undefined) {
      if (sameOrigin(page.canonical, page.url) && siteKey(page.canonical) !== siteKey(page.url)) {
        out.push(
          withLocation(
            finding(
              'site/hreflang-not-self-referencing',
              FAMILY,
              'warning',
              `${url} declares hreflang alternates but its canonical points at ${page.canonical}.`,
              'Each language version should canonicalise to itself. Pointing them all at one version tells search engines the others are duplicates.',
            ),
            page.url,
          ),
        );
      }
    }
  }

  out.push(...duplicateRules(map));
  return out;
}

/** 重复：标题、描述、URL 变体。 */
function duplicateRules(map: SiteMap): Finding[] {
  const out: Finding[] = [];

  // 标题重复
  const byTitle = new Map<string, SitePage[]>();
  for (const page of map.pages) {
    if (page.title === undefined) continue;
    const key = page.title.trim();
    if (key === '') continue;
    const list = byTitle.get(key) ?? [];
    list.push(page);
    byTitle.set(key, list);
  }
  for (const [title, pages] of byTitle) {
    if (pages.length < 2) continue;
    for (const page of pages) {
      out.push(
        withLocation(
          finding(
            'site/duplicate-title',
            FAMILY,
            'warning',
            `${pages.length} pages on this site share the title "${title}": ${pages.map((p) => p.url).join(', ')}.`,
            "Give each page its own title. Search engines rewrite repeated ones, and the reader can't tell the pages apart.",
          ),
          page.url,
        ),
      );
    }
  }

  // 描述重复
  const byDesc = new Map<string, SitePage[]>();
  for (const page of map.pages) {
    if (page.description === undefined) continue;
    const key = page.description.trim();
    if (key === '') continue;
    const list = byDesc.get(key) ?? [];
    list.push(page);
    byDesc.set(key, list);
  }
  for (const pages of byDesc.values()) {
    if (pages.length < 2) continue;
    for (const page of pages) {
      out.push(
        withLocation(
          finding(
            'site/duplicate-description',
            FAMILY,
            'info',
            `${pages.length} pages on this site share the same meta description.`,
            'Write a description per page. Google picks the snippet from the page content when there is none, but a repeated description tells nobody what this page is for.',
          ),
          page.url,
        ),
      );
    }
  }

  // URL 变体：同一个地址的两种写法
  const byVariant = new Map<string, SitePage[]>();
  for (const page of map.pages) {
    const key = variantKey(page.url);
    const list = byVariant.get(key) ?? [];
    list.push(page);
    byVariant.set(key, list);
  }
  for (const pages of byVariant.values()) {
    if (pages.length < 2) continue;
    for (const page of pages) {
      out.push(
        withLocation(
          finding(
            'site/url-variant-duplicate',
            FAMILY,
            'warning',
            `${pages.length} URLs on this site are the same address written differently: ${pages.map((p) => p.url).join(', ')}.`,
            'Keep one address and point the others at it with a redirect. Several addresses for one page split the signals that would otherwise go to it.',
          ),
          page.url,
        ),
      );
    }
  }

  return out;
}

/**
 * robots.txt 的写法对不对。
 *
 * Google 只认四条指令：`user-agent` / `allow` / `disallow` / `sitemap`。
 * 其余的行它**整条忽略** —— 写错了不会报错，只是那条规则根本没生效。
 */
function robotsRules(map: SiteMap): Finding[] {
  const out: Finding[] = [];
  if (map.robotsTxt === undefined) return out;
  const lines = map.robotsTxt.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').split('#')[0]!.trim();
    if (line === '') continue;
    const colon = line.indexOf(':');
    if (colon < 0) {
      out.push(
        withLocation(
          finding(
            'site/robots-syntax',
            FAMILY,
            'error',
            `robots.txt line ${i + 1} is not a directive: "${line}".`,
            'Google honours only user-agent, allow, disallow and sitemap. A line it cannot parse is ignored entirely — silently.',
          ),
          'robots.txt',
        ),
      );
      continue;
    }
    const directive = line.slice(0, colon).trim().toLowerCase();
    if (!['user-agent', 'allow', 'disallow', 'sitemap'].includes(directive)) {
      out.push(
        withLocation(
          finding(
            'site/robots-syntax',
            FAMILY,
            'error',
            `robots.txt line ${i + 1} uses "${directive}", which Google ignores.`,
            'Google honours only user-agent, allow, disallow and sitemap. Everything else is read and dropped, with no warning.',
          ),
          'robots.txt',
        ),
      );
    }
  }
  return out;
}

/**
 * 这一页是不是"200 配一个错误页"。
 *
 * 判据是**薄**：错误页没什么内容，而有内容的页面不是错误页。
 * 标题里提到 404 不算数 —— 一篇讲 HTTP 错误码的文档提到得比谁都多。
 */
function looksLikeErrorPage(page: SitePage): boolean {
  const title = page.title?.trim().toLowerCase();
  const words = (page.text ?? '').trim().split(/\s+/).filter((w) => w !== '').length;
  const thin = words <= SOFT_404_MAX_WORDS;

  // 标题**就是**一句"找不到" —— 不用管正文多长
  if (title !== undefined && NOT_FOUND_TITLE_EXACT.includes(title)) return true;
  if (!thin) return false;
  // 标题里含有那些说法，且页面很薄
  if (title !== undefined && NOT_FOUND_TITLE.some((p) => title.includes(p))) return true;
  // 正文命中，且页面很薄
  const lower = (page.text ?? '').toLowerCase();
  return NOT_FOUND_TEXT.some((p) => lower.includes(p));
}

/** 站点的链接图。 */
interface Graph {
  /** 每个键的入链数。 */
  inbound: Map<string, number>;
  /** 每个键从首页出发的层数（够不到的页不在这里）。 */
  depth: Map<string, number>;
}

function buildGraph(map: SiteMap): Graph {
  // 页面身份一律用归一化键：`/a` 与 `/a/` 是同一页，`www.` 与非 `www.` 也是。
  // 按原始 URL 记的话，一个链接会只算到其中一种写法上。
  const keyToUrl = new Map<string, string>();
  for (const page of map.pages) {
    const key = siteKey(page.url);
    if (!keyToUrl.has(key)) keyToUrl.set(key, page.url);
  }

  const adj = new Map<string, Set<string>>();
  const inbound = new Map<string, number>();
  for (const page of map.pages) {
    const from = siteKey(page.url);
    for (const link of page.links ?? []) {
      const to = siteKey(link);
      if (!keyToUrl.has(to)) continue; // 链到站外或没抓到的页 —— 不算数
      if (to === from) continue; // 自己链自己
      let set = adj.get(from);
      if (set === undefined) {
        set = new Set<string>();
        adj.set(from, set);
      }
      set.add(to);
      inbound.set(to, (inbound.get(to) ?? 0) + 1);
    }
  }

  // 从首页 BFS
  const depth = new Map<string, number>();
  const homeKey = siteKey(map.home);
  if (keyToUrl.has(homeKey)) {
    const queue: Array<[string, number]> = [[homeKey, 0]];
    depth.set(homeKey, 0);
    while (queue.length > 0) {
      const [key, d] = queue.shift()!;
      for (const next of adj.get(key) ?? []) {
        if (depth.has(next)) continue;
        depth.set(next, d + 1);
        queue.push([next, d + 1]);
      }
    }
  }

  return { inbound, depth };
}

/**
 * AEOLint TypeScript SDK —— 契约
 *
 * 规则引擎与外界的接口。CLI（Rust）、webapp（worker）、MCP server 共用这套形状。
 *
 * 这是一个 **`.d.ts` 声明文件**：它只描述形状，没有实现。`audit` 的实现在
 * `src/index.ts` 里 —— 这里是它的签名，两边必须一致。
 *
 * 设计要点：
 * - **引擎不碰网络**。抓取由外面做完，把结果塞进 SiteInput 传进来。
 *   这样同一份引擎能跑在 worker 里、浏览器里、CI 里。
 * - **响应头是一等参数**。SEO 审计必须看 X-Robots-Tag / Link: rel=canonical /
 *   状态码，只看 body 是不够的。
 * - **rule id 与 Rust 版逐字一致**，两套 SDK 靠对账测试防漂移。
 */

/** 一份被取回来的资源（页面、robots.txt、sitemap.xml、llms.txt 通用）。 */
export interface Fetched {
  /** 最终 URL（跟随重定向后） */
  url: string;
  /** HTTP 状态码；取不到时为 0 */
  status: number;
  /** 响应头，键一律小写 */
  headers: Record<string, string>;
  /** 正文；取不到时为 null */
  body: string | null;
  /** 取不到时的原因（网络错误、超时、被拦、体积超限……） */
  error?: string;
}

/** 被审计的站点。 */
export interface SiteInput {
  /** 目标地址（用户输入的原始地址） */
  target: string;
  /** 主页面 */
  page: Fetched;
  /** 站点级资源 —— 取不到就是 undefined，不要用空串冒充 */
  resources?: {
    robots?: Fetched;
    sitemap?: Fetched;
    llms?: Fetched;
    llmsFull?: Fetched;
  };
  /** 页面的实际渲染方式 —— 决定"渲染可用性"这类规则怎么判 */
  rendered?: 'static' | 'rendered';
}

export type Severity = 'error' | 'warning' | 'info';

/** 规则族。geo 是 aeo 的别名（CLI 的 --preset geo 就是 aeo）。 */
export type Family = 'seo' | 'aeo' | 'site';

/** 预设：recommended 全查，seo / aeo 只查一族。 */
export type Preset = 'recommended' | 'seo' | 'aeo';

/** 一条命中。 */
export interface Finding {
  /** 规则 id —— 与 Rust 版逐字一致 */
  rule: string;
  /** 属于哪一族 */
  family: Family;
  /** 严重级别 */
  severity: Severity;
  /** 一句话说清问题是什么 */
  message: string;
  /** 怎么修（可照抄） */
  fix?: string;
  /** 修好的样子 */
  example?: string;
  /** 问题在哪（CSS 选择器、响应头名、URL……） */
  location?: string;
}

/** 审计结果。 */
export interface Report {
  /** 引擎版本 */
  version: string;
  /** 被审的目标（网址或路径） */
  target: string;
  /** 用的哪套预设 */
  preset: string;
  /** 0-100 */
  score: number;
  /** 等级：S / A / B / C / D */
  grade: string;
  /** 各类命中数 */
  counts: { error: number; warning: number; info: number };
  /** 命中列表，按严重级别排序 */
  findings: Finding[];
  /** 规则总数（这一族有多少条规则） */
  rulesTotal: number;
  /** 实际跑了的规则数 */
  rulesChecked: number;
  /** 被扫的页面本身的基本信息 */
  page: PageInfo;
  /**
   * 服务器说了什么。
   *
   * 响应头是一等信息：`X-Robots-Tag` / `Link: rel=canonical` / 状态码
   * 这几条规则就是靠它判的 —— 读 JSON 的人不该为了知道规则为什么响
   * 再去抓一次。
   */
  response: { status: number; headers: Record<string, string> };
}

/**
 * 被扫页面的基本信息。
 *
 * 报告只有分数和命中清单时，读者看不出"这扫的是个什么页面" —— 命中清单
 * 的形状跟页面是落地页、产品页还是 404 都一样。所以报告里带上这一块。
 *
 * 与 Rust 版（`crates/aeolint/src/page.rs`）逐字一致：同一个输入，两边给
 * 同样的字段、同样的值。没有的字段**不出现**，不是空串。
 */
export interface PageInfo {
  /** 最终 URL（跟完重定向之后的） */
  url: string;
  /** HTTP 状态码；未知时 0 */
  status: number;
  /** `<title>` 的文本 */
  title?: string;
  /** `<meta name="description">` */
  description?: string;
  /** `<link rel="canonical">` 的 href */
  canonical?: string;
  /** 所有 `<h1>` 的文本（按出现顺序） */
  h1: string[];
  /** `<html lang>` */
  lang?: string;
  /** 站名：og:site_name → application-name → 主机名去掉 www. */
  siteName?: string;
  /** `<meta name="robots">` 的 content */
  robotsMeta?: string;
  /** robots meta 与响应头 X-Robots-Tag 都没说 noindex 才算 true */
  indexable: boolean;
  /** 响应头 content-type */
  contentType?: string;
  /** og:title */
  ogTitle?: string;
  /** og:description */
  ogDescription?: string;
  /** og:image */
  ogImage?: string;
  /** `<meta name="twitter:card">` */
  twitterCard?: string;
  /** `<link rel="alternate" hreflang="...">` 的 hreflang 值 */
  hreflang: string[];
  /** 可见文本的词数（按空白切） */
  words: number;
}

/** 审计一个站点。纯函数：同样的输入给同样的输出，不碰网络、不读时钟。 */
export declare function audit(
  site: SiteInput,
  opts?: { preset?: Preset; query?: string; linkStatus?: Record<string, number> },
): Report;


/**
 * 站点级审计的输入 —— 抓取层产出，规则层吃它。
 *
 * 与 Rust 的 `site_map.rs` 逐字一致：两边读同一个 `site.json`。
 */
export interface SiteMap {
  /** 首页的最终 URL —— 点击深度从它算起。 */
  home: string;
  /** 抓到的每一页。 */
  pages: SitePage[];
  /** sitemap.xml 里列出的 URL（按出现顺序）。 */
  sitemapUrls?: string[];
  /** robots.txt 正文。 */
  robotsTxt?: string;
}

/** 站点里的一个页面。 */
export interface SitePage {
  /** 这一页的最终 URL（跟完重定向之后）。 */
  url: string;
  /** HTTP 状态码；未知时 0。 */
  status: number;
  /** `<title>` 的文本。 */
  title?: string;
  /** `<meta name="description">` 的内容。 */
  description?: string;
  /** `<link rel="canonical">` 的 href。 */
  canonical?: string;
  /** 这页不许索引（meta robots 或 `X-Robots-Tag` 说了 noindex）。 */
  noindex?: boolean;
  /** `<link rel="alternate">` 的 hreflang 值（按出现顺序）。 */
  hreflang?: string[];
  /** `<html lang>`。 */
  lang?: string;
  /** 这一页链到的**站内** URL。 */
  links?: string[];
  /** 可见文本。 */
  text?: string;
  /** 跳到这里之前跳了几跳（0 = 没跳）。 */
  redirectHops?: number;
  /** 跳过来的路径（第一跳在前）。 */
  redirectChain?: string[];
}

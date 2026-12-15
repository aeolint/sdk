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
export type Family = 'seo' | 'aeo';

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
}

/** 审计一个站点。纯函数：同样的输入给同样的输出，不碰网络、不读时钟。 */
export declare function audit(site: SiteInput, opts?: { preset?: Preset }): Report;

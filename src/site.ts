/**
 * 站点级审计的输入 —— 抓取层产出，规则层吃它。
 *
 * 为什么要有这一层：**抓取只写一份，判定写两份。**
 *
 * 抓取是网络活：要有 SSRF 防护、要有并发上限、要有重试与超时，
 * 而且只该写一遍（Rust CLI 与 TS 引擎各写一遍，行为迟早漂移）。
 * 判定是纯函数：两套 SDK 必须对同一个输入给出**同样的结论**，
 * 所以它得有两份，靠共享语料对账。
 *
 * 中间用 `site.json` 隔开，两边就不必互相牵扯：
 * 抓取产出它，规则读它，谁都不用知道对方怎么做的。
 *
 * 字段名与 Rust 的 `site_map.rs` 逐字一致 —— 两边读同一个 JSON 文件。
 */

import type { SiteMap, SitePage } from './types.js';

export type { SiteMap, SitePage };

/**
 * 归一化 URL，得到「同一页」的键。
 *
 * 做的事：主机名小写、去掉 www.、去掉片段、去掉末尾斜杠（根除外）。
 * 不做的事：不动路径的大小写、不动查询串。
 *
 * 为什么不动路径大小写：Google 明确说 URL **是**大小写敏感的 ——
 * `/Page` 与 `/page` 是两个不同的 URL，各有各的内容。把它当成同一个，
 * 就会漏掉"同一页有两个地址"这种真问题。
 */
export function siteKey(url: string): string {
  const withoutFragment = url.split('#')[0] ?? url;
  const schemeEnd = withoutFragment.indexOf('://');
  if (schemeEnd < 0) return withoutFragment;
  const scheme = withoutFragment.slice(0, schemeEnd);
  const rest = withoutFragment.slice(schemeEnd + 3);
  const slash = rest.indexOf('/');
  const authority = slash < 0 ? rest : rest.slice(0, slash);
  const pathAndQuery = slash < 0 ? '' : rest.slice(slash);

  let host = authority.toLowerCase();
  if (host.startsWith('www.')) host = host.slice(4);

  const q = pathAndQuery.indexOf('?');
  let path = q < 0 ? pathAndQuery : pathAndQuery.slice(0, q);
  const query = q < 0 ? '' : pathAndQuery.slice(q + 1);

  // 空的路径就是根路径 —— `https://x.com` 与 `https://x.com/` 是同一页。
  //
  // 不归一的话，首页会被抓两遍（一次是地址本身，一次是 sitemap 里的
  // 带斜杠写法），于是同一页在图里出现两次：链接图的入链数翻倍，
  // 还会报出「两页标题重复」这种根本不存在的重复。
  if (path === '') path = '/';
  else if (path.length > 1) path = path.replace(/\/+$/, '');

  let out = `${scheme}://${host}${path}`;
  if (query !== '') out += `?${query}`;
  return out;
}

/**
 * 变体键 —— 判断两个地址是不是「同一个页面的不同写法」。
 *
 * 比 {@link siteKey} 多做两件事：**去掉 www.**、**丢掉追踪参数**
 * （utm_*、gclid、fbclid 之类 —— 它们不改变内容，只改变统计）。
 */
export function variantKey(url: string): string {
  const key = siteKey(url);
  const q = key.indexOf('?');
  if (q < 0) return key;
  const base = key.slice(0, q);
  const query = key.slice(q + 1);
  const kept = query
    .split('&')
    .filter((p) => p !== '' && !isTrackingParam(p))
    .sort();
  if (kept.length === 0) return base;
  return `${base}?${kept.join('&')}`;
}

/** 这个查询参数是不是追踪参数。 */
function isTrackingParam(param: string): boolean {
  const name = (param.split('=')[0] ?? '').toLowerCase();
  if (name.startsWith('utm_')) return true;
  return [
    'gclid',
    'fbclid',
    'msclkid',
    'yclid',
    'mc_cid',
    'mc_eid',
    'igshid',
    'ref',
  ].includes(name);
}

/**
 * 这个 URL 是不是站点内部地址。
 *
 * 判据是**同一个 origin**（协议 + 主机 + 端口）—— 不是"同一个域名"：
 * `http://example.com` 与 `https://example.com` 是两个 origin，
 * 但它们其实是同一个站（协议升级是常见做法）。
 */
export function sameOrigin(a: string, b: string): boolean {
  const x = originOf(a);
  const y = originOf(b);
  return x !== undefined && y !== undefined && x === y;
}

/** URL 的 origin（小写、去掉 www.）。 */
function originOf(url: string): string | undefined {
  const schemeEnd = url.indexOf('://');
  if (schemeEnd < 0) return undefined;
  const scheme = url.slice(0, schemeEnd);
  const rest = url.slice(schemeEnd + 3);
  const host = rest.split('/')[0] ?? '';
  const bare = host.toLowerCase().startsWith('www.') ? host.slice(4).toLowerCase() : host.toLowerCase();
  return `${scheme}://${bare}`;
}

/**
 * 这个地址看起来是一个**页面**，而不是 robots.txt / llms.txt / 图片。
 *
 * 为什么要分：sitemap 列的是**要被收录的页面**。
 * 把 llms.txt 放进去是错的，要求它必须放进去也是错的。
 */
export function looksLikePage(url: string): boolean {
  const withoutQuery = url.split('?')[0] ?? url;
  const withoutFragment = withoutQuery.split('#')[0] ?? withoutQuery;
  // 只看**路径** —— 主机名里的点不是扩展名。
  //
  // 少了这一步，'https://example.com' 这种没有末尾斜杠的地址会被判成
  // 「不是页面」（'example.com' 的扩展名是 'com'）—— 首页就悄悄不进索引了，
  // 报告会说「站内没有这篇」，而其实有。
  const schemeEnd = withoutFragment.indexOf('://');
  let path = withoutFragment;
  if (schemeEnd >= 0) {
    const rest = withoutFragment.slice(schemeEnd + 3);
    const slash = rest.indexOf('/');
    path = slash < 0 ? '/' : rest.slice(slash);
  }
  const last = path.split('/').pop() ?? '';
  const dot = last.lastIndexOf('.');
  if (dot < 0) return true; // 没有扩展名 → 是页面
  const ext = last.slice(dot + 1).toLowerCase();
  return ext === 'html' || ext === 'htm';
}

/**
 * The site key — the identity of a page within a site.
 *
 * The Rust engine has the same tests (`site_map.rs`). The two must agree:
 * the key decides which pages are "the same page", so a site crawl that
 * counts the home page twice (once as `https://x.com`, once as
 * `https://x.com/`) doubles its inbound-link counts and invents
 * duplicate titles that do not exist.
 */

import { describe, expect, it } from 'vitest';

import { looksLikePage, sameOrigin, siteKey, variantKey } from '../src/site.js';

describe('siteKey', () => {
  it('lowercases the host and drops the fragment', () => {
    expect(siteKey('https://Example.COM/a/b#frag')).toBe('https://example.com/a/b');
  });

  it('drops the trailing slash and normalizes the root', () => {
    expect(siteKey('https://example.com/a/')).toBe('https://example.com/a');
    expect(siteKey('https://example.com/')).toBe('https://example.com/');
    // 空路径就是根路径 —— 这两个写法是同一页
    expect(siteKey('https://example.com')).toBe('https://example.com/');
    expect(siteKey('https://example.com')).toBe(siteKey('https://example.com/'));
  });

  it('keeps the case of the path', () => {
    // Google 说 URL 大小写敏感 —— 两个不同的页
    expect(siteKey('https://example.com/Page')).not.toBe(siteKey('https://example.com/page'));
  });
});

describe('variantKey', () => {
  it('drops the tracking params', () => {
    expect(variantKey('https://example.com/a?utm_source=x&id=3')).toBe(
      variantKey('https://example.com/a?id=3'),
    );
  });

  it('drops www', () => {
    expect(variantKey('https://www.example.com/a')).toBe(variantKey('https://example.com/a'));
    expect(siteKey('https://www.example.com/a')).toBe(siteKey('https://example.com/a'));
  });
});

describe('sameOrigin', () => {
  it('ignores www and the path', () => {
    expect(sameOrigin('https://example.com/a', 'https://www.example.com/b')).toBe(true);
    expect(sameOrigin('https://example.com/a', 'https://other.com/b')).toBe(false);
  });
});

describe('looksLikePage', () => {
  it('a URL without a trailing slash is still a page', () => {
    // 主机名里的点不是扩展名 —— 少了这一步，首页会悄悄不进索引
    expect(looksLikePage('https://example.com')).toBe(true);
    expect(looksLikePage('https://aeolint.github.io')).toBe(true);
    expect(looksLikePage('https://example.com/')).toBe(true);
    expect(looksLikePage('http://127.0.0.1:8099')).toBe(true);
    expect(looksLikePage('https://example.com/a/b')).toBe(true);
    // 有别的扩展名的不是页面
    expect(looksLikePage('https://example.com/llms.txt')).toBe(false);
    expect(looksLikePage('https://example.com/a.png')).toBe(false);
    expect(looksLikePage('https://example.com/a.htm?x=1')).toBe(true);
    expect(looksLikePage('https://example.com/a.html')).toBe(true);
  });
});

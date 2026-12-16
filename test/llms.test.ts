/**
 * The llms.txt link extraction.
 *
 * `extractLlmsLinks` is the reconciliation contract between the two
 * engines: the TypeScript one and the Rust one must return the same list
 * for the same body. A link that one engine checks and the other does not
 * would produce two different reports for one site.
 *
 * The Rust side has the mirror-image test in
 * `aeolint/aeolint/crates/aeolint/tests/llms.rs` — the cases below are the
 * same cases, with the same expectations.
 */

import { describe, expect, it } from 'vitest';

import { extractLlmsLinks } from '../src/page.js';

describe('the links of an llms.txt', () => {
  it('finds the links of a well-formed file', () => {
    const body = [
      '# Example',
      '',
      '> An example site.',
      '',
      '## Docs',
      '- [Getting started](https://example.com/docs/start): how to begin.',
      '- [Pricing](https://example.com/pricing): plans and limits.',
      '',
    ].join('\n');

    expect(extractLlmsLinks(body)).toEqual([
      'https://example.com/docs/start',
      'https://example.com/pricing',
    ]);
  });

  it('preserves the order of first appearance', () => {
    const body = '- [B](https://example.com/b)\n- [A](https://example.com/a)\n';
    expect(extractLlmsLinks(body)).toEqual([
      'https://example.com/b',
      'https://example.com/a',
    ]);
  });

  it('lists a duplicated link once', () => {
    const body = '- [One](https://example.com/a): x\n- [One again](https://example.com/a): y\n';
    expect(extractLlmsLinks(body)).toEqual(['https://example.com/a']);
  });

  it('counts a link in prose too', () => {
    // An llms.txt may mention a page in a sentence rather than in a list
    // item, and that page is still one the file claims exists.
    const body = 'See [the guide](https://example.com/guide) for details.\n';
    expect(extractLlmsLinks(body)).toEqual(['https://example.com/guide']);
  });

  it('does not count a link inside a code fence', () => {
    const body = [
      '# Example',
      '',
      '```markdown',
      '- [Not a link](https://example.com/fake)',
      '```',
      '',
      '- [A real one](https://example.com/real): yes.',
      '',
    ].join('\n');

    expect(extractLlmsLinks(body)).toEqual(['https://example.com/real']);
  });

  it('has no links when there are none', () => {
    expect(extractLlmsLinks('# Example\n\n> Just a summary.\n')).toEqual([]);
    expect(extractLlmsLinks('')).toEqual([]);
  });
});

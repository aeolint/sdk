# @aeolint/core

> AEOLint — The all-in-one linter for SEO, AEO and GEO. The TypeScript rule engine.

The rule engine of [AEOLint](https://github.com/aeolint/aeolint), as a
dependency-free TypeScript package. The Rust CLI, the webapp worker and the
MCP server all audit through the same rules.

## Install

```bash
npm install @aeolint/core
```

## Use

```ts
import { audit } from '@aeolint/core';

const report = audit({
  target: 'https://example.com/',
  page: {
    url: 'https://example.com/',
    status: 200,
    headers: {},
    body: html,
  },
  resources: {
    robots: { url: 'https://example.com/robots.txt', status: 200, headers: {}, body: robotsTxt },
    sitemap: { url: 'https://example.com/sitemap.xml', status: 200, headers: {}, body: sitemapXml },
    llms: { url: 'https://example.com/llms.txt', status: 200, headers: {}, body: llmsTxt },
  },
});

console.log(report.score, report.grade);
for (const f of report.findings) {
  console.log(`[${f.severity}] ${f.rule}: ${f.message}`);
}
```

`audit` is a **pure function**: it never touches the network and never reads
the clock. Fetching is the caller's job — which is what lets the same engine
run in a browser, in a Cloudflare Worker, in CI and in Node.

### Presets

```ts
audit(site);                       // recommended — every rule
audit(site, { preset: 'seo' });    // the 13 technical SEO rules only
audit(site, { preset: 'aeo' });    // the 15 AEO / GEO rules only
```

### The report

```ts
interface Report {
  score: number;        // 0-100
  grade: string;        // 'A' | 'B' | 'C' | 'D' | 'F'
  counts: { error: number; warning: number; info: number };
  findings: Finding[];  // sorted by severity
  rulesTotal: number;   // how many rules this preset covers
  rulesChecked: number; // how many rules actually ran
}
```

## The rules

28 rules in two families. The ids are the reconciliation contract: they are
byte-identical to the Rust engine's and to the rule table on
[aeolint.dev](https://aeolint.dev).

| Family | Rules |
|---|---|
| `seo` | `title-missing`, `title-length`, `description-missing`, `description-length`, `h1-missing`, `h1-multiple`, `heading-order`, `canonical-missing`, `canonical-invalid`, `robots-missing`, `sitemap-missing`, `img-alt-missing`, `opengraph-missing` |
| `aeo` | `ai-crawler-blocked`, `ai-crawler-not-allowed`, `ai-crawlers-robots-missing`, `llms-txt-missing`, `llms-txt-empty`, `llms-txt-title-missing`, `llms-txt-summary-missing`, `llms-txt-links-missing`, `llms-txt-link-format`, `jsonld-missing`, `jsonld-invalid`, `jsonld-type-suboptimal`, `content-thin`, `question-headings-missing`, `tldr-missing` |

`RULES` and `RULE_IDS` are exported for UIs that want to render the whole
table rather than only the findings.

## Two engines, one corpus

The Rust CLI keeps its own engine. The two are kept honest by a
**reconciliation corpus**: `fixtures/corpus.json` holds one case per rule
plus a few negative ones, and both engines run it and compare the rule id
sets. A case looks like this:

```json
{
  "id": "no-title",
  "html": "<html>…</html>",
  "robots": null,
  "sitemap": null,
  "llms": null,
  "expect": ["seo/title-missing"]
}
```

`expect` is the **set** of rule ids the case must fire — order does not
matter. The Rust test lives in the CLI repo and reads this same file.

The TypeScript side reads it in `test/corpus.test.ts`.

## HTML parsing

The SDK ships its own parser (`src/html.ts`) instead of pulling in
`parse5` or `node-html-parser`. The reasons:

- The rules only ever select **by tag name** (`title`, `meta`, `link`,
  `img`, `p`, `script`, `body`, `html`, `h1`..`h6`) — no class, id,
  attribute or descendant combinators anywhere.
- **Zero runtime dependencies** keeps the package small enough to ship to
  an agent, a CI job or a Worker without a dependency tree.

The parser follows html5ever's behaviour where the rules can observe it:
implied `<html>` / `<head>` / `<body>` elements, RCDATA vs raw-text
content, entity decoding, heading sibling rules and the end-tag walk. It is
not a complete HTML5 parser — foreign content (`<svg>`, `<math>`) is not
implemented — but it agrees with the Rust engine on every realistic page.

## Development

```bash
npm install
npm test              # vitest
npx tsc --noEmit      # typecheck
npm run build         # tsc -> dist/, plus the contract projection
```

`src/types.ts` is the **contract** and is not edited. It ends with an
implementation-less `export function audit(...)` signature, which TypeScript
only accepts inside a `.d.ts` file. `scripts/gen-types.mjs` projects the
contract into `build/types.d.ts` (compile time) and
`scripts/finalize-types.mjs` folds the path alias back into a relative
import (publish time), so the published package is self-contained.

## License

MIT OR Apache-2.0

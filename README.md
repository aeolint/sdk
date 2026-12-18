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
audit(site, { preset: 'seo' });    // the 16 technical SEO rules only
audit(site, { preset: 'aeo' });    // the 15 AEO / GEO rules only
```

### The report

```ts
interface Report {
  version: string;      // the engine version
  target: string;       // what was audited
  preset: string;       // which rule set ran
  score: number;        // 0-100
  grade: string;        // 'A' | 'B' | 'C' | 'D' | 'F'
  counts: { error: number; warning: number; info: number };
  rulesTotal: number;   // how many rules this preset covers
  rulesChecked: number; // how many rules actually ran
  response: { status: number; headers: Record<string, string> };
  page: PageInfo;       // what the page is
  findings: Finding[];  // sorted by severity
}
```

**这个形状与 Rust CLI 的 `--json` 逐字一致** —— 字段名、字段顺序、值都一样。

## The rules

39 page rules in two families, plus 16 site-level rules in a third. The ids are
the reconciliation contract: they are byte-identical to the Rust engine's and
to the rule table on [aeolint.dev](https://aeolint.dev).

| Family | Rules |
|---|---|
| `seo` | `title-missing`, `title-length`, `description-missing`, `description-length`, `h1-missing`, `h1-multiple`, `heading-order`, `canonical-missing`, `canonical-invalid`, `robots-missing`, `sitemap-missing`, `img-alt-missing`, `opengraph-missing`, `http-status`, `x-robots-tag`, `link-canonical-conflict` |
| `aeo` | `ai-crawler-blocked`, `ai-crawler-not-allowed`, `ai-crawlers-robots-missing`, `llms-txt-missing`, `llms-txt-empty`, `llms-txt-title-missing`, `llms-txt-summary-missing`, `llms-txt-links-missing`, `llms-txt-link-format`, `jsonld-missing`, `jsonld-invalid`, `jsonld-type-suboptimal`, `content-thin`, `question-headings-missing`, `tldr-missing` |
| `site` | `orphan-page`, `unreachable-page`, `deep-page`, `hub-page`, `sitemap-noindex`, `sitemap-dead-url`, `sitemap-unlisted`, `soft-404`, `redirect-chain`, `canonical-invalid-target`, `canonical-noindex-conflict`, `hreflang-not-self-referencing`, `duplicate-title`, `duplicate-description`, `url-variant-duplicate`, `robots-syntax` |

### The site family needs a site, not a page

The `site` rules answer questions that only exist at the scale of a whole
site: is any page linked to at all, how deep is it, does the sitemap match the
site. So they read a **site map** instead of a page:

```ts
const report = audit(site, {
  siteMap: {
    home: 'https://example.com/',
    pages: [
      {
        url: 'https://example.com/',
        status: 200,
        title: 'Example',
        links: ['https://example.com/docs/'],
      },
    ],
    sitemapUrls: ['https://example.com/'],
  },
});
```

The map is what the crawl writes to `site.json` — the Rust CLI's `scan`
command produces exactly this file. **The crawl is written once; the verdict
is written twice** (once per engine), because the crawl is network work and
the verdict has to be the same on both sides.

Without a site map the site rules do not run. That is not "no findings" —
it is "not asked". The report carries a `site` block (`pages`, `checked`,
`fired`) whenever a scan happened.

`SITE_RULES` is exported separately from `RULES`: the site rules have their
own denominator, and mixing them into one list would make "N of M rules
fired" mean different things depending on what was scanned.

Three of the SEO rules read the **response headers**, not the body — that is
why `Fetched` carries `status` and `headers`:

| Rule | Severity | What it checks |
|---|---|---|
| `seo/http-status` | Error | The final response status is 2xx — auditing a 404 audits the error page. |
| `seo/x-robots-tag` | Info | The `X-Robots-Tag` header does not say `noindex` / `nofollow` — and if it does while the markup claims to be indexable, it says so. |
| `seo/link-canonical-conflict` | Error | The `Link: rel=canonical` header and the page's `<link rel="canonical">` name the same URL. |

`RULES`, `RULE_IDS` and `SITE_RULES` are exported for UIs that want to render
the whole table rather than only the findings.

## Two engines, one corpus

The Rust CLI keeps its own engine. The two are kept honest by a
**reconciliation corpus**: `fixtures/corpus.json` holds one case per rule
plus a few negative ones, and both engines run it and compare the rule id
sets — the severities too, and (for the site cases) the **messages verbatim**:
two engines that say different things in the report contradict each other.

The corpus also pins the **report shape** (`expectReport`): both engines
serialize their own report and compare it against the shared expectation,
field for field. That is what keeps the two CLIs' `--json` output
interchangeable — a CI gate written against one works against the other. A case looks like this:

```json
{
  "id": "no-title",
  "html": "<html>…</html>",
  "robots": null,
  "sitemap": null,
  "llms": null,
  "status": 200,
  "headers": {},
  "expect": ["seo/title-missing"]
}
```

`expect` is the **set** of rule ids the case must fire — order does not
matter. `status` and `headers` feed the response-header rules.

A case may also carry a `severities` map. When it does, **both** engines
compare the severity as well as the id — so a rule that changes level on
one side only cannot slip through:

```json
{
  "id": "aeo/llms-txt-missing",
  "…": "…",
  "expect": ["aeo/llms-txt-missing"],
  "severities": { "aeo/llms-txt-missing": "info" }
}
```

The Rust test lives in the CLI repo and reads this same file.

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
npm run build         # tsc -> dist/, plus the contract copy
```

`src/types.d.ts` is the **contract** and is not edited. It is a `.d.ts`
declaration file, so the implementation-less `export declare function
audit(...)` signature compiles as-is — no path alias, no code generation.
`scripts/copy-contract.mjs` copies the one file `tsc` does not emit into
`dist/`, so the published package is self-contained.

## License

MIT OR Apache-2.0

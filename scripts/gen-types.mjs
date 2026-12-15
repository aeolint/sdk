#!/usr/bin/env node
/**
 * Wire the contract (`src/types.ts`) into the build.
 *
 * `src/types.ts` is the contract and must not be edited. It ends with an
 * implementation-less `export function audit(...): Report;` — a signature
 * TypeScript only accepts inside a `.d.ts` file. In a `.ts` file it is an
 * overload signature and the compiler demands an implementation in the same
 * file, which would mean editing the contract.
 *
 * Two steps, both mechanical:
 *
 * 1. **Compile-time.** `src/types.ts` is projected into `build/types.d.ts`
 *    with the signature rewritten to `export declare function ...`, which is
 *    the legal ambient form. `tsconfig.json` maps the `aeolint-contract`
 *    specifier to that file, so every import in the SDK reads the contract.
 *    There is exactly one copy of the shapes and it lives in `src/types.ts`.
 *
 * 2. **Publish-time.** The alias would leak into the published `.d.ts`
 *    files, so after `tsc` we rewrite `aeolint-contract` back to
 *    `./types.js` and copy the generated declaration to `dist/types.d.ts`.
 *    Consumers then get a self-contained package.
 *
 * Run: `node scripts/gen-types.mjs` (compile-time) and
 *      `node scripts/finalize-types.mjs` (publish-time).
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

const source = readFileSync(join(root, 'src', 'types.ts'), 'utf8');

// The contract's `audit` signature becomes `declare function` in a .d.ts.
const ambient = source.replace(
  /^export function (audit\b[\s\S]*?;)$/m,
  (_match, sig) => `export declare function ${sig}`,
);

if (ambient === source) {
  console.error('gen-types: could not find the `audit` signature in src/types.ts');
  process.exit(1);
}

const outDir = join(root, 'build');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'types.d.ts'), ambient, 'utf8');
console.log('gen-types: wrote build/types.d.ts');

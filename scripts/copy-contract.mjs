#!/usr/bin/env node
/**
 * Copy the contract declaration into `dist/`.
 *
 * The contract lives in `src/types.d.ts` — a declaration file, so `tsc` reads
 * it but never emits it. The published package still needs it: `dist/*.d.ts`
 * files import from `./types.js`, which resolves to `dist/types.d.ts`.
 *
 * That is the whole job: one file, copied verbatim. It used to be two
 * scripts and a `paths` alias, because `src/types.ts` ended in an
 * implementation-less `export function audit(...)` — a signature TypeScript
 * only accepts inside a `.d.ts`. The file is a `.d.ts` now, so the compiler
 * is happy and this copy is all that is left.
 *
 * Run: `node scripts/copy-contract.mjs` (after `tsc`).
 */

import { copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

copyFileSync(join(root, 'src', 'types.d.ts'), join(root, 'dist', 'types.d.ts'));
console.log('copy-contract: wrote dist/types.d.ts');

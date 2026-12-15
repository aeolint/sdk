#!/usr/bin/env node
/**
 * Make the published type declarations self-contained.
 *
 * While compiling, the contract is reached through the `aeolint-contract`
 * path alias (see `scripts/gen-types.mjs`). That alias must not leak into
 * the published package: a consumer installing `@aeolint/core` has no
 * tsconfig mapping for it.
 *
 * So after `tsc` we:
 *   - rewrite `aeolint-contract` back to `./types.js` in every emitted
 *     `.d.ts` (and the relative form `../types.js` for files under
 *     `dist/rules/`), and
 *   - copy the generated contract declaration to `dist/types.d.ts`.
 *
 * Run: `node scripts/finalize-types.mjs` (after `tsc`).
 */

import { copyFileSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dist = join(root, 'dist');
const build = join(root, 'build');

/** Every `.d.ts` file under `dist/`, recursively. */
function collectDeclarations(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectDeclarations(full));
    } else if (entry.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
}

let rewritten = 0;
for (const file of collectDeclarations(dist)) {
  const original = readFileSync(file, 'utf8');
  // The alias must point at the contract *relative to this declaration*.
  const rel = relative(dirname(file), join(dist, 'types.d.ts')).split(sep).join('/');
  const specifier = rel.startsWith('.') ? rel : `./${rel}`;
  const updated = original.replace(/(['"])aeolint-contract\1/g, `$1${specifier}$1`);
  if (updated !== original) {
    writeFileSync(file, updated, 'utf8');
    rewritten += 1;
  }
}

copyFileSync(join(build, 'types.d.ts'), join(dist, 'types.d.ts'));
console.log(`finalize-types: rewrote ${rewritten} declaration file(s), wrote dist/types.d.ts`);

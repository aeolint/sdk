/**
 * The unified finding type produced by every rule.
 *
 * The shape mirrors the Rust `finding.rs`, with the field names the
 * TypeScript contract (`src/types.ts`) uses.
 */

import type { Family, Finding, Severity } from 'aeolint-contract';

export type { Family, Finding, Severity };

/** Severity ordering used when sorting findings: error first. */
export const SEVERITY_ORDER: Record<Severity, number> = {
  error: 0,
  warning: 1,
  info: 2,
};

/** Build a finding, mirroring Rust's `Finding::new`. */
export function finding(
  rule: string,
  family: Family,
  severity: Severity,
  message: string,
  fix: string,
): Finding {
  return { rule, family, severity, message, fix };
}

/** Attach an illustrative snippet to a finding. */
export function withExample(f: Finding, example: string): Finding {
  return { ...f, example };
}

/** Attach a pointer to where the problem lives. */
export function withLocation(f: Finding, location: string): Finding {
  return { ...f, location };
}

/** Sort findings by severity, keeping the original order within a severity. */
export function sortBySeverity(findings: Finding[]): Finding[] {
  return findings
    .map((f, index) => ({ f, index }))
    .sort((a, b) => {
      const d = SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity];
      return d !== 0 ? d : a.index - b.index;
    })
    .map((entry) => entry.f);
}

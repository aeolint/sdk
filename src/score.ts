/**
 * Scoring: turn a set of findings into a 0-100 score and a grade.
 *
 * Ported from the Rust `score.rs`. Errors weigh 8 points, warnings 3 points
 * and infos 1 point, each capped so a single category can never wipe out the
 * whole budget.
 */

import type { Finding, Severity } from 'aeolint-contract';

/** The result of scoring one audit. */
export interface Score {
  /** 0 (broken) .. 100 (perfect). */
  value: number;
  /** Letter grade derived from `value`. */
  grade: string;
  /** Number of errors. */
  errors: number;
  /** Number of warnings. */
  warnings: number;
  /** Number of info findings. */
  infos: number;
}

/** Compute the 0-100 score. */
export function score(findings: Finding[]): Score {
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const infos = findings.filter((f) => f.severity === 'info').length;

  const penalty =
    Math.min(errors * 8, 60) + Math.min(warnings * 3, 25) + Math.min(infos, 10);

  const value = Math.max(0, 100 - penalty);
  const grade =
    value >= 90 ? 'A' : value >= 80 ? 'B' : value >= 70 ? 'C' : value >= 60 ? 'D' : 'F';

  return { value, grade, errors, warnings, infos };
}

/** Count findings by severity. */
export function countBySeverity(findings: Finding[]): {
  error: number;
  warning: number;
  info: number;
} {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const f of findings) counts[f.severity as Severity] += 1;
  return counts;
}

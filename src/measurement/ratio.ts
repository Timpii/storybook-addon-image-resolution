// Pure resolution ratios and classification. Thresholds are always passed in;
// `defaultThresholds` holds the built-in values (PLAN.md, "Defaults").

import type { Size } from './types.ts';

export interface AxisRatios {
  /** Resource pixels / required pixels × 100, per axis. 100 is an exact match. */
  readonly height: number;
  readonly width: number;
}

export interface ResolutionRatios {
  readonly ratios: AxisRatios;
  /** Painted CSS pixels × device pixel ratio, unrounded. */
  readonly required: Size;
  /** The smallest whole-pixel resource that reaches 100% on both axes. */
  readonly suggested: Size;
}

export function resolutionRatios(
  resource: Size,
  painted: Size,
  dpr: number,
): ResolutionRatios {
  const required = { height: painted.height * dpr, width: painted.width * dpr };
  return {
    ratios: {
      height: (resource.height / required.height) * 100,
      width: (resource.width / required.width) * 100,
    },
    required,
    suggested: { height: Math.ceil(required.height), width: Math.ceil(required.width) },
  };
}

export interface ThresholdPair {
  readonly error: number;
  readonly warning: number;
}

export interface Thresholds {
  /** Percentages above 100. A finding needs `ratio > threshold`. */
  readonly oversized: ThresholdPair;
  /** Percentages below 100. A finding needs `ratio < threshold`. */
  readonly undersized: ThresholdPair;
}

/**
 * Built-in defaults (decided 2026-11-19). Undersized error is the
 * Lighthouse fail line (75%); the oversized values are exact reciprocals of the
 * undersized ones (100 / 0.9 ≈ 111.1%, 100 / 0.75 ≈ 133.3%).
 */
export const defaultThresholds: Thresholds = {
  oversized: { error: 100 / 0.75, warning: 100 / 0.9 },
  undersized: { error: 75, warning: 90 },
};

export type Severity = 'error' | 'pass' | 'warning';
export type Direction = 'match' | 'oversized' | 'undersized';

export interface AxisClassification {
  readonly direction: Direction;
  readonly severity: Severity;
}

/** To one decimal, as every percentage is shown (`formatPercent`). */
const shown = (value: number): number => Math.round(value * 10) / 10;

/**
 * Classifies one axis. Following the Lighthouse convention, a value exactly on a
 * threshold passes, so every comparison is strict. Values are compared as shown, to
 * one decimal: a ratio shown as 75% is on a 75% threshold, and floating-point noise
 * at fractional DPRs (133.33333333333331 for an exact 4/3) does not tip it over.
 */
export function classifyRatio(raw: number, thresholds: Thresholds): AxisClassification {
  const ratio = shown(raw);
  const undersized = {
    error: shown(thresholds.undersized.error),
    warning: shown(thresholds.undersized.warning),
  };
  const oversized = {
    error: shown(thresholds.oversized.error),
    warning: shown(thresholds.oversized.warning),
  };
  if (ratio < 100) {
    const { error, warning } = undersized;
    if (ratio < error) {
      return { direction: 'undersized', severity: 'error' };
    }
    return { direction: 'undersized', severity: ratio < warning ? 'warning' : 'pass' };
  }
  if (ratio > 100) {
    const { error, warning } = oversized;
    if (ratio > error) {
      return { direction: 'oversized', severity: 'error' };
    }
    return { direction: 'oversized', severity: ratio > warning ? 'warning' : 'pass' };
  }
  return { direction: 'match', severity: 'pass' };
}

const severityRank: Record<Severity, number> = { error: 2, pass: 0, warning: 1 };

/**
 * Aggregation (decided 2026-11-19): the summary takes the worse severity.
 * When both axes are equally severe, the axis further from 100% on a logarithmic
 * scale gives the direction, so 50% and 200% count as equally far.
 */
export function summarize(
  ratios: AxisRatios,
  thresholds: Thresholds,
): AxisClassification & { readonly axis: 'height' | 'width' } {
  const width = classifyRatio(ratios.width, thresholds);
  const height = classifyRatio(ratios.height, thresholds);
  const widthRank = severityRank[width.severity];
  const heightRank = severityRank[height.severity];
  if (widthRank !== heightRank) {
    return widthRank > heightRank
      ? { ...width, axis: 'width' }
      : { ...height, axis: 'height' };
  }
  const widthDistance = Math.abs(Math.log(ratios.width / 100));
  const heightDistance = Math.abs(Math.log(ratios.height / 100));
  return heightDistance > widthDistance
    ? { ...height, axis: 'height' }
    : { ...width, axis: 'width' };
}

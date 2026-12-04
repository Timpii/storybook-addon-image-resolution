// Pure assessment and report assembly. The same report feeds overlays, the results
// panel and the automated inspection API (PLAN.md, "Automated inspection API").
//
// Severity across axes: the worse axis decides (`summarize` in ratio.ts). Each axis
// keeps its own classification in the report, so the rule can change later without
// losing information.

import type { ImageMeasurement, MeasuredImage, UnmeasuredImage } from './measure.ts';
import {
  type AxisClassification,
  classifyRatio,
  type Direction,
  type Severity,
  summarize,
  type Thresholds,
} from './ratio.ts';
import type { SrcsetCandidate } from './srcset.ts';
import type { Size } from './types.ts';
import { noneUninspected, type Uninspected } from './uninspected.ts';

/** Stable finding codes for assessed images. */
export type ResolutionCode =
  | 'resolution-ok'
  | 'resolution-oversized'
  | 'resolution-undersized';

/** Stable codes for images without a resolution assessment. */
export type UnassessedCode = UnmeasuredImage['status'];

export type Axis = 'height' | 'width';

export interface Assessment {
  readonly axes: {
    readonly height: AxisClassification;
    readonly width: AxisClassification;
  };
  /** The axis that decided the summary. */
  readonly axis: Axis;
  readonly code: ResolutionCode;
  readonly direction: Direction;
  readonly explanation: string;
  readonly severity: Severity;
}

export interface AssessedEntry {
  readonly assessment: Assessment;
  readonly id: string;
  readonly kind: 'assessed';
  readonly measurement: MeasuredImage;
}

export interface UnassessedEntry {
  readonly code: UnassessedCode;
  readonly explanation: string;
  readonly id: string;
  /** `not-applicable` for scalable sources; `unassessed` for everything else. */
  readonly kind: 'not-applicable' | 'unassessed';
  readonly measurement: UnmeasuredImage;
}

export type ReportEntry = AssessedEntry | UnassessedEntry;

export interface ReportContext {
  readonly dpr: number;
  readonly thresholds: Thresholds;
  /** Viewport in CSS pixels. */
  readonly viewport: Size;
}

export interface ReportSummary {
  readonly error: number;
  readonly notApplicable: number;
  /** Hidden, zero-size, and lazy images not loaded because they are out of view. */
  readonly notRendered: number;
  readonly pass: number;
  readonly total: number;
  /** Unassessed images that are rendered: loading, broken, unavailable, no source. */
  readonly unassessed: number;
  readonly warning: number;
}

/**
 * Codes of images the page does not show: not rendered, rendered without an area, or
 * lazy and not loaded because they are out of view (an inactive carousel slide, a
 * mobile-only image). Nothing to judge (the user, 2026-11-23); counted on their own.
 */
const notRenderedCodes: readonly UnassessedCode[] = ['deferred', 'hidden', 'zero-size'];

export const isNotRendered = (entry: ReportEntry): boolean =>
  entry.kind === 'unassessed' && notRenderedCodes.includes(entry.code);

export interface Report {
  readonly context: ReportContext;
  readonly entries: readonly ReportEntry[];
  /** Increases with every report from one source; a lower revision is stale. */
  readonly revision: number;
  readonly summary: ReportSummary;
  /** Image content under the root that v1 does not inspect. */
  readonly uninspected: Uninspected;
}

/** At most one decimal, without a trailing `.0`. */
export function formatPercent(value: number): string {
  return `${Math.round(value * 10) / 10}%`;
}

const formatPixels = (value: number): string => `${Math.round(value * 10) / 10} px`;

/**
 * A device pixel ratio to at most two decimals, without trailing zeros: `1.1` at 110%
 * zoom (reported as 1.100000023841858), `1.25`, `2`.
 */
export function formatDpr(value: number): string {
  return `${Math.round(value * 100) / 100}`;
}

const codes: Record<Direction, ResolutionCode> = {
  match: 'resolution-ok',
  oversized: 'resolution-oversized',
  undersized: 'resolution-undersized',
};

function explain(
  measurement: MeasuredImage,
  thresholds: Thresholds,
  axis: Axis,
  { direction, severity }: AxisClassification,
): string {
  const { ratios, required } = measurement.ratios;
  const dpr = formatDpr(measurement.dpr);
  const need = `the ${formatPixels(required[axis])} needed at DPR ${dpr}`;
  const ratio = formatPercent(ratios[axis]);
  if (severity === 'pass') {
    return (
      `Within thresholds: width ${formatPercent(ratios.width)} and height ` +
      `${formatPercent(ratios.height)} of the resolution needed at DPR ${dpr}.`
    );
  }
  if (direction === 'undersized') {
    const limit = formatPercent(thresholds.undersized[severity]);
    return `Undersized: ${axis} is ${ratio} of ${need}, below the ${limit} ${severity} threshold.`;
  }
  const limit = formatPercent(thresholds.oversized[severity]);
  const hint = measurement.selection
    ? ` A smaller srcset candidate would cover it: ${candidateText(measurement.selection.closer)}.`
    : '';
  return `Oversized: ${axis} is ${ratio} of ${need}, above the ${limit} ${severity} threshold.${hint}`;
}

/** `r400.png (400w)`: the URL's last path segment and the descriptor as written. */
export function candidateText(candidate: SrcsetCandidate): string {
  let name = candidate.url;
  try {
    name = new URL(candidate.url).pathname.split('/').pop() || candidate.url;
  } catch {
    // Keep the URL as written.
  }
  const { descriptor } = candidate;
  if (descriptor.kind === 'width') {
    return `${name} (${descriptor.value}w)`;
  }
  return `${name} (${descriptor.kind === 'density' ? descriptor.value : 1}x)`;
}

export function assess(measurement: MeasuredImage, thresholds: Thresholds): Assessment {
  const { ratios } = measurement.ratios;
  const summary = summarize(ratios, thresholds);
  return {
    axes: {
      height: classifyRatio(ratios.height, thresholds),
      width: classifyRatio(ratios.width, thresholds),
    },
    axis: summary.axis,
    code: summary.severity === 'pass' ? 'resolution-ok' : codes[summary.direction],
    direction: summary.direction,
    explanation: explain(measurement, thresholds, summary.axis, summary),
    severity: summary.severity,
  };
}

export interface IdentifiedMeasurement {
  readonly id: string;
  readonly measurement: ImageMeasurement;
}

function toEntry(
  { id, measurement }: IdentifiedMeasurement,
  thresholds: Thresholds,
): ReportEntry {
  if (measurement.status === 'measured') {
    return {
      assessment: assess(measurement, thresholds),
      id,
      kind: 'assessed',
      measurement,
    };
  }
  return {
    code: measurement.status,
    explanation: measurement.reason,
    id,
    kind: measurement.status === 'not-applicable' ? 'not-applicable' : 'unassessed',
    measurement,
  };
}

function summarizeEntries(entries: readonly ReportEntry[]): ReportSummary {
  const summary = {
    error: 0,
    notApplicable: 0,
    notRendered: 0,
    pass: 0,
    total: 0,
    unassessed: 0,
    warning: 0,
  };
  for (const entry of entries) {
    summary.total += 1;
    if (entry.kind === 'assessed') {
      summary[entry.assessment.severity] += 1;
    } else if (entry.kind === 'not-applicable') {
      summary.notApplicable += 1;
    } else if (isNotRendered(entry)) {
      summary.notRendered += 1;
    } else {
      summary.unassessed += 1;
    }
  }
  return summary;
}

/** Entries keep the given order, which callers make document order. */
export function buildReport(
  measurements: readonly IdentifiedMeasurement[],
  context: ReportContext,
  revision: number,
  uninspected: Uninspected = noneUninspected,
): Report {
  const entries = measurements.map((item) => toEntry(item, context.thresholds));
  return { context, entries, revision, summary: summarizeEntries(entries), uninspected };
}

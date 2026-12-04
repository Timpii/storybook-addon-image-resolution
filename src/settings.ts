// Pure settings logic: parsing, validation and precedence. No DOM, no Storybook.
//
// Precedence (PLAN.md, "Settings and state"): built-in defaults, then
// `parameters.imageResolution.defaults` (Storybook already merges project, component
// and story parameters), then the user's `imageResolution` global.
//
// Valid ranges and ordering (decided 2026-11-19):
// - Undersized thresholds: 1–99%. Oversized thresholds: 101–400%. 100% is the
//   ideal match, not a tolerance, so it is in neither range.
// - An error threshold is never milder than its warning threshold: undersized
//   error ≤ warning, oversized error ≥ warning. Equal values are allowed and mean
//   that every finding in that direction is an error.
// A value out of range is dropped with a warning. A layer that would put a pair out
// of order is ignored for that pair, so the last valid pair stays.

import {
  defaultThresholds,
  type ThresholdPair,
  type Thresholds,
} from './measurement/ratio.ts';
import { isRecord, oneDecimal } from './util.ts';

/** Sparse thresholds as a user or a story may state them. */
export interface ThresholdsInput {
  oversized?: Partial<ThresholdPair>;
  undersized?: Partial<ThresholdPair>;
}

/** The shape of the `imageResolution` global and of `parameters.imageResolution.defaults`. */
export interface ImageResolutionInput {
  /** Inspection on or off. Missing means off. */
  enabled?: boolean;
  /** What an overlay label shows. Missing means the deciding ratio. */
  labels?: LabelMode;
  /** Which images get an overlay box. Missing means all. */
  overlays?: OverlayMode;
  thresholds?: ThresholdsInput;
}

/**
 * - `all`: every inspected image.
 * - `findings`: errors, warnings and unassessed images (as the panel's default
 *   filter), so unfinished images stay visible.
 * - `off`: none.
 * A highlighted image keeps its box in every mode.
 */
export type OverlayMode = 'all' | 'findings' | 'off';

export const overlayModes: readonly OverlayMode[] = ['all', 'findings', 'off'];

/**
 * - `ratio`: the ratio of the axis that decided the status (`✕ 50%`).
 * - `axes`: both axes (`✕ W 50% H 100%`).
 * Unassessed images show their status either way.
 */
export type LabelMode = 'axes' | 'ratio';

export const labelModes: readonly LabelMode[] = ['ratio', 'axes'];

export interface ImageResolutionParameters {
  defaults?: ImageResolutionInput;
  /** True turns the addon off for the story, whatever the user's settings. */
  disable?: boolean;
}

export interface ResolvedSettings {
  readonly enabled: boolean;
  readonly labels: LabelMode;
  readonly overlays: OverlayMode;
  readonly thresholds: Thresholds;
}

export type Direction = keyof Thresholds;
export type Level = keyof ThresholdPair;
export type Warn = (message: string) => void;

export const ranges: Record<Direction, { readonly max: number; readonly min: number }> = {
  oversized: { max: 400, min: 101 },
  undersized: { max: 99, min: 1 },
};

const directions: readonly Direction[] = ['undersized', 'oversized'];

/** Why a threshold value is invalid, or undefined when it is valid. */
function thresholdProblem(direction: Direction, value: unknown): string | undefined {
  const { max, min } = ranges[direction];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'must be a finite number';
  }
  if (value < min || value > max) {
    return `must be between ${min} and ${max}`;
  }
  return undefined;
}

/** Why a pair is out of order, or undefined when it is in order. */
function orderProblem(direction: Direction, pair: ThresholdPair): string | undefined {
  if (direction === 'undersized' && pair.error > pair.warning) {
    return 'the undersized error threshold must not be above the warning threshold';
  }
  if (direction === 'oversized' && pair.error < pair.warning) {
    return 'the oversized error threshold must not be below the warning threshold';
  }
  return undefined;
}

function sanitizePair(
  direction: Direction,
  input: unknown,
  warn: Warn,
  where: string,
): Partial<ThresholdPair> | undefined {
  if (!isRecord(input)) {
    warn(`${where} is not an object and was ignored.`);
    return undefined;
  }
  const out: { -readonly [L in Level]?: number } = {};
  for (const [key, value] of Object.entries(input)) {
    if (key !== 'warning' && key !== 'error') {
      warn(`${where}.${key} is not a known threshold and was ignored.`);
      continue;
    }
    const problem = thresholdProblem(direction, value);
    if (problem) {
      warn(`${where}.${key} ${problem}; it was ignored.`);
    } else {
      out[key] = value as number;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeThresholds(input: unknown, warn: Warn, where: string): ThresholdsInput {
  const out: ThresholdsInput = {};
  if (!isRecord(input)) {
    warn(`${where} is not an object and was ignored.`);
    return out;
  }
  for (const [key, value] of Object.entries(input)) {
    if (key !== 'undersized' && key !== 'oversized') {
      warn(`${where}.${key} is not a known direction and was ignored.`);
      continue;
    }
    const pair = sanitizePair(key, value, warn, `${where}.${key}`);
    if (pair) {
      out[key] = pair;
    }
  }
  return out;
}

/** Keeps only valid fields of an untrusted value, warning about the rest. */
export function sanitize(
  input: unknown,
  { warn = () => undefined, where = 'settings' }: { warn?: Warn; where?: string } = {},
): ImageResolutionInput {
  const out: ImageResolutionInput = {};
  if (input === undefined || input === null) {
    return out;
  }
  if (!isRecord(input)) {
    warn(`${where} is not an object and was ignored.`);
    return out;
  }
  for (const [key, value] of Object.entries(input)) {
    if (key === 'enabled') {
      if (typeof value === 'boolean') {
        out.enabled = value;
      } else {
        warn(`${where}.enabled is not a boolean and was ignored.`);
      }
    } else if (key === 'labels') {
      if (labelModes.includes(value as LabelMode)) {
        out.labels = value as LabelMode;
      } else {
        warn(`${where}.labels must be "ratio" or "axes"; it was ignored.`);
      }
    } else if (key === 'overlays') {
      if (overlayModes.includes(value as OverlayMode)) {
        out.overlays = value as OverlayMode;
      } else {
        warn(`${where}.overlays must be "all", "findings" or "off"; it was ignored.`);
      }
    } else if (key === 'thresholds') {
      const thresholds = sanitizeThresholds(value, warn, `${where}.thresholds`);
      if (Object.keys(thresholds).length > 0) {
        out.thresholds = thresholds;
      }
    } else {
      warn(`${where}.${key} is not a known setting and was ignored.`);
    }
  }
  return out;
}

export interface Layer {
  readonly input: ImageResolutionInput;
  /** Named in warnings, e.g. `globals.imageResolution`. */
  readonly where: string;
}

/**
 * Applies sanitized layers in order over the built-in defaults; later layers win per
 * field. A layer that would put a pair out of order is ignored for that pair.
 */
export function resolve(
  layers: readonly Layer[],
  warn: Warn = () => undefined,
): ResolvedSettings {
  let enabled = false;
  let labels: LabelMode = 'ratio';
  let overlays: OverlayMode = 'all';
  const thresholds: Record<Direction, ThresholdPair> = {
    oversized: defaultThresholds.oversized,
    undersized: defaultThresholds.undersized,
  };
  for (const { input, where } of layers) {
    if (input.enabled !== undefined) {
      enabled = input.enabled;
    }
    if (input.labels !== undefined) {
      labels = input.labels;
    }
    if (input.overlays !== undefined) {
      overlays = input.overlays;
    }
    for (const direction of directions) {
      const partial = input.thresholds?.[direction];
      if (!partial) {
        continue;
      }
      const next = { ...thresholds[direction], ...partial };
      const problem = orderProblem(direction, next);
      if (problem) {
        warn(`${where}.thresholds.${direction}: ${problem}; it was ignored.`);
      } else {
        thresholds[direction] = next;
      }
    }
  }
  return { enabled, labels, overlays, thresholds };
}

/**
 * Reads plain decimal notation, with "." or "," as the decimal mark; NaN for anything
 * else, including the sign, exponent and 0x, 0b and 0o prefixes that `Number` also reads.
 */
export function readDecimal(text: string): number {
  const trimmed = text.trim();
  return /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(trimmed)
    ? Number(trimmed.replace(',', '.'))
    : Number.NaN;
}

/**
 * Parses a threshold typed by the user (plain decimal notation, see {@link readDecimal},
 * and one "%" may follow) and checks its range and its order against the other threshold of the
 * pair. The error text is shown and announced as is.
 */
export function parseThreshold(
  text: string,
  direction: Direction,
  level: Level,
  pair: ThresholdPair,
): { readonly value: number } | { readonly error: string } {
  // One "%" may follow the number: the field shows one after it.
  const bare = text.trim();
  const value = readDecimal(bare.endsWith('%') ? bare.slice(0, -1) : bare);
  if (thresholdProblem(direction, value) !== undefined) {
    const { max, min } = ranges[direction];
    return { error: `Enter a number from ${min} to ${max}.` };
  }
  const other: Level = level === 'error' ? 'warning' : 'error';
  // The fields show one decimal (100 / 0.9 as 111.1): the other threshold's shown
  // value, typed back, means that threshold exactly.
  if (oneDecimal(value) === oneDecimal(pair[other])) {
    return { value: pair[other] };
  }
  if (orderProblem(direction, { ...pair, [level]: value }) !== undefined) {
    // Undersized: error at or below warning. Oversized: error at or above warning.
    const errorBelow = direction === 'undersized';
    const atOr = (level === 'error') === errorBelow ? 'below' : 'above';
    return {
      error:
        `The ${level} threshold must be at or ${atOr} the ${other} threshold ` +
        `(${oneDecimal(pair[other])}%).`,
    };
  }
  return { value };
}

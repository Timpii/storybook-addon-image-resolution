// A Lighthouse-style undersizing result, reported separately from our own ratios.
// Mirrors `image-size-responsive` in Lighthouse 13.6.0; see
// docs/lighthouse-image-sizing.md for the source and its test fixtures.

import type { Size } from './types.ts';

const smallImageThreshold = 64;
const smallImageFactor = 1;
const largeImageFactor = 0.75;

/** Lighthouse caps the required density at 2 and rounds it down to 1, 1.5 or 2. */
export function quantizeDpr(dpr: number): number {
  if (dpr >= 2) {
    return 2;
  }
  if (dpr >= 1.5) {
    return 1.5;
  }
  return 1;
}

export interface LighthouseUndersizing {
  /** The minimum resource size that passes. */
  readonly allowed: Size;
  /** The size Lighthouse shows as "Expected size" (100% at the quantized DPR). */
  readonly expected: Size;
  readonly pass: boolean;
}

/**
 * @param displayed Content-box size in CSS pixels, before transforms (Lighthouse uses
 *   `img.width` and `img.height`).
 * @param resource Resource pixel dimensions.
 */
export function lighthouseUndersizing(
  displayed: Size,
  resource: Size,
  dpr: number,
): LighthouseUndersizing {
  const quantized = quantizeDpr(dpr);
  const factor =
    displayed.width > smallImageThreshold || displayed.height > smallImageThreshold
      ? largeImageFactor
      : smallImageFactor;
  const allowed = {
    height: Math.ceil(factor * quantized * displayed.height),
    width: Math.ceil(factor * quantized * displayed.width),
  };
  return {
    allowed,
    expected: {
      height: Math.ceil(quantized * displayed.height),
      width: Math.ceil(quantized * displayed.width),
    },
    pass: resource.width >= allowed.width && resource.height >= allowed.height,
  };
}

export type LighthouseSkipReason =
  | 'density-descriptor'
  | 'object-fit'
  | 'pixel-art'
  | 'scalable'
  | 'too-small';

/** Reasons Lighthouse would not assess the image at all. */
export function lighthouseSkipReason(input: {
  readonly displayed: Size;
  readonly imageRendering: string;
  readonly objectFit: string;
  readonly scalable: boolean;
  readonly srcset: string;
}): LighthouseSkipReason | undefined {
  if (input.displayed.width <= 1 || input.displayed.height <= 1) {
    return 'too-small';
  }
  if (input.scalable) {
    return 'scalable';
  }
  if (input.objectFit !== 'fill') {
    return 'object-fit';
  }
  if (input.imageRendering === 'pixelated' || input.imageRendering === 'crisp-edges') {
    return 'pixel-art';
  }
  if (/ \d+(\.\d+)?x/.test(input.srcset)) {
    return 'density-descriptor';
  }
  return undefined;
}

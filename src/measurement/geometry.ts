// Pure `object-fit` geometry. The resolution ratio uses the full scaled image; the
// visible crop is reported separately (PLAN.md, "Measurement requirements").

import type { Size } from './types.ts';

export type ObjectFit = 'contain' | 'cover' | 'fill' | 'none' | 'scale-down';

const objectFits: readonly ObjectFit[] = [
  'contain',
  'cover',
  'fill',
  'none',
  'scale-down',
];

export function parseObjectFit(value: string): ObjectFit {
  return objectFits.find((fit) => fit === value) ?? 'fill';
}

type PositionOffset =
  | { readonly kind: 'percent'; readonly value: number }
  | { readonly kind: 'px'; readonly value: number };

export interface ObjectPosition {
  readonly x: PositionOffset;
  readonly y: PositionOffset;
}

const centredPosition: ObjectPosition = {
  x: { kind: 'percent', value: 50 },
  y: { kind: 'percent', value: 50 },
};

function parseOffset(token: string): PositionOffset | undefined {
  const match = /^(-?\d*\.?\d+(?:[eE][+-]?\d+)?)(px|%)$/.exec(token);
  if (match?.[1] === undefined) {
    return undefined;
  }
  const value = Number(match[1]);
  return match[2] === '%' ? { kind: 'percent', value } : { kind: 'px', value };
}

/**
 * Parses a computed `object-position` value. Computed values are lengths and
 * percentages (`50% 50%`, `10px 0px`); anything else, such as `calc()` or edge
 * offsets, returns undefined so callers can report the position as unsupported.
 */
export function parseObjectPosition(value: string): ObjectPosition | undefined {
  const tokens = value.trim().split(/\s+/);
  if (tokens.length !== 2 || tokens[0] === undefined || tokens[1] === undefined) {
    return undefined;
  }
  const x = parseOffset(tokens[0]);
  const y = parseOffset(tokens[1]);
  return x && y ? { x, y } : undefined;
}

export interface FitGeometry {
  readonly cropped: boolean;
  /** The full scaled image, in layout CSS pixels. */
  readonly scaled: Size;
  /** The part of the scaled image inside the content box, in layout CSS pixels. */
  readonly visible: Size;
}

function fitScale(box: Size, natural: Size, fit: ObjectFit): Size {
  const contain = Math.min(box.width / natural.width, box.height / natural.height);
  switch (fit) {
    case 'contain':
      return { height: contain, width: contain };
    case 'cover': {
      const cover = Math.max(box.width / natural.width, box.height / natural.height);
      return { height: cover, width: cover };
    }
    case 'none':
      return { height: 1, width: 1 };
    case 'scale-down': {
      const scaleDown = Math.min(1, contain);
      return { height: scaleDown, width: scaleDown };
    }
    default:
      return { height: box.height / natural.height, width: box.width / natural.width };
  }
}

function resolveOffset(offset: PositionOffset, free: number): number {
  return offset.kind === 'px' ? offset.value : (offset.value / 100) * free;
}

function visibleLength(boxLength: number, scaledLength: number, start: number): number {
  return Math.max(0, Math.min(boxLength, start + scaledLength) - Math.max(0, start));
}

/**
 * Computes where the image is painted inside its content box.
 *
 * `natural` is the density-corrected, oriented natural size (`naturalWidth` and
 * `naturalHeight`), because that is what layout uses for `object-fit`.
 */
export function fitGeometry(
  box: Size,
  natural: Size,
  fit: ObjectFit,
  position: ObjectPosition = centredPosition,
): FitGeometry {
  const scale = fitScale(box, natural, fit);
  const scaled = {
    height: natural.height * scale.height,
    width: natural.width * scale.width,
  };
  const left = resolveOffset(position.x, box.width - scaled.width);
  const top = resolveOffset(position.y, box.height - scaled.height);
  const visible = {
    height: visibleLength(box.height, scaled.height, top),
    width: visibleLength(box.width, scaled.width, left),
  };
  const epsilon = 1e-6;
  const cropped =
    visible.width < scaled.width - epsilon || visible.height < scaled.height - epsilon;
  return { cropped, scaled, visible };
}

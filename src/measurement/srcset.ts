// Pure `srcset` parsing, used to estimate resource dimensions when the decoded bitmap
// is not available. A wrong `w` descriptor cannot be detected from markup, so every
// value derived here is an estimate (docs/measurement-research.md, section 1).

import type { Size } from './types.ts';

export type SrcsetDescriptor =
  | { readonly kind: 'density'; readonly value: number }
  | { readonly kind: 'none' }
  | { readonly kind: 'width'; readonly value: number };

export interface SrcsetCandidate {
  readonly descriptor: SrcsetDescriptor;
  readonly url: string;
}

const isSpace = (char: string | undefined): boolean =>
  char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f';

const widthPattern = /^(\d+)w$/;
const densityPattern = /^(\d*\.?\d+(?:[eE][+-]?\d+)?)x$/;

function parseDescriptor(text: string): SrcsetDescriptor | undefined {
  if (text === '') {
    return { kind: 'none' };
  }
  const parts = text.split(/\s+/);
  const [part] = parts;
  if (parts.length !== 1 || part === undefined) {
    // Several descriptors (for example the future `h` descriptor) are not a
    // resolution-switching candidate this prototype understands.
    return undefined;
  }
  const width = widthPattern.exec(part);
  if (width?.[1] !== undefined) {
    const value = Number(width[1]);
    return value > 0 ? { kind: 'width', value } : undefined;
  }
  const density = densityPattern.exec(part);
  if (density?.[1] !== undefined) {
    const value = Number(density[1]);
    return value > 0 && Number.isFinite(value) ? { kind: 'density', value } : undefined;
  }
  return undefined;
}

/**
 * Splits a `srcset` attribute into candidates, following the HTML parsing rules
 * closely enough for URLs that contain commas (such as `data:` URLs). Candidates
 * with invalid descriptors are dropped, as browsers do.
 */
export function parseSrcset(srcset: string): SrcsetCandidate[] {
  const candidates: SrcsetCandidate[] = [];
  const length = srcset.length;
  let position = 0;
  while (position < length) {
    while (position < length && (isSpace(srcset[position]) || srcset[position] === ',')) {
      position += 1;
    }
    if (position >= length) {
      break;
    }
    const urlStart = position;
    while (position < length && !isSpace(srcset[position])) {
      position += 1;
    }
    let url = srcset.slice(urlStart, position);
    let descriptorText = '';
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
    } else {
      const descriptorStart = position;
      let depth = 0;
      while (position < length) {
        const char = srcset[position];
        if (char === '(') {
          depth += 1;
        } else if (char === ')') {
          depth = Math.max(0, depth - 1);
        } else if (char === ',' && depth === 0) {
          break;
        }
        position += 1;
      }
      descriptorText = srcset.slice(descriptorStart, position).trim();
      position += 1;
    }
    const descriptor = parseDescriptor(descriptorText);
    if (descriptor !== undefined && url !== '') {
      candidates.push({ descriptor, url });
    }
  }
  return candidates;
}

/** Finds the candidate whose resolved URL is the selected resource (`currentSrc`). */
export function findCandidate(
  candidates: readonly SrcsetCandidate[],
  currentSrc: string,
  baseUrl: string,
): SrcsetCandidate | undefined {
  return candidates.find((candidate) => {
    try {
      return new URL(candidate.url, baseUrl).href === currentSrc;
    } catch {
      return false;
    }
  });
}

/**
 * Estimates resource pixels from the density-corrected natural size and the selected
 * candidate's descriptor. For `w` descriptors the declared width is trusted, so a
 * wrong descriptor gives a wrong estimate.
 */
export function estimateFromDescriptor(
  natural: Size,
  descriptor: SrcsetDescriptor,
): Size | undefined {
  if (natural.width <= 0 || natural.height <= 0) {
    return undefined;
  }
  switch (descriptor.kind) {
    case 'density':
      return {
        height: natural.height * descriptor.value,
        width: natural.width * descriptor.value,
      };
    case 'width':
      return {
        height: (natural.height * descriptor.value) / natural.width,
        width: descriptor.value,
      };
    default:
      return natural;
  }
}

/**
 * The candidate that would cover the need with the least excess, when it is smaller
 * than the selected one: the smallest `w` candidate whose width reaches
 * `requiredWidth` (resource pixels, painted width × DPR), or the smallest density
 * candidate reaching `dpr` (no descriptor counts as 1x). The caller raises both for an
 * image stretched taller than its proportions (`selectionHint`). When none reaches the need,
 * the largest counts. Undefined when the selected candidate is already that one, or
 * when the srcset mixes width and density descriptors.
 *
 * Browsers pick the same or a slightly smaller candidate for a fresh selection
 * (Chromium may round down between densities), never a larger one, so a result
 * here means the browser kept or chose a larger image than needed.
 */
export function closerCandidate(
  candidates: readonly SrcsetCandidate[],
  selected: SrcsetCandidate,
  requiredWidth: number,
  dpr: number,
): SrcsetCandidate | undefined {
  const byWidth = selected.descriptor.kind === 'width';
  const value = (candidate: SrcsetCandidate): number | undefined => {
    const { descriptor } = candidate;
    if (byWidth) {
      return descriptor.kind === 'width' ? descriptor.value : undefined;
    }
    if (descriptor.kind === 'density') {
      return descriptor.value;
    }
    return descriptor.kind === 'none' ? 1 : undefined;
  };
  const valued: Array<{ candidate: SrcsetCandidate; value: number }> = [];
  for (const candidate of candidates) {
    const v = value(candidate);
    if (v === undefined) {
      return undefined;
    }
    valued.push({ candidate, value: v });
  }
  const selectedValue = value(selected);
  if (selectedValue === undefined || valued.length === 0) {
    return undefined;
  }
  // A little tolerance, so float rounding of the painted size never asks for more.
  const need = (byWidth ? requiredWidth : dpr) - 1e-6;
  valued.sort((a, b) => a.value - b.value);
  const ideal = valued.find((v) => v.value >= need) ?? valued[valued.length - 1];
  return ideal && ideal.value < selectedValue ? ideal.candidate : undefined;
}

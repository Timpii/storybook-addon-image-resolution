// Raster/scalable classification without file-extension trust or extra network
// requests. Rules are applied in order (docs/measurement-research.md, section 3).

import type { BitmapOutcome } from './resource.ts';
import { findCandidate, parseSrcset } from './srcset.ts';
import { bufferedResourceType, type ResourceTypeLookup } from './timing.ts';
import type { Reliability } from './types.ts';

type FormatKind = 'raster' | 'scalable' | 'unknown';

export type FormatProvenance =
  | 'blob'
  | 'data-url'
  | 'extension'
  | 'no-intrinsic-size'
  | 'none'
  | 'resource-timing'
  | 'source-type';

export interface FormatInfo {
  readonly kind: FormatKind;
  readonly mimeType?: string;
  readonly provenance: FormatProvenance;
  readonly reliability: Reliability;
}

const scalableTypes = new Set(['image/svg+xml']);

function kindOfMime(mimeType: string): FormatKind {
  return scalableTypes.has(mimeType) ? 'scalable' : 'raster';
}

function normaliseMime(value: string): string {
  return value.split(';')[0]?.trim().toLowerCase() ?? '';
}

function fromMime(
  value: string,
  provenance: FormatProvenance,
  reliability: Reliability,
): FormatInfo | undefined {
  const mimeType = normaliseMime(value);
  return mimeType === ''
    ? undefined
    : { kind: kindOfMime(mimeType), mimeType, provenance, reliability };
}

function matchingSourceType(image: HTMLImageElement): string {
  const picture = image.parentElement;
  if (picture?.localName !== 'picture') {
    return '';
  }
  const baseUrl = image.ownerDocument.baseURI;
  for (const source of Array.from(picture.querySelectorAll(':scope > source'))) {
    const candidates = parseSrcset(source.getAttribute('srcset') ?? '');
    if (findCandidate(candidates, image.currentSrc, baseUrl)) {
      return source.getAttribute('type') ?? '';
    }
  }
  return '';
}

/**
 * `resourceType` defaults to the shared resource-timing buffer, which drops entries
 * once full; pass `ResourceTypes.lookup` to use types recorded while observing.
 */
export async function classifyFormat(
  image: HTMLImageElement,
  bitmap: BitmapOutcome,
  resourceType: ResourceTypeLookup = bufferedResourceType,
): Promise<FormatInfo> {
  const url = image.currentSrc;
  if (url.startsWith('data:')) {
    const header = url.slice(5, url.indexOf(','));
    const info = fromMime(header, 'data-url', 'reliable');
    if (info) {
      return info;
    }
  }
  if (url.startsWith('blob:')) {
    try {
      // Reading a blob URL is local; it is not a network request.
      const response = await fetch(url);
      await response.body?.cancel();
      const info = fromMime(
        response.headers.get('content-type') ?? '',
        'blob',
        'reliable',
      );
      if (info) {
        return info;
      }
    } catch {
      // A revoked blob URL falls through to the remaining rules.
    }
  }
  const timed = fromMime(resourceType(url), 'resource-timing', 'reliable');
  if (timed) {
    return timed;
  }
  if (bitmap.kind === 'no-intrinsic-size') {
    return { kind: 'scalable', provenance: 'no-intrinsic-size', reliability: 'reliable' };
  }
  const declared = fromMime(matchingSourceType(image), 'source-type', 'estimate');
  if (declared) {
    return declared;
  }
  try {
    const { pathname } = new URL(url);
    if (/\.svgz?$/i.test(pathname)) {
      return {
        kind: 'scalable',
        mimeType: 'image/svg+xml',
        provenance: 'extension',
        reliability: 'estimate',
      };
    }
  } catch {
    // An unparseable URL leaves the format unverified.
  }
  return { kind: 'unknown', provenance: 'none', reliability: 'unavailable' };
}

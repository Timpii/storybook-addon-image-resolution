// Resource pixel dimensions of the selected resource, without additional requests
// (docs/measurement-research.md, section 1).

import {
  closerCandidate,
  estimateFromDescriptor,
  findCandidate,
  parseSrcset,
  type SrcsetCandidate,
  type SrcsetDescriptor,
} from './srcset.ts';
import type { Reliability, Size } from './types.ts';

export type BitmapOutcome =
  | { readonly kind: 'failed'; readonly error: string }
  | { readonly kind: 'no-intrinsic-size' }
  | { readonly kind: 'size'; readonly size: Size };

/**
 * Decodes a temporary copy of the image to read its real pixel dimensions. The
 * result is EXIF-oriented and not density-corrected, and it works for cross-origin
 * images without CORS. The bitmap is closed immediately.
 */
export async function readBitmapSize(image: HTMLImageElement): Promise<BitmapOutcome> {
  try {
    const bitmap = await createImageBitmap(image);
    const size = { height: bitmap.height, width: bitmap.width };
    bitmap.close();
    return { kind: 'size', size };
  } catch (error) {
    const name = error instanceof DOMException ? error.name : String(error);
    // Chromium and WebKit reject SVGs without intrinsic size even though they have
    // loaded and report the default 300×150 natural size. Raster images always have
    // an intrinsic size.
    if (name === 'InvalidStateError' && image.complete && image.naturalWidth > 0) {
      return { kind: 'no-intrinsic-size' };
    }
    return { error: name, kind: 'failed' };
  }
}

interface SelectedSrcset {
  readonly candidates: readonly SrcsetCandidate[];
  /** The <source> or <img> whose srcset holds the selected resource. */
  readonly holder: Element;
  readonly selected: SrcsetCandidate;
}

/** The srcset (of a <picture> <source> or the <img>) that holds `currentSrc`. */
function selectedSrcset(image: HTMLImageElement): SelectedSrcset | undefined {
  const baseUrl = image.ownerDocument.baseURI;
  const sources =
    image.parentElement?.localName === 'picture'
      ? Array.from(image.parentElement.querySelectorAll(':scope > source'))
      : [];
  for (const holder of [...sources, image]) {
    const candidates = parseSrcset(holder.getAttribute('srcset') ?? '');
    const selected = findCandidate(candidates, image.currentSrc, baseUrl);
    if (selected) {
      return { candidates, holder, selected };
    }
  }
  return undefined;
}

/** The `srcset` descriptor of the selected resource, from <picture> or the <img>. */
function selectedDescriptor(image: HTMLImageElement): SrcsetDescriptor | undefined {
  const found = selectedSrcset(image);
  if (found) {
    return found.selected.descriptor;
  }
  const src = image.getAttribute('src');
  if (src === null) {
    return undefined;
  }
  try {
    return new URL(src, image.ownerDocument.baseURI).href === image.currentSrc
      ? { kind: 'none' }
      : undefined;
  } catch {
    // Not a URL: the selected resource did not come from it.
    return undefined;
  }
}

/**
 * A smaller srcset candidate that would cover what the painted size needs, when the
 * browser selected a larger one (`closerCandidate`). Chromium reuses a larger
 * candidate already loaded in the document and, like WebKit, keeps it when the
 * viewport shrinks; a missing `sizes` makes every browser assume 100vw
 * (docs/measurement-research.md, section 6).
 */
export interface SelectionHint {
  /** The closer candidate, its URL resolved. */
  readonly closer: SrcsetCandidate;
  /** The srcset uses width descriptors and its element has no `sizes` attribute. */
  readonly sizesMissing: boolean;
}

/**
 * `required` is the resource size the painted size needs, `resource` the selected
 * file's. Candidates are taken to have the selected file's proportions, so a candidate
 * must be wider than `required.width` when the image is stretched taller than its
 * proportions (object-fit: fill): it must cover the height too.
 */
export function selectionHint(
  image: HTMLImageElement,
  required: Size,
  resource: Size,
  dpr: number,
): SelectionHint | undefined {
  const found = selectedSrcset(image);
  if (!found) {
    return undefined;
  }
  let { candidates } = found;
  // An <img src> is the 1x candidate of a density srcset that has none.
  const src = image.getAttribute('src');
  if (
    found.holder === image &&
    src !== null &&
    found.selected.descriptor.kind !== 'width' &&
    !candidates.some(
      (c) =>
        c.descriptor.kind === 'none' ||
        (c.descriptor.kind === 'density' && c.descriptor.value === 1),
    )
  ) {
    candidates = [...candidates, { descriptor: { kind: 'none' }, url: src }];
  }
  // How much more than the width needs the height asks for, at the file's proportions.
  const stretch = Math.max(
    1,
    (required.height * resource.width) / resource.height / required.width,
  );
  const closer = closerCandidate(
    candidates,
    found.selected,
    required.width * stretch,
    dpr * stretch,
  );
  if (!closer) {
    return undefined;
  }
  let url = closer.url;
  try {
    url = new URL(closer.url, image.ownerDocument.baseURI).href;
  } catch {
    // Keep the URL as written.
  }
  return {
    closer: { ...closer, url },
    sizesMissing:
      found.selected.descriptor.kind === 'width' && !found.holder.hasAttribute('sizes'),
  };
}

export type ResourceProvenance = 'bitmap' | 'natural' | 'srcset-descriptor';

export interface ResourceSize {
  readonly provenance: ResourceProvenance;
  readonly reliability: Exclude<Reliability, 'unavailable'>;
  readonly size: Size;
}

export function resolveResourceSize(
  image: HTMLImageElement,
  bitmap: BitmapOutcome,
): ResourceSize | undefined {
  if (bitmap.kind === 'size') {
    return { provenance: 'bitmap', reliability: 'reliable', size: bitmap.size };
  }
  const natural = { height: image.naturalHeight, width: image.naturalWidth };
  if (natural.width <= 0 || natural.height <= 0) {
    return undefined;
  }
  const descriptor = selectedDescriptor(image);
  if (descriptor && descriptor.kind !== 'none') {
    const size = estimateFromDescriptor(natural, descriptor);
    return size
      ? { provenance: 'srcset-descriptor', reliability: 'estimate', size }
      : undefined;
  }
  return { provenance: 'natural', reliability: 'estimate', size: natural };
}

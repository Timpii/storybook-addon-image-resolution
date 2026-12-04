// Measurement of a single <img>. It is split in two so the expensive part can be
// reused:
// - `readResource` decodes the selected resource and classifies its format. The
//   result depends only on `currentSrc`, so it can be cached per source.
// - `measureLayout` is synchronous and recomputes the painted size, fit and ratios
//   from the current layout and DPR. Resizing, scrolling and transforms need only
//   this part.
// `measureImage` combines both for a one-off measurement.

import { classifyFormat, type FormatInfo } from './format.ts';
import {
  type FitGeometry,
  fitGeometry,
  type ObjectFit,
  parseObjectFit,
  parseObjectPosition,
} from './geometry.ts';
import { flatParent, measurePaintedBox, type PaintedBox } from './painted.ts';
import { type ResolutionRatios, resolutionRatios } from './ratio.ts';
import {
  type BitmapOutcome,
  type ResourceSize,
  readBitmapSize,
  resolveResourceSize,
  type SelectionHint,
  selectionHint,
} from './resource.ts';
import { parseSrcset } from './srcset.ts';
import type { ResourceTypeLookup } from './timing.ts';
import type { Reliability, Size } from './types.ts';

type MeasurementStatus =
  | 'broken'
  /** A lazy image outside the visible area, not loaded yet; never forced to load. */
  | 'deferred'
  | 'hidden'
  | 'loading'
  | 'measured'
  | 'no-source'
  | 'not-applicable'
  | 'unavailable'
  | 'zero-size';

interface BaseMeasurement {
  readonly currentSrc: string;
  readonly dpr: number;
}

export interface UnmeasuredImage extends BaseMeasurement {
  /**
   * The source the markup declares, when the browser has not selected one yet
   * (`currentSrc` is empty, as for a lazy image before its load starts). For
   * identifying the image only; it is not necessarily what the browser will load.
   */
  readonly declaredSrc?: string;
  readonly format?: FormatInfo;
  /**
   * For `loading`: when inspection first saw this image loading its current source, on
   * the preview's `performance.now()` clock (a story may freeze `Date`). A lower bound
   * for images that were already loading when inspection started. Set by the Inspector;
   * the manager moves it to its own clock with `onManagerClock`.
   */
  readonly loadingSince?: number;
  readonly reason: string;
  readonly status: Exclude<MeasurementStatus, 'measured'>;
}

export interface MeasuredImage extends BaseMeasurement {
  readonly box: PaintedBox;
  readonly fit: FitGeometry;
  readonly format: FormatInfo;
  readonly natural: Size;
  readonly objectFit: ObjectFit;
  /** Full scaled image and visible crop in viewport CSS pixels, after transforms. */
  readonly painted: { readonly scaled: Size; readonly visible: Size };
  readonly ratios: ResolutionRatios;
  /** Lowest reliability of the resource size and geometry. See `format` for the format. */
  readonly reliability: Exclude<Reliability, 'unavailable'>;
  readonly reliabilityNotes: readonly string[];
  readonly resource: ResourceSize;
  /** A smaller srcset candidate would cover the need; see `SelectionHint`. */
  readonly selection?: SelectionHint;
  readonly status: 'measured';
  /** The visible crop expressed in resource pixels. */
  readonly visibleResource: Size;
}

export type ImageMeasurement = MeasuredImage | UnmeasuredImage;

const scaleSize = (size: Size, scale: Size): Size => ({
  height: size.height * scale.height,
  width: size.width * scale.width,
});

/** Resource facts that depend only on the selected source, not on layout or DPR. */
export interface ResourceReading {
  readonly currentSrc: string;
  readonly format: FormatInfo;
  /** Undefined when the resource dimensions are unavailable. */
  readonly resource?: ResourceSize;
}

export interface ClippedRect {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

/** True when the style makes the element a containing block for fixed descendants. */
function containsFixed(style: CSSStyleDeclaration): boolean {
  return (
    style.transform !== 'none' ||
    style.perspective !== 'none' ||
    style.filter !== 'none' ||
    style.backdropFilter !== 'none' ||
    !['', 'none'].includes(style.translate) ||
    !['', 'none'].includes(style.rotate) ||
    !['', 'none'].includes(style.scale) ||
    /\b(paint|layout|strict|content)\b/.test(style.contain) ||
    /\b(transform|perspective|filter)\b/.test(style.willChange)
  );
}

/** Which ancestors can be the containing block next, from an element's position. */
type Chain = 'absolute' | 'fixed' | 'flow';

function chainOf(style: CSSStyleDeclaration): Chain {
  if (style.position === 'absolute' || style.position === 'fixed') {
    return style.position;
  }
  return 'flow';
}

/**
 * The part of the element's border box inside the viewport after clipping by its
 * scrolling or clipping ancestors, in viewport coordinates, or undefined when none
 * of it is. Edge-adjacent counts (zero width or height), as for IntersectionObserver.
 *
 * Follows what clips in CSS: the flat tree (slotted content is clipped by its
 * component), the containing-block chain (an absolutely positioned image escapes
 * non-positioned ancestors, a fixed one everything up to a transformed or contained
 * ancestor), overflow only on boxes it applies to (not inline or `display:
 * contents`), and `contain: paint`.
 */
export function visibleRect(element: Element): ClippedRect | undefined {
  const rect = element.getBoundingClientRect();
  let { bottom, left, right, top } = rect;
  let chain = chainOf(getComputedStyle(element));
  for (let ancestor = flatParent(element); ancestor; ancestor = flatParent(ancestor)) {
    const style = getComputedStyle(ancestor);
    const isContainingBlock =
      chain === 'flow' ||
      (chain === 'absolute' && (style.position !== 'static' || containsFixed(style))) ||
      (chain === 'fixed' && containsFixed(style));
    if (!isContainingBlock) {
      continue;
    }
    chain = chainOf(style);
    // The root's and the body's overflow apply to the viewport, handled below.
    if (ancestor === document.documentElement || ancestor === document.body) {
      continue;
    }
    if (style.display === 'inline' || style.display === 'contents') {
      continue;
    }
    const paint = /\b(paint|strict|content)\b/.test(style.contain);
    const clipX = paint || style.overflowX !== 'visible';
    const clipY = paint || style.overflowY !== 'visible';
    if (clipX || clipY) {
      const clip = ancestor.getBoundingClientRect();
      if (clipX) {
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (clipY) {
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
    }
  }
  left = Math.max(left, 0);
  top = Math.max(top, 0);
  right = Math.min(right, window.innerWidth);
  bottom = Math.min(bottom, window.innerHeight);
  return right >= left && bottom >= top ? { bottom, left, right, top } : undefined;
}

/**
 * True when the element is in the visible area (`visibleRect`), roughly what the
 * browser's lazy-load check sees. Browsers also start lazy loads within a margin
 * around the viewport; such an image is reported as deferred until its load
 * completes, which triggers a new report.
 */
const inVisibleArea = (element: Element): boolean => visibleRect(element) !== undefined;

/** The `src`, else the first `srcset` candidate of the image or its first <source>. */
function declaredSource(image: HTMLImageElement): string | undefined {
  if (image.src) {
    return image.src;
  }
  const picture = image.parentElement;
  const srcset =
    image.getAttribute('srcset') ??
    (picture instanceof HTMLPictureElement
      ? picture.querySelector('source[srcset]')?.getAttribute('srcset')
      : undefined);
  const first = srcset ? parseSrcset(srcset)[0] : undefined;
  if (!first) {
    return undefined;
  }
  try {
    return new URL(first.url, document.baseURI).href;
  } catch {
    return first.url;
  }
}

/** `currentSrc` and DPR, plus the declared source while no source is selected. */
function baseOf(image: HTMLImageElement) {
  const base = { currentSrc: image.currentSrc, dpr: window.devicePixelRatio };
  const declaredSrc = base.currentSrc === '' ? declaredSource(image) : undefined;
  return declaredSrc ? { ...base, declaredSrc } : base;
}

/** Status of a lazy image whose load has not completed. */
function lazyStatus(image: HTMLImageElement): UnmeasuredImage {
  const base = baseOf(image);
  // checkVisibility() is also false inside content-visibility: hidden, which is how
  // a closed <details> and hidden="until-found" hide their content.
  if (image.getClientRects().length === 0 || !image.checkVisibility()) {
    return {
      ...base,
      reason:
        'Not rendered (for example display: none or a closed <details>). Browsers ' +
        'never load a lazy image that is not rendered.',
      status: 'hidden',
    };
  }
  if (!inVisibleArea(image)) {
    return {
      ...base,
      reason:
        'Not loaded yet: lazy image outside the visible area. The browser loads it ' +
        'when it is scrolled into or near view. Scroll the story to the image to ' +
        'measure it; the addon never forces it to load.',
      status: 'deferred',
    };
  }
  return { ...base, reason: 'Lazy image in view; still loading.', status: 'loading' };
}

/**
 * Statuses decided from the element alone, before any decode: no source, still
 * loading, a lazy image deferred until it is scrolled into view (never forced to
 * load), or broken.
 */
function loadStatus(image: HTMLImageElement): UnmeasuredImage | undefined {
  // Before a lazy load starts, `currentSrc` can still be empty.
  if (!image.complete && image.loading === 'lazy') {
    return lazyStatus(image);
  }
  const base = baseOf(image);
  // Chromium leaves `currentSrc` empty until the response arrives, so an empty
  // `currentSrc` on an incomplete image still means it is loading.
  if (!image.complete) {
    return { ...base, reason: 'Image is still loading.', status: 'loading' };
  }
  if (base.currentSrc === '') {
    return { ...base, reason: 'The image has no selected source.', status: 'no-source' };
  }
  if (image.naturalWidth === 0 || image.naturalHeight === 0) {
    return {
      ...base,
      reason: 'The selected resource failed to load or decode.',
      status: 'broken',
    };
  }
  return undefined;
}

const swapAxes = (size: Size): Size => ({ height: size.width, width: size.height });

/** True when `box` is closer in proportion to `size` turned by 90° than to `size`. */
function closerToSwapped(box: Size, size: Size): boolean {
  const off = (a: number, b: number): number => Math.abs(Math.log(a / b));
  const boxRatio = box.width / box.height;
  return (
    off(boxRatio, size.height / size.width) < off(boxRatio, size.width / size.height)
  );
}

/** The painted box, or why the image is not rendered with an area. */
function renderedBox(image: HTMLImageElement): PaintedBox | UnmeasuredImage {
  const base = { currentSrc: image.currentSrc, dpr: window.devicePixelRatio };
  const box = measurePaintedBox(image);
  if (!box || !image.checkVisibility({ visibilityProperty: true })) {
    return { ...base, reason: 'The image is not rendered.', status: 'hidden' };
  }
  if (box.contentBox.width <= 0 || box.contentBox.height <= 0) {
    return { ...base, reason: 'The content box has no area.', status: 'zero-size' };
  }
  // A collapsed accordion or menu: scale(0) on the image or an ancestor.
  if (box.scale.width <= 0 || box.scale.height <= 0) {
    return {
      ...base,
      reason: 'A transform scales the image to nothing.',
      status: 'zero-size',
    };
  }
  return box;
}

const isUnmeasured = (value: PaintedBox | UnmeasuredImage): value is UnmeasuredImage =>
  'status' in value;

/**
 * Decodes the selected resource and classifies its format. Call it only for a loaded
 * image (`loadStatus` returns undefined). `currentSrc` may change while this awaits;
 * `measureLayout` rejects a reading for another source.
 */
export interface ReadResourceOptions {
  /** Decoder; a cache passes one that shares decodes between elements. */
  readonly readBitmap?: (image: HTMLImageElement) => Promise<BitmapOutcome>;
  /** MIME type lookup; `ResourceTypes.lookup` survives a full timing buffer. */
  readonly resourceType?: ResourceTypeLookup;
}

export async function readResource(
  image: HTMLImageElement,
  options: ReadResourceOptions = {},
): Promise<ResourceReading> {
  const currentSrc = image.currentSrc;
  const bitmap = await (options.readBitmap ?? readBitmapSize)(image);
  const format = await classifyFormat(image, bitmap, options.resourceType);
  const resource = resolveResourceSize(image, bitmap);
  return resource ? { currentSrc, format, resource } : { currentSrc, format };
}

/**
 * Measures the current layout against a resource reading. Synchronous: it reads
 * layout and DPR only, so it can run on every resize without decoding again.
 */
export function measureLayout(
  image: HTMLImageElement,
  reading: ResourceReading,
): ImageMeasurement {
  const pending = loadStatus(image);
  if (pending) {
    return pending;
  }
  const dpr = window.devicePixelRatio;
  const base = { currentSrc: image.currentSrc, dpr };
  if (reading.currentSrc !== base.currentSrc) {
    return {
      ...base,
      reason: 'The source changed during measurement.',
      status: 'unavailable',
    };
  }
  const box = renderedBox(image);
  if (isUnmeasured(box)) {
    return box;
  }
  const { format, resource } = reading;
  if (format.kind === 'scalable') {
    return {
      ...base,
      format,
      reason: 'Scalable sources have no fixed resolution.',
      status: 'not-applicable',
    };
  }
  if (!resource) {
    return {
      ...base,
      format,
      reason: 'Resource dimensions are unavailable.',
      status: 'unavailable',
    };
  }

  const style = getComputedStyle(image);
  const objectFit = parseObjectFit(style.objectFit);
  const position = parseObjectPosition(style.objectPosition);
  const oriented = { height: image.naturalHeight, width: image.naturalWidth };
  // With image-orientation: none, layout uses the file's stored axes, but every
  // engine reports the EXIF-rotated ones (naturalWidth, createImageBitmap). Which
  // they are is taken from the layout box's proportions.
  const unoriented =
    style.imageOrientation === 'none' && oriented.width !== oriented.height;
  const swap = unoriented && closerToSwapped(box.contentBox, oriented);
  const natural = swap ? swapAxes(oriented) : oriented;
  const resourceSize = swap ? swapAxes(resource.size) : resource.size;
  const fit = fitGeometry(box.contentBox, natural, objectFit, position);
  const painted = {
    scaled: scaleSize(fit.scaled, box.scale),
    visible: scaleSize(fit.visible, box.scale),
  };

  // Reliability covers the measurement itself. Format confidence stays on `format`,
  // otherwise every WebKit image (no resource-timing MIME type) would be an estimate.
  const notes: string[] = [];
  if (resource.reliability === 'estimate') {
    notes.push(`Resource size estimated from ${resource.provenance}.`);
  }
  if (box.estimate) {
    notes.push('Skewed or 3D-transformed; painted size is a bounding-box estimate.');
  }
  if (unoriented) {
    notes.push(
      "image-orientation: none; the file's own rotation cannot be read, so its " +
        "axes are taken from the layout's proportions.",
    );
  }
  if (!position) {
    notes.push(
      `Unsupported object-position "${style.objectPosition}"; crop assumes centring.`,
    );
  }

  const ratios = resolutionRatios(resourceSize, painted.scaled, dpr);
  const selection = selectionHint(image, ratios.required, resourceSize, dpr);
  return {
    ...base,
    ...(selection ? { selection } : {}),
    box,
    fit,
    format,
    natural,
    objectFit,
    painted,
    ratios,
    reliability: notes.length > 0 ? 'estimate' : 'reliable',
    reliabilityNotes: notes,
    resource: swap ? { ...resource, size: resourceSize } : resource,
    status: 'measured',
    visibleResource: {
      height: (fit.visible.height / fit.scaled.height) * resourceSize.height,
      width: (fit.visible.width / fit.scaled.width) * resourceSize.width,
    },
  };
}

/**
 * Every status decided without a decode: `loadStatus`, then hidden or zero-size.
 * Undefined when the image needs a resource reading.
 */
export function statusBeforeRead(image: HTMLImageElement): UnmeasuredImage | undefined {
  const pending = loadStatus(image);
  if (pending) {
    return pending;
  }
  const box = renderedBox(image);
  return isUnmeasured(box) ? box : undefined;
}

/** One-off measurement. Hidden and zero-size images are reported without a decode. */
export async function measureImage(image: HTMLImageElement): Promise<ImageMeasurement> {
  return statusBeforeRead(image) ?? measureLayout(image, await readResource(image));
}

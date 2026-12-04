// One inspection of the <img> elements under a root, as a report
// (PLAN.md, "Step 3 status and decisions"). Change observation is step 4; this
// takes a single snapshot.
//
// Two phases, so the report describes one layout:
// 1. Asynchronous: read the resource of every image that needs one. Images whose
//    status is decided without a decode (loading, broken, hidden, zero-size, no
//    source) are not decoded.
// 2. Synchronous: measure every image against the current layout and DPR, in
//    document order. Nothing can change the layout in between, so every entry and
//    the report context share one DPR and viewport.
//
// Images removed during phase 1 are left out; images added during it appear in the
// next report.

import {
  type ImageMeasurement,
  measureLayout,
  type ResourceReading,
  statusBeforeRead,
} from './measure.ts';
import type { Thresholds } from './ratio.ts';
import { ResourceReader } from './reader.ts';
import { buildReport, type IdentifiedMeasurement, type Report } from './report.ts';
import { countUninspected } from './uninspected.ts';

export interface InspectorOptions {
  /** Reading cache; pass one built with `ResourceTypes.lookup`. Default: a new one. */
  readonly reader?: ResourceReader;
}

/** The <img> elements in `root`: `root` itself if it is one, then its descendants. */
export function imagesIn(root: ParentNode): HTMLImageElement[] {
  const descendants = [...root.querySelectorAll('img')];
  return root instanceof HTMLImageElement ? [root, ...descendants] : descendants;
}

export class Inspector {
  readonly #ids = new WeakMap<HTMLImageElement, string>();
  readonly #loading = new WeakMap<
    HTMLImageElement,
    { readonly since: number; readonly source: string }
  >();
  #nextId = 0;
  readonly reader: ResourceReader;
  #revision = 0;

  constructor(options: InspectorOptions = {}) {
    this.reader = options.reader ?? new ResourceReader();
  }

  /**
   * A stable id for the element, for as long as this inspector and the element
   * live. Kept in a WeakMap, so the story DOM is never touched.
   */
  idOf(image: HTMLImageElement): string {
    let id = this.#ids.get(image);
    if (id === undefined) {
      this.#nextId += 1;
      id = `img-${this.#nextId}`;
      this.#ids.set(image, id);
    }
    return id;
  }

  /**
   * Inspects every <img> in `root` (default: the document), `root` itself
   * included. The revision is taken when the call starts, so when two
   * inspections overlap, the one started later wins even if it finishes first.
   */
  async inspect(thresholds: Thresholds, root: ParentNode = document): Promise<Report> {
    this.#revision += 1;
    const revision = this.#revision;
    const images = imagesIn(root);

    const readings = new Map<HTMLImageElement, ResourceReading>();
    await Promise.all(
      images
        .filter((image) => statusBeforeRead(image) === undefined)
        .map(async (image) => {
          readings.set(image, await this.reader.read(image));
        }),
    );

    const measurements: IdentifiedMeasurement[] = [];
    for (const image of images) {
      if (!image.isConnected || !root.contains(image)) {
        continue;
      }
      measurements.push({
        id: this.idOf(image),
        measurement: this.#withLoadingSince(image, this.#measure(image, readings)),
      });
    }
    return buildReport(
      measurements,
      {
        dpr: window.devicePixelRatio,
        thresholds,
        viewport: { height: window.innerHeight, width: window.innerWidth },
      },
      revision,
      countUninspected(root),
    );
  }

  /** Adds when this image started loading its current source, as first seen. */
  #withLoadingSince(
    image: HTMLImageElement,
    measurement: ImageMeasurement,
  ): ImageMeasurement {
    if (measurement.status !== 'loading') {
      this.#loading.delete(image);
      return measurement;
    }
    const source = measurement.currentSrc || measurement.declaredSrc || '';
    let seen = this.#loading.get(image);
    if (seen?.source !== source) {
      seen = { since: performance.now(), source };
      this.#loading.set(image, seen);
    }
    return { ...measurement, loadingSince: seen.since };
  }

  #measure(
    image: HTMLImageElement,
    readings: ReadonlyMap<HTMLImageElement, ResourceReading>,
  ): ImageMeasurement {
    const before = statusBeforeRead(image);
    if (before) {
      return before;
    }
    const reading = readings.get(image) ?? this.reader.peek(image);
    if (reading) {
      return measureLayout(image, reading);
    }
    // It finished loading or became visible after phase 1. The next report reads it.
    return {
      currentSrc: image.currentSrc,
      dpr: window.devicePixelRatio,
      reason: 'The image became measurable during inspection.',
      status: 'loading',
    };
  }
}

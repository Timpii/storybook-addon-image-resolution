// Caches resource readings so layout-only changes never decode again
// (docs/measurement-research.md, section 4, notes for step 3).
//
// Two levels, because only part of a reading belongs to the URL:
// - Per URL: the decoded bitmap size. It is the expensive part and is the same for
//   every element showing that resource, so one decode is shared. Bounded, least
//   recently used first out. Failed decodes are not cached.
// - Per element: the whole reading. The format may come from the element's
//   <picture><source type> and an estimated size from its own srcset descriptor,
//   so those are not shared between elements. Valid while `currentSrc` is unchanged.

import {
  type ReadResourceOptions,
  type ResourceReading,
  readResource,
} from './measure.ts';
import { type BitmapOutcome, readBitmapSize } from './resource.ts';
import type { ResourceTypeLookup } from './timing.ts';

export interface ResourceReaderOptions {
  /** Maximum number of URLs whose bitmap size is kept. Default 256. */
  readonly maxBitmaps?: number;
  /** How often to read again when `currentSrc` changes during a read. Default 2. */
  readonly maxRetries?: number;
  /** Decoder, replaceable in tests. */
  readonly readBitmap?: (image: HTMLImageElement) => Promise<BitmapOutcome>;
  /** MIME type lookup, normally `ResourceTypes.lookup`. Default: the timing buffer. */
  readonly resourceType?: ResourceTypeLookup;
}

export class ResourceReader {
  #bitmaps = new Map<string, Promise<BitmapOutcome>>();
  #generation = 0;
  readonly #maxBitmaps: number;
  readonly #maxRetries: number;
  #pending = new WeakMap<HTMLImageElement, Promise<ResourceReading>>();
  readonly #readBitmap: (image: HTMLImageElement) => Promise<BitmapOutcome>;
  readonly #resourceType: ResourceTypeLookup | undefined;
  #readings = new WeakMap<HTMLImageElement, ResourceReading>();

  constructor(options: ResourceReaderOptions = {}) {
    this.#maxBitmaps = options.maxBitmaps ?? 256;
    this.#maxRetries = options.maxRetries ?? 2;
    this.#readBitmap = options.readBitmap ?? readBitmapSize;
    this.#resourceType = options.resourceType;
  }

  /** The cached reading for the element's current source, without any work. */
  peek(image: HTMLImageElement): ResourceReading | undefined {
    const reading = this.#readings.get(image);
    return reading?.currentSrc === image.currentSrc ? reading : undefined;
  }

  /**
   * A reading for the element's current source. Call it only for a loaded image
   * (`loadStatus` returns undefined). When `currentSrc` changes during the read it
   * reads again, up to `maxRetries` times; if the source keeps changing, the last
   * reading is returned and `measureLayout` reports it as unavailable.
   */
  read(image: HTMLImageElement): Promise<ResourceReading> {
    const cached = this.peek(image);
    if (cached) {
      return Promise.resolve(cached);
    }
    const pending = this.#pending.get(image);
    if (pending) {
      return pending;
    }
    const pendingMap = this.#pending;
    const promise = this.#readFresh(image).finally(() => {
      if (pendingMap.get(image) === promise) {
        pendingMap.delete(image);
      }
    });
    pendingMap.set(image, promise);
    return promise;
  }

  /** Drops every cached reading and bitmap size. */
  clear(): void {
    this.#bitmaps = new Map();
    this.#pending = new WeakMap();
    this.#readings = new WeakMap();
    // Reads still in flight finish, but do not populate the new maps.
    this.#generation += 1;
  }

  async #readFresh(image: HTMLImageElement): Promise<ResourceReading> {
    const generation = this.#generation;
    let reading = await readResource(image, this.#readOptions());
    for (
      let retry = 0;
      retry < this.#maxRetries && reading.currentSrc !== image.currentSrc;
      retry += 1
    ) {
      reading = await readResource(image, this.#readOptions());
    }
    if (generation === this.#generation && reading.currentSrc === image.currentSrc) {
      this.#readings.set(image, reading);
    }
    return reading;
  }

  #readOptions(): ReadResourceOptions {
    const options = { readBitmap: (target: HTMLImageElement) => this.#bitmap(target) };
    return this.#resourceType
      ? { ...options, resourceType: this.#resourceType }
      : options;
  }

  #bitmap(image: HTMLImageElement): Promise<BitmapOutcome> {
    const url = image.currentSrc;
    const bitmaps = this.#bitmaps;
    const cached = bitmaps.get(url);
    if (cached) {
      // Re-insert to mark it as most recently used.
      bitmaps.delete(url);
      bitmaps.set(url, cached);
      return cached;
    }
    const promise = this.#readBitmap(image).then((outcome) => {
      if (outcome.kind === 'failed' && bitmaps.get(url) === promise) {
        bitmaps.delete(url);
      }
      return outcome;
    });
    bitmaps.set(url, promise);
    while (bitmaps.size > this.#maxBitmaps) {
      const oldest = bitmaps.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      bitmaps.delete(oldest);
    }
    return promise;
  }
}

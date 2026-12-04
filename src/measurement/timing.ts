// Resource-timing MIME types that survive a full resource-timing buffer
// (docs/measurement-research.md, section 4).
//
// The buffer holds 250 entries in Chromium, Firefox and WebKit, and drops new ones
// once full. A Storybook preview is a long-lived document, so late images would lose
// their reliable format. A PerformanceObserver still receives every entry, so this
// records types per URL while inspection runs. It never calls
// `setResourceTimingBufferSize` or `clearResourceTimings`, which would change state
// the story or other tools may rely on.

export type ResourceTypeLookup = (url: string) => string;

/** The type from the shared buffer only. Empty when unknown. */
export function bufferedResourceType(url: string): string {
  const entries = performance.getEntriesByName(url, 'resource');
  const entry = entries[entries.length - 1];
  // `contentType` is not in every engine (WebKit) or in older DOM typings.
  const contentType: unknown = entry ? Reflect.get(entry, 'contentType') : undefined;
  return typeof contentType === 'string' ? contentType : '';
}

export interface ResourceTypesOptions {
  /** Maximum number of URLs remembered. Default 1000. */
  readonly maxEntries?: number;
}

export class ResourceTypes {
  readonly #maxEntries: number;
  #observer: PerformanceObserver | undefined;
  readonly #types = new Map<string, string>();

  constructor(options: ResourceTypesOptions = {}) {
    this.#maxEntries = options.maxEntries ?? 1000;
  }

  get running(): boolean {
    return this.#observer !== undefined;
  }

  /** Starts recording, including entries still in the buffer. Idempotent. */
  start(): void {
    if (this.#observer) {
      return;
    }
    this.#observer = new PerformanceObserver((list) => this.#record(list.getEntries()));
    this.#observer.observe({ buffered: true, type: 'resource' });
  }

  /** Stops recording and forgets every type. */
  stop(): void {
    this.#observer?.disconnect();
    this.#observer = undefined;
    this.#types.clear();
  }

  /**
   * The recorded type of `url`, else the buffered one. Pending observer records are
   * taken first. In Chromium, Firefox and WebKit the observer callback already ran
   * before the image's `load` event, but both are queued tasks and the spec does
   * not order them, so this is a cheap safeguard rather than a tested necessity.
   */
  readonly lookup: ResourceTypeLookup = (url) => {
    if (this.#observer) {
      this.#record(this.#observer.takeRecords());
    }
    return this.#types.get(url) ?? bufferedResourceType(url);
  };

  #record(entries: readonly PerformanceEntry[]): void {
    for (const entry of entries) {
      const contentType: unknown = Reflect.get(entry, 'contentType');
      if (typeof contentType !== 'string' || contentType === '') {
        continue;
      }
      // Re-insert so the most recent URL is evicted last.
      this.#types.delete(entry.name);
      this.#types.set(entry.name, contentType);
      if (this.#types.size > this.#maxEntries) {
        const oldest = this.#types.keys().next().value;
        if (oldest !== undefined) {
          this.#types.delete(oldest);
        }
      }
    }
  }
}

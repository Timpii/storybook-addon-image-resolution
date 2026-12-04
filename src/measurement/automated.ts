// Automated inspection for browser tests and play functions (PLAN.md, "Automated
// inspection API"). Works whether or not interactive inspection is on: it runs its
// own watcher for the duration of the call and always cleans it up.
//
// Readiness: every image in the root is settled, meaning its status is not
// `loading`. A lazy image outside the visible area is `deferred` and settled,
// because it is never forced to load; one in view is `loading` and waited for,
// since the browser loads it anyway. Broken, hidden, deferred and other unassessed
// images are in the report, and the caller's policy decides whether they fail a
// test.
//
// A timeout rejects with `InspectionTimeoutError`, carrying the last report, so an
// unfinished inspection can never be mistaken for a passing one. A failed inspection
// rejects at once with its own error.

import { defaultThresholds, type Thresholds } from './ratio.ts';
import type { Report } from './report.ts';
import { ImageWatcher } from './watch.ts';

export interface InspectImagesOptions {
  /** Default: the document. */
  readonly root?: Document | Element;
  /** Cancels the call; it then rejects with `signal.reason`. */
  readonly signal?: AbortSignal;
  /** Default: `defaultThresholds`. */
  readonly thresholds?: Thresholds;
  /** Milliseconds to wait for readiness. Default 5000. */
  readonly timeout?: number;
}

export class InspectionTimeoutError extends Error {
  override readonly name = 'InspectionTimeoutError';
  /** Ids of images still loading in the last report. */
  readonly pending: readonly string[];
  /** The last report, if any inspection finished before the timeout. */
  readonly report: Report | undefined;

  constructor(timeout: number, report: Report | undefined, pending: readonly string[]) {
    super(
      report
        ? `Images still loading after ${timeout} ms: ${pending.join(', ')}.`
        : `No inspection finished within ${timeout} ms.`,
    );
    this.pending = pending;
    this.report = report;
  }
}

const defaultTimeout = 5000;

/** Ids of images the report must wait for: those still loading. */
const pendingIds = (report: Report): string[] =>
  report.entries
    .filter((entry) => entry.measurement.status === 'loading')
    .map((entry) => entry.id);

/** Inspects every <img> in the root (the root included) once all have settled. */
export function inspectImages(options: InspectImagesOptions = {}): Promise<Report> {
  const timeout = options.timeout ?? defaultTimeout;
  if (!(Number.isFinite(timeout) && timeout >= 0)) {
    return Promise.reject(
      new RangeError(`timeout must be a finite number ≥ 0, got ${timeout}.`),
    );
  }
  const { signal } = options;
  if (signal?.aborted) {
    return Promise.reject(signal.reason);
  }
  const root = options.root ?? document;

  return new Promise((resolve, reject) => {
    let last: Report | undefined;
    let pending: string[] = [];
    const finish = (settle: () => void): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      watcher.stop();
      settle();
    };
    const onAbort = (): void => finish(() => reject(signal?.reason));
    const watcher = new ImageWatcher({
      onError: (error) => finish(() => reject(error)),
      onReport: (report) => {
        last = report;
        pending = pendingIds(report);
        if (pending.length === 0) {
          finish(() => resolve(report));
        }
      },
      root,
      thresholds: options.thresholds ?? defaultThresholds,
    });
    const timer = setTimeout(
      () => finish(() => reject(new InspectionTimeoutError(timeout, last, pending))),
      timeout,
    );
    signal?.addEventListener('abort', onAbort, { once: true });
    watcher.start();
  });
}

// One controller per preview: owns the interactive ImageWatcher, its overlay and the
// report messages (PLAN.md, "Lifecycle integration"). Framework-independent; preview.ts
// connects it to Storybook.
//
// Storybook runs `beforeEach` again on every globals or args change without running
// its cleanup in between, and runs all piled-up cleanups at story teardown
// (e2e/lifecycle.test.ts). So `sync` is idempotent: the same story and settings keep
// the running watcher. `teardown` stops it only for the story it belongs to, and does
// nothing the second time.
//
// A report that says nothing new (a script animating the story writes a style every
// frame) is neither sent nor drawn again.

import type { Thresholds } from './measurement/ratio.ts';
import type { Report } from './measurement/report.ts';
import { ImageWatcher } from './measurement/watch.ts';
import type {
  OffReason,
  ReportErrorMessage,
  ReportMeasuringMessage,
  ReportMessage,
  ReportOffMessage,
  ReportOnMessage,
} from './messages.ts';
import { Overlay, type OverlayItem } from './overlay.ts';
import { overlayLabel } from './panel-model.ts';
import type { LabelMode, OverlayMode } from './settings.ts';

export interface StoryState {
  /** Inspection on for this story (enabled, story view, not disabled by parameters). */
  readonly active: boolean;
  /** What an overlay label shows. Default `ratio`. */
  readonly labels?: LabelMode;
  /** Why it is off, when `active` is false. Default `not-enabled`. */
  readonly offReason?: Exclude<OffReason, 'teardown'>;
  /** Which images get an overlay box. Default `all`. */
  readonly overlays?: OverlayMode;
  readonly storyId: string;
  readonly thresholds: Thresholds;
}

export interface PreviewControllerOptions {
  readonly emit: (message: ReportMessage) => void;
  /** Default: the document. */
  readonly root?: Document | Element;
  /** Default: random. */
  readonly session?: string;
}

const sameThresholds = (a: Thresholds, b: Thresholds): boolean =>
  a.undersized.warning === b.undersized.warning &&
  a.undersized.error === b.undersized.error &&
  a.oversized.warning === b.oversized.warning &&
  a.oversized.error === b.oversized.error;

// `crypto.randomUUID` needs a secure context; Storybook is often served over plain
// HTTP on a LAN address. Uniqueness between reloads is all that is needed.
const randomSession = (): string =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export class PreviewController {
  readonly #emit: (message: ReportMessage) => void;
  #items: readonly OverlayItem[] = [];
  #labels: LabelMode = 'ratio';
  #last: ReportMessage | undefined;
  #mode: OverlayMode = 'all';
  #overlay: Overlay | undefined;
  /** The newest report of the running watcher, to relabel without a new report. */
  #report: Report | undefined;
  readonly #root: Document | Element | undefined;
  #selected: string | null = null;
  /** The content of the last report sent (all but its revision). */
  #sent: string | undefined;
  #sequence = 0;
  readonly #session: string;
  #storyId: string | undefined;
  #thresholds: Thresholds | undefined;
  #watcher: ImageWatcher | undefined;

  constructor(options: PreviewControllerOptions) {
    this.#emit = options.emit;
    this.#root = options.root;
    this.#session = options.session ?? randomSession();
  }

  get active(): boolean {
    return this.#watcher !== undefined;
  }

  /** Brings the controller in line with the story and its settings. */
  sync(state: StoryState): void {
    if (!state.active) {
      this.#stop();
      const reason = state.offReason ?? 'not-enabled';
      const last = this.#last;
      if (
        last?.state !== 'off' ||
        last.storyId !== state.storyId ||
        last.reason !== reason
      ) {
        this.#send({ reason, state: 'off', storyId: state.storyId });
      }
      this.#storyId = state.storyId;
      return;
    }
    const mode = state.overlays ?? 'all';
    const labels = state.labels ?? 'ratio';
    if (this.#watcher && this.#storyId === state.storyId) {
      const relabel = labels !== this.#labels;
      this.#labels = labels;
      if (relabel && this.#report) {
        this.#items = this.#overlayItems(this.#watcher, this.#report);
      }
      if (relabel || mode !== this.#mode) {
        this.#mode = mode;
        this.#render();
      }
      if (this.#thresholds && !sameThresholds(this.#thresholds, state.thresholds)) {
        this.#thresholds = state.thresholds;
        this.#watcher.setThresholds(state.thresholds);
      }
      return;
    }
    this.#stop();
    const { storyId } = state;
    this.#storyId = storyId;
    this.#thresholds = state.thresholds;
    this.#mode = mode;
    this.#labels = labels;
    const overlay = new Overlay();
    this.#overlay = overlay;
    const watcher = new ImageWatcher({
      // The overlay's host changes are its own, not the story's.
      ignore: (node) => node === overlay.host || overlay.host.contains(node),
      // The panel says so; the overlay keeps the last report's boxes.
      onError: (error) => {
        console.error('[storybook-addon-image-resolution] Inspection failed:', error);
        this.#sent = undefined;
        this.#send({ error: String(error), state: 'error', storyId });
      },
      onReport: (report) => {
        const content = JSON.stringify({ ...report, revision: 0 });
        if (content === this.#sent) {
          return;
        }
        this.#sent = content;
        this.#report = report;
        this.#items = this.#overlayItems(watcher, report);
        this.#render();
        this.#send({ report, state: 'on', storyId });
      },
      ...(this.#root ? { root: this.#root } : {}),
      thresholds: state.thresholds,
    });
    this.#watcher = watcher;
    // The panel says so at once, instead of "off" until the first report.
    this.#send({ state: 'measuring', storyId });
    watcher.start();
  }

  /**
   * Highlights one reported image of the current story, or none (`id` null). A
   * selection for another story is ignored; a new watcher starts without one.
   */
  select(storyId: string, id: string | null): void {
    if (storyId !== this.#storyId || !this.#overlay) {
      return;
    }
    this.#selected = id;
    this.#render();
  }

  /** Story teardown. Only the first call for the current story does anything. */
  teardown(storyId: string): void {
    if (this.#storyId !== storyId || !this.#watcher) {
      return;
    }
    this.#stop();
    this.#send({ reason: 'teardown', state: 'off', storyId });
  }

  /** Sends the latest message again, for a manager that mounted late. */
  resend(): void {
    if (this.#last) {
      this.#emit(this.#last);
    }
  }

  /** Stops everything without a message (module replacement). */
  dispose(): void {
    this.#stop();
  }

  /** One overlay item per reported image that is still in the document. */
  #overlayItems(watcher: ImageWatcher, report: Report): OverlayItem[] {
    const items: OverlayItem[] = [];
    for (const entry of report.entries) {
      const element = watcher.imageFor(entry.id);
      if (element) {
        items.push({ element, id: entry.id, ...overlayLabel(entry, this.#labels) });
      }
    }
    return items;
  }

  /**
   * The overlay boxes for the mode; never for an image that is not rendered. The
   * highlighted image always keeps its box.
   */
  #render(): void {
    const overlay = this.#overlay;
    if (!overlay) {
      return;
    }
    const shown = this.#items.filter(
      (item) =>
        item.id === this.#selected ||
        (item.status !== 'not-rendered' &&
          (this.#mode === 'all' ||
            (this.#mode === 'findings' &&
              item.status !== 'pass' &&
              item.status !== 'not-applicable'))),
    );
    overlay.update(shown);
    overlay.select(this.#selected);
  }

  #stop(): void {
    this.#items = [];
    this.#report = undefined;
    this.#sent = undefined;
    this.#selected = null;
    this.#watcher?.stop();
    this.#watcher = undefined;
    this.#overlay?.destroy();
    this.#overlay = undefined;
    this.#thresholds = undefined;
  }

  #send(
    message:
      | Omit<ReportErrorMessage, 'sequence' | 'session'>
      | Omit<ReportMeasuringMessage, 'sequence' | 'session'>
      | Omit<ReportOffMessage, 'sequence' | 'session'>
      | Omit<ReportOnMessage, 'sequence' | 'session'>,
  ): void {
    this.#sequence += 1;
    const full = { ...message, sequence: this.#sequence, session: this.#session };
    this.#last = full;
    this.#emit(full);
  }
}

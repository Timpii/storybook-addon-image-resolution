// Keeps a report current while inspection is on (PLAN.md, "Observation and
// lifecycle"). Nothing runs before `start` or after `stop`: the addon stays
// hands-off while inspection is off, including the resource-timing observer.
//
// Triggers, coalesced into at most one inspection per animation frame (or per
// `fallbackDelay` where frames pause: a hidden tab runs no animation frames):
// - insertion or removal of <img>, <source> or <picture> nodes;
// - source-related attribute changes on those elements;
// - `style`, `class`, `hidden`, `open`, `data-*` and `aria-*` changes on an image or
//   an element that contains one (component libraries style by `data-state`), which
//   can hide or show an image without resizing it (visibility: hidden); `toggle`
//   (<details>, popovers). The same changes on other elements are ignored: a script
//   animating the page writes styles every frame, and what such an element can do
//   to an image's size is seen by the ResizeObserver;
// - stylesheets added, removed or edited anywhere in the document (`<style>`,
//   `<link rel=stylesheet>` and its `load`): CSS hot reload, theme switches. Rules
//   changed only through the CSS object model (`insertRule`, as CSS-in-JS does in
//   production builds) are not noticed;
// - image `load` and `error` (also covers responsive reselection, which loads the
//   new candidate);
// - resizing of any inspected image (ResizeObserver);
// - the end of a finite animation or transition on an image or an ancestor, found
//   with `getAnimations()` after each report: a transform changes the painted size
//   without resizing the layout box, so ResizeObserver misses it. `animationstart`
//   and `transitionrun` cover ones that start without a DOM change (`:hover`, a
//   stylesheet rule). A Web Animations API animation started later without any
//   other trigger is not noticed;
// - window resize and DPR changes.
// Nodes the caller marks as its own (overlays) are ignored.
//
// Inspections never overlap: a trigger during one schedules another after it. A failed
// inspection goes to `onError`, and the watcher keeps observing.

import { Inspector, imagesIn } from './inspect.ts';
import { measurePaintedBox } from './painted.ts';
import type { Thresholds } from './ratio.ts';
import { ResourceReader } from './reader.ts';
import type { Report } from './report.ts';
import { ResourceTypes } from './timing.ts';

export interface ImageWatcherOptions {
  /** True for the caller's own nodes, such as overlays. Their changes are ignored. */
  readonly ignore?: (node: Node) => boolean;
  /** Receives an inspection that failed. Default: logged with `console.error`. */
  readonly onError?: (error: unknown) => void;
  /** Receives every new report, in increasing revision order. */
  readonly onReport: (report: Report) => void;
  /** Default: the document. */
  readonly root?: Document | Element;
  readonly thresholds: Thresholds;
}

/** Milliseconds after which a scheduled inspection runs if no frame came first. */
const fallbackDelay = 100;

const imageTags = new Set(['IMG', 'PICTURE', 'SOURCE']);
const sourceAttributes = [
  'height',
  'loading',
  'media',
  'sizes',
  'src',
  'srcset',
  'type',
  'width',
];
const visibilityAttributes = ['class', 'hidden', 'open', 'style'];

/** Attributes that stylesheets commonly select on: `data-state`, `aria-expanded`. */
const isStylingHook = (name: string): boolean =>
  name.startsWith('data-') || name.startsWith('aria-');

const isStylesheet = (node: Node): boolean =>
  node.nodeName === 'STYLE' ||
  (node instanceof HTMLLinkElement && node.relList.contains('stylesheet'));

/** True for a mutation that adds, removes or edits a stylesheet. */
const touchesStylesheets = (record: MutationRecord): boolean =>
  record.type === 'characterData'
    ? record.target.parentNode?.nodeName === 'STYLE'
    : record.target.nodeName === 'STYLE' ||
      [...record.addedNodes, ...record.removedNodes].some(isStylesheet);

const touchesImages = (node: Node): boolean =>
  imageTags.has(node.nodeName) ||
  (node instanceof Element && node.querySelector('img, picture, source') !== null);

function contentBoxKey(image: HTMLImageElement): string {
  const box = measurePaintedBox(image)?.contentBox;
  return box ? `${box.width}x${box.height}` : 'none';
}

export class ImageWatcher {
  /** Animations whose end already triggers a report. */
  #awaited = new WeakSet<Animation>();
  #dprQuery: MediaQueryList | undefined;
  /** Cancels the scheduled inspection, while one is scheduled. */
  #cancelScheduled: (() => void) | undefined;
  /**
   * Content box of each newly observed image when observing started. Its first
   * resize notification only reports the initial size, so it counts as a change
   * only when the box differs from this.
   */
  #fresh = new WeakMap<HTMLImageElement, string>();
  readonly #ignore: (node: Node) => boolean;
  /** The reported images that are in the document, by report entry id. */
  #images = new Map<string, HTMLImageElement>();
  readonly #inspector: Inspector;
  #mutations: MutationObserver | undefined;
  #stylesheets: MutationObserver | undefined;
  readonly #onError: (error: unknown) => void;
  readonly #onReport: (report: Report) => void;
  readonly #reader: ResourceReader;
  #resizes: ResizeObserver | undefined;
  readonly #root: Document | Element;
  #running: Promise<void> | undefined;
  #stale = false;
  #thresholds: Thresholds;
  readonly #types = new ResourceTypes();

  constructor(options: ImageWatcherOptions) {
    this.#ignore = options.ignore ?? (() => false);
    this.#onError =
      options.onError ??
      ((error) =>
        console.error('[storybook-addon-image-resolution] Inspection failed:', error));
    this.#onReport = options.onReport;
    this.#root = options.root ?? document;
    this.#thresholds = options.thresholds;
    this.#reader = new ResourceReader({ resourceType: this.#types.lookup });
    this.#inspector = new Inspector({ reader: this.#reader });
  }

  /** The inspector, for mapping report ids back to elements. */
  get inspector(): Inspector {
    return this.#inspector;
  }

  /** The image of a report entry, while it is in the document. */
  imageFor(id: string): HTMLImageElement | undefined {
    return this.#images.get(id);
  }

  get active(): boolean {
    return this.#mutations !== undefined;
  }

  /** Starts observing and schedules a first report. Idempotent. */
  start(): void {
    if (this.#mutations) {
      return;
    }
    this.#types.start();
    this.#mutations = new MutationObserver((records) => {
      if (records.some((record) => this.#relevant(record))) {
        this.schedule();
      }
    });
    // All attributes: a filter cannot name the data-* and aria-* ones (#relevant).
    this.#mutations.observe(this.#root, {
      attributes: true,
      childList: true,
      subtree: true,
    });
    this.#stylesheets = new MutationObserver((records) => {
      if (records.some(touchesStylesheets)) {
        this.schedule();
      }
    });
    this.#stylesheets.observe(this.#document, {
      characterData: true,
      childList: true,
      subtree: true,
    });
    this.#document.addEventListener('load', this.#onStylesheetLoad, true);
    this.#root.addEventListener('toggle', this.#onToggle, true);
    this.#resizes = new ResizeObserver((entries) => this.#onResize(entries));
    this.#root.addEventListener('load', this.#onLoad, true);
    this.#root.addEventListener('error', this.#onLoad, true);
    this.#root.addEventListener('animationstart', this.#onAnimation, true);
    this.#root.addEventListener('transitionrun', this.#onAnimation, true);
    window.addEventListener('resize', this.schedule);
    this.#watchDpr();
    this.schedule();
  }

  /** Stops everything, drops cached readings and discards an inspection in flight. */
  stop(): void {
    if (!this.#mutations) {
      return;
    }
    this.#mutations.disconnect();
    this.#mutations = undefined;
    this.#stylesheets?.disconnect();
    this.#stylesheets = undefined;
    this.#document.removeEventListener('load', this.#onStylesheetLoad, true);
    this.#root.removeEventListener('toggle', this.#onToggle, true);
    this.#resizes?.disconnect();
    this.#resizes = undefined;
    this.#images = new Map();
    this.#fresh = new WeakMap();
    this.#root.removeEventListener('load', this.#onLoad, true);
    this.#root.removeEventListener('error', this.#onLoad, true);
    this.#root.removeEventListener('animationstart', this.#onAnimation, true);
    this.#root.removeEventListener('transitionrun', this.#onAnimation, true);
    window.removeEventListener('resize', this.schedule);
    this.#awaited = new WeakSet();
    this.#dprQuery?.removeEventListener('change', this.#onDpr);
    this.#dprQuery = undefined;
    this.#cancelScheduled?.();
    this.#cancelScheduled = undefined;
    this.#stale = false;
    this.#types.stop();
    this.#reader.clear();
  }

  setThresholds(thresholds: Thresholds): void {
    this.#thresholds = thresholds;
    this.schedule();
  }

  /**
   * Requests a new report in the next animation frame, or after `fallbackDelay` when
   * no frame comes (a hidden tab), so `inspectImages` finishes in a background tab.
   */
  readonly schedule = (): void => {
    if (!this.#mutations) {
      return;
    }
    if (this.#running) {
      this.#stale = true;
      return;
    }
    if (this.#cancelScheduled) {
      return;
    }
    const run = (): void => {
      this.#cancelScheduled?.();
      this.#cancelScheduled = undefined;
      this.#run();
    };
    const frame = requestAnimationFrame(run);
    const timer = setTimeout(run, fallbackDelay);
    this.#cancelScheduled = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  };

  #run(): void {
    const mutations = this.#mutations;
    this.#stale = false;
    this.#running = this.#inspector
      .inspect(this.#thresholds, this.#root)
      .then((report) => {
        // Stopped, or stopped and started again, while inspecting.
        if (this.#mutations !== mutations || !mutations) {
          return;
        }
        this.#observeSizes(report);
        this.#awaitAnimations();
        this.#onReport(report);
      })
      .catch((error: unknown) => {
        if (this.#mutations === mutations && mutations) {
          this.#onError(error);
        }
      })
      .finally(() => {
        this.#running = undefined;
        if (this.#stale) {
          this.schedule();
        }
      });
  }

  /** Reports again when each finite animation that can move an image ends. */
  #awaitAnimations(): void {
    const root = this.#root;
    const animations =
      root instanceof Document
        ? root.getAnimations()
        : root.getAnimations({ subtree: true });
    for (const animation of animations) {
      const effect = animation.effect;
      const target = effect instanceof KeyframeEffect ? effect.target : null;
      if (
        this.#awaited.has(animation) ||
        !target ||
        this.#ignore(target) ||
        !touchesImages(target) ||
        effect?.getComputedTiming().endTime === Number.POSITIVE_INFINITY
      ) {
        continue;
      }
      this.#awaited.add(animation);
      // A cancelled animation rejects; the image is back where it was, worth a look.
      animation.finished.then(this.schedule, this.schedule);
    }
  }

  readonly #onAnimation = (event: Event): void => {
    if (
      event.target instanceof Element &&
      !this.#ignore(event.target) &&
      touchesImages(event.target)
    ) {
      this.schedule();
    }
  };

  #observeSizes(report: Report): void {
    const ids = new Set(report.entries.map((entry) => entry.id));
    const current = new Map<string, HTMLImageElement>();
    for (const image of imagesIn(this.#root)) {
      const id = this.#inspector.idOf(image);
      if (ids.has(id)) {
        current.set(id, image);
      }
    }
    const before = new Set(this.#images.values());
    const after = new Set(current.values());
    for (const image of before) {
      if (!after.has(image)) {
        this.#resizes?.unobserve(image);
      }
    }
    for (const image of after) {
      if (!before.has(image)) {
        this.#fresh.set(image, contentBoxKey(image));
        this.#resizes?.observe(image);
      }
    }
    this.#images = current;
  }

  #relevant(record: MutationRecord): boolean {
    if (this.#ignore(record.target)) {
      return false;
    }
    if (record.type === 'attributes') {
      const name = record.attributeName ?? '';
      if (imageTags.has(record.target.nodeName)) {
        return (
          sourceAttributes.includes(name) ||
          visibilityAttributes.includes(name) ||
          isStylingHook(name)
        );
      }
      return (
        (visibilityAttributes.includes(name) || isStylingHook(name)) &&
        touchesImages(record.target)
      );
    }
    if (imageTags.has(record.target.nodeName)) {
      // Children of <picture> are <source> and <img>.
      return true;
    }
    return [...record.addedNodes, ...record.removedNodes].some(
      (node) => !this.#ignore(node) && touchesImages(node),
    );
  }

  #onResize(entries: readonly ResizeObserverEntry[]): void {
    let changed = false;
    for (const { target } of entries) {
      // A newly observed image reports its first size: a change only if it differs
      // from the size it had when it was reported.
      if (!(target instanceof HTMLImageElement && this.#fresh.has(target))) {
        changed = true;
        continue;
      }
      changed ||= contentBoxKey(target) !== this.#fresh.get(target);
      this.#fresh.delete(target);
    }
    if (changed) {
      this.schedule();
    }
  }

  /** The root's document, where stylesheets live even when the root is an element. */
  get #document(): Document {
    return this.#root instanceof Document ? this.#root : this.#root.ownerDocument;
  }

  readonly #onStylesheetLoad = (event: Event): void => {
    if (event.target instanceof Node && isStylesheet(event.target)) {
      this.schedule();
    }
  };

  readonly #onToggle = (event: Event): void => {
    if (event.target instanceof Element && touchesImages(event.target)) {
      this.schedule();
    }
  };

  readonly #onLoad = (event: Event): void => {
    if (event.target instanceof HTMLImageElement && !this.#ignore(event.target)) {
      this.schedule();
    }
  };

  readonly #onDpr = (): void => {
    this.#watchDpr();
    this.schedule();
  };

  /** A resolution query matches only the current DPR, so it is renewed on change. */
  #watchDpr(): void {
    this.#dprQuery?.removeEventListener('change', this.#onDpr);
    this.#dprQuery = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.#dprQuery.addEventListener('change', this.#onDpr);
  }
}

// Outlines and compact labels over inspected images, in the preview (PLAN.md, "Story
// overlays"). Framework-independent.
//
// - Isolated: a custom element on <html> (not <body>) with its own shadow root, so
//   story CSS such as `body > div` cannot reach it and its styles cannot leak out.
// - Inert: `position: fixed`, `pointer-events: none` and `aria-hidden`; the panel is
//   the accessible source of the same information. It never changes story layout.
// - Follows layout: an image can move without resizing (content above it grows),
//   which the watcher does not report. While the overlay exists it reads the images'
//   positions once per animation frame and writes only boxes that moved.
// - Clipped like the image: by scrolling or clipping ancestors (`visibleRect`).
// - Above everything, including modal dialogs and popovers: the host is a manual
//   popover in the top layer, shown again whenever a dialog or popover opens, which
//   puts it back on top. While a modal dialog is open, the page behind its backdrop
//   gets no boxes: only images in the topmost modal dialog and in popovers opened
//   after it do.
// - Fits small images: the border is a quarter of the box's smaller side (1 to 4 px),
//   and a label that does not fit inside the border shows only its symbol, except on
//   the highlighted image. Label sizes are measured once per update, not per frame,
//   and only for new or changed labels: an update keeps the box of an id it had.

import { visibleRect } from './measurement/measure.ts';
import { OVERLAY_STYLES } from './overlay-styles.ts';
import type { RowStatus } from './panel-model.ts';

export interface OverlayItem {
  readonly element: Element;
  /** The report entry id, for selection later. */
  readonly id: string;
  readonly status: RowStatus;
  /** The status symbol alone, e.g. `✕`, for boxes too small for the text. */
  readonly symbol: string;
  /** Symbol and short text, e.g. `✕ 200%`. */
  readonly text: string;
}

/** The widest border, for images at least 16 px on their smaller side. */
const MAX_BORDER = 4;

/** A quarter of the smaller side, from 1 px to `MAX_BORDER`. */
const borderFor = (width: number, height: number): number =>
  Math.min(MAX_BORDER, Math.max(1, Math.floor(Math.min(width, height) / 4)));

export const OVERLAY_TAG = 'image-resolution-overlay';

/** `:modal` and `:popover-open` throw in engines that do not know them. */
function matchesSafely(element: Element, selector: string): boolean {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
}

const isModal = (dialog: Element): boolean => matchesSafely(dialog, ':modal');
const isPopoverOpen = (popover: Element): boolean =>
  matchesSafely(popover, ':popover-open');

interface Placed {
  readonly box: HTMLElement;
  /** Whether the full text fits inside the border, as of the last position. */
  fits: boolean;
  readonly item: OverlayItem;
  readonly label: HTMLElement;
  last: string;
  /** The full text's label size, measured on update. */
  readonly size: { readonly height: number; readonly width: number };
}

export class Overlay {
  readonly host: HTMLElement;
  #frame: number | undefined;
  /** Dialogs opening (their `open` attribute), to stay above them. */
  readonly #layers: MutationObserver;
  /** When each dialog or popover opened, as a count: later is above. */
  readonly #opened = new WeakMap<Element, number>();
  #openings = 0;
  #placed: Placed[] = [];
  readonly #root: ShadowRoot;
  #selected: string | null = null;

  constructor(doc: Document = document) {
    this.host = doc.createElement(OVERLAY_TAG);
    this.host.setAttribute('aria-hidden', 'true');
    this.#root = this.host.attachShadow({ mode: 'open' });
    const style = doc.createElement('style');
    style.textContent = OVERLAY_STYLES;
    this.#root.append(style);
    doc.documentElement.append(this.host);
    this.host.popover = 'manual';
    this.#raise();
    this.#layers = new MutationObserver((records) => {
      for (const { target } of records) {
        if (target instanceof Element && target.hasAttribute('open')) {
          this.#markOpened(target);
        }
      }
      this.#raise();
    });
    this.#layers.observe(doc.documentElement, {
      attributeFilter: ['open'],
      subtree: true,
    });
    doc.addEventListener('toggle', this.#onToggle, true);
    this.#tick();
  }

  /** To the top of the top layer: shown last is painted last. */
  readonly #raise = (): void => {
    if (this.host.matches(':popover-open')) {
      this.host.hidePopover();
    }
    this.host.showPopover();
  };

  /** Popovers (and dialogs, where supported) opening or closing; not our own. */
  readonly #onToggle = (event: Event): void => {
    if (event.target !== this.host && (event as ToggleEvent).newState === 'open') {
      if (event.target instanceof Element) {
        this.#markOpened(event.target);
      }
      this.#raise();
    }
  };

  /**
   * Ranks an opening above everything opened before. A dialog reports one opening
   * twice (its `open` attribute, then `toggle`), which keeps the order.
   */
  #markOpened(element: Element): void {
    this.#openings += 1;
    this.#opened.set(element, this.#openings);
  }

  /**
   * While a modal dialog is open, what can show above its backdrop: the topmost modal
   * dialog and popovers opened after it. Undefined when no modal dialog is open.
   */
  #visibleLayers(): Element[] | undefined {
    const doc = this.host.ownerDocument;
    let modal: Element | undefined;
    let rank = -1;
    for (const dialog of doc.querySelectorAll('dialog[open]')) {
      const opened = this.#opened.get(dialog) ?? 0;
      if (isModal(dialog) && opened >= rank) {
        modal = dialog;
        rank = opened;
      }
    }
    if (!modal) {
      return undefined;
    }
    const above = [...doc.querySelectorAll('[popover]')].filter(
      (popover) =>
        popover !== this.host &&
        (this.#opened.get(popover) ?? -1) > rank &&
        isPopoverOpen(popover),
    );
    return [modal, ...above];
  }

  /**
   * One box per item. A box whose id stays is kept, with its position, and redrawn
   * only when its image or text changed; the others are added or removed.
   */
  update(items: readonly OverlayItem[]): void {
    const before = new Map(this.#placed.map((placed) => [placed.item.id, placed]));
    const doc = this.host.ownerDocument;
    const kept = items.map((item) => {
      const old = before.get(item.id);
      before.delete(item.id);
      if (old) {
        old.box.dataset['status'] = item.status;
        return { box: old.box, item, label: old.label, old };
      }
      const box = doc.createElement('div');
      box.dataset['box'] = '';
      box.dataset['status'] = item.status;
      box.dataset['id'] = item.id;
      box.hidden = true;
      box.toggleAttribute('data-selected', item.id === this.#selected);
      const label = doc.createElement('span');
      label.dataset['label'] = '';
      label.textContent = item.text;
      box.append(label);
      this.#root.append(box);
      return { box, item, label, old: undefined };
    });
    for (const { box } of before.values()) {
      box.remove();
    }
    // Later boxes paint over earlier ones: keep the items' order.
    const order = kept.map(({ box }) => box);
    const current = [...this.#root.querySelectorAll(':scope > [data-box]')];
    if (order.some((box, index) => current[index] !== box)) {
      this.#root.append(...order);
    }
    const changed = kept.filter(
      ({ item, old }) =>
        !old || old.item.text !== item.text || old.item.element !== item.element,
    );
    const sizes = this.#measure(changed.map(({ item }) => item.text));
    const measured = new Map(changed.map((entry, index) => [entry, sizes[index]]));
    this.#placed = kept.map((entry) => {
      const { box, item, label, old } = entry;
      const size = measured.get(entry);
      if (old && !size) {
        return { box, fits: old.fits, item, label, last: old.last, size: old.size };
      }
      return {
        box,
        fits: true,
        item,
        label,
        last: '',
        size: size ?? { height: 0, width: 0 },
      };
    });
    this.#position();
  }

  /** Label sizes for the texts, in one layout: in a hidden copy of the label styles. */
  #measure(texts: readonly string[]): { height: number; width: number }[] {
    if (texts.length === 0) {
      return [];
    }
    const doc = this.host.ownerDocument;
    const measure = doc.createElement('div');
    measure.dataset['measure'] = '';
    const labels = texts.map((text) => {
      const label = doc.createElement('span');
      label.dataset['label'] = '';
      label.textContent = text;
      measure.append(label);
      return label;
    });
    this.#root.append(measure);
    const sizes = labels.map((label) => {
      const { height, width } = label.getBoundingClientRect();
      return { height, width };
    });
    measure.remove();
    return sizes;
  }

  /** The full text when it fits or the box is highlighted, otherwise the symbol. */
  #label(placed: Placed): void {
    const { item, label } = placed;
    const text = placed.fits || item.id === this.#selected ? item.text : item.symbol;
    if (label.textContent !== text) {
      label.textContent = text;
    }
  }

  /**
   * Highlights the box of one item id, or none. Kept across updates. Never scrolls:
   * an image outside the visible area simply has no visible box.
   */
  select(id: string | null): void {
    this.#selected = id;
    for (const placed of this.#placed) {
      placed.box.toggleAttribute('data-selected', placed.item.id === id);
      this.#label(placed);
    }
  }

  destroy(): void {
    if (this.#frame !== undefined) {
      cancelAnimationFrame(this.#frame);
      this.#frame = undefined;
    }
    this.#placed = [];
    this.#layers.disconnect();
    this.host.ownerDocument.removeEventListener('toggle', this.#onToggle, true);
    this.host.remove();
  }

  #tick = (): void => {
    this.#position();
    this.#frame = requestAnimationFrame(this.#tick);
  };

  /** Writes the boxes whose clipped rectangle changed since the last frame. */
  #position(): void {
    const layers = this.#visibleLayers();
    for (const placed of this.#placed) {
      const { element } = placed.item;
      const shown =
        element.isConnected &&
        (!layers || layers.some((layer) => layer.contains(element)));
      const rect = shown ? visibleRect(element) : undefined;
      const key = rect ? `${rect.left},${rect.top},${rect.right},${rect.bottom}` : '';
      if (key === placed.last) {
        continue;
      }
      placed.last = key;
      const { box } = placed;
      if (!rect || rect.right - rect.left <= 0 || rect.bottom - rect.top <= 0) {
        box.hidden = true;
        continue;
      }
      const width = rect.right - rect.left;
      const height = rect.bottom - rect.top;
      const border = borderFor(width, height);
      box.hidden = false;
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${width}px`;
      box.style.height = `${height}px`;
      box.style.borderWidth = `${border}px`;
      placed.fits =
        placed.size.width <= width - 2 * border &&
        placed.size.height <= height - 2 * border;
      this.#label(placed);
    }
  }
}

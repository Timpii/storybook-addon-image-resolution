// ImageWatcher: the report follows DOM, source, size and viewport changes, bursts
// coalesce, the caller's own nodes are ignored, and nothing runs after stop.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { Inspector } from '../src/measurement/inspect.ts';
import type { Thresholds } from '../src/measurement/ratio.ts';
import type { Report } from '../src/measurement/report.ts';
import { ImageWatcher } from '../src/measurement/watch.ts';
import { fixture, mount, swapSource } from './helpers.ts';

const thresholds: Thresholds = {
  oversized: { error: 150, warning: 125 },
  undersized: { error: 100 / 1.5, warning: 80 },
};

const frames = (count: number): Promise<void> =>
  new Promise((resolve) => {
    const step = (left: number): void => {
      if (left === 0) {
        resolve();
      } else {
        requestAnimationFrame(() => step(left - 1));
      }
    };
    step(count);
  });

const watchers: ImageWatcher[] = [];
afterEach(() => {
  for (const watcher of watchers.splice(0)) {
    watcher.stop();
  }
  vi.restoreAllMocks();
});

/** Starts a watcher on `root` and collects its reports. */
function watch(
  root: Element,
  ignore?: (node: Node) => boolean,
): {
  readonly reports: Report[];
  readonly watcher: ImageWatcher;
  next: (predicate?: (report: Report) => boolean) => Promise<Report>;
} {
  const reports: Report[] = [];
  const waiting: Array<{
    predicate: (report: Report) => boolean;
    resolve: (report: Report) => void;
  }> = [];
  const watcher = new ImageWatcher({
    ...(ignore ? { ignore } : {}),
    onReport: (report) => {
      reports.push(report);
      for (const waiter of [...waiting]) {
        if (waiter.predicate(report)) {
          waiting.splice(waiting.indexOf(waiter), 1);
          waiter.resolve(report);
        }
      }
    },
    root,
    thresholds,
  });
  watchers.push(watcher);
  const next = (predicate: (report: Report) => boolean = () => true): Promise<Report> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No matching report.')), 3000);
      waiting.push({
        predicate,
        resolve: (report) => {
          clearTimeout(timer);
          resolve(report);
        },
      });
    });
  watcher.start();
  return { next, reports, watcher };
}

const img = (width: string, name = 'r800.png'): string =>
  `<img src="${fixture(name)}" style="width:${width};display:block">`;

async function host(html: string, wait = true): Promise<HTMLElement> {
  const image = await mount(html, { wait });
  const parent = image.parentElement;
  if (!parent) {
    throw new Error('No host.');
  }
  return parent;
}

const widthOf = (report: Report, index = 0): number | undefined => {
  const entry = report.entries[index];
  return entry?.kind === 'assessed' ? entry.measurement.painted.scaled.width : undefined;
};

describe('ImageWatcher', () => {
  it('reports once on start, and not again while nothing changes', async () => {
    const root = await host(img('200px'));
    const { next, reports } = watch(root);
    const first = await next();
    expect(first.entries).toHaveLength(1);
    // A cached image can still fire its original load event late (Firefox, WebKit),
    // which may add one report; after that there must be no report loop.
    await frames(5);
    const settled = reports.length;
    expect(settled).toBeLessThanOrEqual(2);
    await frames(10);
    expect(reports).toHaveLength(settled);
  });

  it('follows insertion and removal', async () => {
    const root = await host(img('200px'));
    const { next } = watch(root);
    await next();
    const added = document.createElement('div');
    added.innerHTML = img('100px', 'r400.png');
    root.append(added);
    expect((await next((r) => r.entries.length === 2)).entries).toHaveLength(2);
    added.remove();
    expect((await next((r) => r.entries.length === 1)).entries).toHaveLength(1);
  });

  it('coalesces a burst of insertions into one report', async () => {
    const root = await host(img('200px'));
    const { next, reports } = watch(root);
    await next();
    for (let index = 0; index < 10; index += 1) {
      root.insertAdjacentHTML('beforeend', img('50px', 'r400.png'));
    }
    await next((r) => r.entries.length === 11);
    await frames(3);
    // The inserted images load later and may add reports, but the burst itself is one.
    expect(reports[1]?.entries).toHaveLength(11);
  });

  it('follows a source change', async () => {
    const root = await host(img('200px'));
    const image = root.querySelector('img');
    const { next } = watch(root);
    await next();
    if (!image) {
      throw new Error('No image.');
    }
    await swapSource(image, fixture('r400.png'));
    const report = await next(
      (r) =>
        r.entries[0]?.kind === 'assessed' &&
        r.entries[0].measurement.resource.size.width === 400,
    );
    expect(report.entries[0]?.measurement.currentSrc).toBe(fixture('r400.png'));
  });

  it('follows a resize caused outside the root (ResizeObserver)', async () => {
    const root = await host(img('100%'));
    root.style.width = '200px';
    const { next } = watch(root);
    expect(widthOf(await next())).toBeCloseTo(200);
    const style = document.createElement('style');
    style.textContent = 'div.watch-wide { width: 300px !important; }';
    document.head.append(style);
    try {
      root.classList.add('watch-wide');
      // The class change alone also schedules; remove that cause by checking the size.
      expect(widthOf(await next((r) => (widthOf(r) ?? 0) > 250))).toBeCloseTo(300);
    } finally {
      style.remove();
    }
  });

  it('watches an <img> passed as the root, its resizes included', async () => {
    const parent = await host(img('100%'));
    parent.style.width = '200px';
    const root = parent.querySelector('img');
    if (!root) {
      throw new Error('No image.');
    }
    const { next } = watch(root);
    expect(widthOf(await next())).toBeCloseTo(200);
    // Outside the root, so only the ResizeObserver sees it.
    parent.style.width = '300px';
    expect(widthOf(await next((r) => (widthOf(r) ?? 0) > 250))).toBeCloseTo(300);
  });

  it('follows a stylesheet-only resize', async () => {
    const root = await host(`<img class="watch-sized" src="${fixture('r800.png')}">`);
    const { next } = watch(root);
    const style = document.createElement('style');
    style.textContent = '.watch-sized { width: 120px; }';
    await next();
    document.head.append(style);
    try {
      expect(widthOf(await next((r) => widthOf(r) === 120))).toBe(120);
    } finally {
      style.remove();
    }
  });

  // A transform changes the painted size without resizing the layout box, so no
  // ResizeObserver notification comes. Found 2026-11-23 in all three engines.
  it('measures again when a CSS transform animation ends', async () => {
    const root = await host(
      `<style>@keyframes zz-grow { to { transform: scale(2) } }
        .zz-grow { animation: zz-grow 200ms 100ms forwards; transform-origin: 0 0 }</style>
      <img class="zz-grow" src="${fixture('r800.png')}" style="width:200px;display:block">`,
    );
    const { next } = watch(root);
    await next((report) => widthOf(report) === 400);
  });

  it('measures again when a transition started by a stylesheet change ends', async () => {
    const root = await host(
      `<style>img { transition: transform 200ms; transform-origin: 0 0 }</style>
      ${img('200px')}`,
    );
    const { next } = watch(root);
    await next();
    // A rule change without any DOM mutation, as :hover would be.
    root.querySelector('style')?.sheet?.insertRule('img { transform: scale(2) }', 1);
    await next((report) => widthOf(report) === 400);
  });

  it('measures again when a Web Animations API animation running at start ends', async () => {
    const root = await host(img('200px'));
    root
      .querySelector('img')
      ?.animate([{ transform: 'scale(1)' }, { transform: 'scale(2)' }], {
        duration: 200,
        fill: 'forwards',
      });
    const { next } = watch(root);
    await next((report) => widthOf(report) === 400);
  });

  // Missed until 2026-11-23 (review): none of these resizes an image or touches a
  // watched attribute.
  /** The whole mounted markup, not just the image's parent as `host` gives. */
  const wrapper = async (html: string): Promise<HTMLElement> => {
    const root = (await mount(html)).closest<HTMLElement>('body > div');
    if (!root) {
      throw new Error('No wrapper.');
    }
    return root;
  };

  const kindOf = (report: Report): string | undefined => {
    const entry = report.entries[0];
    return entry?.kind === 'assessed' ? 'assessed' : entry?.code;
  };

  it('follows opening a <details>', async () => {
    const root = await wrapper(
      `<details><summary>More</summary>${img('200px')}</details>`,
    );
    const { next } = watch(root);
    await next((report) => kindOf(report) === 'hidden');
    root.querySelector('details')?.toggleAttribute('open', true);
    await next((report) => kindOf(report) === 'assessed');
  });

  it('follows a data- or aria- attribute that a stylesheet hides by', async () => {
    const root = await wrapper(
      `<style>[data-state="closed"] img, [aria-hidden="true"] img { visibility: hidden }</style>
      <div data-state="closed"><span>${img('200px')}</span></div>`,
    );
    const panel = root.querySelector('div');
    const { next } = watch(root);
    await next((report) => kindOf(report) === 'hidden');
    panel?.setAttribute('data-state', 'open');
    await next((report) => kindOf(report) === 'assessed');
    panel?.setAttribute('aria-hidden', 'true');
    await next((report) => kindOf(report) === 'hidden');
  });

  it('follows a stylesheet added, edited or removed in <head>', async () => {
    const root = await host(
      `<img class="zz-fit" src="${fixture('r800.png')}" style="width:200px;height:200px;display:block">`,
    );
    const { next } = watch(root);
    const heightOf = (report: Report): number | undefined => {
      const entry = report.entries[0];
      return entry?.kind === 'assessed'
        ? entry.measurement.painted.scaled.height
        : undefined;
    };
    await next((report) => heightOf(report) === 200);
    const style = document.createElement('style');
    style.textContent = '.zz-fit { object-fit: contain }';
    document.head.append(style);
    try {
      await next((report) => heightOf(report) === 100);
      style.textContent = '.zz-fit { object-fit: fill }';
      await next((report) => heightOf(report) === 200);
      style.textContent = '.zz-fit { object-fit: contain }';
      await next((report) => heightOf(report) === 100);
    } finally {
      style.remove();
    }
    await next((report) => heightOf(report) === 200);
  });

  it('follows visibility: hidden on an ancestor, which does not resize', async () => {
    const root = await host(img('200px'));
    const { next } = watch(root);
    await next();
    root.style.visibility = 'hidden';
    const report = await next((r) => r.entries[0]?.measurement.status === 'hidden');
    expect(report.summary.notRendered).toBe(1);
  });

  it('ignores style and class changes on elements without images', async () => {
    const root = await host(img('200px'));
    const other = document.createElement('div');
    other.innerHTML = '<span>text</span>';
    root.after(other);
    const { next } = watch(root.parentElement ?? document.body);
    await next();
    await frames(5);
    const inspect = vi.spyOn(Inspector.prototype, 'inspect');
    for (let step = 0; step < 5; step += 1) {
      other.style.transform = `translateX(${step}px)`;
      other.className = `step-${step}`;
      await frames(1);
    }
    await frames(3);
    expect(inspect).not.toHaveBeenCalled();
    other.remove();
  });

  it('reports a loading image again once it loads', async () => {
    const root = await host(img('200px'));
    const { next } = watch(root);
    await next();
    root.insertAdjacentHTML(
      'beforeend',
      img('200px', `r800.png?watch-load=${Date.now()}`),
    );
    const report = await next((r) => r.entries[1]?.measurement.status === 'measured');
    expect(report.entries).toHaveLength(2);
  });

  it('measures a deferred lazy image once it is scrolled into view', async () => {
    const root = await host(
      `<img loading="lazy" src="${fixture('r800.png')}?watch-lazy=${Date.now()}" style="width:200px;display:block;margin-top:20000px">`,
      false,
    );
    const image = root.querySelector('img');
    const { next } = watch(root);
    expect((await next()).entries[0]?.measurement.status).toBe('deferred');
    image?.scrollIntoView();
    try {
      const report = await next((r) => r.entries[0]?.measurement.status === 'measured');
      expect(report.entries).toHaveLength(1);
    } finally {
      scrollTo(0, 0);
    }
  });

  it('follows the viewport', async () => {
    const root = await host(img('200px'));
    const { next } = watch(root);
    await next();
    // Wait first: the report can arrive before page.viewport() resolves.
    const resized = next((r) => r.context.viewport.width === 1000);
    await page.viewport(1000, 700);
    try {
      const report = await resized;
      expect(report.context.viewport).toEqual({ height: 700, width: 1000 });
    } finally {
      await page.viewport(1280, 800);
    }
  });

  it('ignores the caller’s own nodes', async () => {
    const root = await host(img('200px'));
    const ignore = (node: Node): boolean =>
      node instanceof Element && node.closest('[data-overlay]') !== null;
    const { next, reports } = watch(root, ignore);
    await next();
    // A cached image can still fire its original load event late (Firefox, WebKit).
    await frames(5);
    const before = reports.length;
    const overlay = document.createElement('div');
    overlay.setAttribute('data-overlay', '');
    overlay.innerHTML = '<span></span>';
    root.append(overlay);
    overlay.style.left = '10px';
    overlay.className = 'moved';
    await frames(5);
    expect(reports).toHaveLength(before);
  });

  it('stops observing and discards an inspection in flight', async () => {
    const root = await host(img('200px'));
    const { reports, watcher } = watch(root);
    watcher.stop();
    expect(watcher.active).toBe(false);
    root.insertAdjacentHTML('beforeend', img('100px'));
    await frames(5);
    expect(reports).toHaveLength(0);
  });

  it('passes a failed inspection to onError and keeps watching', async () => {
    const root = await host(img('200px'));
    const failure = new Error('inspection failed');
    vi.spyOn(Inspector.prototype, 'inspect').mockRejectedValueOnce(failure);
    const errors: unknown[] = [];
    const reports: Report[] = [];
    const watcher = new ImageWatcher({
      onError: (error) => errors.push(error),
      onReport: (report) => reports.push(report),
      root,
      thresholds,
    });
    watchers.push(watcher);
    watcher.start();
    await frames(3);
    expect(errors).toEqual([failure]);
    expect(reports).toHaveLength(0);
    root.insertAdjacentHTML('beforeend', img('100px'));
    await frames(5);
    expect(reports.at(-1)?.entries).toHaveLength(2);
  });

  it('can start again after stop', async () => {
    const root = await host(img('200px'));
    const { next, watcher } = watch(root);
    await next();
    watcher.stop();
    watcher.start();
    expect((await next()).entries).toHaveLength(1);
  });
});

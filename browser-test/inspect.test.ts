// Inspector: one report for every <img> under a root, in document order, with stable
// ids, increasing revisions and no decode for images decided without one.
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Inspector } from '../src/measurement/inspect.ts';
import type { Thresholds } from '../src/measurement/ratio.ts';
import { ResourceReader } from '../src/measurement/reader.ts';
import { readBitmapSize } from '../src/measurement/resource.ts';
import { fileOf, fixture, mount, swapSource } from './helpers.ts';

const thresholds: Thresholds = {
  oversized: { error: 150, warning: 125 },
  undersized: { error: 100 / 1.5, warning: 80 },
};

/** Mounts markup and returns the host <div> that holds it. */
async function host(html: string): Promise<HTMLElement> {
  const first = await mount(html);
  const parent = first.closest('div');
  if (!parent) {
    throw new Error('No host.');
  }
  await Promise.all(
    [...parent.querySelectorAll('img')].map((image) =>
      image.loading === 'lazy' ? undefined : image.decode().catch(() => undefined),
    ),
  );
  return parent;
}

const at = (width: number): string =>
  `<img src="${fixture('r800.png')}" style="width:${width}px;display:block">`;

describe('Inspector', () => {
  it('reports every image in document order with every outcome counted', async () => {
    const root = await host(
      [
        at(400),
        `<img src="${fixture('missing.png')}" style="width:100px">`,
        `<img src="${fixture('r800.png')}" style="width:100px;display:none">`,
        `<img src="${fixture('vector.svg')}" style="width:100px">`,
        `<img loading="lazy" src="${fixture('r1600.png')}?inspect-lazy" style="width:200px;height:100px;margin-top:20000px;display:block">`,
      ].join(''),
    );
    const report = await new Inspector().inspect(thresholds, root);
    expect(report.entries.map((entry) => entry.measurement.status)).toEqual([
      'measured',
      'broken',
      'hidden',
      'not-applicable',
      'deferred',
    ]);
    expect(report.summary).toEqual({
      error: 0,
      notApplicable: 1,
      // Hidden and deferred: not rendered, counted apart from the broken one.
      notRendered: 2,
      pass: 0,
      total: 5,
      unassessed: 1,
      warning: 0,
      ...{ [devicePixelRatio === 2 ? 'pass' : 'error']: 1 },
    });
  });

  it('shares one DPR and the viewport in the context', async () => {
    const root = await host(at(400));
    const report = await new Inspector().inspect(thresholds, root);
    expect(report.context.dpr).toBe(devicePixelRatio);
    expect(report.context.viewport).toEqual({ height: innerHeight, width: innerWidth });
    expect(report.context.thresholds).toBe(thresholds);
    expect(report.entries[0]?.measurement.dpr).toBe(devicePixelRatio);
  });

  it('keeps ids stable across inspections and raises the revision', async () => {
    const root = await host(at(400) + at(200));
    const inspector = new Inspector();
    const first = await inspector.inspect(thresholds, root);
    root.prepend((await mount(at(100))).cloneNode() as HTMLImageElement);
    const second = await inspector.inspect(thresholds, root);
    expect(first.entries.map((entry) => entry.id)).toEqual(['img-1', 'img-2']);
    expect(second.entries.map((entry) => entry.id)).toEqual(['img-3', 'img-1', 'img-2']);
    expect(second.revision).toBeGreaterThan(first.revision);
  });

  it('takes the revision when the call starts', async () => {
    const root = await host(at(400));
    const inspector = new Inspector({ reader: new ResourceReader() });
    const slow = inspector.inspect(thresholds, root);
    const fast = inspector.inspect(thresholds, root);
    const [early, late] = await Promise.all([slow, fast]);
    expect(late.revision).toBeGreaterThan(early.revision);
  });

  it('records when an image started loading, until it loads or changes source', async () => {
    const image = await mount(
      `<img src="${fixture('r800.png')}?since=${Math.random()}&delay=600" style="width:100px">`,
      { wait: false },
    );
    const root = image.parentElement ?? document.body;
    const inspector = new Inspector();
    // Some previews freeze the date (e.g. MockDate) for stable stories; the times come
    // from `performance.now()`, which that does not touch.
    const frozen = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2022, 0, 1));
    onTestFinished(() => frozen.mockRestore());
    const before = performance.now();
    const first = (await inspector.inspect(thresholds, root)).entries[0]?.measurement;
    expect(first?.status).toBe('loading');
    const since = first?.status === 'loading' ? first.loadingSince : undefined;
    expect(since).toBeGreaterThanOrEqual(before);
    expect(since).toBeLessThanOrEqual(performance.now());
    await new Promise((resolve) => setTimeout(resolve, 50));
    const again = (await inspector.inspect(thresholds, root)).entries[0]?.measurement;
    expect(again?.status === 'loading' && again.loadingSince).toBe(since);

    // A new source restarts the clock.
    image.src = `${fixture('r400.png')}?since=${Math.random()}&delay=600`;
    const swapped = (await inspector.inspect(thresholds, root)).entries[0]?.measurement;
    expect(swapped?.status).toBe('loading');
    expect(swapped?.status === 'loading' && swapped.loadingSince).toBeGreaterThan(
      since ?? 0,
    );

    // Once loaded, there is no loading time.
    await new Promise<void>((resolve) =>
      image.addEventListener('load', () => resolve(), { once: true }),
    );
    const loaded = (await inspector.inspect(thresholds, root)).entries[0]?.measurement;
    expect(loaded?.status).toBe('measured');
    expect(loaded && 'loadingSince' in loaded).toBe(false);
  });

  it('only inspects images under the root', async () => {
    await host(at(300));
    const root = await host(at(400));
    const report = await new Inspector().inspect(thresholds, root);
    expect(report.entries).toHaveLength(1);
  });

  it('decodes only images that need a reading, once per URL', async () => {
    const calls: string[] = [];
    const reader = new ResourceReader({
      readBitmap: (image) => {
        calls.push(fileOf(image.currentSrc));
        return readBitmapSize(image);
      },
    });
    const root = await host(
      at(400) +
        at(200) +
        `<img src="${fixture('r1600.png')}" style="width:100px;display:none">`,
    );
    const inspector = new Inspector({ reader });
    await inspector.inspect(thresholds, root);
    await inspector.inspect(thresholds, root);
    expect(calls).toEqual(['r800.png']);
  });

  it('leaves out an image removed during the read', async () => {
    const root = await host(at(400) + at(200));
    const removed = root.querySelectorAll('img')[1];
    const reader = new ResourceReader({
      readBitmap: async (image) => {
        removed?.remove();
        return readBitmapSize(image);
      },
    });
    const report = await new Inspector({ reader }).inspect(thresholds, root);
    expect(report.entries).toHaveLength(1);
  });

  it('measures the source current after the read', async () => {
    const root = await host(at(200));
    const image = root.querySelector('img');
    if (!image) {
      throw new Error('No image.');
    }
    let switched = false;
    const reader = new ResourceReader({
      readBitmap: async (target) => {
        const outcome = await readBitmapSize(target);
        if (!switched) {
          switched = true;
          await swapSource(target, fixture('r400.png'));
        }
        return outcome;
      },
    });
    const report = await new Inspector({ reader }).inspect(thresholds, root);
    const entry = report.entries[0];
    if (entry?.kind !== 'assessed') {
      throw new Error(`Expected an assessed entry, got ${entry?.kind}.`);
    }
    expect(entry.measurement.resource.size).toEqual({ height: 200, width: 400 });
  });
});

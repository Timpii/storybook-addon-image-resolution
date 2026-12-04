// inspectImages: waits until images settle, never forces lazy images, rejects on
// timeout or abort with the watcher cleaned up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InspectionTimeoutError, inspectImages } from '../src/measurement/automated.ts';
import { Inspector } from '../src/measurement/inspect.ts';
import { defaultThresholds, type Thresholds } from '../src/measurement/ratio.ts';
import { ImageWatcher } from '../src/measurement/watch.ts';
import { fixture, mount } from './helpers.ts';

const thresholds: Thresholds = {
  oversized: { error: 150, warning: 125 },
  undersized: { error: 100 / 1.5, warning: 80 },
};

const unique = (name: string, query = ''): string =>
  `${fixture(name)}?run=${Math.random().toString(36).slice(2)}${query}`;

async function host(html: string): Promise<HTMLElement> {
  const image = await mount(html, { wait: false });
  const parent = image.parentElement;
  if (!parent) {
    throw new Error('No host.');
  }
  return parent;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const statuses = (report: Awaited<ReturnType<typeof inspectImages>>): string[] =>
  report.entries.map((entry) => entry.measurement.status);

describe('inspectImages', () => {
  it('reports loaded images', async () => {
    const root = await host(`<img src="${fixture('r800.png')}" style="width:400px">`);
    const report = await inspectImages({ root, thresholds });
    expect(statuses(report)).toEqual(['measured']);
  });

  it('inspects an <img> passed as the root, and waits for it', async () => {
    const root = await mount(
      `<img src="${unique('r800.png', '&delay=300')}" style="width:400px">`,
      { wait: false },
    );
    expect(root).toBeInstanceOf(HTMLImageElement);
    const report = await inspectImages({ root, thresholds });
    expect(statuses(report)).toEqual(['measured']);
  });

  it('uses the default thresholds when none are given', async () => {
    const root = await host(`<img src="${fixture('r800.png')}" style="width:400px">`);
    const report = await inspectImages({ root });
    expect(report.context.thresholds).toBe(defaultThresholds);
  });

  it('waits for an image that is still loading', async () => {
    const root = await host(
      `<img src="${unique('r800.png', '&delay=300')}" style="width:400px">`,
    );
    expect(root.querySelector('img')?.complete).toBe(false);
    const report = await inspectImages({ root, thresholds });
    expect(statuses(report)).toEqual(['measured']);
  });

  it('settles with broken images in the report', async () => {
    const root = await host(
      `<img src="${unique('missing.png')}" style="width:100px">` +
        `<img src="${fixture('r800.png')}" style="width:400px">`,
    );
    const report = await inspectImages({ root, thresholds });
    expect(statuses(report)).toEqual(['broken', 'measured']);
    expect(report.summary.unassessed).toBe(1);
  });

  it('does not wait for or force a lazy image outside the viewport', async () => {
    const root = await host(
      `<img loading="lazy" src="${unique('r1600.png')}" style="width:200px;height:100px;margin-top:20000px;display:block">`,
    );
    const report = await inspectImages({ root, thresholds, timeout: 2000 });
    expect(statuses(report)).toEqual(['deferred']);
    expect(root.querySelector('img')?.complete).toBe(false);
  });

  it('does not wait for a lazy image that is not rendered', async () => {
    const root = await host(
      `<img loading="lazy" src="${unique('r1600.png')}" style="width:200px;display:none">`,
    );
    const report = await inspectImages({ root, thresholds, timeout: 2000 });
    expect(statuses(report)).toEqual(['hidden']);
  });

  it('waits for a lazy image inside the viewport', async () => {
    const root = await host(
      `<img loading="lazy" src="${unique('r800.png', '&delay=200')}" style="width:400px;display:block">`,
    );
    const report = await inspectImages({ root, thresholds });
    expect(statuses(report)).toEqual(['measured']);
  });

  it('rejects on timeout with the last report, and cleans up', async () => {
    const stop = vi.spyOn(ImageWatcher.prototype, 'stop');
    const root = await host(
      `<img src="${unique('r800.png', '&delay=3000')}" style="width:400px">`,
    );
    const error = await inspectImages({ root, thresholds, timeout: 300 }).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(InspectionTimeoutError);
    const timeout = error as InspectionTimeoutError;
    expect(timeout.pending).toEqual(['img-1']);
    expect(timeout.report && statuses(timeout.report)).toEqual(['loading']);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('rejects with the error of a failed inspection, at once, and cleans up', async () => {
    const stop = vi.spyOn(ImageWatcher.prototype, 'stop');
    const root = await host(`<img src="${fixture('r800.png')}" style="width:400px">`);
    const failure = new Error('inspection failed');
    vi.spyOn(Inspector.prototype, 'inspect').mockRejectedValueOnce(failure);
    const started = performance.now();
    await expect(inspectImages({ root, thresholds, timeout: 3000 })).rejects.toBe(
      failure,
    );
    expect(performance.now() - started).toBeLessThan(1500);
    expect(stop).toHaveBeenCalled();
  });

  it('finishes in a hidden tab, where animation frames pause', async () => {
    const root = await host(`<img src="${fixture('r800.png')}" style="width:400px">`);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    vi.stubGlobal('requestAnimationFrame', () => 0);
    const report = await inspectImages({ root, thresholds, timeout: 2000 });
    expect(statuses(report)).toEqual(['measured']);
  });

  it('rejects with the abort reason, and cleans up', async () => {
    const stop = vi.spyOn(ImageWatcher.prototype, 'stop');
    const root = await host(
      `<img src="${unique('r800.png', '&delay=3000')}" style="width:400px">`,
    );
    const controller = new AbortController();
    const result = inspectImages({ root, signal: controller.signal, thresholds });
    const reason = new Error('cancelled');
    controller.abort(reason);
    await expect(result).rejects.toBe(reason);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('rejects at once when already aborted', async () => {
    const reason = new Error('before');
    await expect(
      inspectImages({ signal: AbortSignal.abort(reason), thresholds }),
    ).rejects.toBe(reason);
  });

  it('rejects an invalid timeout', async () => {
    for (const timeout of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await expect(inspectImages({ thresholds, timeout })).rejects.toBeInstanceOf(
        RangeError,
      );
    }
  });

  it('cleans up after success', async () => {
    const stop = vi.spyOn(ImageWatcher.prototype, 'stop');
    const root = await host(`<img src="${fixture('r800.png')}" style="width:400px">`);
    await inspectImages({ root, thresholds });
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

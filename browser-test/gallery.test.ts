// A large gallery: what inspection and the overlay cost with 400 images among about
// 20 000 elements. The budgets are about four times what was measured on 2026-11-19
// (first inspection 140–350 ms, again 24–57 ms, the uninspected walk 2–8 ms, overlay
// position reads 2.0–2.9 ms a frame), so that a regression shows without slower machines
// failing. At 1000 images the position reads took 4–8 ms a frame: they grow linearly.
import { afterEach, expect, it } from 'vitest';
import { Inspector } from '../src/measurement/inspect.ts';
import { visibleRect } from '../src/measurement/measure.ts';
import { defaultThresholds } from '../src/measurement/ratio.ts';
import { countUninspected } from '../src/measurement/uninspected.ts';
import { fixture } from './helpers.ts';

const IMAGES = 400;
const ROWS = 2000;
const FRAMES = 30;

const frame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()));

let host: HTMLElement | undefined;
afterEach(() => {
  host?.remove();
  scrollTo(0, 0);
});

it('inspects and follows a large gallery within budget', async () => {
  host = document.createElement('div');
  // Distinct URLs, so that every image is decoded, as in a real gallery.
  const images = Array.from(
    { length: IMAGES },
    (_, index) =>
      `<img alt="" src="${fixture('r400.png')}?gallery=${index}" style="height:50px;margin:2px;width:100px">`,
  ).join('');
  const text = '<span>a</span>'.repeat(9);
  host.innerHTML = `<div>${images}</div>${`<div>${text}</div>`.repeat(ROWS)}`;
  document.body.append(host);
  const elements = [...host.querySelectorAll('img')];
  await Promise.all(elements.map((image) => image.decode().catch(() => undefined)));

  const inspector = new Inspector();
  let start = performance.now();
  const report = await inspector.inspect(defaultThresholds, document);
  const first = performance.now() - start;
  start = performance.now();
  await inspector.inspect(defaultThresholds, document);
  const again = performance.now() - start;
  start = performance.now();
  countUninspected(document);
  const walk = performance.now() - start;

  // What the overlay does each frame: read every image's clipped rectangle, after
  // layout has changed (here by scrolling).
  let reads = 0;
  for (let step = 0; step < FRAMES; step += 1) {
    scrollBy(0, 1);
    await frame();
    start = performance.now();
    for (const image of elements) {
      visibleRect(image);
    }
    reads += performance.now() - start;
  }

  expect(report.entries).toHaveLength(IMAGES);
  expect(first).toBeLessThan(3000);
  expect(again).toBeLessThan(1000);
  expect(walk).toBeLessThan(100);
  expect(reads / FRAMES).toBeLessThan(12);
}, 120_000);

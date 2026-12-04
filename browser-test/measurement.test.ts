// Proves the step 2 measurements in Chromium, Firefox and WebKit at DPR 1 and 2.
// Expected values follow docs/measurement-research.md; engine-specific gaps are
// asserted explicitly so a browser change shows up as a failing test.
import { describe, expect, it } from 'vitest';
import { measureImage, measureLayout, readResource } from '../src/measurement/measure.ts';
import { resolveResourceSize } from '../src/measurement/resource.ts';
import {
  engine,
  expectSize,
  fileOf,
  fileSizes,
  fixture,
  measure,
  measured,
  mount,
  swapSource,
} from './helpers.ts';

const dpr = window.devicePixelRatio;
const hasResourceTimingType = engine !== 'webkit';

describe('environment', () => {
  it('runs at the configured device pixel ratio', () => {
    expect([1, 2]).toContain(dpr);
  });
});

describe('resource pixel dimensions', () => {
  it('plain src: bitmap size and ratio from painted size × DPR', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="width:200px">`,
    );
    expect(result.resource).toEqual({
      provenance: 'bitmap',
      reliability: 'reliable',
      size: { height: 400, width: 800 },
    });
    expect(result.reliability).toBe('reliable');
    expectSize(result.ratios.required, { height: 100 * dpr, width: 200 * dpr });
    expect(result.ratios.ratios.width).toBeCloseTo(400 / dpr);
    expect(result.ratios.ratios.height).toBeCloseTo(400 / dpr);
  });

  it('a src that is no URL does not throw (changed during a decode)', async () => {
    const image = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    // Chromium selects the new source in a microtask and keeps the old natural size
    // until then (this threw); Firefox and WebKit drop it at once.
    image.setAttribute('src', 'http://[');
    expect(resolveResourceSize(image, { error: 'test', kind: 'failed' })).toEqual(
      engine === 'chromium'
        ? {
            provenance: 'natural',
            reliability: 'estimate',
            size: { height: 400, width: 800 },
          }
        : undefined,
    );
  });

  it('x descriptors: resource matches the selected file, not naturalWidth', async () => {
    const result = await measured(
      `<img src="${fixture('r400.png')}" srcset="${fixture('r400.png')} 1x, ${fixture('r800.png')} 2x" style="width:200px">`,
    );
    const size = fileSizes[fileOf(result.currentSrc)];
    expect(result.resource.size).toEqual(size);
    expect(result.resource.provenance).toBe('bitmap');
    // naturalWidth is density-corrected to the 1x size whichever file was chosen.
    expect(result.natural).toEqual({ height: 200, width: 400 });
  });

  it('w descriptors: resource matches the selected file', async () => {
    const result = await measured(
      `<img src="${fixture('r400.png')}" srcset="${fixture('r400.png')} 400w, ${fixture('r800.png')} 800w, ${fixture('r1600.png')} 1600w" sizes="200px" style="width:200px">`,
    );
    expect(result.resource.size).toEqual(fileSizes[fileOf(result.currentSrc)]);
    expect(result.natural.width).toBeCloseTo(200);
  });

  it('a wrong w descriptor does not affect the bitmap size', async () => {
    const result = await measured(
      `<img src="${fixture('r400.png')}" srcset="${fixture('lie800.png')} 1600w" sizes="200px" style="width:200px">`,
    );
    expect(fileOf(result.currentSrc)).toBe('lie800.png');
    expect(result.resource.size).toEqual({ height: 400, width: 800 });
    expect(result.natural.width).toBeCloseTo(100);
  });

  it('<picture>: resource matches the selected source', async () => {
    const result = await measured(
      `<picture><source srcset="${fixture('r800.png')} 1x, ${fixture('r1600.png')} 2x" media="(min-width: 1px)"><img src="${fixture('r400.png')}" style="width:200px"></picture>`,
    );
    expect(['r800.png', 'r1600.png']).toContain(fileOf(result.currentSrc));
    expect(result.resource.size).toEqual(fileSizes[fileOf(result.currentSrc)]);
  });

  it('EXIF orientation: resource and layout are both oriented', async () => {
    const result = await measured(
      `<img src="${fixture('orient6.jpg')}" style="width:100px">`,
    );
    expect(result.resource.size).toEqual({ height: 800, width: 400 });
    expect(result.natural).toEqual({ height: 800, width: 400 });
    expectSize(result.painted.scaled, { height: 200, width: 100 });
    expect(result.ratios.ratios.width).toBeCloseTo(400 / dpr);
  });

  // No engine reports the unrotated size (createImageBitmap with imageOrientation
  // 'none' and naturalWidth are oriented too; probed 2026-11-23), while layout uses
  // it. The orientation is taken from the layout's proportions and marked estimated.
  it('image-orientation: none: the axes follow the layout, as an estimate', async () => {
    const result = await measured(
      `<img src="${fixture('orient6.jpg')}" style="width:200px;image-orientation:none">`,
    );
    expectSize(result.painted.scaled, { height: 100, width: 200 });
    expect(result.resource.size).toEqual({ height: 400, width: 800 });
    expect(result.ratios.ratios.width).toBeCloseTo(400 / dpr);
    expect(result.ratios.ratios.height).toBeCloseTo(400 / dpr);
    expect(result.reliability).toBe('estimate');
    expect(result.reliabilityNotes.join(' ')).toMatch(/image-orientation/);
  });

  it('cross-origin without CORS: bitmap size is still readable', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png', { crossOrigin: true })}" style="width:200px">`,
    );
    expect(result.resource).toMatchObject({
      provenance: 'bitmap',
      reliability: 'reliable',
    });
    expect(result.resource.size).toEqual({ height: 400, width: 800 });
  });
});

describe('painted size', () => {
  it('measures the content box, not padding or border', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="width:200px;height:100px;padding:10px;border:5px solid">`,
    );
    expectSize(result.box.contentBox, { height: 100, width: 200 });
    expectSize(result.box.scale, { height: 1, width: 1 });
  });

  it('handles box-sizing: border-box', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="box-sizing:border-box;width:230px;height:130px;padding:10px;border:5px solid">`,
    );
    expectSize(result.box.contentBox, { height: 100, width: 200 });
  });

  it('includes an ancestor transform', async () => {
    const result = await measured(
      `<div style="transform:scale(2);transform-origin:0 0"><img src="${fixture('r800.png')}" style="width:200px;display:block"></div>`,
    );
    expectSize(result.painted.scaled, { height: 200, width: 400 });
    expect(result.box.axisAligned).toBe(true);
    expect(result.ratios.ratios.width).toBeCloseTo(200 / dpr);
  });

  it('includes non-uniform scaling per axis', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="width:200px;transform:scale(2, 1)">`,
    );
    expectSize(result.box.scale, { height: 1, width: 2 });
  });

  it('includes CSS zoom on the image', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="width:200px;zoom:2">`,
    );
    expectSize(result.painted.scaled, { height: 200, width: 400 });
  });

  it('includes CSS zoom on an ancestor', async () => {
    const result = await measured(
      `<div style="zoom:2"><img src="${fixture('r800.png')}" style="width:100px;display:block"></div>`,
    );
    expectSize(result.box.contentBox, { height: 50, width: 100 });
    expectSize(result.painted.scaled, { height: 100, width: 200 });
  });

  // Exact since 2026-11-23 (review): the bounding box of a 90° rotation swapped the
  // axes, giving 400% / 100% for a 200% / 200% image.
  it('measures rotation exactly, with any scale and zoom', async () => {
    const cases: [style: string, ratio: number][] = [
      ['width:400px;transform:rotate(90deg)', 200],
      ['width:400px;transform:rotate(45deg)', 200],
      ['width:400px;rotate:30deg', 200],
      ['width:200px;transform:rotate(30deg) scale(2)', 200],
      ['width:400px;transform:rotate(90deg) scaleX(2)', 100],
      ['width:400px;zoom:2;transform:rotate(90deg)', 100],
    ];
    for (const [style, ratio] of cases) {
      const result = await measured(
        `<img src="${fixture('r800.png')}" style="${style}">`,
      );
      expect(result.box.axisAligned).toBe(false);
      expect([style, result.reliability]).toEqual([style, 'reliable']);
      if (style.includes('scaleX')) {
        expect(result.ratios.ratios.width).toBeCloseTo(ratio / dpr, 1);
        expect(result.ratios.ratios.height).toBeCloseTo((2 * ratio) / dpr, 1);
      } else {
        expect(result.ratios.ratios.width).toBeCloseTo(ratio / dpr, 1);
        expect(result.ratios.ratios.height).toBeCloseTo(ratio / dpr, 1);
      }
    }
    const ancestor = await measured(
      `<div style="rotate:90deg"><img src="${fixture('r800.png')}" style="width:400px;display:block"></div>`,
    );
    expect(ancestor.reliability).toBe('reliable');
    expect(ancestor.ratios.ratios.height).toBeCloseTo(200 / dpr, 1);
  });

  it('marks skew and 3D rotation as estimates', async () => {
    for (const transform of ['skewX(20deg)', 'rotateY(40deg)']) {
      const result = await measured(
        `<img src="${fixture('r800.png')}" style="width:200px;transform:${transform}">`,
      );
      expect([transform, result.reliability]).toEqual([transform, 'estimate']);
    }
  });

  it('keeps width and height ratios separate when stretched', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="width:200px;height:200px">`,
    );
    expect(result.ratios.ratios.width).toBeCloseTo(400 / dpr);
    expect(result.ratios.ratios.height).toBeCloseTo(200 / dpr);
  });
});

describe('object-fit', () => {
  const style = 'width:200px;height:200px;object-fit';

  it('cover: ratio from the full scaled image, crop reported separately', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="${style}:cover">`,
    );
    expect(result.fit.cropped).toBe(true);
    expectSize(result.painted.scaled, { height: 200, width: 400 });
    expectSize(result.painted.visible, { height: 200, width: 200 });
    expectSize(result.visibleResource, { height: 400, width: 400 });
    expect(result.ratios.ratios.width).toBeCloseTo(200 / dpr);
    expect(result.ratios.ratios.height).toBeCloseTo(200 / dpr);
  });

  it('contain: letterboxed image', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="${style}:contain">`,
    );
    expect(result.fit.cropped).toBe(false);
    expectSize(result.painted.scaled, { height: 100, width: 200 });
    expect(result.ratios.ratios.width).toBeCloseTo(400 / dpr);
  });

  it('none: natural size, cropped to the box', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="${style}:none">`,
    );
    expectSize(result.painted.scaled, { height: 400, width: 800 });
    expectSize(result.painted.visible, { height: 200, width: 200 });
    expect(result.ratios.ratios.width).toBeCloseTo(100 / dpr);
  });

  it('cover with object-position at an edge', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png')}" style="${style}:cover;object-position:0 0">`,
    );
    expectSize(result.painted.visible, { height: 200, width: 200 });
    expect(result.reliability).toBe('reliable');
  });
});

describe('format classification', () => {
  it('SVG by .svg URL', async () => {
    const result = await measure(
      `<img src="${fixture('vector.svg')}" style="width:200px">`,
    );
    expect(result.status).toBe('not-applicable');
    expect(result.format).toMatchObject(
      hasResourceTimingType
        ? { provenance: 'resource-timing', reliability: 'reliable' }
        : { provenance: 'extension', reliability: 'estimate' },
    );
  });

  it('SVG without a file extension', async () => {
    const result = await measure(
      `<img src="${fixture('vector-noext')}" style="width:200px">`,
    );
    if (hasResourceTimingType) {
      expect(result.status).toBe('not-applicable');
    } else {
      // Known WebKit gap: no MIME type available without a request.
      expect(result.status).toBe('measured');
      expect(result.format).toMatchObject({
        kind: 'unknown',
        reliability: 'unavailable',
      });
    }
  });

  it('SVG served under a .png name', async () => {
    const result = await measure(
      `<img src="${fixture('vector-named.png')}" style="width:200px">`,
    );
    expect(result.status).toBe(hasResourceTimingType ? 'not-applicable' : 'measured');
  });

  it('PNG served under a .svg name', async () => {
    const result = await measure(
      `<img src="${fixture('raster-named.svg')}" style="width:200px">`,
    );
    if (hasResourceTimingType) {
      expect(result.status).toBe('measured');
      expect(result.format).toMatchObject({
        kind: 'raster',
        provenance: 'resource-timing',
      });
    } else {
      // Known WebKit gap: the extension wrongly suggests a scalable source.
      expect(result.status).toBe('not-applicable');
      expect(result.format).toMatchObject({
        provenance: 'extension',
        reliability: 'estimate',
      });
    }
  });

  it('SVG without intrinsic size', async () => {
    const result = await measure(
      `<img src="${fixture('viewbox.svg')}" style="width:200px">`,
    );
    expect(result.status).toBe('not-applicable');
    expect(result.format?.provenance).toBe(
      hasResourceTimingType ? 'resource-timing' : 'no-intrinsic-size',
    );
  });

  it('data: SVG', async () => {
    const svg =
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'/%3E";
    const result = await measure(`<img src="${svg}" style="width:200px">`);
    expect(result.status).toBe('not-applicable');
    expect(result.format).toMatchObject({
      provenance: 'data-url',
      reliability: 'reliable',
    });
  });

  it('blob: SVG', async () => {
    const blob = new Blob(
      ['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'],
      { type: 'image/svg+xml' },
    );
    const url = URL.createObjectURL(blob);
    try {
      const result = await measure(`<img src="${url}" style="width:200px">`);
      expect(result.status).toBe('not-applicable');
      expect(result.format).toMatchObject({
        provenance: 'blob',
        reliability: 'reliable',
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  });

  it('SVG chosen through <picture><source type>', async () => {
    const result = await measure(
      `<picture><source type="image/svg+xml" srcset="${fixture('vector-noext')}"><img src="${fixture('r800.png')}" style="width:200px"></picture>`,
    );
    expect(result.status).toBe('not-applicable');
    expect(result.format?.provenance).toBe(
      hasResourceTimingType ? 'resource-timing' : 'source-type',
    );
  });

  it('<source type> matches a source URL that contains a comma', async () => {
    // Cross-origin without CORS has no resource-timing type in any engine, so the
    // declared type decides. The comma must not split the URL.
    const url = `${fixture('vector-noext', { crossOrigin: true })}?v=a,b`;
    const result = await measure(
      `<picture><source type="image/svg+xml" srcset="${url}"><img src="${fixture('r800.png')}" style="width:200px"></picture>`,
    );
    expect(result.currentSrc).toBe(url);
    expect(result.status).toBe('not-applicable');
    expect(result.format).toMatchObject({
      kind: 'scalable',
      provenance: 'source-type',
      reliability: 'estimate',
    });
  });

  it('cross-origin raster without CORS: format unverified', async () => {
    const result = await measured(
      `<img src="${fixture('r800.png', { crossOrigin: true })}" style="width:200px">`,
    );
    expect(result.format).toMatchObject({ kind: 'unknown', reliability: 'unavailable' });
    // The pixels and geometry are still measured exactly.
    expect(result.reliability).toBe('reliable');
  });

  it('cross-origin raster with CORS: format from resource timing', async () => {
    const result = await measured(
      `<img crossorigin="anonymous" src="${fixture('r800.png', { cors: true, crossOrigin: true })}" style="width:200px">`,
    );
    expect(result.format).toMatchObject(
      hasResourceTimingType
        ? { kind: 'raster', provenance: 'resource-timing', reliability: 'reliable' }
        : { kind: 'unknown' },
    );
  });
});

describe('unfinished and unavailable images', () => {
  it('broken image', async () => {
    const result = await measure(
      `<img src="${fixture('missing.png')}" style="width:200px">`,
    );
    expect(result.status).toBe('broken');
  });

  it('display: none', async () => {
    const result = await measure(
      `<img src="${fixture('r800.png')}" style="display:none">`,
    );
    expect(result.status).toBe('hidden');
  });

  it('visibility: hidden', async () => {
    const result = await measure(
      `<img src="${fixture('r800.png')}" style="width:200px;visibility:hidden">`,
    );
    expect(result.status).toBe('hidden');
  });

  it('zero-size content box', async () => {
    const result = await measure(
      `<img src="${fixture('r800.png')}" style="width:0;height:100px">`,
    );
    expect(result.status).toBe('zero-size');
  });

  it('no source', async () => {
    const result = await measure('<img alt="">');
    expect(result.status).toBe('no-source');
  });

  it('lazy image far below the viewport is deferred, not forced to load', async () => {
    const image = await mount(
      `<img loading="lazy" src="${fixture('r1600.png')}?lazy" style="width:200px;height:100px;margin-top:20000px;display:block">`,
      { wait: false },
    );
    const result = await measureImage(image);
    expect(result.status).toBe('deferred');
    expect(result.status !== 'measured' && result.reason).toMatch(/scroll/i);
    expect(image.complete).toBe(false);
    // Identifiable before a source is selected. Chromium and Firefox leave
    // `currentSrc` empty until the lazy load starts; WebKit already sets it.
    const url = `${fixture('r1600.png')}?lazy`;
    const declared = result.status === 'measured' ? undefined : result.declaredSrc;
    if (engine === 'webkit') {
      expect([result.currentSrc, declared]).toEqual([url, undefined]);
    } else {
      expect([result.currentSrc, declared]).toEqual(['', url]);
    }
  });

  it('a srcset-only lazy image declares its first candidate', async () => {
    const image = await mount(
      `<img loading="lazy" srcset="${fixture('r800.png')}?lazy-srcset 800w, ${fixture('r1600.png')}?lazy-srcset 1600w" sizes="200px" style="width:200px;height:100px;margin-top:20000px;display:block">`,
      { wait: false },
    );
    const result = await measureImage(image);
    expect(result.status).toBe('deferred');
    if (engine !== 'webkit') {
      expect(result.status !== 'measured' && result.declaredSrc).toBe(
        `${fixture('r800.png')}?lazy-srcset`,
      );
    }
  });

  it('lazy image out of view inside a scroll container is deferred', async () => {
    const image = await mount(
      `<div style="height:100px;overflow:auto"><img loading="lazy" src="${fixture('r1600.png')}?lazy-scroller" style="width:200px;height:100px;margin-top:20000px;display:block"></div>`,
      { wait: false },
    );
    const result = await measureImage(image);
    expect(image.complete).toBe(false);
    expect(result.status).toBe('deferred');
  });

  it('lazy image that is not rendered is hidden: browsers never load it', async () => {
    const image = await mount(
      `<img loading="lazy" src="${fixture('r1600.png')}?lazy-none" style="width:200px;display:none">`,
      { wait: false },
    );
    const result = await measureImage(image);
    expect(image.complete).toBe(false);
    expect(result.status).toBe('hidden');
    expect(result.status !== 'measured' && result.reason).toMatch(/lazy/i);
  });

  // Reported by review on 2026-11-23: these stayed "loading" forever, so
  // inspectImages() always timed out.
  it('lazy image in a closed <details> is hidden: browsers never load it', async () => {
    const image = await mount(
      `<details><summary>More</summary><img loading="lazy" src="${fixture('r1600.png')}?lazy-details" style="width:200px;height:100px"></details>`,
      { wait: false },
    );
    const result = await measureImage(image);
    expect(image.complete).toBe(false);
    expect(result.status).toBe('hidden');
  });

  it('lazy image under content-visibility: hidden is hidden', async () => {
    const image = await mount(
      `<div style="content-visibility:hidden;height:100px"><img loading="lazy" src="${fixture('r1600.png')}?lazy-cv" style="width:200px;height:100px"></div>`,
      { wait: false },
    );
    const result = await measureImage(image);
    expect(image.complete).toBe(false);
    expect(result.status).toBe('hidden');
  });

  it('an image scaled to zero is zero-size, not infinitely oversized', async () => {
    for (const transform of ['scale(0)', 'scaleY(0)', 'scaleX(0)']) {
      const result = await measure(
        `<div style="transform:${transform}"><img src="${fixture('r800.png')}" style="width:200px;display:block"></div>`,
      );
      expect([transform, result.status]).toEqual([transform, 'zero-size']);
    }
  });

  it('an image still downloading is loading, named by its declared source', async () => {
    const url = `${fixture('r800.png')}?downloading=${Math.random()}&delay=1000`;
    const image = await mount(`<img src="${url}" style="width:200px">`, { wait: false });
    const result = await measureImage(image);
    expect(image.complete).toBe(false);
    expect(result.status).toBe('loading');
    expect(result.status !== 'measured' && result.reason).toBe('Image is still loading.');
    // Chromium sets `currentSrc` only when the response arrives.
    const declared = result.status === 'measured' ? undefined : result.declaredSrc;
    if (engine === 'chromium') {
      expect([result.currentSrc, declared]).toEqual(['', url]);
    } else {
      expect([result.currentSrc, declared]).toEqual([url, undefined]);
    }
  });

  it('lazy image in the viewport that is still downloading is loading', async () => {
    const image = await mount(
      `<img loading="lazy" src="${fixture('r800.png')}?lazy-visible&delay=1000" style="width:200px;height:100px;display:block">`,
      { wait: false },
    );
    const result = await measureImage(image);
    expect(image.complete).toBe(false);
    expect(result.status).toBe('loading');
  });
});

describe('reusing a resource reading', () => {
  it('a layout change needs no new reading', async () => {
    const image = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const reading = await readResource(image);
    const before = measureLayout(image, reading);
    image.style.width = '400px';
    const after = measureLayout(image, reading);
    if (before.status !== 'measured' || after.status !== 'measured') {
      throw new Error('Expected both layouts to be measured.');
    }
    expect(before.ratios.ratios.width).toBeCloseTo(400 / dpr);
    expect(after.ratios.ratios.width).toBeCloseTo(200 / dpr);
    expectSize(after.ratios.required, { height: 200 * dpr, width: 400 * dpr });
  });

  it('a reading for a previous source is rejected', async () => {
    const image = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const reading = await readResource(image);
    await swapSource(image, fixture('r400.png'));
    const result = measureLayout(image, reading);
    expect(result.status).toBe('unavailable');
    expect(result.currentSrc).toBe(fixture('r400.png'));
  });
});

describe('srcset selection hints', () => {
  // Unique URLs per test, so no other test's cache state matters.
  const srcset = (key: string): string =>
    [
      [`${fixture('r400.png')}?${key}`, '400w'],
      [`${fixture('r800.png')}?${key}`, '800w'],
      [`${fixture('r1600.png')}?${key}`, '1600w'],
    ]
      .map(([url, w]) => `${url} ${w}`)
      .join(', ');
  const key = (): string => `hint-${Math.random().toString(36).slice(2)}`;

  it('no hint when the browser selected the closest candidate', async () => {
    const result = await measured(
      `<img srcset="${srcset(key())}" sizes="200px" style="width:200px">`,
    );
    expect(fileOf(result.currentSrc)).toBe('r400.png');
    expect(result.selection).toBeUndefined();
  });

  it('a larger candidate already loaded in the page: Chromium reuses it', async () => {
    const k = key();
    await measured(`<img srcset="${srcset(k)}" sizes="1600px" style="width:1600px">`);
    const result = await measured(
      `<img srcset="${srcset(k)}" sizes="200px" style="width:200px">`,
    );
    if (engine === 'chromium') {
      expect(fileOf(result.currentSrc)).toBe('r1600.png');
      expect(result.selection?.closer.url).toBe(`${fixture('r400.png')}?${k}`);
      expect(result.selection?.closer.descriptor).toEqual({ kind: 'width', value: 400 });
      expect(result.selection?.sizesMissing).toBe(false);
    } else {
      // Firefox and WebKit select afresh.
      expect(fileOf(result.currentSrc)).toBe('r400.png');
      expect(result.selection).toBeUndefined();
    }
  });

  it('a missing sizes attribute means 100vw in every engine', async () => {
    const result = await measured(`<img srcset="${srcset(key())}" style="width:200px">`);
    // 1280 px viewport: 1280 or 2560 resource px wanted, so the largest candidate.
    expect(fileOf(result.currentSrc)).toBe('r1600.png');
    expect(fileOf(result.selection?.closer.url ?? '')).toBe('r400.png');
    expect(result.selection?.sizesMissing).toBe(true);
  });

  it('a stretched image: the hint must also cover the height', async () => {
    // object-fit: fill at 200 × 400 CSS px, so the 2:1 files are squeezed.
    const result = await measured(
      `<img srcset="${srcset(key())}" style="width:200px;height:400px">`,
    );
    expect(fileOf(result.currentSrc)).toBe('r1600.png');
    // DPR 1 needs 200 × 400: r400.png (400 × 200) is too short, r800.png (800 × 400)
    // covers both. DPR 2 needs 400 × 800: only the selected r1600.png does.
    const closer = result.selection ? fileOf(result.selection.closer.url) : undefined;
    expect(closer).toBe(dpr === 1 ? 'r800.png' : undefined);
  });
});

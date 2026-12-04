// Overlay: boxes over images in an isolated, non-interactive layer that follows layout,
// scrolling and clipping, and never changes the story's layout.
import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { Overlay, type OverlayItem } from '../src/overlay.ts';
import { fixture, mount } from './helpers.ts';

const overlays: Overlay[] = [];
afterEach(() => {
  for (const overlay of overlays.splice(0)) {
    overlay.destroy();
  }
  scrollTo(0, 0);
});

const frames = (count = 2): Promise<void> =>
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

function show(items: OverlayItem[]): Overlay {
  const overlay = new Overlay();
  overlays.push(overlay);
  overlay.update(items);
  return overlay;
}

const boxes = (overlay: Overlay): HTMLElement[] => [
  ...(overlay.host.shadowRoot?.querySelectorAll<HTMLElement>('[data-box]') ?? []),
];

function expectOver(
  box: HTMLElement | undefined,
  rect: { left: number; top: number; width: number; height: number },
): void {
  const actual = box?.getBoundingClientRect();
  expect(actual?.left).toBeCloseTo(rect.left, 0);
  expect(actual?.top).toBeCloseTo(rect.top, 0);
  expect(actual?.width).toBeCloseTo(rect.width, 0);
  expect(actual?.height).toBeCloseTo(rect.height, 0);
}

/** The colour painted at a point of the viewport, from a screenshot. */
async function pixelAt(x: number, y: number): Promise<number[]> {
  const data = await page.screenshot({ base64: true, save: false });
  const picture = new Image();
  picture.src = `data:image/png;base64,${data}`;
  await picture.decode();
  const canvas = document.createElement('canvas');
  canvas.width = picture.naturalWidth;
  canvas.height = picture.naturalHeight;
  const context = canvas.getContext('2d');
  context?.drawImage(picture, 0, 0);
  const scale = picture.naturalWidth / window.innerWidth;
  const [r = 0, g = 0, b = 0] =
    context?.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1).data ?? [];
  return [r, g, b];
}

const item = (element: Element, text = '✕ 200%'): OverlayItem => ({
  element,
  id: 'img-1',
  status: 'error',
  symbol: text.slice(0, 1),
  text,
});

const label = (box: HTMLElement | undefined): HTMLElement | null | undefined =>
  box?.querySelector<HTMLElement>('[data-label]');

const borderWidth = (box: HTMLElement | undefined): number =>
  box ? Number.parseFloat(getComputedStyle(box).borderTopWidth) : Number.NaN;

describe('Overlay', () => {
  it('is an isolated, hidden-from-assistive-tech layer on <html>', async () => {
    const image = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const overlay = show([item(image)]);
    expect(overlay.host.parentElement).toBe(document.documentElement);
    expect(overlay.host.localName).toBe('image-resolution-overlay');
    expect(overlay.host.getAttribute('aria-hidden')).toBe('true');
    await frames();
    const [box] = boxes(overlay);
    expect(box?.dataset['status']).toBe('error');
    expect(box?.textContent).toBe('✕ 200%');
  });

  it('covers each image and does not change layout or block the pointer', async () => {
    const image = await mount(
      `<img src="${fixture('r800.png')}" style="width:200px;margin:30px">`,
    );
    const before = image.getBoundingClientRect();
    const scrollSize = [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ];
    const overlay = show([item(image)]);
    await frames();
    expectOver(boxes(overlay)[0], before);
    expect(image.getBoundingClientRect().toJSON()).toEqual(before.toJSON());
    expect([
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]).toEqual(scrollSize);
    const centre = document.elementFromPoint(before.left + 100, before.top + 50);
    expect(centre).toBe(image);
  });

  it('outlines each image with a 4px border inside the box', async () => {
    const image = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const overlay = show([item(image)]);
    await frames();
    const box = boxes(overlay)[0];
    expect(box).toBeDefined();
    const style = getComputedStyle(box as HTMLElement);
    expect([
      style.borderTopWidth,
      style.borderRightWidth,
      style.borderBottomWidth,
      style.borderLeftWidth,
    ]).toEqual(['4px', '4px', '4px', '4px']);
    expectOver(box, image.getBoundingClientRect());
  });

  it('shows the full label when it fits inside the border', async () => {
    const image = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const overlay = show([item(image, '✕ 1666.7%')]);
    await frames();
    const box = boxes(overlay)[0];
    expect(label(box)?.textContent).toBe('✕ 1666.7%');
    const outer = box?.getBoundingClientRect();
    const inner = label(box)?.getBoundingClientRect();
    const border = borderWidth(box);
    expect(inner && outer && inner.right <= outer.right - border + 0.5).toBe(true);
    expect(inner && outer && inner.bottom <= outer.bottom - border + 0.5).toBe(true);
  });

  it('shows only the symbol when the label does not fit, the full text when selected', async () => {
    const image = await mount(
      `<img src="${fixture('r400.png')}" style="width:24px;height:24px">`,
    );
    const overlay = show([item(image, '✕ 1666.7%')]);
    await frames();
    const box = boxes(overlay)[0];
    expect(label(box)?.textContent).toBe('✕');
    overlay.select('img-1');
    expect(label(box)?.textContent).toBe('✕ 1666.7%');
    overlay.select(null);
    expect(label(box)?.textContent).toBe('✕');
  });

  it('switches between symbol and full label when the image is resized', async () => {
    const image = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const overlay = show([item(image, '✕ 1666.7%')]);
    await frames();
    expect(label(boxes(overlay)[0])?.textContent).toBe('✕ 1666.7%');
    image.style.width = '30px';
    await frames();
    expect(label(boxes(overlay)[0])?.textContent).toBe('✕');
    image.style.width = '200px';
    await frames();
    expect(label(boxes(overlay)[0])?.textContent).toBe('✕ 1666.7%');
  });

  it('thins the border on small images, to a quarter of the smaller side', async () => {
    const sizes: [width: number, height: number, border: number][] = [
      [200, 100, 4],
      [16, 16, 4],
      [12, 12, 3],
      [200, 6, 1],
      [3, 3, 1],
    ];
    const images = await Promise.all(
      sizes.map(([width, height]) =>
        mount(
          `<img src="${fixture('r400.png')}" style="display:block;width:${width}px;height:${height}px">`,
        ),
      ),
    );
    const overlay = show(
      images.map((image, index) => ({ ...item(image), id: `${index}` })),
    );
    await frames();
    expect(boxes(overlay).map(borderWidth)).toEqual(sizes.map(([, , border]) => border));
    for (const [index, image] of images.entries()) {
      expectOver(boxes(overlay)[index], image.getBoundingClientRect());
    }
  });

  // Review, 2026-11-23: boxes were painted under a modal dialog or an open popover,
  // which are in the top layer.
  it('stays above a modal dialog and a popover opened after it', async () => {
    const outside = await mount(`<img src="${fixture('r400.png')}" style="width:100px">`);
    const overlay = show([item(outside)]);
    for (const open of ['dialog', 'popover'] as const) {
      const layer =
        open === 'dialog'
          ? document.createElement('dialog')
          : document.createElement('div');
      if (open === 'popover') {
        layer.popover = 'manual';
      }
      layer.innerHTML = `<img src="${fixture('r800.png')}" style="width:200px;display:block">`;
      document.body.append(layer);
      try {
        if (layer instanceof HTMLDialogElement) {
          layer.showModal();
        } else {
          layer.showPopover();
        }
        const image = layer.querySelector('img');
        await image?.decode();
        overlay.update([{ ...item(image as Element), id: 'in-layer' }]);
        await frames();
        const box = boxes(overlay)[0];
        if (!box) {
          throw new Error('No box.');
        }
        // Painted on top: the box's border colour (error red) at its left edge. Hit
        // testing cannot tell: a modal dialog makes everything outside it inert.
        const rect = box.getBoundingClientRect();
        const pixel = await pixelAt(rect.left + 1, rect.top + rect.height / 2);
        expect([open, pixel]).toEqual([open, [0xb9, 0x1c, 0x1c]]);
      } finally {
        layer.remove();
      }
    }
  });

  it('while a modal dialog is open, draws only what is in it or in popovers above it', async () => {
    const outside = await mount(`<img src="${fixture('r400.png')}" style="width:100px">`);
    const dialog = document.createElement('dialog');
    dialog.innerHTML = `<img src="${fixture('r800.png')}" style="width:200px;display:block">`;
    const popover = document.createElement('div');
    popover.popover = 'manual';
    popover.innerHTML = `<img src="${fixture('r400.png')}" style="width:50px;display:block">`;
    document.body.append(dialog, popover);
    const inDialog = dialog.querySelector('img') as HTMLImageElement;
    const inPopover = popover.querySelector('img') as HTMLImageElement;
    await Promise.all([inDialog.decode(), inPopover.decode()]);
    const overlay = show([
      item(outside),
      { ...item(inDialog), id: 'in-dialog' },
      { ...item(inPopover), id: 'in-popover' },
    ]);
    const shown = async (): Promise<(string | undefined)[]> => {
      await frames();
      return boxes(overlay)
        .filter((box) => !box.hidden)
        .map((box) => box.dataset['id']);
    };
    try {
      expect(await shown()).toEqual(['img-1']);
      // Not modal: nothing is covered.
      dialog.show();
      expect(await shown()).toEqual(['img-1', 'in-dialog']);
      dialog.close();
      // Modal: the rest of the page is behind its backdrop.
      dialog.showModal();
      expect(await shown()).toEqual(['in-dialog']);
      popover.showPopover();
      expect(await shown()).toEqual(['in-dialog', 'in-popover']);
      popover.hidePopover();
      dialog.close();
      expect(await shown()).toEqual(['img-1']);
    } finally {
      dialog.remove();
      popover.remove();
    }
  });

  it('follows the image when content above it moves it, without a new update', async () => {
    const image = await mount(
      `<img src="${fixture('r800.png')}" style="width:200px;display:block">`,
    );
    const overlay = show([item(image)]);
    await frames();
    const spacer = document.createElement('div');
    spacer.style.height = '120px';
    image.before(spacer);
    await frames();
    expectOver(boxes(overlay)[0], image.getBoundingClientRect());
  });

  it('follows window scrolling', async () => {
    const image = await mount(
      `<div style="height:3000px"><img src="${fixture('r800.png')}" style="width:200px;display:block;margin-top:300px"></div>`,
    );
    const overlay = show([item(image)]);
    await frames();
    scrollTo(0, 200);
    await frames();
    expectOver(boxes(overlay)[0], image.getBoundingClientRect());
  });

  it('is clipped by a scrolling container, and hidden when scrolled out', async () => {
    const image = await mount(
      `<div style="height:100px;overflow:auto"><img src="${fixture('r800.png')}" style="width:200px;display:block;margin-top:50px"></div>`,
    );
    const scroller = image.parentElement as HTMLElement;
    const overlay = show([item(image)]);
    await frames();
    const clip = scroller.getBoundingClientRect();
    const rect = image.getBoundingClientRect();
    expectOver(boxes(overlay)[0], {
      height: clip.bottom - rect.top,
      left: rect.left,
      top: rect.top,
      width: rect.width,
    });
    scroller.scrollTop = 0;
    image.style.marginTop = '500px';
    await frames();
    expect(boxes(overlay)[0]?.hidden).toBe(true);
  });

  it('replaces its boxes on update and removes everything on destroy', async () => {
    const a = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const b = await mount(`<img src="${fixture('r400.png')}" style="width:100px">`);
    const overlay = show([
      item(a),
      { ...item(b, '✓ 100%'), id: 'img-2', status: 'pass' },
    ]);
    await frames();
    expect(boxes(overlay).map((box) => box.textContent)).toEqual(['✕ 200%', '✓ 100%']);
    overlay.update([item(b, '! 120%')]);
    await frames();
    expect(boxes(overlay).map((box) => box.textContent)).toEqual(['! 120%']);
    overlay.destroy();
    expect(overlay.host.isConnected).toBe(false);
    expect(document.querySelector('image-resolution-overlay')).toBeNull();
  });

  it('keeps the box of an image whose id stays, updating its label', async () => {
    const a = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const overlay = show([item(a)]);
    await frames();
    const [before] = boxes(overlay);
    overlay.update([{ ...item(a, '! 120%'), status: 'warning' }]);
    await frames();
    const [after] = boxes(overlay);
    expect(after).toBe(before);
    expect(after?.textContent).toBe('! 120%');
    expect(after?.dataset['status']).toBe('warning');
    expect(boxes(overlay)).toHaveLength(1);
  });

  it('keeps the boxes in the order of the items, which is the paint order', async () => {
    const a = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const b = await mount(`<img src="${fixture('r400.png')}" style="width:100px">`);
    const second = { ...item(b, '✓ 100%'), id: 'img-2', status: 'pass' as const };
    const overlay = show([item(a), second]);
    overlay.update([second]);
    overlay.update([item(a), second]);
    expect(boxes(overlay).map((box) => box.dataset['id'])).toEqual(['img-1', 'img-2']);
  });

  it('highlights the selected image, across updates, until cleared', async () => {
    const a = await mount(`<img src="${fixture('r800.png')}" style="width:200px">`);
    const b = await mount(`<img src="${fixture('r400.png')}" style="width:100px">`);
    const items = [
      item(a),
      { ...item(b, '✓ 100%'), id: 'img-2', status: 'pass' as const },
    ];
    const overlay = show(items);
    const selected = () =>
      boxes(overlay)
        .filter((box) => box.dataset['selected'] !== undefined)
        .map((box) => box.dataset['id']);
    overlay.select('img-2');
    expect(selected()).toEqual(['img-2']);
    overlay.update(items);
    expect(selected()).toEqual(['img-2']);
    overlay.select('img-1');
    expect(selected()).toEqual(['img-1']);
    overlay.select(null);
    expect(selected()).toEqual([]);
    // Selecting never scrolls the story.
    expect(scrollY).toBe(0);
  });
});

// visibleRect: the part of an image that its clipping ancestors leave visible,
// following the containing-block chain and the flat tree (review, 2026-11-23).
import { afterEach, describe, expect, it } from 'vitest';
import { visibleRect } from '../src/measurement/measure.ts';
import { measurePaintedBox } from '../src/measurement/painted.ts';
import { fixture, mount } from './helpers.ts';

afterEach(() => {
  scrollTo(0, 0);
});

const image = (style: string): string =>
  `<img src="${fixture('r800.png')}" style="width:200px;height:100px;${style}">`;

const heightOf = (element: Element): number | undefined => {
  const rect = visibleRect(element);
  return rect ? Math.round(rect.bottom - rect.top) : undefined;
};

describe('visibleRect', () => {
  it('is clipped by a block with overflow: hidden', async () => {
    const img = await mount(
      `<div style="overflow:hidden;height:20px">${image('display:block')}</div>`,
    );
    expect(heightOf(img)).toBe(20);
  });

  it('is not clipped by inline or display: contents ancestors, where overflow does not apply', async () => {
    const inline = await mount(`<a href="#x" style="overflow:hidden">${image('')}</a>`);
    expect(heightOf(inline)).toBe(100);
    const contents = await mount(
      `<div style="display:contents;overflow:hidden">${image('display:block')}</div>`,
    );
    expect(heightOf(contents)).toBe(100);
  });

  it('is clipped by contain: paint', async () => {
    const img = await mount(
      `<div style="contain:paint;height:20px">${image('display:block')}</div>`,
    );
    expect(heightOf(img)).toBe(20);
  });

  it('follows the containing block of an absolutely positioned image', async () => {
    const escapes = await mount(
      `<div style="position:relative;height:300px"><div style="overflow:hidden;height:10px">${image('position:absolute;top:50px;left:0')}</div></div>`,
    );
    expect(heightOf(escapes)).toBe(100);
    const clipped = await mount(
      `<div style="overflow:hidden;height:10px;position:relative">${image('position:absolute;top:0;left:0')}</div>`,
    );
    expect(heightOf(clipped)).toBe(10);
  });

  it('follows the containing block of a fixed image', async () => {
    const escapes = await mount(
      `<div style="overflow:hidden;height:10px;width:10px">${image('position:fixed;top:0;left:0')}</div>`,
    );
    expect(heightOf(escapes)).toBe(100);
    const contained = await mount(
      `<div style="overflow:hidden;height:10px;width:300px;transform:translateX(0)">${image('position:fixed;top:0;left:0')}</div>`,
    );
    expect(heightOf(contained)).toBe(10);
  });

  it('walks the flat tree: a slotted image is clipped and rotated by its component', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    try {
      host.attachShadow({ mode: 'open' }).innerHTML =
        '<div style="overflow:hidden;height:20px"><div style="rotate:90deg;width:100px"><slot></slot></div></div>';
      host.innerHTML = image('display:block');
      const img = host.querySelector('img');
      if (!img) {
        throw new Error('No image.');
      }
      await img.decode();
      expect(heightOf(img)).toBe(20);
      expect(measurePaintedBox(img)?.axisAligned).toBe(false);
    } finally {
      host.remove();
    }
  });
});

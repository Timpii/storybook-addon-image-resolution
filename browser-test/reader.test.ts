// ResourceReader: decodes are cached per URL and readings per element, and a source
// change during a read leads to a fresh read instead of an unavailable result.
import { describe, expect, it } from 'vitest';
import { measureLayout } from '../src/measurement/measure.ts';
import { ResourceReader } from '../src/measurement/reader.ts';
import { type BitmapOutcome, readBitmapSize } from '../src/measurement/resource.ts';
import { fileOf, fixture, mount, swapSource } from './helpers.ts';

/** A real decoder that records the file name of every decode. */
function countingDecoder(): {
  readonly calls: string[];
  readonly readBitmap: (image: HTMLImageElement) => Promise<BitmapOutcome>;
} {
  const calls: string[] = [];
  return {
    calls,
    readBitmap: (image) => {
      calls.push(fileOf(image.currentSrc));
      return readBitmapSize(image);
    },
  };
}

const img = (name: string): string => `<img src="${fixture(name)}" style="width:200px">`;

describe('ResourceReader', () => {
  it('reuses the reading of an element whose source is unchanged', async () => {
    const decoder = countingDecoder();
    const reader = new ResourceReader({ readBitmap: decoder.readBitmap });
    const image = await mount(img('r800.png'));
    const first = await reader.read(image);
    const second = await reader.read(image);
    expect(second).toBe(first);
    expect(reader.peek(image)).toBe(first);
    expect(decoder.calls).toEqual(['r800.png']);
  });

  it('shares one decode between elements showing the same URL', async () => {
    const decoder = countingDecoder();
    const reader = new ResourceReader({ readBitmap: decoder.readBitmap });
    const a = await mount(img('r800.png'));
    const b = await mount(img('r800.png'));
    const [readingA, readingB] = await Promise.all([reader.read(a), reader.read(b)]);
    expect(readingA.resource?.size).toEqual({ height: 400, width: 800 });
    expect(readingB.resource?.size).toEqual({ height: 400, width: 800 });
    expect(decoder.calls).toEqual(['r800.png']);
  });

  it('concurrent reads of one element share the work', async () => {
    const decoder = countingDecoder();
    const reader = new ResourceReader({ readBitmap: decoder.readBitmap });
    const image = await mount(img('r800.png'));
    const [first, second] = await Promise.all([reader.read(image), reader.read(image)]);
    expect(second).toBe(first);
    expect(decoder.calls).toEqual(['r800.png']);
  });

  it('reads again after the element changes source', async () => {
    const decoder = countingDecoder();
    const reader = new ResourceReader({ readBitmap: decoder.readBitmap });
    const image = await mount(img('r800.png'));
    await reader.read(image);
    await swapSource(image, fixture('r400.png'));
    expect(reader.peek(image)).toBeUndefined();
    const reading = await reader.read(image);
    expect(reading.resource?.size).toEqual({ height: 200, width: 400 });
    expect(decoder.calls).toEqual(['r800.png', 'r400.png']);
  });

  it('a source change during a read leads to a fresh read', async () => {
    const calls: string[] = [];
    let switched = false;
    const reader = new ResourceReader({
      readBitmap: async (image) => {
        calls.push(fileOf(image.currentSrc));
        const outcome = await readBitmapSize(image);
        if (!switched) {
          // Simulate a script or a srcset reselection swapping the source mid-read.
          switched = true;
          await swapSource(image, fixture('r400.png'));
        }
        return outcome;
      },
    });
    const image = await mount(img('r800.png'));
    const reading = await reader.read(image);
    expect(fileOf(reading.currentSrc)).toBe('r400.png');
    expect(reading.resource?.size).toEqual({ height: 200, width: 400 });
    expect(calls).toEqual(['r800.png', 'r400.png']);
    expect(measureLayout(image, reading).status).toBe('measured');
  });

  it('does not cache failed decodes', async () => {
    let fail = true;
    const calls: string[] = [];
    const reader = new ResourceReader({
      readBitmap: (image) => {
        calls.push(fileOf(image.currentSrc));
        if (fail) {
          fail = false;
          return Promise.resolve({ error: 'AbortError', kind: 'failed' });
        }
        return readBitmapSize(image);
      },
    });
    const a = await mount(img('r800.png'));
    const b = await mount(img('r800.png'));
    const estimated = await reader.read(a);
    expect(estimated.resource?.provenance).toBe('natural');
    const decoded = await reader.read(b);
    expect(decoded.resource?.provenance).toBe('bitmap');
    expect(calls).toEqual(['r800.png', 'r800.png']);
  });

  it('evicts the least recently used bitmap beyond maxBitmaps', async () => {
    const decoder = countingDecoder();
    const reader = new ResourceReader({ maxBitmaps: 1, readBitmap: decoder.readBitmap });
    await reader.read(await mount(img('r800.png')));
    await reader.read(await mount(img('r400.png')));
    await reader.read(await mount(img('r800.png')));
    expect(decoder.calls).toEqual(['r800.png', 'r400.png', 'r800.png']);
  });

  it('clear() drops readings and bitmaps', async () => {
    const decoder = countingDecoder();
    const reader = new ResourceReader({ readBitmap: decoder.readBitmap });
    const image = await mount(img('r800.png'));
    await reader.read(image);
    reader.clear();
    expect(reader.peek(image)).toBeUndefined();
    await reader.read(image);
    expect(decoder.calls).toEqual(['r800.png', 'r800.png']);
  });
});

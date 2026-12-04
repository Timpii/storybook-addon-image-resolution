// Resource-timing types once the shared buffer is full. This file fills the buffer
// on purpose, so it runs in its own page; tests run in order and the first ones
// need a buffer that is not yet full.
import { describe, expect, it } from 'vitest';
import { measureLayout } from '../src/measurement/measure.ts';
import { ResourceReader } from '../src/measurement/reader.ts';
import { bufferedResourceType, ResourceTypes } from '../src/measurement/timing.ts';
import { engine, fixture, mount } from './helpers.ts';

const hasContentType = engine !== 'webkit';
const bufferLimit = 250;
const tag = Math.random().toString(36).slice(2);
let serial = 0;

/** A fixture URL never requested before, so it is neither cached nor timed yet. */
function fresh(name: string): string {
  serial += 1;
  return `${fixture(name)}?${tag}-${serial}`;
}

const resourceCount = (): number => performance.getEntriesByType('resource').length;

function load(url: string): Promise<void> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve();
    image.onerror = () => resolve();
    image.src = url;
  });
}

async function fillBuffer(): Promise<void> {
  while (resourceCount() < bufferLimit) {
    await load(fresh('r400.png'));
  }
  await load(fresh('r400.png'));
}

/** Mounts an SVG served without a usable extension and measures it right after load. */
async function measureSvg(reader: ResourceReader) {
  const image = await mount(`<img src="${fresh('vector-noext')}" style="width:200px">`);
  return measureLayout(image, await reader.read(image));
}

describe('ResourceTypes', () => {
  it('starts in a page whose buffer is not full', () => {
    expect(resourceCount()).toBeLessThan(bufferLimit - 50);
  });

  it('picks up entries buffered before it started', async () => {
    const url = fresh('vector-noext');
    await load(url);
    const types = new ResourceTypes();
    types.start();
    try {
      expect(types.lookup(url)).toBe(hasContentType ? 'image/svg+xml' : '');
    } finally {
      types.stop();
    }
  });

  it('the shared buffer drops entries once it holds 250', async () => {
    await fillBuffer();
    const url = fresh('r400.png');
    await load(url);
    expect(resourceCount()).toBe(bufferLimit);
    expect(performance.getEntriesByName(url)).toHaveLength(0);
    expect(bufferedResourceType(url)).toBe('');
  });

  it('without a tracker, an SVG loaded after that has no verified format', async () => {
    const result = await measureSvg(new ResourceReader());
    // Without a type, the SVG has an intrinsic size and is measured as raster.
    expect(result.status).toBe('measured');
    expect(result.format).toMatchObject({ kind: 'unknown', provenance: 'none' });
  });

  it('with a tracker, the type is recorded despite the full buffer', async () => {
    const types = new ResourceTypes();
    types.start();
    try {
      const result = await measureSvg(new ResourceReader({ resourceType: types.lookup }));
      if (hasContentType) {
        expect(result.status).toBe('not-applicable');
        expect(result.format).toMatchObject({
          kind: 'scalable',
          provenance: 'resource-timing',
          reliability: 'reliable',
        });
      } else {
        // WebKit has no contentType on timing entries; nothing to record.
        expect(result.format).toMatchObject({ kind: 'unknown' });
      }
    } finally {
      types.stop();
    }
  });

  it('a lookup inside the load handler already finds the type', async () => {
    const types = new ResourceTypes();
    types.start();
    try {
      const url = fresh('vector-noext');
      const seen = await new Promise<string>((resolve) => {
        const image = new Image();
        image.onload = () => resolve(types.lookup(url));
        image.onerror = () => resolve('error');
        image.src = url;
      });
      expect(seen).toBe(hasContentType ? 'image/svg+xml' : '');
    } finally {
      types.stop();
    }
  });

  it('stop() forgets recorded types', async () => {
    const types = new ResourceTypes();
    types.start();
    const url = fresh('vector-noext');
    await load(url);
    expect(types.lookup(url)).toBe(hasContentType ? 'image/svg+xml' : '');
    types.stop();
    expect(types.running).toBe(false);
    expect(types.lookup(url)).toBe('');
  });

  it('forgets the oldest URL beyond maxEntries', async () => {
    const types = new ResourceTypes({ maxEntries: 1 });
    types.start();
    try {
      const first = fresh('vector-noext');
      const second = fresh('r400.png');
      await load(first);
      await load(second);
      expect(types.lookup(first)).toBe('');
      expect(types.lookup(second)).toBe(hasContentType ? 'image/png' : '');
    } finally {
      types.stop();
    }
  });
});

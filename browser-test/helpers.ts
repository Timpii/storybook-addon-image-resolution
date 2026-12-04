import { afterEach, expect } from 'vitest';
import { server } from 'vitest/browser';
import {
  type ImageMeasurement,
  type MeasuredImage,
  measureImage,
} from '../src/measurement/measure.ts';
import type { Size } from '../src/measurement/types.ts';

export const engine = server.browser;

/** Real pixel dimensions of each fixture route (see vitest.config.ts). */
export const fileSizes: Record<string, Size> = {
  'lie800.png': { height: 400, width: 800 },
  'r400.png': { height: 200, width: 400 },
  'r800.png': { height: 400, width: 800 },
  'r1600.png': { height: 800, width: 1600 },
  'raster-named.svg': { height: 400, width: 800 },
};

/**
 * URL of a fixture route. `crossOrigin` swaps between 127.0.0.1 and localhost, which
 * are different origins served by the same test server.
 */
export function fixture(
  name: string,
  options: { readonly cors?: boolean; readonly crossOrigin?: boolean } = {},
): string {
  const url = new URL(`/__fixtures/${name}`, location.href);
  if (options.crossOrigin) {
    url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  }
  if (options.cors) {
    url.searchParams.set('cors', '');
  }
  return url.href;
}

export function fileOf(url: string): string {
  return new URL(url).pathname.split('/').pop() ?? '';
}

const hosts: HTMLElement[] = [];
afterEach(() => {
  for (const host of hosts.splice(0)) {
    host.remove();
  }
});

function settled(image: HTMLImageElement): Promise<void> {
  if (image.complete) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    image.addEventListener('load', () => resolve(), { once: true });
    image.addEventListener('error', () => resolve(), { once: true });
  });
}

/** Inserts markup and returns its first <img>, after it has loaded or failed. */
export async function mount(
  html: string,
  options: { readonly wait?: boolean } = {},
): Promise<HTMLImageElement> {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  hosts.push(host);
  const image = host.querySelector('img');
  if (!image) {
    throw new Error('Fixture markup has no <img>.');
  }
  if (options.wait !== false) {
    await settled(image);
    await image.decode().catch(() => undefined);
  }
  return image;
}

export async function measure(html: string): Promise<ImageMeasurement> {
  return measureImage(await mount(html));
}

export async function measured(html: string): Promise<MeasuredImage> {
  const result = await measure(html);
  if (result.status !== 'measured') {
    throw new Error(`Expected a measurement, got ${result.status}: ${result.reason}`);
  }
  return result;
}

export function expectSize(actual: Size, expected: Size, precision = 2): void {
  expect(actual.width).toBeCloseTo(expected.width, precision);
  expect(actual.height).toBeCloseTo(expected.height, precision);
}

/**
 * Sets `src` and resolves once the new source has loaded. A `load` event alone is
 * not enough: in Firefox an image that was already cached is `complete` at once but
 * still fires its original `load` event later, which can arrive after `src` changed.
 */
export function swapSource(image: HTMLImageElement, url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onLoad = (): void => {
      if (image.currentSrc === url) {
        cleanup();
        resolve();
      }
    };
    const onError = (): void => {
      cleanup();
      reject(new Error(`Failed to load ${url}`));
    };
    const cleanup = (): void => {
      image.removeEventListener('load', onLoad);
      image.removeEventListener('error', onError);
    };
    image.addEventListener('load', onLoad);
    image.addEventListener('error', onError);
    image.src = url;
  });
}

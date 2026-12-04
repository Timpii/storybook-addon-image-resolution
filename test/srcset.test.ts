import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  closerCandidate,
  estimateFromDescriptor,
  findCandidate,
  parseSrcset,
} from '../src/measurement/srcset.ts';

describe('parseSrcset', () => {
  it('parses density and width descriptors', () => {
    assert.deepEqual(parseSrcset('a.png 1x, b.png 2x'), [
      { descriptor: { kind: 'density', value: 1 }, url: 'a.png' },
      { descriptor: { kind: 'density', value: 2 }, url: 'b.png' },
    ]);
    assert.deepEqual(parseSrcset(' a.png 400w ,\n b.png 1.5x '), [
      { descriptor: { kind: 'width', value: 400 }, url: 'a.png' },
      { descriptor: { kind: 'density', value: 1.5 }, url: 'b.png' },
    ]);
  });

  it('treats a candidate without descriptors as 1x', () => {
    assert.deepEqual(parseSrcset('a.png'), [
      { descriptor: { kind: 'none' }, url: 'a.png' },
    ]);
    assert.deepEqual(parseSrcset('a.png, b.png 2x'), [
      { descriptor: { kind: 'none' }, url: 'a.png' },
      { descriptor: { kind: 'density', value: 2 }, url: 'b.png' },
    ]);
  });

  it('keeps commas inside data URLs', () => {
    const svg = "data:image/svg+xml,%3Csvg%20width='1,0'%3E";
    assert.deepEqual(parseSrcset(`${svg} 2x`), [
      { descriptor: { kind: 'density', value: 2 }, url: svg },
    ]);
  });

  it('drops candidates with invalid descriptors', () => {
    assert.deepEqual(
      parseSrcset('a.png 0w, b.png -1x, c.png 2x 3x, d.png 10h, e.png 3x'),
      [{ descriptor: { kind: 'density', value: 3 }, url: 'e.png' }],
    );
  });
});

describe('findCandidate', () => {
  it('matches the resolved URL of the selected resource', () => {
    const candidates = parseSrcset('img/a.png 1x, /img/b.png 2x');
    assert.equal(
      findCandidate(
        candidates,
        'https://example.test/img/b.png',
        'https://example.test/x/',
      )?.url,
      '/img/b.png',
    );
    assert.equal(
      findCandidate(
        candidates,
        'https://example.test/x/img/a.png',
        'https://example.test/x/',
      )?.url,
      'img/a.png',
    );
    assert.equal(
      findCandidate(candidates, 'https://other.test/a.png', 'https://example.test/'),
      undefined,
    );
  });
});

describe('estimateFromDescriptor', () => {
  it('undoes density correction', () => {
    assert.deepEqual(
      estimateFromDescriptor({ height: 200, width: 400 }, { kind: 'density', value: 2 }),
      { height: 400, width: 800 },
    );
  });

  it('trusts the declared width for w descriptors', () => {
    // An 800×400 file declared as 1600w with sizes=200px has naturalWidth 100.
    assert.deepEqual(
      estimateFromDescriptor({ height: 50, width: 100 }, { kind: 'width', value: 1600 }),
      { height: 800, width: 1600 },
    );
  });

  it('returns undefined without natural dimensions', () => {
    assert.equal(
      estimateFromDescriptor({ height: 0, width: 0 }, { kind: 'none' }),
      undefined,
    );
  });
});

describe('closerCandidate', () => {
  const widths = parseSrcset('a.png 400w, b.png 800w, c.png 1600w');
  const densities = parseSrcset('a.png, b.png 2x, c.png 3x');
  const pick = (list: typeof widths, url: string) => {
    const found = list.find((c) => c.url === url);
    assert.ok(found);
    return found;
  };

  it('finds the smallest width candidate that covers the need', () => {
    assert.equal(closerCandidate(widths, pick(widths, 'c.png'), 400, 2)?.url, 'a.png');
    assert.equal(closerCandidate(widths, pick(widths, 'c.png'), 401, 2)?.url, 'b.png');
    assert.equal(
      closerCandidate(widths, pick(widths, 'c.png'), 399.9999999, 2)?.url,
      'a.png',
    );
  });

  it('is undefined when the selected candidate is already the closest', () => {
    assert.equal(closerCandidate(widths, pick(widths, 'b.png'), 600, 1), undefined);
    assert.equal(closerCandidate(widths, pick(widths, 'a.png'), 100, 1), undefined);
    // Nothing reaches the need: the largest counts.
    assert.equal(closerCandidate(widths, pick(widths, 'c.png'), 3000, 1), undefined);
  });

  it('compares density candidates with the DPR, no descriptor counting as 1x', () => {
    assert.equal(
      closerCandidate(densities, pick(densities, 'c.png'), 0, 1)?.url,
      'a.png',
    );
    assert.equal(
      closerCandidate(densities, pick(densities, 'c.png'), 0, 1.5)?.url,
      'b.png',
    );
    assert.equal(closerCandidate(densities, pick(densities, 'b.png'), 0, 2), undefined);
  });

  it('gives no answer for mixed descriptors', () => {
    const mixed = parseSrcset('a.png 400w, b.png 2x');
    assert.equal(closerCandidate(mixed, pick(mixed, 'b.png'), 100, 1), undefined);
  });
});

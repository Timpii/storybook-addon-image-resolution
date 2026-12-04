import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  lighthouseSkipReason,
  lighthouseUndersizing,
  quantizeDpr,
} from '../src/measurement/lighthouse.ts';

const square = (n: number) => ({ height: n, width: n });

describe('quantizeDpr', () => {
  it('rounds down to 1, 1.5 or 2', () => {
    assert.deepEqual(
      [0.5, 1, 1.49, 1.5, 1.75, 1.99, 2, 2.625, 3].map(quantizeDpr),
      [1, 1, 1, 1.5, 1.5, 1.5, 2, 2, 2],
    );
  });
});

// Boundary cases from Lighthouse 13.6.0 core/test/audits/image-size-responsive-test.js.
describe('lighthouseUndersizing matches the Lighthouse fixtures', () => {
  const cases: [dpr: number, displayed: number, natural: number, pass: boolean][] = [
    [1, 64, 64, true],
    [1, 64, 63, false],
    [1, 65, 49, true],
    [1, 65, 48, false],
    [2, 64, 128, true],
    [2, 64, 127, false],
    [2, 65, 98, true],
    [2, 65, 97, false],
    [2.625, 64, 128, true],
    [3, 64, 128, true],
    [2.625, 64, 127, false],
    [2.625, 65, 98, true],
    [3, 65, 98, true],
    [2.625, 65, 97, false],
  ];
  for (const [dpr, displayed, natural, pass] of cases) {
    it(`DPR ${dpr}: ${displayed}px displayed, ${natural}px natural → ${pass ? 'pass' : 'fail'}`, () => {
      assert.equal(
        lighthouseUndersizing(square(displayed), square(natural), dpr).pass,
        pass,
      );
    });
  }

  it('reports the expected size at the quantized DPR', () => {
    const result = lighthouseUndersizing(
      { height: 40, width: 80 },
      { height: 20, width: 40 },
      2.71,
    );
    assert.deepEqual(result.expected, { height: 80, width: 160 });
  });

  it('fails when either dimension is too small', () => {
    assert.equal(
      lighthouseUndersizing({ height: 100, width: 100 }, { height: 74, width: 1000 }, 1)
        .pass,
      false,
    );
  });
});

describe('lighthouseSkipReason', () => {
  const base = {
    displayed: square(100),
    imageRendering: 'auto',
    objectFit: 'fill',
    scalable: false,
    srcset: '',
  };

  it('assesses ordinary images', () => {
    assert.equal(lighthouseSkipReason(base), undefined);
    assert.equal(
      lighthouseSkipReason({ ...base, srcset: 'a.png 400w, b.png 800w' }),
      undefined,
    );
  });

  it('mirrors the Lighthouse exclusions', () => {
    assert.equal(
      lighthouseSkipReason({ ...base, displayed: { height: 1, width: 50 } }),
      'too-small',
    );
    assert.equal(lighthouseSkipReason({ ...base, scalable: true }), 'scalable');
    assert.equal(lighthouseSkipReason({ ...base, objectFit: 'cover' }), 'object-fit');
    assert.equal(
      lighthouseSkipReason({ ...base, imageRendering: 'pixelated' }),
      'pixel-art',
    );
    assert.equal(
      lighthouseSkipReason({ ...base, srcset: 'a.png 1x, b.png 2x' }),
      'density-descriptor',
    );
  });
});

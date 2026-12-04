import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  fitGeometry,
  parseObjectFit,
  parseObjectPosition,
} from '../src/measurement/geometry.ts';

const box = { height: 200, width: 200 };
const natural = { height: 500, width: 1000 };

describe('fitGeometry', () => {
  it('fill stretches to the box', () => {
    assert.deepEqual(fitGeometry(box, natural, 'fill'), {
      cropped: false,
      scaled: box,
      visible: box,
    });
  });

  it('contain letterboxes', () => {
    assert.deepEqual(fitGeometry(box, natural, 'contain'), {
      cropped: false,
      scaled: { height: 100, width: 200 },
      visible: { height: 100, width: 200 },
    });
  });

  it('cover distinguishes the full scaled image from the visible crop', () => {
    // The worked example in docs/lighthouse-image-sizing.md.
    assert.deepEqual(fitGeometry(box, natural, 'cover'), {
      cropped: true,
      scaled: { height: 200, width: 400 },
      visible: { height: 200, width: 200 },
    });
  });

  it('none keeps the natural size', () => {
    assert.deepEqual(fitGeometry(box, natural, 'none'), {
      cropped: true,
      scaled: natural,
      visible: box,
    });
  });

  it('scale-down never enlarges', () => {
    const small = { height: 50, width: 100 };
    assert.deepEqual(fitGeometry(box, small, 'scale-down').scaled, small);
    assert.deepEqual(fitGeometry(box, natural, 'scale-down').scaled, {
      height: 100,
      width: 200,
    });
  });

  it('object-position can push a contained image partly outside the box', () => {
    const geometry = fitGeometry(box, natural, 'contain', {
      x: { kind: 'px', value: -50 },
      y: { kind: 'percent', value: 0 },
    });
    assert.deepEqual(geometry.visible, { height: 100, width: 150 });
    assert.equal(geometry.cropped, true);
  });
});

describe('parsers', () => {
  it('parseObjectFit falls back to fill', () => {
    assert.equal(parseObjectFit('cover'), 'cover');
    assert.equal(parseObjectFit('bogus'), 'fill');
  });

  it('parseObjectPosition accepts computed lengths and percentages only', () => {
    assert.deepEqual(parseObjectPosition('50% 50%'), {
      x: { kind: 'percent', value: 50 },
      y: { kind: 'percent', value: 50 },
    });
    assert.deepEqual(parseObjectPosition('-10.5px 0px'), {
      x: { kind: 'px', value: -10.5 },
      y: { kind: 'px', value: 0 },
    });
    assert.equal(parseObjectPosition('calc(50% + 10px) 0%'), undefined);
    assert.equal(parseObjectPosition('right 10px top 0px'), undefined);
  });
});

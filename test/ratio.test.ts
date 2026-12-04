import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyRatio,
  defaultThresholds,
  resolutionRatios,
  summarize,
  type Thresholds,
} from '../src/measurement/ratio.ts';

// Test values, deliberately different from `defaultThresholds`.
const thresholds: Thresholds = {
  oversized: { error: 150, warning: 125 },
  undersized: { error: 100 / 1.5, warning: 80 },
};

describe('resolutionRatios', () => {
  it('uses painted CSS pixels × DPR per axis', () => {
    const result = resolutionRatios(
      { height: 400, width: 800 },
      { height: 100, width: 200 },
      2,
    );
    assert.deepEqual(result.required, { height: 200, width: 400 });
    assert.deepEqual(result.ratios, { height: 200, width: 200 });
  });

  it('keeps axes separate when the image is stretched', () => {
    const result = resolutionRatios(
      { height: 400, width: 800 },
      { height: 200, width: 200 },
      1,
    );
    assert.deepEqual(result.ratios, { height: 200, width: 400 });
  });

  it('suggests whole pixels that reach 100%', () => {
    const result = resolutionRatios(
      { height: 1, width: 1 },
      { height: 33.3, width: 100.2 },
      1.5,
    );
    assert.deepEqual(result.suggested, { height: 50, width: 151 });
  });
});

describe('classifyRatio', () => {
  // Review, 2026-11-23: 74.96 was shown as "75%, below the 75% error threshold", and
  // DPR 1.5 turns exact matches into 133.33333333333331 against 133.33333333333334.
  it('compares values as shown, to one decimal', () => {
    const severity = (ratio: number) => classifyRatio(ratio, defaultThresholds).severity;
    assert.equal(severity(74.96), 'warning');
    assert.equal(severity(74.94), 'error');
    assert.equal(severity((800 / (400 * 1.5)) * 100), 'warning');
    assert.equal(severity(133.36), 'error');
    assert.deepEqual(classifyRatio(99.97, defaultThresholds), {
      direction: 'match',
      severity: 'pass',
    });
  });

  it('passes values exactly on a threshold (Lighthouse convention)', () => {
    assert.deepEqual(classifyRatio(125, thresholds), {
      direction: 'oversized',
      severity: 'pass',
    });
    assert.deepEqual(classifyRatio(150, thresholds), {
      direction: 'oversized',
      severity: 'warning',
    });
    assert.deepEqual(classifyRatio(80, thresholds), {
      direction: 'undersized',
      severity: 'pass',
    });
    assert.deepEqual(classifyRatio(100 / 1.5, thresholds), {
      direction: 'undersized',
      severity: 'warning',
    });
  });

  it('flags values beyond a threshold as shown, to one decimal', () => {
    assert.equal(classifyRatio(125.1, thresholds).severity, 'warning');
    assert.equal(classifyRatio(150.1, thresholds).severity, 'error');
    assert.equal(classifyRatio(79.9, thresholds).severity, 'warning');
    assert.equal(classifyRatio(66.6, thresholds).severity, 'error');
    // Shown as 125% and 80%: on the threshold.
    assert.equal(classifyRatio(125.0001, thresholds).severity, 'pass');
    assert.equal(classifyRatio(79.9999, thresholds).severity, 'pass');
  });

  it('treats exactly 100% as a match', () => {
    assert.deepEqual(classifyRatio(100, thresholds), {
      direction: 'match',
      severity: 'pass',
    });
  });
});

describe('summarize', () => {
  it('takes the worse severity', () => {
    assert.deepEqual(summarize({ height: 160, width: 101 }, thresholds), {
      axis: 'height',
      direction: 'oversized',
      severity: 'error',
    });
  });

  it('breaks ties by logarithmic distance from 100%', () => {
    // 50% and 200% are equally far; 40% is further than 200%.
    assert.equal(summarize({ height: 40, width: 200 }, thresholds).axis, 'height');
    assert.equal(summarize({ height: 50, width: 200 }, thresholds).axis, 'width');
  });
});

describe('defaultThresholds', () => {
  const classify = (ratio: number) => classifyRatio(ratio, defaultThresholds);

  it('mirrors undersized and oversized thresholds as reciprocals', () => {
    const { oversized, undersized } = defaultThresholds;
    assert.equal(oversized.warning * undersized.warning, 100 * 100);
    assert.ok(Math.abs(oversized.error * undersized.error - 100 * 100) < 1e-9);
  });

  it('passes exactly on each threshold (Lighthouse convention)', () => {
    assert.equal(classify(90).severity, 'pass');
    assert.equal(classify(75).severity, 'warning');
    assert.equal(classify(100 / 0.9).severity, 'pass');
    assert.equal(classify(100 / 0.75).severity, 'warning');
  });

  it('flags just beyond each threshold', () => {
    assert.deepEqual(classify(89.9), { direction: 'undersized', severity: 'warning' });
    assert.deepEqual(classify(74.9), { direction: 'undersized', severity: 'error' });
    assert.deepEqual(classify(111.2), { direction: 'oversized', severity: 'warning' });
    assert.deepEqual(classify(133.4), { direction: 'oversized', severity: 'error' });
  });
});

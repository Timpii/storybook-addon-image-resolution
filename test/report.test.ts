import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assess,
  buildReport,
  candidateText,
  formatDpr,
  formatPercent,
  isNotRendered,
} from '../src/measurement/report.ts';
import { context, measuredImage, thresholds, unmeasured } from './builders.ts';

describe('formatPercent', () => {
  it('rounds to one decimal and drops a trailing .0', () => {
    assert.equal(formatPercent(200), '200%');
    assert.equal(formatPercent(100 / 1.5), '66.7%');
    assert.equal(formatPercent(62.5), '62.5%');
  });
});

describe('formatDpr', () => {
  it('rounds to two decimals and drops trailing zeros', () => {
    // 110% browser zoom at DPR 1.
    assert.equal(formatDpr(1.100000023841858), '1.1');
    assert.equal(formatDpr(1.25), '1.25');
    assert.equal(formatDpr(4 / 3), '1.33');
    assert.equal(formatDpr(2), '2');
  });

  it('is what the explanations show', () => {
    const dpr = 1.100000023841858;
    for (const resource of [
      { height: 110, width: 220 },
      { height: 110, width: 110 },
    ]) {
      const { explanation } = assess(
        measuredImage(resource, { height: 100, width: 200 }, dpr),
        thresholds,
      );
      assert.match(explanation, /needed at DPR 1\.1[ .,]/);
      assert.doesNotMatch(explanation, /1\.1000/);
    }
  });
});

describe('assess', () => {
  it('passes an exact match', () => {
    const result = assess(
      measuredImage({ height: 200, width: 400 }, { height: 100, width: 200 }),
      thresholds,
    );
    assert.equal(result.code, 'resolution-ok');
    assert.equal(result.severity, 'pass');
    assert.equal(result.direction, 'match');
    assert.match(result.explanation, /^Within thresholds: width 100% and height 100%/);
  });

  it('passes a deviation inside the thresholds with resolution-ok', () => {
    // 110% on both axes: oversized, but below the 125% warning threshold.
    const result = assess(
      measuredImage({ height: 220, width: 440 }, { height: 100, width: 200 }),
      thresholds,
    );
    assert.equal(result.code, 'resolution-ok');
    assert.equal(result.severity, 'pass');
    assert.equal(result.direction, 'oversized');
  });

  it('reports an undersized warning with the deciding axis', () => {
    // Width 75% (warning), height 100%.
    const result = assess(
      measuredImage({ height: 200, width: 300 }, { height: 100, width: 200 }),
      thresholds,
    );
    assert.equal(result.code, 'resolution-undersized');
    assert.equal(result.severity, 'warning');
    assert.equal(result.axis, 'width');
    assert.deepEqual(result.axes.height, { direction: 'match', severity: 'pass' });
    assert.equal(
      result.explanation,
      'Undersized: width is 75% of the 400 px needed at DPR 2, below the 80% warning threshold.',
    );
  });

  it('reports an oversized error', () => {
    // Both axes 200%.
    const result = assess(
      measuredImage({ height: 400, width: 800 }, { height: 100, width: 200 }),
      thresholds,
    );
    assert.equal(result.code, 'resolution-oversized');
    assert.equal(result.severity, 'error');
    assert.equal(
      result.explanation,
      'Oversized: width is 200% of the 400 px needed at DPR 2, above the 150% error threshold.',
    );
  });

  it('the worse axis decides, and each axis is kept', () => {
    // Stretched: width 200% (oversized error), height 75% (undersized warning).
    const result = assess(
      measuredImage({ height: 150, width: 800 }, { height: 100, width: 200 }),
      thresholds,
    );
    assert.equal(result.severity, 'error');
    assert.equal(result.direction, 'oversized');
    assert.equal(result.axis, 'width');
    assert.deepEqual(result.axes, {
      height: { direction: 'undersized', severity: 'warning' },
      width: { direction: 'oversized', severity: 'error' },
    });
  });

  it('a value exactly on a threshold passes', () => {
    // 125% exactly: on the oversized warning threshold.
    const result = assess(
      measuredImage({ height: 250, width: 500 }, { height: 100, width: 200 }),
      thresholds,
    );
    assert.equal(result.severity, 'pass');
  });
});

describe('buildReport', () => {
  const report = buildReport(
    [
      {
        id: 'a',
        measurement: measuredImage(
          { height: 400, width: 800 },
          { height: 100, width: 200 },
        ),
      },
      {
        id: 'b',
        measurement: measuredImage(
          { height: 200, width: 300 },
          { height: 100, width: 200 },
        ),
      },
      {
        id: 'c',
        measurement: measuredImage(
          { height: 200, width: 400 },
          { height: 100, width: 200 },
        ),
      },
      { id: 'd', measurement: unmeasured('loading', 'Image is still loading.') },
      {
        id: 'e',
        measurement: unmeasured(
          'broken',
          'The selected resource failed to load or decode.',
        ),
      },
      {
        id: 'f',
        measurement: unmeasured(
          'not-applicable',
          'Scalable sources have no fixed resolution.',
        ),
      },
    ],
    context,
    7,
  );

  it('keeps the given order, revision and context', () => {
    assert.deepEqual(
      report.entries.map((entry) => entry.id),
      ['a', 'b', 'c', 'd', 'e', 'f'],
    );
    assert.equal(report.revision, 7);
    assert.equal(report.context, context);
  });

  it('counts every outcome, so unfinished images never look like passes', () => {
    assert.deepEqual(report.summary, {
      error: 1,
      notApplicable: 1,
      notRendered: 0,
      pass: 1,
      total: 6,
      unassessed: 2,
      warning: 1,
    });
  });

  it('counts images that are not rendered on their own, not as unassessed', () => {
    const hidden = buildReport(
      [
        { id: 'a', measurement: unmeasured('hidden', 'The image is not rendered.') },
        { id: 'b', measurement: unmeasured('zero-size', 'The content box has no area.') },
        { id: 'c', measurement: unmeasured('deferred', 'Not loaded yet.') },
        { id: 'd', measurement: unmeasured('broken', 'Failed to load.') },
      ],
      context,
      1,
    );
    assert.deepEqual(hidden.summary, {
      error: 0,
      notApplicable: 0,
      notRendered: 3,
      pass: 0,
      total: 4,
      unassessed: 1,
      warning: 0,
    });
    assert.deepEqual(
      hidden.entries.map((entry) => isNotRendered(entry)),
      [true, true, true, false],
    );
  });

  it('gives unassessed entries their status as a stable code and the reason', () => {
    const [, , , loading, broken, scalable] = report.entries;
    assert.deepEqual(
      [loading?.kind, broken?.kind, scalable?.kind],
      ['unassessed', 'unassessed', 'not-applicable'],
    );
    assert.ok(broken?.kind === 'unassessed');
    assert.equal(broken.code, 'broken');
    assert.equal(broken.explanation, 'The selected resource failed to load or decode.');
  });

  it('is plain data that survives structured cloning', () => {
    assert.deepEqual(structuredClone(report), report);
  });
});

describe('srcset selection hints in explanations', () => {
  // 1600 resource px for 400 painted CSS px at DPR 2: 200%, an oversized error.
  const base = measuredImage({ height: 800, width: 1600 }, { height: 200, width: 400 });
  const selection = {
    closer: {
      descriptor: { kind: 'width', value: 800 } as const,
      url: 'https://example.test/i/r800.png?v=1',
    },
    sizesMissing: false,
  };

  it('names the closer candidate in an oversized finding', () => {
    assert.equal(
      assess({ ...base, selection }, thresholds).explanation,
      'Oversized: width is 200% of the 800 px needed at DPR 2, above the 150% error threshold. ' +
        'A smaller srcset candidate would cover it: r800.png (800w).',
    );
  });

  it('adds nothing without a hint', () => {
    assert.doesNotMatch(assess(base, thresholds).explanation, /srcset/);
  });

  it('writes candidates with their descriptor', () => {
    assert.equal(
      candidateText({
        descriptor: { kind: 'density', value: 2 },
        url: 'https://x.test/a@2x.png',
      }),
      'a@2x.png (2x)',
    );
    assert.equal(
      candidateText({ descriptor: { kind: 'none' }, url: 'a.png' }),
      'a.png (1x)',
    );
  });
});

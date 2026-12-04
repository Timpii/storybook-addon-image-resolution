import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultThresholds } from '../src/measurement/ratio.ts';
import { parseThreshold, resolve, sanitize } from '../src/settings.ts';

const collect = () => {
  const messages: string[] = [];
  return { messages, warn: (message: string) => messages.push(message) };
};

describe('sanitize', () => {
  it('keeps valid fields', () => {
    const input = {
      enabled: true,
      thresholds: { oversized: { error: 200 }, undersized: { error: 50, warning: 80 } },
    };
    assert.deepEqual(sanitize(input), input);
  });

  it('treats missing values as empty', () => {
    assert.deepEqual(sanitize(undefined), {});
    assert.deepEqual(sanitize(null), {});
  });

  it('drops invalid values with a warning naming where', () => {
    const { messages, warn } = collect();
    const result = sanitize(
      {
        colour: 'red',
        enabled: 'yes',
        thresholds: {
          oversized: { error: 401, warning: 99 },
          sideways: {},
          undersized: { error: Number.NaN, extra: 1, warning: 0.5 },
        },
      },
      { warn, where: 'globals.imageResolution' },
    );
    assert.deepEqual(result, {});
    assert.deepEqual(messages, [
      'globals.imageResolution.colour is not a known setting and was ignored.',
      'globals.imageResolution.enabled is not a boolean and was ignored.',
      'globals.imageResolution.thresholds.oversized.error must be between 101 and 400; it was ignored.',
      'globals.imageResolution.thresholds.oversized.warning must be between 101 and 400; it was ignored.',
      'globals.imageResolution.thresholds.sideways is not a known direction and was ignored.',
      'globals.imageResolution.thresholds.undersized.error must be a finite number; it was ignored.',
      'globals.imageResolution.thresholds.undersized.extra is not a known threshold and was ignored.',
      'globals.imageResolution.thresholds.undersized.warning must be between 1 and 99; it was ignored.',
    ]);
  });

  it('accepts the range ends', () => {
    const input = {
      thresholds: {
        oversized: { error: 400, warning: 101 },
        undersized: { error: 1, warning: 99 },
      },
    };
    assert.deepEqual(sanitize(input), input);
  });

  it('rejects 100%, the ideal, in either direction', () => {
    const { messages, warn } = collect();
    const result = sanitize(
      { thresholds: { oversized: { warning: 100 }, undersized: { warning: 100 } } },
      { warn },
    );
    assert.deepEqual(result, {});
    assert.deepEqual(messages, [
      'settings.thresholds.oversized.warning must be between 101 and 400; it was ignored.',
      'settings.thresholds.undersized.warning must be between 1 and 99; it was ignored.',
    ]);
  });

  it('rejects non-objects', () => {
    const { messages, warn } = collect();
    assert.deepEqual(sanitize('on', { warn }), {});
    assert.deepEqual(sanitize({ thresholds: [] }, { warn }), {});
    assert.equal(messages.length, 2);
  });
});

describe('resolve', () => {
  it('is off with the default thresholds when nothing is set', () => {
    assert.deepEqual(resolve([]), {
      enabled: false,
      labels: 'ratio',
      overlays: 'all',
      thresholds: defaultThresholds,
    });
  });

  it('lets later layers win per field', () => {
    const result = resolve([
      {
        input: { enabled: true, thresholds: { undersized: { error: 50 } } },
        where: 'params',
      },
      {
        input: { enabled: false, thresholds: { undersized: { warning: 80 } } },
        where: 'user',
      },
    ]);
    assert.deepEqual(result, {
      enabled: false,
      labels: 'ratio',
      overlays: 'all',
      thresholds: {
        oversized: defaultThresholds.oversized,
        undersized: { error: 50, warning: 80 },
      },
    });
  });

  it('allows equal warning and error thresholds', () => {
    const result = resolve([
      {
        input: { thresholds: { oversized: { error: 150, warning: 150 } } },
        where: 'user',
      },
    ]);
    assert.deepEqual(result.thresholds.oversized, { error: 150, warning: 150 });
  });

  it('ignores a layer that would put a pair out of order, keeping the last valid pair', () => {
    const { messages, warn } = collect();
    const result = resolve(
      [
        { input: { thresholds: { undersized: { error: 60 } } }, where: 'params' },
        {
          input: { thresholds: { oversized: { error: 105 }, undersized: { error: 95 } } },
          where: 'globals.imageResolution',
        },
      ],
      warn,
    );
    assert.deepEqual(result.thresholds, {
      oversized: defaultThresholds.oversized,
      undersized: { error: 60, warning: 90 },
    });
    assert.deepEqual(messages, [
      'globals.imageResolution.thresholds.undersized: the undersized error threshold must not be above the warning threshold; it was ignored.',
      'globals.imageResolution.thresholds.oversized: the oversized error threshold must not be below the warning threshold; it was ignored.',
    ]);
  });
});

describe('parseThreshold', () => {
  const pairs = {
    oversized: { error: 100 / 0.75, warning: 100 / 0.9 },
    undersized: { error: 75, warning: 90 },
  };

  it('accepts a number in range, with a comma or a dot', () => {
    assert.deepEqual(parseThreshold('80', 'undersized', 'warning', pairs.undersized), {
      value: 80,
    });
    assert.deepEqual(parseThreshold(' 62,5 ', 'undersized', 'error', pairs.undersized), {
      value: 62.5,
    });
    assert.deepEqual(parseThreshold('250', 'oversized', 'error', pairs.oversized), {
      value: 250,
    });
  });

  it('accepts one percent sign after the number, as the field shows one', () => {
    assert.deepEqual(parseThreshold('80%', 'undersized', 'warning', pairs.undersized), {
      value: 80,
    });
    assert.deepEqual(
      parseThreshold(' 62,5 % ', 'undersized', 'error', pairs.undersized),
      {
        value: 62.5,
      },
    );
  });

  // The fields show one decimal: 100 / 0.9 shows as 111.1. Typing a shown value back
  // means that threshold, not the slightly smaller number typed (review, 2026-11-23).
  it('takes the other threshold exactly when its shown value is typed', () => {
    assert.deepEqual(parseThreshold('111.1', 'oversized', 'error', pairs.oversized), {
      value: 100 / 0.9,
    });
    assert.deepEqual(parseThreshold('133.3', 'oversized', 'warning', pairs.oversized), {
      value: 100 / 0.75,
    });
    // A value that is merely close is still checked as typed.
    assert.ok('error' in parseThreshold('111', 'oversized', 'error', pairs.oversized));
  });

  it('rejects empty, non-numeric and out-of-range text, naming the range', () => {
    for (const text of [
      '',
      ' ',
      'abc',
      '1e',
      '100',
      '0',
      '-5',
      'Infinity',
      '%',
      '80%%',
      '%80',
    ]) {
      assert.deepEqual(parseThreshold(text, 'undersized', 'warning', pairs.undersized), {
        error: 'Enter a number from 1 to 99.',
      });
    }
    assert.deepEqual(parseThreshold('100', 'oversized', 'warning', pairs.oversized), {
      error: 'Enter a number from 101 to 400.',
    });
  });

  it('reads plain decimal notation only', () => {
    for (const text of [
      '8e1',
      '8E1',
      '0x50',
      '0X50',
      '0b1010000',
      '0o120',
      '+80',
      '8_0',
    ]) {
      assert.deepEqual(
        parseThreshold(text, 'undersized', 'warning', pairs.undersized),
        { error: 'Enter a number from 1 to 99.' },
        text,
      );
    }
    assert.deepEqual(parseThreshold('080', 'undersized', 'warning', pairs.undersized), {
      value: 80,
    });
  });

  it('keeps each pair in order, naming the other threshold', () => {
    assert.deepEqual(parseThreshold('95', 'undersized', 'error', pairs.undersized), {
      error: 'The error threshold must be at or below the warning threshold (90%).',
    });
    assert.deepEqual(parseThreshold('70', 'undersized', 'warning', pairs.undersized), {
      error: 'The warning threshold must be at or above the error threshold (75%).',
    });
    assert.deepEqual(parseThreshold('105', 'oversized', 'error', pairs.oversized), {
      error: 'The error threshold must be at or above the warning threshold (111.1%).',
    });
    assert.deepEqual(parseThreshold('140', 'oversized', 'warning', pairs.oversized), {
      error: 'The warning threshold must be at or below the error threshold (133.3%).',
    });
    // Equal is allowed.
    assert.deepEqual(parseThreshold('90', 'undersized', 'error', pairs.undersized), {
      value: 90,
    });
  });
});

describe('labels setting', () => {
  it('defaults to one value, the deciding ratio', () => {
    assert.equal(resolve([]).labels, 'ratio');
  });

  it('accepts both modes, later layers winning', () => {
    for (const mode of ['ratio', 'axes'] as const) {
      assert.deepEqual(sanitize({ labels: mode }), { labels: mode });
    }
    const result = resolve([
      { input: { labels: 'ratio' }, where: 'params' },
      { input: { labels: 'axes' }, where: 'user' },
    ]);
    assert.equal(result.labels, 'axes');
  });

  it('drops an unknown mode with a warning', () => {
    const { messages, warn } = collect();
    assert.deepEqual(sanitize({ labels: 'both' }, { warn }), {});
    assert.deepEqual(messages, [
      'settings.labels must be "ratio" or "axes"; it was ignored.',
    ]);
  });
});

describe('overlays setting', () => {
  it('defaults to all images', () => {
    assert.equal(resolve([]).overlays, 'all');
  });

  it('accepts the three modes, later layers winning', () => {
    for (const mode of ['all', 'findings', 'off'] as const) {
      assert.deepEqual(sanitize({ overlays: mode }), { overlays: mode });
    }
    const result = resolve([
      { input: { overlays: 'off' }, where: 'params' },
      { input: { overlays: 'findings' }, where: 'user' },
    ]);
    assert.equal(result.overlays, 'findings');
  });

  it('drops an unknown mode with a warning', () => {
    const { messages, warn } = collect();
    assert.deepEqual(sanitize({ overlays: 'some' }, { warn }), {});
    assert.deepEqual(messages, [
      'settings.overlays must be "all", "findings" or "off"; it was ignored.',
    ]);
  });
});

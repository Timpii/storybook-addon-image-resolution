import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contrast, parseColor } from './contrast.ts';
import { storyDeclarations } from './css-declarations.ts';

describe('contrast helper', () => {
  it('matches known WCAG values', () => {
    assert.equal(contrast(parseColor('#000'), parseColor('#ffffff')).toFixed(1), '21.0');
    assert.equal(
      contrast(parseColor('#777777'), parseColor('#ffffff')).toFixed(2),
      '4.48',
    );
  });
});

// The overlay labels, read from src/overlay-styles.ts: each status sets its background
// (--c) and text (--t) colour. Labels sit on their own background, so their contrast
// does not depend on the story.
describe('overlay label contrast', () => {
  const colours = new Map<string, { c?: string; t?: string }>();
  for (const { property, selector, value } of storyDeclarations()) {
    const status = /^\[data-status="([a-z-]+)"\]$/.exec(selector)?.[1];
    if (status && (property === '--c' || property === '--t')) {
      colours.set(status, { ...colours.get(status), [property.slice(2)]: value });
    }
  }

  it('covers every status', () => {
    assert.deepEqual([...colours.keys()].sort(), [
      'error',
      'not-applicable',
      'not-rendered',
      'pass',
      'unassessed',
      'warning',
    ]);
  });

  for (const [status, { c = '', t = '' }] of colours) {
    it(`${status} label text is at least 4.5:1`, () => {
      const ratio = contrast(parseColor(t), parseColor(c));
      assert.ok(ratio >= 4.5, `${status}: ${ratio.toFixed(2)}`);
    });
  }
});

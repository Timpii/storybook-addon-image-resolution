import assert from 'node:assert/strict';
import { test } from 'node:test';
import { afterGlobal, afterWrite, latestFrom, storedForm } from '../src/latest.ts';

test('changes build on the last write until it comes back', () => {
  let latest = latestFrom('a');
  latest = afterWrite(latest, 'B', 'b');
  latest = afterWrite(latest, 'C', 'c');
  assert.equal(latest.value, 'c');
  // The first write comes back: the second is still newer.
  latest = afterGlobal(latest, 'B', 'b');
  assert.deepEqual(latest, { pending: ['C'], value: 'c' });
  latest = afterGlobal(latest, 'C', 'c');
  assert.deepEqual(latest, { pending: [], value: 'c' });
});

test('a global that is not one of our writes replaces them', () => {
  let latest = afterWrite(latestFrom('a'), 'B', 'b');
  latest = afterGlobal(latest, 'X', 'x');
  assert.deepEqual(latest, { pending: [], value: 'x' });
});

// Found 2026-11-23: a reset wrote undefined, recorded as "null", but Storybook puts the
// global's initial value ({}) back for undefined, so the reset came back as "{}", was
// taken for somebody else's change, and dropped the writes made after it.
test('a reset comes back in the same stored form as it was written', () => {
  const initial = {};
  assert.equal(storedForm(undefined), storedForm(initial));
  assert.equal(storedForm(null), storedForm(initial));
  let latest = latestFrom<Record<string, boolean>>({ a: true });
  latest = afterWrite(latest, storedForm(undefined), {});
  latest = afterWrite(latest, storedForm({ b: true }), { b: true });
  // The reset comes back as Storybook stores it: the newer write is kept.
  latest = afterGlobal(latest, storedForm(initial), initial);
  assert.deepEqual(latest, { pending: [storedForm({ b: true })], value: { b: true } });
});

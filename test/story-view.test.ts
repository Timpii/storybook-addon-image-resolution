import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inStoryView } from '../src/story-view.ts';

test('the tool shows in story view', () => {
  assert.equal(inStoryView({ viewMode: 'story' }), true);
});

test('the tool does not show on docs pages', () => {
  assert.equal(inStoryView({ viewMode: 'docs' }), false);
  assert.equal(inStoryView({}), false);
});

// Storybook 10 passes `tabId`, which the parameter's type leaves out; through a
// variable it can be passed here too, as Storybook does.
test("the tool does not show on an addon's tab in Storybook 10", () => {
  const onTab = { tabId: 'some-addon/tab', viewMode: 'story' };
  assert.equal(inStoryView(onTab), false);
});

test('an empty tab id is the canvas', () => {
  const onCanvas = { tabId: '', viewMode: 'story' };
  assert.equal(inStoryView(onCanvas), true);
});

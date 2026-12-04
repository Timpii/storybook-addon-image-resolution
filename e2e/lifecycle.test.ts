// What Storybook does when, around a watcher started in `beforeEach`, in the built
// Storybook and in Chromium, Firefox and WebKit. The preview controller relies on these
// (PLAN.md, "Lifecycle integration"); if a Storybook update changes one, this fails.
//
// The preview is driven through the handlers that the manager's channel events reach
// (`onUpdateGlobals`, `onUpdateArgs`, `onSetCurrentStory`).
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { chromium, firefox, webkit } from 'playwright';
import type { StaticStorybook } from './static-storybook.ts';
import { startStaticStorybook, withBrowser } from './static-storybook.ts';

const FIRST = 'probe-lifecycle--first';
const SECOND = 'probe-lifecycle--second';

let storybook: StaticStorybook;
before(async () => {
  storybook = await startStaticStorybook();
});
after(() => storybook?.close());

interface Preview {
  onSetCurrentStory(selection: { storyId: string; viewMode: string }): void;
  onUpdateArgs(update: { storyId: string; updatedArgs: Record<string, unknown> }): void;
  onUpdateGlobals(update: { globals: Record<string, unknown> }): Promise<void>;
}

type Action =
  | { kind: 'args'; value: number }
  | { kind: 'globals'; value: number }
  | {
      kind: 'story';
      value: string;
    };

async function act(page: Page, action: Action): Promise<void> {
  await page.evaluate((a) => {
    const preview = Reflect.get(window, '__STORYBOOK_PREVIEW__') as Preview;
    if (a.kind === 'globals') {
      void preview.onUpdateGlobals({ globals: { probe: a.value } });
    } else if (a.kind === 'args') {
      preview.onUpdateArgs({
        storyId: 'probe-lifecycle--first',
        updatedArgs: { count: a.value },
      });
    } else {
      preview.onSetCurrentStory({ storyId: a.value, viewMode: 'story' });
    }
  }, action);
}

/** The events recorded since `from`, once `done` appears among them. */
async function eventsUntil(page: Page, from: number, done: string): Promise<string[]> {
  try {
    await page.waitForFunction(
      ([start, marker]) =>
        (window.probe?.events ?? [])
          .slice(start)
          .some((event) => event.startsWith(marker)),
      [from, done] as const,
      { timeout: 10_000 },
    );
  } catch (error) {
    const events = await page.evaluate(() => window.probe?.events ?? []);
    throw new Error(`No "${done}" after event ${from}: ${JSON.stringify(events)}`, {
      cause: error,
    });
  }
  // Let trailing effects and reports land.
  await page.waitForTimeout(300);
  return page.evaluate((start) => (window.probe?.events ?? []).slice(start), from);
}

const count = (page: Page) => page.evaluate(() => window.probe?.events.length ?? 0);

for (const type of [chromium, firefox, webkit]) {
  test(`lifecycle around a watcher (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.goto(`${storybook.url}/iframe.html?id=${FIRST}&viewMode=story`);
      const phases: Record<string, string[]> = {};
      phases['load'] = await eventsUntil(page, 0, 'play-end');
      let from = await count(page);
      await act(page, { kind: 'globals', value: 1 });
      phases['globals'] = await eventsUntil(page, from, 'effect ');
      from = await count(page);
      await act(page, { kind: 'args', value: 3 });
      phases['args'] = await eventsUntil(page, from, 'render ');
      from = await count(page);
      await act(page, { kind: 'story', value: SECOND });
      phases['story'] = await eventsUntil(page, from, 'play-end');
      const { args = [], globals = [], load = [], story = [] } = phases;
      const at = (events: string[], prefix: string): number =>
        events.findIndex((event) => event.startsWith(prefix));
      const all = (events: string[], prefix: string): string[] =>
        events.filter((event) => event.startsWith(prefix));

      // beforeEach runs before render and play; the decorator effect only after play.
      assert.ok(
        at(load, 'beforeEach ') < at(load, 'render '),
        'beforeEach before render',
      );
      assert.ok(at(load, 'render ') < at(load, 'play-start'), 'render before play');
      assert.ok(at(load, 'play-end') < at(load, 'effect '), 'effect after play');

      // A watcher started in beforeEach has reported the story's images by the end of
      // play.
      assert.ok(
        load.includes('play-end watcher=images=2 measured=2'),
        'report during play',
      );

      // beforeEach runs again on a globals change and on an args change, without its
      // cleanup in between: cleanups pile up until teardown.
      for (const [name, events] of [
        ['globals', globals],
        ['args', args],
      ] as const) {
        assert.equal(all(events, 'beforeEach ').length, 1, `beforeEach again on ${name}`);
        assert.equal(all(events, 'cleanup ').length, 0, `no cleanup on ${name}`);
      }
      // The decorator effect re-runs only when its key changes (globals, not args).
      assert.deepEqual(all(globals, 'effect'), [
        'effect-cleanup probe-lifecycle--first probe=0',
        'effect probe-lifecycle--first probe=1',
      ]);
      assert.deepEqual(all(args, 'effect'), []);

      // On a story switch the effect cleanup and then every pending beforeEach cleanup
      // run, before the next story's beforeEach.
      assert.deepEqual(story.slice(0, 4), [
        'effect-cleanup probe-lifecycle--first probe=1',
        'cleanup probe-lifecycle--first',
        'cleanup probe-lifecycle--first',
        'cleanup probe-lifecycle--first',
      ]);
      assert.equal(story[4], `beforeEach ${SECOND} probe=1`);
    });
  });
}

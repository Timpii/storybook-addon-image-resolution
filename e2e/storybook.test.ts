// Tests against the built Storybook in real browsers.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, firefox, webkit } from 'playwright';
import type { StaticStorybook } from './static-storybook.ts';
import { startStaticStorybook, withBrowser } from './static-storybook.ts';

let storybook: StaticStorybook;
before(async () => {
  storybook = await startStaticStorybook();
});
after(() => storybook?.close());

// Every story's play function in the real preview, as in the sibling addons. (They also
// run their stories through Vitest; this addon does not yet.)
for (const type of [chromium, firefox, webkit]) {
  test(`every story passes in the built Storybook (${type.name()})`, async () => {
    const index = (await (await fetch(`${storybook.url}/index.json`)).json()) as {
      entries: Record<string, { id: string; type: string }>;
    };
    const ids = Object.values(index.entries)
      .filter((entry) => entry.type === 'story')
      .map((entry) => entry.id);
    assert.ok(ids.length > 0, 'no stories in the build');
    const failures: string[] = [];
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      // Listen from the moment Storybook creates its channel: a quick story is done
      // before a script added after loading would hear about it.
      await page.addInitScript(() => {
        type Channel = { on(event: string, listener: (payload: unknown) => void): void };
        const state = window as unknown as { __storyResult?: string };
        const settle = (result: string) => {
          state.__storyResult ??= result;
        };
        const fail = (what: string) => (payload: unknown) =>
          settle(`${what}: ${JSON.stringify(payload)?.slice(0, 400)}`);
        let channel: Channel | undefined;
        Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', {
          configurable: true,
          get: () => channel,
          set: (value: Channel) => {
            channel = value;
            // Storybook sends this only when rendering and `play` both succeeded.
            value.on('storyRendered', () => settle('ok'));
            value.on('playFunctionThrewException', fail('play failed'));
            value.on('unhandledErrorsWhilePlaying', fail('unhandled error'));
            value.on('storyThrewException', fail('story threw'));
            value.on('storyErrored', fail('story errored'));
            value.on('storyMissing', fail('story missing'));
          },
        });
      });
      for (const id of ids) {
        await page.goto(`${storybook.url}/iframe.html?id=${id}&viewMode=story`);
        const result = await page
          .waitForFunction(
            () => (window as unknown as { __storyResult?: string }).__storyResult,
            undefined,
            { timeout: 30_000 },
          )
          .then((handle) => handle.jsonValue())
          .catch(() => 'timed out');
        if (result !== 'ok') {
          failures.push(`${id}: ${result}`);
        }
      }
    });
    assert.deepEqual(failures, []);
  });
}

// The preview entry in the built Storybook, in Chromium, Firefox and WebKit: one
// watcher per story however often `beforeEach` runs, nothing running while off, and
// report messages with story identity.
//
// An init script records every report message the preview emits and counts active
// resource-timing PerformanceObservers. Only the addon's watcher creates one, so the
// count is the number of running watchers.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { chromium, firefox, webkit } from 'playwright';
import { REPORT_EVENT } from '../src/constants.ts';
import type { ReportMessage } from '../src/messages.ts';
import type { StaticStorybook } from './static-storybook.ts';
import { startStaticStorybook, withBrowser } from './static-storybook.ts';

const PLAIN = 'image-resolution-sample--plain';
const INSPECTED = 'image-resolution-sample--inspected';
const DISABLED = 'image-resolution-sample--disabled';
const DOCS = 'image-resolution-sample--docs';

let storybook: StaticStorybook;
before(async () => {
  storybook = await startStaticStorybook();
});
after(() => storybook?.close());

declare global {
  interface Window {
    e2e?: { messages: ReportMessage[]; observers: number };
  }
}

function instrument(event: string): void {
  const state = { messages: [] as ReportMessage[], observers: 0 };
  window.e2e = state;
  const active = new WeakSet<PerformanceObserver>();
  const { disconnect, observe } = PerformanceObserver.prototype;
  PerformanceObserver.prototype.observe = function (this: PerformanceObserver, options) {
    if (options?.type === 'resource' && !active.has(this)) {
      active.add(this);
      state.observers += 1;
    }
    return observe.call(this, options);
  };
  PerformanceObserver.prototype.disconnect = function (this: PerformanceObserver) {
    if (active.has(this)) {
      active.delete(this);
      state.observers -= 1;
    }
    return disconnect.call(this);
  };
  let channel: unknown;
  Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', {
    configurable: true,
    get: () => channel,
    set: (value: { emit: (type: string, ...args: unknown[]) => void }) => {
      const emit = value.emit.bind(value);
      value.emit = (type, ...args) => {
        if (type === event) {
          state.messages.push(args[0] as ReportMessage);
        }
        emit(type, ...args);
      };
      channel = value;
    },
  });
}

interface Preview {
  onSetCurrentStory(selection: { storyId: string; viewMode: string }): void;
  onUpdateArgs(update: { storyId: string; updatedArgs: Record<string, unknown> }): void;
  onUpdateGlobals(update: { globals: Record<string, unknown> }): Promise<void>;
}

async function preview(
  page: Page,
  call: 'args' | 'globals' | 'story',
  value: unknown,
  storyId = INSPECTED,
): Promise<void> {
  await page.evaluate(
    ([kind, payload, id]) => {
      const target = Reflect.get(window, '__STORYBOOK_PREVIEW__') as Preview;
      if (kind === 'globals') {
        void target.onUpdateGlobals({ globals: { imageResolution: payload } });
      } else if (kind === 'args') {
        target.onUpdateArgs({
          storyId: id,
          updatedArgs: payload as Record<string, unknown>,
        });
      } else {
        target.onSetCurrentStory({ storyId: payload as string, viewMode: 'story' });
      }
    },
    [call, value, storyId] as const,
  );
}

const messages = (page: Page) => page.evaluate(() => window.e2e?.messages ?? []);
const observers = (page: Page) => page.evaluate(() => window.e2e?.observers ?? -1);

/** The first message after `from` that matches. */
async function message(
  page: Page,
  from: number,
  match: (message: ReportMessage) => boolean,
): Promise<ReportMessage> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const found = (await messages(page)).slice(from).find(match);
    if (found) {
      return found;
    }
    await page.waitForTimeout(50);
  }
  throw new Error(
    `No matching message after ${from}: ${JSON.stringify(await messages(page))}`,
  );
}

/** The overlay labels in the preview, in box order. */
const overlayLabels = (page: Page) =>
  page.evaluate(() =>
    [
      ...(document
        .querySelector('image-resolution-overlay')
        ?.shadowRoot?.querySelectorAll('[data-box]:not([hidden])') ?? []),
    ].map((box) => box.textContent),
  );
const hasOverlay = (page: Page) =>
  page.evaluate(() => document.querySelector('image-resolution-overlay') !== null);

const measured = (m: ReportMessage): number =>
  m.state === 'on' ? m.report.entries.filter((e) => e.kind === 'assessed').length : 0;

async function open(page: Page, storyId: string): Promise<void> {
  await page.addInitScript(instrument, REPORT_EVENT);
  await page.goto(`${storybook.url}/iframe.html?id=${storyId}&viewMode=story`);
  await page.locator('#storybook-root img').first().waitFor();
}

for (const type of [chromium, firefox, webkit]) {
  test(`one watcher per story, reports with story identity (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, INSPECTED);
      const first = await message(
        page,
        0,
        (m) => m.storyId === INSPECTED && measured(m) === 2,
      );
      // The panel can say "Measuring images…" before the first report.
      const states = (await messages(page))
        .filter((m) => m.storyId === INSPECTED)
        .map((m) => m.state);
      assert.equal(states[0], 'measuring', JSON.stringify(states));
      assert.equal(await observers(page), 1);
      await page.waitForFunction(
        () =>
          (document
            .querySelector('image-resolution-overlay')
            ?.shadowRoot?.querySelectorAll('[data-box]:not([hidden])').length ?? 0) === 2,
      );
      assert.deepEqual(await overlayLabels(page), ['✕ 200%', '✓ 100%']);

      // A globals change runs beforeEach again: same watcher, new thresholds.
      let from = (await messages(page)).length;
      await preview(page, 'globals', {
        thresholds: { undersized: { error: 50, warning: 60 } },
      });
      const stricter = await message(
        page,
        from,
        (m) => m.state === 'on' && m.report.context.thresholds.undersized.error === 50,
      );
      assert.equal(stricter.session, first.session);
      assert.ok(stricter.sequence > first.sequence);
      assert.equal(await observers(page), 1, 'no second watcher after a globals change');

      // An args change runs beforeEach again too.
      from = (await messages(page)).length;
      await preview(page, 'args', { width: 200 });
      await message(page, from, (m) => m.state === 'on' && measured(m) === 2);
      assert.equal(await observers(page), 1, 'no second watcher after an args change');

      // Switching story: off for the old one, then reports for the new one only.
      from = (await messages(page)).length;
      await preview(page, 'story', DISABLED);
      const off = await message(page, from, (m) => m.state === 'off');
      assert.deepEqual(
        [off.storyId, off.state === 'off' && off.reason],
        [INSPECTED, 'teardown'],
      );
      const disabled = await message(
        page,
        from,
        (m) => m.state === 'off' && m.storyId === DISABLED,
      );
      assert.equal(disabled.state === 'off' && disabled.reason, 'disabled');
      await page.waitForTimeout(300);
      assert.equal(await observers(page), 0, 'nothing runs in a disabled story');
      assert.equal(await hasOverlay(page), false, 'no overlay in a disabled story');
      // Reports of the old story may still arrive before its teardown, but none after.
      const after = (await messages(page)).slice(from);
      const rest = after.slice(after.findIndex((m) => m.state === 'off'));
      assert.ok(
        rest.every((m) => m.state === 'off'),
        `only off messages after the teardown: ${JSON.stringify(after.map((m) => [m.state, m.storyId]))}`,
      );
    });
  });

  test(`docs mode is off with its reason, even when enabled (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.addInitScript(instrument, REPORT_EVENT);
      await page.goto(`${storybook.url}/iframe.html?id=${DOCS}&viewMode=docs`);
      // The Inspected story is enabled by parameters, but docs mode wins.
      const off = await message(
        page,
        0,
        (m) => m.state === 'off' && m.storyId === INSPECTED,
      );
      assert.equal(off.state === 'off' && off.reason, 'docs');
      await page.waitForTimeout(300);
      assert.equal(await observers(page), 0);
      assert.ok((await messages(page)).every((m) => m.state === 'off'));
      assert.equal(await hasOverlay(page), false);
    });
  });

  test(`nothing runs while inspection is off (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, PLAIN);
      const off = await message(page, 0, (m) => m.state === 'off' && m.storyId === PLAIN);
      assert.equal(off.state === 'off' && off.reason, 'not-enabled');
      await page.waitForTimeout(300);
      assert.equal(await observers(page), 0);
      assert.equal(await hasOverlay(page), false);

      // Turning it on from the toolbar's global starts one watcher; off stops it.
      let from = (await messages(page)).length;
      await preview(page, 'globals', { enabled: true });
      await message(page, from, (m) => m.storyId === PLAIN && measured(m) === 2);
      assert.equal(await observers(page), 1);
      assert.equal(await hasOverlay(page), true);
      from = (await messages(page)).length;
      await preview(page, 'globals', { enabled: false });
      await message(page, from, (m) => m.state === 'off' && m.storyId === PLAIN);
      assert.equal(await observers(page), 0);
      assert.equal(await hasOverlay(page), false);
    });
  });
}

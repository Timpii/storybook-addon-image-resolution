// The results panel in the full manager UI of the built Storybook, in Chromium,
// Firefox and WebKit (device pixel ratio 1).
//
// The Inspected sample story paints r800.png (800 px wide) and r400.png (400 px) at
// 400 CSS px: 200% (oversized error) and 100% (pass) at DPR 1.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { Page } from 'playwright';
import { chromium, firefox, webkit } from 'playwright';
import type { StaticStorybook } from './static-storybook.ts';
import { startStaticStorybook, withBrowser } from './static-storybook.ts';

const PANEL = 'storybook-addon-image-resolution/panel';

let storybook: StaticStorybook;
before(async () => {
  storybook = await startStaticStorybook();
});
after(() => storybook?.close());

const rows = (page: Page) =>
  page
    .locator('tr[data-image-id]')
    .evaluateAll((elements) =>
      elements.map((row) =>
        [...row.querySelectorAll('td')]
          .slice(0, 4)
          .map((cell) => cell.textContent?.trim()),
      ),
    );

const expected = [
  ['✕ Oversized error', 'r800.png', '200%', '200%'],
  ['✓ Pass', 'r400.png', '100%', '100%'],
];

/** Waits for `count` rows, none of them still loading (an earlier report may be). */
async function waitForRows(page: Page, count: number): Promise<void> {
  await page.waitForFunction(
    (n) => {
      const found = [...document.querySelectorAll('tr[data-image-id]')];
      return (
        found.length === n && found.every((row) => !row.textContent?.includes('Loading'))
      );
    },
    count,
    { timeout: 15_000 },
  );
}

const tab = (page: Page) => page.getByRole('tab', { name: /Image resolution/ });

for (const type of [chromium, firefox, webkit]) {
  test(`panel shows the current story's results (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--inspected&addonPanel=${PANEL}`,
      );
      // By default the filter shows findings and unassessed images only.
      await waitForRows(page, 1);
      assert.deepEqual(await rows(page), expected.slice(0, 1));
      assert.match((await tab(page).textContent()) ?? '', /Image resolution\s*1$/);
      assert.match(
        (await page.getByText(/^DPR 1 · viewport/).textContent()) ?? '',
        /2 images: 1 error, 0 warnings, 0 unassessed, 0 not applicable, 1 passing, 0 not rendered$/,
      );
      const filter = (name: string) => page.getByRole('switch', { exact: true, name });
      assert.equal(await filter('Errors (1)').getAttribute('aria-checked'), 'true');
      assert.equal(await filter('Passing (1)').getAttribute('aria-checked'), 'false');
      await page.getByText('1 passing image hidden by the filter.').waitFor();

      // Show all; a filter button then hides passing images again.
      await page.getByRole('button', { name: 'Show all' }).click();
      await waitForRows(page, 2);
      assert.deepEqual(await rows(page), expected);
      assert.equal(await filter('Passing (1)').getAttribute('aria-checked'), 'true');
      await filter('Passing (1)').click();
      await waitForRows(page, 1);
      await filter('Passing (1)').click();
      await waitForRows(page, 2);

      // Story switches without a page reload: off, then results again, with the
      // filter kept.
      await page.locator('[data-item-id="image-resolution-sample--plain"]').click();
      await page.getByText('Image resolution inspection is off').waitFor();
      await page
        .getByText('Enable it with parameters.imageResolution.defaults.enabled')
        .waitFor();
      assert.equal((await tab(page).textContent())?.trim(), 'Image resolution');
      await page.locator('[data-item-id="image-resolution-sample--inspected"]').click();
      await waitForRows(page, 2);
      assert.deepEqual(await rows(page), expected);
    });
  });

  test(`a panel taller than its tab scrolls with the mouse wheel (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      // A short window leaves the tab less room than the open details need.
      const page = await browser.newPage({ viewport: { height: 500, width: 1000 } });
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--inspected&addonPanel=${PANEL}`,
      );
      await waitForRows(page, 1);
      await page.getByRole('button', { name: 'Show details' }).click();
      const panel = page.locator('[data-image-resolution="panel"]');
      // How far the panel's last element ends below the tab's visible area.
      const hiddenBelow = () =>
        panel.evaluate((element) => {
          const visible = element.closest('[role="tabpanel"]')?.getBoundingClientRect();
          const last = [...element.querySelectorAll('*')].at(-1)?.getBoundingClientRect();
          return (last?.bottom ?? 0) - (visible?.bottom ?? 0);
        });
      assert.ok(
        (await hiddenBelow()) > 0,
        'the details should not fit without scrolling',
      );
      await page.getByText(/^DPR 1 · viewport/).hover();
      await page.mouse.wheel(0, 5000);
      await assert.doesNotReject(
        page.waitForFunction(
          () => {
            const element = document.querySelector('[data-image-resolution="panel"]');
            const visible = element
              ?.closest('[role="tabpanel"]')
              ?.getBoundingClientRect();
            const last = [...(element?.querySelectorAll('*') ?? [])]
              .at(-1)
              ?.getBoundingClientRect();
            return last && visible && last.bottom <= visible.bottom + 1;
          },
          undefined,
          { timeout: 3_000 },
        ),
      );
    });
  });

  test(`details open and close from the keyboard (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--inspected&addonPanel=${PANEL}`,
      );
      await waitForRows(page, 1);
      const toggle = page.getByRole('button', { name: 'Show details for r800.png' });
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
      await toggle.focus();
      await page.keyboard.press('Enter');
      const open = page.getByRole('button', { name: 'Hide details for r800.png' });
      assert.equal(await open.getAttribute('aria-expanded'), 'true');
      const controls = await open.getAttribute('aria-controls');
      assert.ok(controls);
      const details = await page
        .locator(`[id="${controls}"] dl`)
        .evaluate((list) =>
          [...list.querySelectorAll('dt')].map((dt) => [
            dt.textContent ?? '',
            dt.nextElementSibling?.textContent ?? '',
          ]),
        );
      // Source is an absolute URL, and the format line depends on the engine (WebKit
      // has no response type), so those two are only checked loosely.
      const looseChecks = new Map<string, (value: string) => boolean>([
        ['Format', (value) => value.length > 0],
        ['Source', (value) => value.endsWith('/r800.png')],
      ]);
      const loose = details.map(([term = '', value = '']) => {
        const check = looseChecks.get(term);
        return check ? [term, String(check(value))] : [term, value];
      });
      assert.deepEqual(loose, [
        ['Source', 'true'],
        ['Format', 'true'],
        ['Painted size', '400 × 200 CSS px (object-fit: fill)'],
        ['Resource size', '800 × 400 px, from decoded image, reliable'],
        ['Needed at DPR 1', '400 × 200 px'],
        ['Resolution', 'width 200%, height 200%'],
        ['Suggested at DPR 1', '400 × 200 px (a 100% match)'],
        ['Reliability', 'Reliable'],
        [
          'Assessment',
          'Oversized: width is 200% of the 400 px needed at DPR 1, above the 133.3% error threshold.',
        ],
      ]);
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Show details for r800.png' }).waitFor();
      assert.equal(await page.locator(`[id="${controls}"]`).count(), 0);
    });
  });

  test(`a lazy image below the fold says to scroll to it (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--lazy&addonPanel=${PANEL}`,
      );
      // Not rendered images are hidden by the default filter, which says so.
      await page
        .getByText(/1 not rendered images? hidden by the filter/)
        .waitFor({ timeout: 15_000 });
      await page.getByRole('switch', { exact: true, name: 'Not rendered (1)' }).click();
      const row = page.locator('tr[data-image-id]', { hasText: 'Not loaded (lazy)' });
      const text = (await row.textContent()) ?? '';
      assert.match(text, /∅ Not loaded \(lazy\)/);
      assert.match(text, /Scroll the story to the image to measure it/);
      assert.match(text, /r800\.png/, 'the row names the image before it loads');

      // Scrolling the story to it loads it, and the row becomes a measurement.
      const frame = page.frameLocator('#storybook-preview-iframe');
      await frame.locator('img[loading="lazy"]').scrollIntoViewIfNeeded();
      await page.waitForFunction(
        () =>
          ![...document.querySelectorAll('tr[data-image-id]')].some((r) =>
            r.textContent?.includes('Not loaded'),
          ),
        null,
        { timeout: 15_000 },
      );
      await page.getByRole('button', { name: 'Show all' }).click();
      await waitForRows(page, 2);
      assert.deepEqual(
        (await rows(page)).map((cells) => cells[0]),
        ['✕ Oversized error', '✓ Pass'],
      );
    });
  });

  test(`srcset selection hints (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      const firstRow = () => page.locator('tr[data-image-id]').first();
      const settled = (text: RegExp) =>
        page.waitForFunction(
          (source) => {
            const row = document.querySelector('tr[data-image-id]');
            return row !== null && new RegExp(source).test(row.textContent ?? '');
          },
          text.source,
          { timeout: 15_000 },
        );
      const selectionLine = async (): Promise<string> => {
        await page
          .getByRole('button', { name: /^Show details for / })
          .first()
          .click();
        const term = page.locator('dt', { hasText: /^Selection$/ });
        return (await term.count()) === 0
          ? ''
          : ((await term.locator('xpath=following-sibling::dd[1]').textContent()) ?? '');
      };

      // A missing sizes attribute: every engine selects for 100vw.
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--missing-sizes&addonPanel=${PANEL}`,
      );
      await settled(/Oversized error/);
      assert.match(
        (await firstRow().textContent()) ?? '',
        /A smaller srcset candidate would cover it: r400\.png \(400w\)\./,
      );
      assert.match(await selectionLine(), /no sizes attribute/);

      // Show passing images too, so a passing narrow image is listed.
      await page.getByRole('switch', { name: /^Passing \(/ }).click();

      // The wide story loads the 1600w candidate; the narrow one needs only 400w.
      await page.locator('[data-item-id="image-resolution-sample--wide-srcset"]').click();
      await settled(/r1600\.png/);
      await page
        .locator('[data-item-id="image-resolution-sample--narrow-srcset"]')
        .click();
      if (type.name() === 'chromium') {
        // Chromium reuses the larger image already loaded in the preview page.
        await settled(/r1600\.png.*A smaller srcset candidate would cover it: r400\.png/);
        assert.match(await selectionLine(), /Reload the page for a fresh selection/);
      } else {
        await settled(/Pass\s*r400\.png/);
        assert.equal(await selectionLine(), '');
      }
    });
  });

  test(`the panel lists image content it does not inspect (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--not-inspected&addonPanel=${PANEL}`,
      );
      await page
        .getByText(
          'Not inspected: 2 images in 1 web component (shadow DOM), 1 iframe, 1 video poster, 1 SVG <image> element. CSS background images and images in closed shadow roots are not inspected.',
        )
        .waitFor({ timeout: 15_000 });
    });
  });

  test(`a stalled image says how long it has been loading (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      // Like MockDate in a project's preview: the preview's `Date` is frozen in 2022,
      // and the elapsed time must not depend on it.
      // The script runs while the preview frame is still about:blank, so it is told
      // from the manager by being a frame, not by its URL.
      await page.addInitScript(() => {
        if (window !== window.top) {
          const frozen = Date.UTC(2022, 0, 1);
          Date.now = () => frozen;
        }
      });
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--stalled&addonPanel=${PANEL}`,
      );
      await page.getByText('Image is still loading.').waitFor({ timeout: 15_000 });
      // The panel's own clock moves the row on without a new report.
      const stalled = page.getByText(
        /^Still loading after \d+ s\. If it does not finish, check the browser's network panel/,
      );
      await stalled.waitFor({ timeout: 10_000 });
      const seconds = Number((await stalled.textContent())?.match(/after (\d+) s/)?.[1]);
      assert.ok(seconds >= 5 && seconds < 30, `loading for ${seconds} s`);
    });
  });

  test(`highlighting a row marks its image without scrolling (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--lazy&addonPanel=${PANEL}`,
      );
      await page
        .getByText(/1 not rendered images? hidden by the filter/)
        .waitFor({ timeout: 15_000 });
      await page.getByRole('button', { name: 'Show all' }).click();
      const preview = page.frames().find((frame) => frame.url().includes('iframe.html'));
      assert.ok(preview);
      const selected = () =>
        preview.evaluate(() =>
          [
            ...(document
              .querySelector('image-resolution-overlay')
              ?.shadowRoot?.querySelectorAll<HTMLElement>('[data-selected]') ?? []),
          ].map((box) => box.textContent),
        );
      const lazyButton = page.getByRole('switch', { name: /^Highlight r800\.png/ });
      const plainButton = page.getByRole('switch', { name: /^Highlight r400\.png/ });

      // The lazy image is far below the fold: highlighting it scrolls nothing and
      // loads nothing.
      await lazyButton.click();
      assert.equal(await lazyButton.getAttribute('aria-checked'), 'true');
      await preview.waitForFunction(
        () =>
          document
            .querySelector('image-resolution-overlay')
            ?.shadowRoot?.querySelector('[data-selected]') !== null,
      );
      // Not rendered images get a box only while highlighted.
      assert.deepEqual(await selected(), ['∅ Not loaded (lazy)']);
      assert.equal(await preview.evaluate(() => scrollY), 0);
      assert.equal(
        await preview.evaluate(
          () =>
            (document.querySelector('img[loading="lazy"]') as HTMLImageElement).complete,
        ),
        false,
      );

      // One highlight at a time; pressing again clears it.
      await plainButton.click();
      await preview.waitForFunction(
        () =>
          document
            .querySelector('image-resolution-overlay')
            ?.shadowRoot?.querySelector('[data-selected]')?.textContent === '✓ 100%',
      );
      assert.equal(await lazyButton.getAttribute('aria-checked'), 'false');
      await plainButton.click();
      await preview.waitForFunction(
        () =>
          document
            .querySelector('image-resolution-overlay')
            ?.shadowRoot?.querySelector('[data-selected]') === null,
      );
      assert.equal(await plainButton.getAttribute('aria-checked'), 'false');

      // Turning inspection off and on forgets it: the restarted watcher has none, and
      // its ids start again (review, 2026-11-23).
      await plainButton.click();
      await preview.waitForFunction(
        () =>
          document
            .querySelector('image-resolution-overlay')
            ?.shadowRoot?.querySelector('[data-selected]') !== null,
      );
      await page.getByRole('button', { name: /^Image resolution/ }).click();
      const inspect = page.getByRole('switch', { name: 'Inspect images' });
      await inspect.click();
      await page.getByText('Image resolution inspection is off').waitFor();
      await inspect.click();
      await page.keyboard.press('Escape');
      await page.getByText('Not loaded (lazy)').first().waitFor();
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('[role="switch"][aria-checked="true"]')].every(
            (element) => !element.textContent?.includes('Highlight'),
          ),
        undefined,
        { timeout: 5000 },
      );
      assert.deepEqual(await selected(), []);

      // A story switch forgets the highlight.
      await plainButton.click();
      await page.locator('[data-item-id="image-resolution-sample--inspected"]').click();
      await page.getByText('✕ Oversized error').waitFor();
      assert.equal(
        await page
          .locator('[role="switch"][aria-checked="true"]', { hasText: 'Highlight' })
          .count(),
        0,
      );
      assert.deepEqual(await selected(), []);
    });
  });

  test(`a preview that never reports gets a hint after a few seconds (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      // As with CSF factories when the addon is not in definePreview's addons: the
      // preview runs, but the addon's preview part never does.
      await page.route('**/iframe.html*', (route) =>
        route.fulfill({
          body: '<!doctype html><title>Preview</title>',
          contentType: 'text/html',
        }),
      );
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--lazy&addonPanel=${PANEL}`,
      );
      await page.getByText('Waiting for the story').waitFor({ timeout: 15_000 });
      await page.getByText('No report from the preview').waitFor({ timeout: 15_000 });
      await page
        .getByText(/definePreview\(\{ addons: \[imageResolution\(\)\] \}\)/)
        .waitFor();
    });
  });

  test(`results arrive while another panel is selected (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await page.goto(
        `${storybook.url}/?path=/story/image-resolution-sample--inspected&addonPanel=storybook/controls/panel`,
      );
      // The badge counts the finding before the panel is ever shown.
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll('[role="tab"]')].some((t) =>
            /^Image resolution\s*1$/.test(t.textContent?.trim() ?? ''),
          ),
        null,
        { timeout: 15_000 },
      );
      await tab(page).click();
      await waitForRows(page, 1);
      assert.deepEqual(await rows(page), expected.slice(0, 1));
    });
  });
}

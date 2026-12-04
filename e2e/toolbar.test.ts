// The toolbar button and settings popover, and the panel's enable button, in the full
// manager UI of the built Storybook, in Chromium, Firefox and WebKit.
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

const open = async (page: Page, story: string): Promise<void> => {
  await page.goto(
    `${storybook.url}/?path=/story/image-resolution-sample--${story}&addonPanel=${PANEL}`,
  );
};
const tool = (page: Page) => page.getByRole('button', { name: /^Image resolution/ });
const rows = (page: Page) => page.locator('tr[data-image-id]');

for (const type of [chromium, firefox, webkit]) {
  test(`toolbar switch turns inspection on and off (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'plain');
      await page
        .getByText('Image resolution inspection is off')
        .waitFor({ timeout: 15_000 });
      assert.equal(await tool(page).getAttribute('aria-label'), 'Image resolution');

      await tool(page).click();
      const toggle = page.getByRole('switch', { name: 'Inspect images' });
      assert.equal(await toggle.isChecked(), false);
      await toggle.check();
      await rows(page).first().waitFor({ timeout: 15_000 });
      assert.equal(await toggle.isChecked(), true);
      await page.waitForFunction(() =>
        location.search.includes('imageResolution.enabled:!true'),
      );

      // Escape closes the popover and returns focus to the button.
      await page.keyboard.press('Escape');
      await page.waitForFunction(() =>
        document.activeElement
          ?.getAttribute('aria-label')
          ?.startsWith('Image resolution'),
      );
      assert.equal(
        await tool(page).getAttribute('aria-label'),
        'Image resolution (inspecting)',
      );

      await tool(page).click();
      await page.getByRole('switch', { name: 'Inspect images' }).uncheck();
      await page.getByText('Image resolution inspection is off').waitFor();
    });
  });

  test(`two quick toggles are not lost (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'plain');
      await page
        .getByText('Image resolution inspection is off')
        .waitFor({ timeout: 15_000 });
      await tool(page).click();
      const toggle = page.getByRole('switch', { name: 'Inspect images' });
      // Both clicks before the first write can come back from the preview.
      await toggle.evaluate((input: HTMLInputElement) => {
        input.click();
        input.click();
      });
      await page.waitForTimeout(1000);
      assert.equal(await toggle.isChecked(), false);
      assert.equal(await rows(page).count(), 0);
      await page.getByText('Image resolution inspection is off').waitFor();
    });
  });

  test(`the panel's enable button turns inspection on (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'plain');
      await page
        .getByRole('button', { name: 'Enable inspection' })
        .click({ timeout: 15_000 });
      await rows(page).first().waitFor({ timeout: 15_000 });
      assert.equal(
        await tool(page).getAttribute('aria-label'),
        'Image resolution (inspecting)',
      );
    });
  });

  test(`no toolbar button for a story that disables the addon (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'inspected');
      await tool(page).waitFor({ timeout: 15_000 });
      await page.locator('[data-item-id="image-resolution-sample--disabled"]').click();
      await page.waitForFunction(() => location.search.includes('--disabled'));
      await page.waitForTimeout(500);
      assert.equal(await tool(page).count(), 0);
    });
  });
}

for (const type of [chromium, firefox, webkit]) {
  test(`an order error follows the other threshold (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'inspected');
      await page.getByText('✕ Oversized error').waitFor({ timeout: 15_000 });
      await tool(page).click();
      const errorAbove = page.getByRole('textbox', { name: 'Error above' });
      const warningAbove = page.getByRole('textbox', { name: 'Warning above' });
      // Above the error threshold (133.3%): an order error on the warning field.
      await warningAbove.fill('300');
      await warningAbove.press('Enter');
      await page
        .getByRole('alert')
        .getByText(/error threshold \(133\.3%\)/)
        .waitFor();
      // Raising the error threshold to 400% makes 300 valid: the error goes.
      await errorAbove.fill('400');
      await errorAbove.press('Enter');
      await page.getByRole('alert').waitFor({ state: 'detached', timeout: 5000 });
    });
  });

  test(`thresholds are edited, validated and kept (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      // r800.png at 400 CSS px, DPR 1: 200%, an oversized error by default.
      await open(page, 'inspected');
      await page.getByText('✕ Oversized error').waitFor({ timeout: 15_000 });
      await tool(page).click();
      const errorAbove = page.getByRole('textbox', { name: 'Error above' });
      const warningAbove = page.getByRole('textbox', { name: 'Warning above' });
      assert.equal(await errorAbove.inputValue(), '133.3');

      // Leaving an untouched (rounded) field stores nothing.
      await warningAbove.focus();
      await page.keyboard.press('Tab');
      await page.waitForTimeout(300);
      assert.ok(!page.url().includes('thresholds'), page.url());

      // A draft is not checked or announced while typing.
      await errorAbove.fill('1');
      assert.equal(await page.getByRole('alert').count(), 0);

      // Committed with Enter: 200% is now only a warning.
      await errorAbove.fill('250');
      await errorAbove.press('Enter');
      await page.getByText('! Oversized warning').waitFor({ timeout: 15_000 });
      await page.waitForFunction(() =>
        location.search.includes('thresholds.oversized.error:250'),
      );

      // Invalid text keeps the last valid value and says so.
      await errorAbove.fill('abc');
      await errorAbove.press('Tab');
      const alert = page.getByRole('alert');
      assert.equal(
        await alert.textContent(),
        'Enter a number from 101 to 400. Still using 250%.',
      );
      assert.equal(await errorAbove.getAttribute('aria-invalid'), 'true');
      // Storybook's Form.Input owns aria-describedby; the error uses aria-errormessage.
      const errorMessage = await errorAbove.getAttribute('aria-errormessage');
      assert.equal(errorMessage, await alert.getAttribute('id'));

      // Out of order with the other threshold of the pair.
      await errorAbove.fill('105');
      await errorAbove.press('Enter');
      assert.equal(
        await page.getByRole('alert').textContent(),
        'The error threshold must be at or above the warning threshold (111.1%). Still using 250%.',
      );
      // Typing a valid value clears the error at once.
      await errorAbove.fill('300');
      assert.equal(await page.getByRole('alert').count(), 0);
      assert.equal(await errorAbove.getAttribute('aria-invalid'), 'false');

      // Escape closes without storing the draft; reopening shows the stored value.
      await page.keyboard.press('Escape');
      await tool(page).click();
      assert.equal(
        await page.getByRole('textbox', { name: 'Error above' }).inputValue(),
        '250',
      );
      assert.ok(page.url().includes('thresholds.oversized.error:250'));
    });
  });
}

for (const type of [chromium, firefox, webkit]) {
  test(`reset to defaults and undo reset (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'inspected');
      await page.getByText('✕ Oversized error').waitFor({ timeout: 15_000 });
      await tool(page).click();
      const reset = page.getByRole('button', { name: 'Reset to defaults' });
      const undo = page.getByRole('button', { name: 'Undo reset' });
      const status = page.getByRole('status');
      const errorAbove = page.getByRole('textbox', { name: 'Error above' });
      assert.equal(await reset.isDisabled(), true, 'nothing to reset yet');

      await errorAbove.fill('250');
      await errorAbove.press('Enter');
      await page.getByText('! Oversized warning').waitFor();
      assert.equal(await reset.isDisabled(), false);

      // Reset from the keyboard: back to the default threshold, result and URL;
      // announced politely. Reset is then disabled, so focus moves to Undo.
      await reset.focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => document.activeElement?.textContent === 'Undo reset',
      );
      await page.getByText('✕ Oversized error').waitFor();
      assert.equal(await errorAbove.inputValue(), '133.3');
      assert.equal(
        await status.textContent(),
        "Thresholds, overlays and labels reset to the story's defaults.",
      );
      await page.waitForFunction(() => !location.search.includes('imageResolution'));

      // Undo: the change comes back; focus stays in the popover, on Reset.
      await undo.click();
      await page.getByText('! Oversized warning').waitFor();
      assert.equal(await errorAbove.inputValue(), '250');
      assert.equal(await status.textContent(), 'Reset undone.');
      await page.waitForFunction(
        () => document.activeElement?.textContent === 'Reset to defaults',
      );
      assert.equal(await undo.count(), 0);

      // A new change after a reset ends the chance to undo it.
      await reset.click();
      await undo.waitFor();
      await errorAbove.fill('200');
      await errorAbove.press('Enter');
      await page.waitForFunction(() => location.search.includes('oversized.error:200'));
      assert.equal(await undo.count(), 0);
    });
  });

  test(`reset leaves a user-enabled inspection on (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'plain');
      await page
        .getByText('Image resolution inspection is off')
        .waitFor({ timeout: 15_000 });
      await tool(page).click();
      await page.getByRole('switch', { name: 'Inspect images' }).check();
      await rows(page).first().waitFor({ timeout: 15_000 });
      const reset = page.getByRole('button', { name: 'Reset to defaults' });
      // Inspection alone is nothing to reset.
      assert.equal(await reset.getAttribute('aria-disabled'), 'true');
      await page.getByRole('radio', { name: 'Findings only' }).check();
      await page.waitForFunction(() => location.search.includes('overlays:findings'));
      await reset.click();
      await page.waitForFunction(() => !location.search.includes('overlays'));
      assert.equal(
        await page.getByRole('switch', { name: 'Inspect images' }).isChecked(),
        true,
      );
      assert.equal(await page.getByText('Image resolution inspection is off').count(), 0);
      assert.ok(page.url().includes('enabled:!true'), page.url());
    });
  });
}

for (const type of [chromium, firefox, webkit]) {
  test(`overlay display options (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'inspected');
      await page.getByText('✕ Oversized error').waitFor({ timeout: 15_000 });
      const preview = page.frames().find((frame) => frame.url().includes('iframe.html'));
      assert.ok(preview);
      const labels = (expected: string[]) =>
        preview.waitForFunction(
          (want) =>
            JSON.stringify(
              [
                ...(document
                  .querySelector('image-resolution-overlay')
                  ?.shadowRoot?.querySelectorAll('[data-box]:not([hidden])') ?? []),
              ].map((box) => box.textContent),
            ) === JSON.stringify(want),
          expected,
          { timeout: 10_000 },
        );
      await labels(['✕ 200%', '✓ 100%']);

      await tool(page).click();
      assert.equal(
        await page.getByRole('radio', { name: 'All images' }).isChecked(),
        true,
      );
      await page.getByRole('radio', { name: 'Findings only' }).check();
      await labels(['✕ 200%']);
      await page.waitForFunction(() => location.search.includes('overlays:findings'));

      // Arrow keys move through the radio group.
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.getByRole('radio', { name: 'Off' }).isChecked(), true);
      await labels([]);

      // A highlighted image keeps its box even with overlays off.
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Show all' }).click();
      await page.getByRole('switch', { name: /^Highlight r400\.png/ }).click();
      await labels(['✓ 100%']);

      await tool(page).click();
      await page.getByRole('radio', { name: 'All images' }).check();
      await labels(['✕ 200%', '✓ 100%']);

      // Both axes in the labels, kept in the link.
      await page.getByRole('radio', { name: 'Width and height' }).check();
      await labels(['✕ W 200% H 200%', '✓ W 100% H 100%']);
      await page.waitForFunction(() => location.search.includes('labels:axes'));
      await page.getByRole('radio', { name: 'Worse side' }).check();
      await labels(['✕ 200%', '✓ 100%']);
    });
  });
}

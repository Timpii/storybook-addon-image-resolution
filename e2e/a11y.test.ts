// Accessibility of the addon's own UI in the built Storybook, in Chromium, Firefox and
// WebKit: axe (WCAG 2.0, 2.1 and 2.2, A and AA) on the panel and the settings
// popover in both themes, and a keyboard-only walk through both.
//
// Two things keep axe from checking the popover's text contrast at all, so the scans
// change the manager page first (checked with axe-core 4.14.0 and Storybook 10.6.7,
// found in the sibling addons):
// - Storybook gives `<html>` `overflow: hidden` and no height (the body is fixed), and
//   axe takes everything inside a zero-height `overflow: hidden` ancestor as hidden.
//   Only the popover's own box escapes, being absolutely positioned. `<html>` gets the
//   full height.
// - The light popover is Storybook's own translucent surface, and axe cannot judge
//   text over the preview iframe behind it. The iframe is hidden, so the manager's
//   background stands in for the story; the real contrast still depends on the story.
// Colour contrast results axe could not decide count as failures, so that this cannot
// go unnoticed again. Only texts axe cannot judge (a character or two, or symbols only)
// stay unchecked.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from 'playwright';
import { chromium, firefox, webkit } from 'playwright';
import type { StaticStorybook } from './static-storybook.ts';
import { startStaticStorybook, withBrowser } from './static-storybook.ts';

const PANEL = 'storybook-addon-image-resolution/panel';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** axe's reasons for texts it cannot judge: too short, or symbols only. */
const UNJUDGEABLE: unknown[] = ['shortTextContent', 'nonBmp'];

let storybook: StaticStorybook;
before(async () => {
  storybook = await startStaticStorybook();
});
after(() => storybook?.close());

const open = async (page: Page, story: string): Promise<void> => {
  await page.goto(
    `${storybook.url}/?path=/story/image-resolution-sample--${story}&addonPanel=${PANEL}`,
  );
  await page.addStyleTag({
    content: 'html { height: 100%; } #storybook-preview-iframe { visibility: hidden; }',
  });
};
const tool = (page: Page) => page.getByRole('button', { name: /^Image resolution/ });

/**
 * Accepted limitation (stock Storybook UI): in the light theme, Storybook 10.6.7's
 * pressed ToggleButton (`role="switch"`, `aria-checked="true"`) has #006deb text on
 * a light blue background, 4.18 to 4.36:1. This exact violation is allowed;
 * anything else fails.
 */
const stockPressedToggle = (id: string, html: string): boolean =>
  id === 'color-contrast' &&
  html.includes('role="switch"') &&
  html.includes('aria-checked="true"');

/**
 * axe violations inside one of the addon's roots, and colour contrast it could not
 * decide, as readable lines.
 */
async function violations(page: Page, root: 'panel' | 'settings'): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .include(`[data-image-resolution="${root}"]`)
    .withTags(TAGS)
    .analyze();
  const undecided = results.incomplete
    .filter((result) => result.id === 'color-contrast')
    .map((result) => ({
      ...result,
      nodes: result.nodes.filter(
        (node) => !UNJUDGEABLE.includes(node.any[0]?.data?.messageKey),
      ),
    }));
  return [...results.violations, ...undecided].flatMap((result) =>
    result.nodes
      .filter((node) => !stockPressedToggle(result.id, node.html))
      .map(
        (node) =>
          `${result.id}: ${node.target.join(' ')} — ${node.failureSummary ?? node.any[0]?.message ?? ''}`,
      ),
  );
}

/**
 * Elements in the settings popover that paint a background of their own. The
 * popover's surface is Storybook's; only its stock form fields and buttons bring their
 * own.
 */
const ownBackgrounds = (page: Page) =>
  page.locator('[data-image-resolution="settings"]').evaluate((content) =>
    [content, ...content.querySelectorAll('*')]
      .filter((element) => !element.matches('button, input, select, textarea'))
      .filter(
        (element) => getComputedStyle(element).backgroundColor !== 'rgba(0, 0, 0, 0)',
      )
      .map((element) => `${element.tagName}: ${element.textContent?.slice(0, 40)}`),
  );

/** The accessible-ish name of the focused element in the manager. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element) {
      return '';
    }
    const label =
      element.getAttribute('aria-label') ??
      (element as HTMLInputElement).labels?.[0]?.textContent ??
      element.textContent ??
      '';
    return label.replace(/\s+/g, ' ').trim();
  });

async function tabOrder(page: Page, count: number): Promise<string[]> {
  const names: string[] = [];
  for (let step = 0; step < count; step += 1) {
    await page.keyboard.press('Tab');
    names.push(await focused(page));
  }
  return names;
}

for (const type of [chromium, firefox, webkit]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`axe finds nothing in the panel and popover, and no own backgrounds in the popover (${type.name()}, ${colorScheme})`, async () => {
      await withBrowser(type, async (browser) => {
        // AxeBuilder needs a page from an explicit context.
        // Tall enough that the panel never scrolls: content scrolled partly out of
        // view counts as obscured for axe's target-size rule.
        const context = await browser.newContext({
          colorScheme,
          viewport: { height: 1400, width: 1280 },
        });
        const page = await context.newPage();

        // Results with every row shown and a highlight pressed, then with details
        // open. Scanned separately: with both, the panel scrolls, and axe counts a
        // button scrolled partly out of the panel as obscured.
        await open(page, 'inspected');
        await page.getByText('✕ Oversized error').waitFor({ timeout: 15_000 });
        await page.getByRole('button', { name: 'Show all' }).click();
        await page.getByRole('switch', { name: /^Highlight r400\.png/ }).click();
        assert.deepEqual(await violations(page, 'panel'), []);
        await page.getByRole('switch', { name: /^Highlight r400\.png/ }).click();
        await page.getByRole('button', { name: 'Show details for r800.png' }).click();
        assert.deepEqual(await violations(page, 'panel'), []);

        // The settings popover with a validation error.
        await tool(page).click();
        const field = page.getByRole('textbox', { name: 'Error above' });
        await field.fill('105');
        await field.press('Enter');
        await page.getByRole('alert').waitFor();
        assert.deepEqual(await violations(page, 'settings'), []);
        assert.deepEqual(await ownBackgrounds(page), []);

        // The panel's off state with its enable button.
        await open(page, 'plain');
        await page.getByRole('button', { name: 'Enable inspection' }).waitFor({
          timeout: 15_000,
        });
        assert.deepEqual(await violations(page, 'panel'), []);
      });
    });
  }

  test(`the popover works by keyboard alone (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'plain');
      await page
        .getByText('Image resolution inspection is off')
        .waitFor({ timeout: 15_000 });
      await tool(page).focus();
      await page.keyboard.press('Enter');
      await page.locator('[data-image-resolution="settings"]').waitFor();

      // Space on the switch turns inspection on.
      const toggle = page.getByRole('switch', { name: 'Inspect images' });
      await toggle.focus();
      await page.keyboard.press('Space');
      await page.locator('tr[data-image-id]').first().waitFor({ timeout: 15_000 });

      // One tab stop per radio group, then the four thresholds. Reset is next. An arrow
      // key picks the next overlay mode, which gives Reset something to reset
      // (inspection is not part of a reset).
      assert.deepEqual(await tabOrder(page, 1), ['All images']);
      await page.keyboard.press('ArrowRight');
      assert.deepEqual(await tabOrder(page, 6), [
        'Worse side',
        'Warning below in percent',
        'Error below in percent',
        'Warning above in percent',
        'Error above in percent',
        'Reset to defaults',
      ]);

      // Reset and undo by keyboard keep focus inside the popover.
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => document.activeElement?.textContent === 'Undo reset',
      );
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        () => document.activeElement?.textContent === 'Reset to defaults',
      );

      // Escape closes and returns focus to the toolbar button.
      await page.keyboard.press('Escape');
      await page.waitForFunction(() =>
        document.activeElement
          ?.getAttribute('aria-label')
          ?.startsWith('Image resolution'),
      );
      assert.equal(await page.locator('[data-image-resolution="settings"]').count(), 0);
    });
  });

  test(`the panel works by keyboard alone (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      await open(page, 'inspected');
      await page.getByText('✕ Oversized error').waitFor({ timeout: 15_000 });

      // From the first filter: the filters, the hidden note's button, then the row.
      await page.getByRole('switch', { name: 'Errors (1)' }).focus();
      assert.deepEqual(await tabOrder(page, 8), [
        'Warnings (0)',
        'Unassessed (0)',
        'Not applicable (0)',
        'Passing (1)',
        'Not rendered (0)',
        'Show all',
        'Show details for r800.png',
        'Highlight r800.png',
      ]);

      // Enter and Space operate them.
      await page.keyboard.press('Space');
      const highlight = page.getByRole('switch', { name: /^Highlight r800\.png/ });
      await page.waitForFunction(
        () => document.querySelector('[role="switch"][aria-checked="true"]') !== null,
      );
      assert.equal(await highlight.getAttribute('aria-checked'), 'true');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Hide details for r800.png' }).waitFor();
      await page.getByRole('button', { name: 'Show all' }).focus();
      await page.keyboard.press('Enter');
      await page.locator('tr[data-image-id]').nth(1).waitFor();
    });
  });
}

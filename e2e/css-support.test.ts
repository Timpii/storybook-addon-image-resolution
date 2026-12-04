// Every CSS declaration and selector the addon writes must be valid in Chromium, Firefox
// and WebKit, by `CSS.supports`. The browsers are newer than Storybook's oldest targets,
// which test/css-support.test.ts checks with browser-compat-data.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, firefox, webkit } from 'playwright';
import { allDeclarations } from '../test/css-declarations.ts';
import { withBrowser } from './static-storybook.ts';

/** Declarations known to be rejected by an engine, and why that is fine. */
const KNOWN_GAPS: Record<string, string> = {};

const declarations = allDeclarations();
const pairs = [
  ...new Set(declarations.map(({ property, value }) => `${property}: ${value}`)),
];
// "&" stands for the component's own class.
const selectors = [
  ...new Set(declarations.map(({ selector }) => selector.replaceAll('&', '.x'))),
];
const media = [
  ...new Set(
    declarations.flatMap(({ atRule }) => (atRule?.startsWith('@media') ? [atRule] : [])),
  ),
];

for (const type of [chromium, firefox, webkit]) {
  test(`the browser accepts all of the addon's CSS (${type.name()})`, async () => {
    await withBrowser(type, async (browser) => {
      const page = await browser.newPage();
      const rejected = await page.evaluate(
        ({ pairs, selectors, media }) => [
          ...pairs.filter((pair) => {
            const colon = pair.indexOf(': ');
            return !CSS.supports(pair.slice(0, colon), pair.slice(colon + 2));
          }),
          ...selectors.filter((selector) => !CSS.supports(`selector(${selector})`)),
          ...media.filter(
            (rule) => matchMedia(rule.replace(/^@media\s*/, '')).media === 'not all',
          ),
        ],
        { media, pairs, selectors },
      );
      const keys = rejected.map((item) => `${type.name()} ${item}`);
      assert.deepEqual(
        keys.filter((key) => !(key in KNOWN_GAPS)),
        [],
      );
      assert.deepEqual(
        Object.keys(KNOWN_GAPS).filter(
          (key) => key.startsWith(`${type.name()} `) && !keys.includes(key),
        ),
        [],
        'known gaps that no longer apply',
      );
    });
  });
}

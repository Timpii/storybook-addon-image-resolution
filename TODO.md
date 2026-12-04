# TODO

What is still open before the first release (1.0.0), and what is worth knowing
that the code does not say. Finished items are in the git history; the design
and its decisions are in the plan (`PLAN.md`, kept outside the repository).

## Package and release

- [ ] Create the repository `Timpii/storybook-addon-image-resolution` on GitHub.
      `package.json` already has `repository`, `bugs`, `homepage` and
      `storybook.icon` (the raw URL of `icon.png` on `main`). Re-export
      `icon.png` from `icon-hq.svg` if that changes; `icon.svg` stays the 14×14
      toolbar glyph.
- [ ] GitHub settings, by hand, before the repository is public: rulesets,
      security and Actions settings, pull requests from collaborators only, the
      `npm` environment, and trusted publishing after the first release (see
      _GitHub and CI_ in the plan). The files are in since 2026-12-03:
      `.github/` (CI with gitleaks and zizmor, weekly Storybook versions,
      Scorecard, release, Dependabot, issue forms), `CONTRIBUTING.md`,
      `SECURITY.md`, and `tsconfig.sb11.json` and `tsconfig.test.sb11.json` for
      the type check on Storybook 11.
- [ ] README: a hero screenshot (panel, popover and overlays) (the CI, npm
      version and license badges are in). GitHub topics: `storybook`,
      `storybook-addon`, `images`, `responsive-images`, `srcset`,
      `image-optimization`, `web-performance`, `performance`, `lighthouse`,
      `device-pixel-ratio`.
- [ ] Publish (`npm run release`, two-factor), tag `v1.0.0`, then check the
      catalog with `npm view storybook-addon-image-resolution --json`.

## Not tested

- [ ] Safari itself (`docs/safari-checklist.md`). Playwright's WebKit is in the
      test runs, but it is not Safari.
- [ ] A screen reader.
- [ ] Other Storybook versions in CI: `storybook-versions.yml` (10.3 to 10.5
      with TypeScript 5, the latest 10 and 11, and `next`) is written but has
      not run on GitHub yet. Its steps passed locally for 10.3 and 11 on
      2026-12-03 (10.3 needs `--legacy-peer-deps`: older
      `@storybook/addon-vitest` wants an older Vitest).

## Decisions

- `CHANGELOG.md` is not in the 1.0.0 package (`files` is only `dist`).
- Stock Storybook UI wherever possible (the user, 2026-11-19, for all three
  addons): no backgrounds of the addon's own in the popover; `e2e/a11y.test.ts`
  checks that only the stock form fields and buttons paint one.
- The on/off switch is Storybook's `ToggleButton` in its default look, like the
  sibling addons' master switches (their per-item switches became stock
  checkboxes on 2026-12-03); the action buttons are `Button`. A pressed
  `ToggleButton` is 4.2 to 4.4:1 in the light theme (stock styling): accepted,
  and allowed by the axe test.
- "Inspect images" stays a `ToggleButton` too, not a track-and-knob switch (the
  user, 2026-11-23). It already has `role="switch"`; Storybook 10 has no visual
  switch component (`Form.Toggle` is the same `ToggleButton`).
- The peer range is `^10.3.0 || ^11.0.0`, the same in all three addons (11 added
  on 2026-12-03). The source is developed and type checked against the latest
  10.x and keeps importing `storybook/theming` (see "Storybook versions").
- No keyboard shortcuts, as in the sibling addons. `api.setAddonShortcut`
  overwrites the user's stored keys with the addon's default on every load.
- The catalog category keyword stays `test`.
- TypeScript stays at 7 (see "Storybook versions" below for what that rules
  out).
- A bare `npm publish` is not guarded: `.npmrc` switches lifecycle scripts off.
  Use `npm run release`.

## Worth knowing

### Storybook versions

- Tried on 2026-11-19 in copies of the repository: 10.3.0, 10.3.6, 10.4.6 and
  10.5.10 (and 10.6.7, the dev dependency). The unit tests, the type check and
  `npm run test:e2e` pass on all of them, in Chromium, Firefox and WebKit, so
  the peer range `^10.3.0` (the siblings') holds. The Vitest story run was not
  part of it: its addon is tied to one Storybook version (older ones need Vitest
  4).
- Storybook 10.3 to 10.5 render no story with TypeScript 7 installed; the copies
  used TypeScript 5.9.3 (as found in the sibling addons).
- Storybook 11.0.1 (2026-12-03), in a copy with `storybook` and the
  `@storybook/*` packages at 11.0.1: the unit tests, the type check and
  `npm run test:e2e` pass (unit 157, e2e 84), in Chromium, Firefox and WebKit.
  What 11 changed:
  - `storybook/theming` gives TypeScript and Node only `create` and `themes`
    (its `types` condition comes first); the manager and browser bundlers still
    get `styled` and the rest. `storybook/theming/emotion` has everything but
    does not exist in 10. So the source keeps `storybook/theming`, and on 11 the
    check type checks with `paths` pointing it at `dist/theming/emotion.d.ts`
    and runs the Node tests with `node --conditions=browser`.
  - `match` no longer gets `tabId`: `src/story-view.ts` reads it without either
    version's types.
  - Sidebar items have a generated element id; `data-item-id` holds the story id
    in both versions.
  - `BROWSER_TARGETS` dropped Opera (chrome147, edge150, firefox152, safari26.5,
    ios26.5); a known CSS gap for a browser that is not a target is not judged.
  - The CLI ignores `--no-open`; use `BROWSER=none storybook dev --ci`.

### Tests

- After a Playwright update, install its browsers by hand
  (`npx playwright install chromium firefox webkit`): `.npmrc` switches install
  scripts off, so they don't download by themselves.
- WebKit needs system libraries (`sudo npx playwright install-deps webkit`).
  After an Ubuntu release upgrade the cached build is for the old release:
  `npx playwright install --force webkit`.

### `npx storybook add`

- Checked on 2026-11-23 with Storybook 10.6.7, from a local registry (Verdaccio)
  with the built package, in a new React and Vite project, once with a plain
  `preview.ts` and once with CSF factories (`definePreview`). It installs
  `storybook-addon-image-resolution@^<latest>`, adds the name to `addons` in
  `main.ts`, and with CSF factories adds the preview entry to `definePreview`'s
  `addons`. Both projects built, type checked, and the addon worked in Chromium
  (toolbar button, overlay, panel, popover). The postinstall step runs only for
  Storybook's own addons.
- The first try failed to build: the package had both `settings.js` and
  `Settings.js`, and the consumer's bundler resolved one to the other (they are
  one file on macOS and Windows too). The component is now `SettingsForm.tsx`,
  and `npm run check:pack` fails on paths that differ only in case.

### A large gallery

- `browser-test/gallery.test.ts` measures 400 images among about 20 000
  elements. On 2026-11-19: first inspection 140–350 ms, repeated 24–57 ms, the
  uninspected walk 2–8 ms, and the overlay's position reads 2.0–2.9 ms a frame.
  At 1000 images the reads took 4–8 ms a frame: they grow with the number of
  images, because `visibleRect` walks each image's ancestors for clipping every
  frame. Caching the clipping ancestors would cut that, if galleries that large
  turn out to matter.
- A script that writes a style every frame (2026-11-23, the same 400 images, 60
  frames): on an element without images it used to cost a full inspection, a
  report message and a rebuilt overlay every frame (3.4–6.6 s for the 60
  frames); now it is ignored (1.0 s, the frame rate). On the gallery's own
  container each frame still inspects (2.5–6.0 s, was 3.7–7.9 s), but an
  unchanged report is no longer sent or drawn. Throttling inspections triggered
  only by style writes would cut the rest.

### Safari

- Nothing has been checked in real Safari. `docs/safari-checklist.md` lists what
  was seen only in Playwright's WebKit, and what was never testable headless,
  with how to check each by hand.

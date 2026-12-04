# Safari checklist: storybook-addon-image-resolution

Everything below was seen only in Playwright's WebKit build (or never tested at
all). Real Safari has not been tried. Paths are relative to
`storybook-image-resolution/`; `PLAN.md` is the plan next to that folder.

Set-up: `npm run storybook`, open <http://localhost:6006> in Safari, open the
**Image resolution** panel and turn **Inspect images** on. A Retina Mac gives
DPR 2; drag the window to an external non-Retina screen for DPR 1 (the panel's
first line shows the DPR). For keyboard items: Safari → Settings → Advanced →
"Press Tab to highlight each item on a webpage".

## Measurement

- [ ] **Resource pixels from `createImageBitmap`.** WebKit returned the selected
      file's real pixels for plain `src`, `srcset` x- and w-descriptors (even a
      lying `1600w`), `<picture>` and EXIF-rotated JPEGs
      (`docs/measurement-research.md:40-48`). Check: stories `Inspected`,
      `WideSrcset`, `NarrowSrcset`; **Show details** should name the resource
      size with "bitmap" provenance, matching the file. If Safari differs: those
      images would fall back to estimates (`naturalWidth` × density); the
      README's claim of exact measurement would need a Safari caveat.
- [ ] **No MIME type from resource timing.** WebKit has no
      `PerformanceResourceTiming.contentType`, so formats come from the
      fallbacks (`docs/measurement-research.md:193-196, 255, 304-317`; asserted
      in `browser-test/timing.test.ts:10`,
      `browser-test/measurement.test.ts:19`). Check: details show a format and
      where it came from, and the measurement's reliability is not lowered for
      it. If Safari has `contentType`: the WebKit branches in those tests stay
      right for Playwright, but the docs could say Safari gets real MIME types.
- [ ] **Misnamed images.** WebKit measured an extensionless SVG and an SVG named
      `.png` as "format unknown" raster images, and treated a PNG named `.svg`
      as scalable (`docs/measurement-research.md:314-316`). These fixtures need
      their served `Content-Type`, which only the Vitest fixture server sets, so
      check by hand only if the test runner can be pointed at Safari; otherwise
      note as unverified.
- [ ] **SVG without intrinsic size.** `createImageBitmap` threw
      `InvalidStateError` for a viewBox-only SVG, which the addon reads as
      scalable (`docs/measurement-research.md:215-218`). Check: an
      `<img src="…viewBox-only.svg">` in a story shows as **Not applicable**. If
      Safari returns a bitmap instead: such SVGs would be graded as 300×150
      raster images; the format rules need a Safari case.
- [ ] **CSS `zoom`.** This WebKit build had no `currentCSSZoom`; the addon
      derives zoom × scale from `rect.width / offsetWidth`
      (`docs/measurement-research.md:120-138`). Check: a story with `zoom: 2` on
      an image (and on its parent) reports the same percentage as in Chromium.
      If not: the zoom fallback needs a Safari branch.

## Responsive images and loading

- [ ] **A larger image is kept after the viewport shrinks.** WebKit kept the
      larger `srcset` candidate for `sizes="50vw"` when the window narrowed from
      1280 to 400 px, but chose afresh for new elements and `sizes` changes
      (`docs/measurement-research.md:435-449`, `PLAN.md` "Browsers keep larger
      srcset candidates"). Check: a story with `sizes="50vw"`; inspect wide,
      narrow the window, inspect again; the details should say the browser kept
      a larger image and suggest a reload. If Safari picks afresh: drop WebKit
      from the README's limitation.
- [ ] **`currentSrc` while downloading.** WebKit set `currentSrc` at once for a
      plain `<img src>` still downloading, and already before a lazy load
      started (`docs/measurement-research.md:463-467`;
      `browser-test/measurement.test.ts:396-418`). Check: stories `Stalled` and
      `Lazy`; the row names the file, and nothing shows "(not selected yet)". If
      Safari leaves it empty: the row shows the declared source with "(not
      selected yet)" instead, which is already handled.
- [ ] **Late `load` events from cached images.** WebKit fired a cached image's
      original `load` event late (`browser-test/watch.test.ts:101, 242`). Check:
      switch between stories a few times with inspection on; the panel settles
      to one result per image and does not flicker or count twice.
- [ ] **Stalled hint.** Check: story `Stalled`; after 5 s the row says how long
      the image has been loading.

## Storybook lifecycle

- [ ] **`play` before the first report.** On a story switch, WebKit ran the next
      story's `play` before the new watcher's first report (`PLAN.md` "Step 4",
      around line 716). Check: run a story whose `play` calls `inspectImages()`
      after switching from another story; it reports the new story's images
      only.

## Never testable headless

- [ ] **Page zoom (⌘+ / ⌘−).** Chromium and Firefox fold page zoom into
      `devicePixelRatio`; WebKit/Safari is said not to
      (`docs/measurement-research.md:164-171`, `PLAN.md:73`). Check: story
      `Inspected` at 100% and at 200% page zoom; does the panel's DPR change,
      and do the percentages? If the DPR stays at 2 while the page is zoomed,
      required pixels are too low and undersized images look better than they
      are: document it in the README's known limitations, or derive the zoom
      another way.
- [ ] **Pinch zoom (trackpad).** It rasterises at a higher scale without
      changing DPR or layout (`docs/measurement-research.md:158-162`). Check
      that pinching does not change any result; it should not, and the README
      says pinch zoom is not checked.
- [ ] **Safari's own resource timing.** Check in Web Inspector → Network that
      turning inspection on fetches nothing extra (each image once), and that
      the timing buffer does not fill up in a long session with many story
      switches.

## UI

- [ ] **Focus.** Safari does not focus a button on click by default. Check:
      toolbar button → popover → Escape returns focus to the toolbar button;
      **Reset to defaults** moves focus to **Undo reset** and back; the popover
      can be walked with Tab (with the setting above). If focus is lost after a
      mouse click: the focus logic only runs when focus has nowhere else to go,
      so check whether it should also run for clicks in Safari.
- [ ] **Overlays.** Outlines and labels sit exactly on the images, follow
      scrolling and clipping, and the labels are readable on light and dark
      images (`:host`, `contain: strict` and `rgb()` with a slash are used).
- [ ] **Looks.** Popover and panel in Storybook's light and dark themes: stock
      controls, the pressed switches, error text, the unit after each threshold
      field.

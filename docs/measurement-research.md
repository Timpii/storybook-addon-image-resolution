# Measurement research

Research for these open decisions in PLAN.md:

- How to get reliable resource pixel dimensions without additional requests.
- Which transform and zoom behaviour to support.

This document also reviews prior art.

## Test setup

Run on 2026-11-17 with Playwright 1.65.1:

| Engine   | Version      |
| -------- | ------------ |
| Chromium | 159.0.8154.6 |
| Firefox  | 159.0        |
| WebKit   | 27.2         |

- Each engine ran at DPR 1 and DPR 2, with a 1280×800 viewport.
- "WebKit" in this document means Playwright's WebKit build. It is not Safari,
  and nothing here has been checked in Safari yet; WebKit findings are
  candidates for a manual Safari check, not Safari facts.
- A local server delivered the fixture images. A second port served as a
  cross-origin host, without CORS headers.
- Test images: PNGs that are 400, 800 and 1600 px wide (aspect ratio 2:1). There
  was also an 800 px file declared as `1600w`, and two JPEGs with EXIF tags: one
  with 144 dpi density and one with orientation 6.

The research fixtures and scripts for sections 1–3 lived only in the session
scratchpad and are not kept. Section 4 turned the findings into permanent
fixtures in `browser-test/`.

## 1. Resource pixel dimensions

Each cell shows `width` as returned by each method for the resource the browser
selected. Cells marked † mean the browsers selected different resources. In
those rows, every method was correct for the resource that browser selected.

| Case                                            | `currentSrc` resource | `naturalWidth`     | `createImageBitmap(img)` | `VideoFrame(img)`                        |
| ----------------------------------------------- | --------------------- | ------------------ | ------------------------ | ---------------------------------------- |
| Plain `src`                                     | 800                   | 800                | **800**                  | 800                                      |
| `srcset` x-descriptors (2x chosen)              | 800                   | 400 (÷ density)    | **800**                  | WebKit `displayWidth` 400                |
| `srcset` w-descriptors, `sizes=200px`           | 800 / 400 †           | 200 (÷ density)    | **= resource**           | WebKit `displayWidth` density-corrected  |
| `w` descriptor that lies (`1600w`, file is 800) | 800                   | **100**            | **800**                  | WebKit `displayWidth` 100                |
| `<picture>` 2x at DPR 2                         | 1600                  | 800                | **1600**                 | WebKit `displayWidth` 800                |
| EXIF orientation 6 (file 800×400)               | 800×400               | 400×800 (oriented) | **400×800** (oriented)   | Chromium: coded 800×400, display 400×800 |
| Cross-origin, no CORS                           | 800                   | 800                | **800**                  | `SecurityError`                          |
| Lazy image, not yet loaded                      | n/a                   | 0                  | `InvalidStateError`      | `InvalidStateError`                      |

Findings:

- **`createImageBitmap(img)` returns the actual resource pixel dimensions in all
  three engines.**
  - It is not density-corrected.
  - It is EXIF-oriented, which matches how the image is painted with the default
    `image-orientation: from-image`.
  - It works for cross-origin images without CORS. The bitmap is tainted, but
    its size is readable.
  - It does not make a network request.
  - It rejects with `InvalidStateError` when the image is not decoded. That
    rejection is a clean "unavailable" signal.
  - Cost: it decodes a temporary copy of the image, for example about 5 MB for
    1600×800. Call `.close()` immediately, and cache the result per
    `currentSrc`.
- **`naturalWidth` is density-corrected in every engine.** It works for both x
  and w descriptors. With w descriptors it equals
  `real width × source size ÷ declared w`. A wrong `w` descriptor therefore
  produces a wrong `naturalWidth` (100 instead of 800). Multiplying
  `naturalWidth` by the candidate's parsed density only reproduces the declared
  `w`. It cannot detect a lie, so treat it as an **estimate**.
- **`VideoFrame` is not usable.**
  - The meaning of `displayWidth` differs: WebKit density-corrects it and the
    other engines don't.
  - The meaning of `codedWidth` differs for EXIF orientation: Chromium reports
    the raw file dimensions and the other engines report oriented dimensions.
  - It throws for cross-origin images.
- **`new Image()` with the same `currentSrc`** made no new requests in any
  engine during the test, because the image came from the memory cache. That is
  not guaranteed, for example with DevTools "Disable cache". It also adds
  nothing over `createImageBitmap`. Do not use it.
- **EXIF resolution (144 dpi, with `PixelXDimension`/`PixelYDimension` set) did
  not change `naturalWidth` in any engine.** The fixture may not satisfy every
  engine's conditions, so this is unverified rather than disproved.
  `createImageBitmap` is unaffected either way.
- **The resource the browser selects is not predictable from markup:**
  - At DPR 1 with the 800 px file already in its memory cache, Chromium chose
    800.png for `400.png 1x, 800.png 2x`. Firefox and WebKit chose 400.png.
  - For `sizes=200px` with 400w/800w/1600w candidates, Chromium chose 800.png
    and the others chose 400.png.

  Always inspect `currentSrc` and the decoded bitmap. Never infer the selection.

- **Readiness differs between engines.** At DPR 2, Chromium reported the lazy
  image with `complete === false` but with `naturalWidth` already 1600 and
  `currentSrc` set. Firefox and WebKit had loaded it fully. Readiness should be:
  `complete && naturalWidth > 0`, then `createImageBitmap` succeeds.
  Lazy-loading distances also differ between engines.

### Proposed provenance and reliability model

| Provenance                                              | Reliability | When                                                |
| ------------------------------------------------------- | ----------- | --------------------------------------------------- |
| `bitmap`: `createImageBitmap(img)` dimensions           | reliable    | Image decoded                                       |
| `srcset-descriptor`: `naturalWidth × parsed density`    | estimate    | Bitmap failed. Wrong `w` values cannot be detected. |
| `natural`: `naturalWidth` (no `srcset`, no `<picture>`) | estimate    | Bitmap failed. EXIF density is unverified.          |
| none                                                    | unavailable | Not loaded, broken, or zero-size                    |

Scalable sources need separate detection, covered in section 3. A bitmap of an
SVG returns its intrinsic size, so the bitmap alone does not reveal the format.

## 2. Painted size: transforms, zoom, DPR

These measurements used an `<img>` with `width: 200px` loading 800.png. The
results were identical at DPR 1 and DPR 2.

| Case                                | `getBoundingClientRect`  | `img.width`                          | `clientWidth` | `offsetWidth` | `currentCSSZoom`      |
| ----------------------------------- | ------------------------ | ------------------------------------ | ------------- | ------------- | --------------------- |
| padding 10 + border 5               | 230                      | 200                                  | 220           | 230           | 1                     |
| `transform: scale(2)`               | **400**                  | 200                                  | 200           | 200           | 1                     |
| `transform: rotate(45deg)`          | 297 × 297 (bounding box) | 200                                  | 200           | 200           | 1                     |
| `zoom: 2` on the image              | **400**                  | Chromium/WebKit 200, **Firefox 400** | 200           | 200           | 2 (WebKit: undefined) |
| `zoom: 2` on a parent, image 100 px | **200**                  | Chromium/WebKit 100, **Firefox 200** | 100           | 100           | 2 (WebKit: undefined) |

Findings:

- `getBoundingClientRect()` is the only value that includes transforms and CSS
  `zoom` consistently in all engines. It returns the border box, though, and
  becomes a bounding box under rotation or skew.
- `clientWidth`/`offsetWidth` exclude both transforms and zoom consistently.
- `img.width` is not portable. Under CSS `zoom`, Firefox reports the zoomed
  value and Chromium and WebKit do not. Avoid it.
- `currentCSSZoom` exists in Chromium and Firefox but not in this WebKit build.
  Where it is missing, derive zoom × scale from `rect.width / offsetWidth`.
- Suggested approach for painted content size:
  1. Take the content box from computed padding and border, together with
     `clientWidth`/`clientHeight`.
  2. Compute the effective scale per axis as `rect.width / offsetWidth` and
     `rect.height / offsetHeight`. This covers transforms and zoom from the
     element and all its ancestors.
  3. Multiply the content box by that scale.
  4. Then apply the `object-fit` geometry.
- Rotation and skew make `getBoundingClientRect` a bounding box. A
  non-axis-aligned transform can be detected by walking computed `transform`
  values up the ancestor chain, or approximately by inconsistent axis scales.
  Report those cases as estimate or unsupported. `getBoxQuads()` would solve it,
  but only Firefox supports it.
  - Update 2026-11-23: rotation (with any scale and CSS zoom) is now exact. The
    linear parts of every `rotate`, `scale` and `transform` from the image up
    are composed with `DOMMatrix`; each axis's scale is the length of its
    transformed axis, and zoom is the real bounding box over the one the matrix
    predicts (`painted.ts`). Skew and 3D stay estimates. Checked in Chromium,
    Firefox and WebKit (Playwright) at DPR 1 and 2.
  - `image-orientation: none` (2026-11-23): layout uses the file's stored axes,
    but `naturalWidth/Height` and `createImageBitmap` (also with
    `imageOrientation: 'none'`) report the EXIF-rotated ones in all three
    engines. The axes are taken from the layout box's proportions, marked as an
    estimate.
- Non-uniform stretching happens with flex/grid `align-items: stretch`, and it
  occurred in the fixtures by accident. Per-axis ratios handle it as long as
  width and height are kept separate.
- **Pinch zoom** was tested in Chromium only, using CDP
  `Emulation.setPageScaleFactor(2)`:
  - `devicePixelRatio` stayed at 1 or 2.
  - `visualViewport.scale` became 2.
  - `getBoundingClientRect` did not change.

  The browser rasterises at a higher scale, but nothing in DPR or layout shows
  it. Report `visualViewport.scale` as context and do not fold it into the
  required pixels. Whether an iframe sees the top-level pinch scale is untested,
  and that matters for the Storybook preview.

- **Browser (page) zoom was not tested.** Playwright has no way to drive it
  headless. Known behaviour, unverified here:
  - Chromium and Firefox fold page zoom into `devicePixelRatio`. That is correct
    for our purposes, because the required pixels really do change.
  - WebKit/Safari does not.

  This needs a manual check in Safari.

## 3. SVG and scalable-source detection

Run on 2026-11-17, using the same engines as above at DPR 1.

A small Node server controlled the `Content-Type` header independently of the
URL. It served the same SVG from:

- `/sized.svg`
- `/vector-noext`, with no extension
- `/vector.png`, a misleading name

It also served:

- A PNG named `/raster.svg`.
- An SVG declared as `image/png`.
- SVGs without intrinsic size: one with only a viewBox, one bare.
- Cross-origin SVGs with and without CORS.
- `data:` and `blob:` SVGs.
- An SVG chosen through `<picture><source type="image/svg+xml">`.

| Signal                                                       | Chromium            | Firefox             | WebKit                          | Cross-origin without CORS | `data:` / `blob:` |
| ------------------------------------------------------------ | ------------------- | ------------------- | ------------------------------- | ------------------------- | ----------------- |
| `PerformanceResourceTiming.contentType`                      | real MIME           | real MIME           | **not supported** (`undefined`) | `""`                      | no entry          |
| Same with CORS (`crossorigin` + `Timing-Allow-Origin`)       | real MIME           | real MIME           | not supported                   | n/a                       | n/a               |
| `fetch(url, {cache: 'only-if-cached', mode: 'same-origin'})` | MIME, no server hit | MIME, no server hit | **refetched from the server**   | not allowed               | n/a               |
| `fetch(blobUrl)`                                             | MIME (local)        | MIME (local)        | MIME (local)                    | n/a                       | blob only         |
| `data:` URL prefix                                           | yes                 | yes                 | yes                             | n/a                       | data only         |
| `<source type>` of the matching `<picture>` source           | declared type       | declared type       | declared type                   | yes                       | yes               |

The URL extension, `naturalWidth`, `createImageBitmap` and a canvas
"re-rasterise" test were also compared, with these results:

- **The browser decides the format from `Content-Type`, not from the URL.**
  - An SVG served as `image/png` is **broken** in every engine (`naturalWidth`
    0). It is reported as a broken image, not as a format question.
  - The extension is therefore only a hint. `/vector.png` is an SVG, and
    `/raster.svg` is a PNG. Lighthouse makes this mistake for SVGs served
    without a `.svg` extension when no network MIME type is available.
- **SVGs without intrinsic size** (viewBox only, or bare):
  - `naturalWidth` is 300×150 in every engine. That is the default object size,
    not the size of the file.
  - `createImageBitmap` **throws `InvalidStateError`** in Chromium and WebKit,
    even though the image is complete. Firefox returns 300×150.
  - A loaded image with `naturalWidth > 0` whose bitmap fails is therefore a
    strong scalable signal in two of the three engines. A raster image always
    has intrinsic size.
- **The re-rasterise test** draws the image at 4× with smoothing off and
  compares it with a nearest-neighbour upscale of a 1× draw:
  - SVGs with curved or anti-aliased edges differed by 0.7–10%. Rasters differed
    by 0%.
  - SVGs with only pixel-aligned rectangles gave 0%, a **false negative** (the
    `data:` and `blob:` fixtures).
  - It needs pixel readback, which a cross-origin image without CORS blocks
    (`SecurityError`).
  - Conclusion: use it only as a corroborating estimate, never as proof of a
    raster image.
- **Cross-origin images without CORS** are the hard case. No engine exposes
  their MIME type to the page. Only the extension or a `<source type>` hint
  remains.

### Proposed format classification

Apply the rules in order. The first rule that matches decides.

| #   | Signal                                                                                        | Result                                              | Reliability                 |
| --- | --------------------------------------------------------------------------------------------- | --------------------------------------------------- | --------------------------- |
| 1   | `data:` URL MIME                                                                              | scalable / raster                                   | reliable                    |
| 2   | `blob:` URL: `fetch(blobUrl)` type. The read is local, not a network request.                 | scalable / raster                                   | reliable                    |
| 3   | `PerformanceResourceTiming.contentType` is non-empty (Chromium, Firefox; same-origin or CORS) | scalable / raster                                   | reliable                    |
| 4   | Loaded, `naturalWidth > 0`, but `createImageBitmap` throws `InvalidStateError`                | scalable without intrinsic size                     | reliable (Chromium, WebKit) |
| 5   | Matching `<source type="…">`                                                                  | declared format                                     | estimate                    |
| 6   | URL path extension `.svg`/`.svgz`                                                             | probably scalable                                   | estimate                    |
| 7   | Re-rasterise test detects vector rendering (readable pixels only)                             | probably scalable                                   | estimate                    |
| 8   | None of the above                                                                             | **format unverified**; measure as raster and say so | unavailable                 |

Do not use `fetch` with `only-if-cached` in production. WebKit ignored it and
made a new request. That breaks the "no additional requests" rule in the one
engine that needs it most.

Expected gaps:

- WebKit with same-origin http(s) images falls back to rules 4–8, because it has
  no `contentType`.
- Every engine falls back to rules 5–8 for cross-origin images without CORS.

Storybook stories usually load same-origin static assets, so in Chromium and
Firefox the common case is reliable.

## 4. Step 2: proved in fixtures

Completed 2026-11-17.

The measurement approach from sections 1–3 is now a prototype in
`src/measurement/`. Pure logic and DOM measurement are kept separate:

- **Pure:**
  - `srcset.ts`: parsing, and the descriptor estimate.
  - `geometry.ts`: `object-fit` and `object-position`.
  - `ratio.ts`: ratios, strict-threshold classification, and the proposed
    per-axis summary.
  - `lighthouse.ts`: the Lighthouse-style undersizing result and its skip
    reasons.
- **DOM:**
  - `resource.ts`: bitmap size, falling back to the descriptor estimate or the
    natural size.
  - `format.ts`: the ordered classification from section 3, except the
    re-rasterise heuristic.
  - `painted.ts`: content box, per-axis scale, and the axis-alignment check.
  - `measure.ts`: combines the above into one result per image, with status
    values.

Tests:

- `npm test`: 43 `node --test` unit tests. They include every Lighthouse
  `image-size-responsive` boundary fixture.
- `npm run test:browser`: 36 browser cases. Each runs in Chromium, Firefox and
  WebKit at DPR 1 and DPR 2, giving 216 runs. Three full runs all passed. The
  cases cover:
  - plain `src`, x and w descriptors, a wrong `w`, `<picture>`, EXIF
    orientation, cross-origin images with and without CORS;
  - padding and border, `border-box`, ancestor and non-uniform transforms, CSS
    `zoom` on the image and on an ancestor, rotation (transform and the
    individual `rotate` property), stretching;
  - `object-fit` cover, contain and none, and `object-position`;
  - every format case from section 3;
  - broken, `display: none`, `visibility: hidden`, zero-size, no source, and an
    unloaded lazy image.
- The fixture server middleware in `vitest.config.ts` sets `Content-Type`
  independently of the URL. Cross-origin cases swap `127.0.0.1` and `localhost`
  on the same server.

Design change found while testing: **an unverified format no longer lowers
measurement reliability.** WebKit has no resource-timing MIME type, so every
WebKit image would otherwise have been an "estimate" even when its pixels and
geometry were measured exactly. Format confidence is reported separately on
`format`.

Engine gaps that the tests assert explicitly, so a browser change shows up as a
failure:

- WebKit treats an extensionless SVG and an SVG named `.png` as "format unknown"
  and measures them as raster images.
- WebKit treats a PNG named `.svg` as scalable, based on the extension.
- Every engine reports cross-origin images without CORS as "format unknown".

Not covered here:

- **Later steps (3–4):** dynamic insertion and removal, source changes after
  load, observation and batching, story lifecycle.
- **Not measured yet:** the decode cost of `createImageBitmap` on large images.
- **Not testable headless:** pinch zoom and page zoom. The Safari page-zoom
  check is still manual.

### Notes for step 3

Learned while building the prototype. These matter for the report engine and
observation, and are not handled yet:

- **Measurement is asynchronous.** `createImageBitmap` and the `blob:` type read
  both await, and `currentSrc` can change meanwhile (a resize that selects
  another `srcset` candidate, or a script setting `src`). `measureImage`
  rechecks `currentSrc` and returns `unavailable` when it changed. The engine
  should instead measure again, and use report revisions so a stale result never
  replaces a newer one. Progress: `ResourceReader` (`reader.ts`) reads again
  when the source changes mid-read, up to two retries. Report revisions are not
  built yet.
- **Every measurement decodes the image.** `createImageBitmap` is called and
  closed each time. Step 3 should cache resource size and format per
  `currentSrc`, so layout-only changes (resize, scroll, transform) reuse them
  and recompute only the painted size. Decode cost on large images is still
  unmeasured. Done: `measure.ts` is split into `readResource` (async, per
  `currentSrc`) and `measureLayout` (synchronous, rejects a reading for another
  source). `ResourceReader` caches at two levels: the decoded bitmap size per
  URL (shared between elements, LRU, 256 by default, failures not cached), and
  the whole reading per element while `currentSrc` is unchanged. Format and
  estimated sizes are not shared per URL, because they can depend on the
  element's `<source type>` and `srcset` descriptor.
- **The resource-timing buffer fills up.** Format detection looked up
  `performance.getEntriesByName(currentSrc)` only. Measured in step 3: the
  buffer holds 250 entries in Chromium, Firefox and WebKit, a fresh Vitest test
  page already has 31, and once full every new entry is dropped from the buffer.
  A `PerformanceObserver` still receives all of them, with `contentType` in
  Chromium and Firefox (WebKit has none, so it gains nothing). Done:
  `ResourceTypes` (`timing.ts`) observes with `buffered: true` while inspection
  runs, remembers types per URL (1000 by default, oldest dropped first) and
  falls back to the buffer. `ResourceReader` and `readResource` take its
  `lookup` as the `resourceType` option. In all three engines the observer
  callback ran before the image's `load` event, so the type is available in the
  `load` handler; `takeRecords()` in the lookup is a safeguard because the spec
  does not order these tasks. Tests: `browser-test/timing.test.ts`, in its own
  page because it fills the buffer. It still avoids
  `setResourceTimingBufferSize` and `clearResourceTimings`, which change state
  the story or other tools may rely on.
- **Images loaded before observation started** are recovered through
  `buffered: true` while the buffer still holds them. Images loaded after the
  buffer filled and before inspection started have no type anywhere; they fall
  back to the weaker rules in section 3. Starting `ResourceTypes` early (when
  the addon loads, not when inspection is enabled) would close this gap at the
  cost of an always-on observer; decide in step 4.
- ~~**`<source type>` matching is simplified.**~~ Fixed in step 3: `format.ts`
  now matches `<source>` candidates with `parseSrcset` and `findCandidate`, so
  URLs containing commas (including `data:` URLs) match. Covered by the
  "`<source type>` matches a source URL that contains a comma" browser test.
- **A `load` event does not prove the current source loaded.** In Firefox an
  image whose source is already cached is `complete` at once, but its `load`
  event still fires later, possibly after a script has set a new `src`. Chromium
  and WebKit did not show this. Observation must check `currentSrc` and
  `complete` rather than trust the event (found by the `ResourceReader` tests;
  `swapSource` in `browser-test/helpers.ts` handles it in tests).
- **Lazy images** report `loading` and are never forced to load. The engine
  needs to re-measure when they load, through the image `load` event.
- **Hidden images** use `checkVisibility({ visibilityProperty: true })`. It does
  not detect images clipped by an ancestor's `overflow` or scrolled out of view;
  that is the right behaviour for a resolution check, but the report should not
  call them "visible".

## 5. Prior art

### RespImageLint (ausi/respimagelint, commit c471309, 2024-11-27)

- **Resource dimensions:** it re-fetches every `srcset` candidate with `fetch()`
  and measures `naturalWidth` of a fresh blob image. It never reads `currentSrc`
  or `devicePixelRatio`. That is the opposite of our no-extra-request approach.
- **Displayed size:** `img.width`, measured in a hidden iframe across about 272
  viewport widths, with `object-fit` contain/cover correction on one axis. It
  does not handle transforms, zoom or height.
- **Tolerances:**
  - `sizes` versus rendered width: ±5% + 15 px, exclusive.
  - Fitting candidate: compared by area, flagged when the gap is greater than
    0.375 MP and the image is under 2048 px.
  - Descriptor and aspect-ratio checks: ±2% + 2 px.
- **Reusable ideas:**
  - Optional lint-style checks on the current resource: `w` descriptor versus
    bitmap width (a wrong `w` is detectable using `createImageBitmap`), and
    `sizes` versus rendered width.
  - The srcset-width recommendation generator.
  - Grouping results by viewport range.

### Existing MVP (`~/Projects/misc/imageResolution/index.js`, 89 lines)

A console snippet that polls with `setInterval` every 100 ms. It measures
`naturalWidth` against border-box `getBoundingClientRect` as an **area** ratio
without DPR, and flags undersizing at any amount. It changes the page under test
by adding classes and filters to images and appending labels to `body`. Labels
are matched to images by index. Unloaded images produce `Infinity`.

- **Worth keeping:**
  - The compact "display / native" label.
  - A separate visual state for undersized images.
  - `checkVisibility()`.
- **Avoid:** almost everything else. It fails nearly every measurement
  requirement in the plan.

## 6. Responsive selection that keeps a larger image

Checked on 2026-11-19 with Playwright 1.65.1 at DPR 1 and 2 (Vitest browser
mode), and in the built Storybook 10.6.7. Candidates `r400.png 400w`,
`r800.png 800w`, `r1600.png 1600w`, with unique URLs per scenario.

| Scenario                                                 | Chromium         | Firefox | WebKit          |
| -------------------------------------------------------- | ---------------- | ------- | --------------- |
| Fresh, `sizes="200px"`                                   | 400w             | 400w    | 400w            |
| New element after another loaded 1600w (`sizes="200px"`) | **1600w (kept)** | 400w    | 400w            |
| Same element, `sizes` and width reduced to 200px         | **1600w (kept)** | 400w    | 400w            |
| `sizes="50vw"`, viewport shrinks from 1280 to 400 px     | **kept larger**  | 400w    | **kept larger** |
| After a page reload or navigation                        | 400w             | 400w    | 400w            |

- Chromium reuses a larger candidate already loaded in the document and never
  switches down. In Storybook the preview iframe stays one document across story
  switches, so a story that showed the large image makes a later story with the
  same `srcset` select it too (`e2e/panel.test.ts`, srcset selection hints).
- WebKit keeps the larger image after a viewport shrink, but selects afresh for
  new elements and `sizes` changes.
- A reload clears it in every engine; Storybook's remount does not, because the
  document stays.
- Without `sizes`, a width-descriptor `srcset` is selected for 100vw in every
  engine.

The addon reports this as a `selection` hint on the measurement when a smaller
candidate would cover the painted width × DPR (`closerCandidate`,
`selectionHint`). Oversized findings name the candidate; the panel details say
whether `sizes` is missing or the browser kept a larger image, and suggest a
reload.

### `currentSrc` before the response arrives

Checked on 2026-11-19 (same setup). While an image is still downloading:

- **Plain `<img src>`:** Chromium leaves `currentSrc` empty until the response
  arrives; Firefox and WebKit set it at once.
- **Lazy image not loaded yet:** Chromium and Firefox leave it empty; WebKit
  sets it.

The addon therefore treats any incomplete image as loading, and names it by
`declaredSrc` (the markup's `src`, else the first `srcset` candidate) while
`currentSrc` is empty.

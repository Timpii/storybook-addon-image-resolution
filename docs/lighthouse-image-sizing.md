# Lighthouse image-sizing rules

Investigation for PLAN.md step 1 ("Investigate Lighthouse sizing ratios and
record candidate defaults").

## Sources examined

Investigated 2026-11-17.

| Package                    | Version                              | Files                                                                                                                                                                                            |
| -------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lighthouse`               | 13.6.0 (npm `latest`)                | `core/audits/image-size-responsive.js`, `core/audits/insights/image-delivery-insight.js`, `core/gather/gatherers/image-elements.js`, `core/config/constants.js`, `core/config/default-config.js` |
| `lighthouse` tests         | tag `v13.6.0`                        | `core/test/audits/image-size-responsive-test.js`                                                                                                                                                 |
| `@paulirish/trace_engine`  | 0.0.67 (pinned by lighthouse 13.6.0) | `models/trace/insights/ImageDelivery.js`, `models/trace/handlers/ImagePaintingHandler.js`                                                                                                        |
| `lighthouse` (for history) | 12.8.2                               | `core/audits/byte-efficiency/uses-responsive-images.js`, `uses-responsive-images-snapshot.js`                                                                                                    |

Lighthouse 13 has two relevant checks:

- Undersizing: `image-size-responsive`. Best Practices category, weight 1.
- Oversizing: `image-delivery-insight`. Performance "insights" group, weight 0.
  In v13 it replaces `uses-responsive-images`, `uses-optimized-images`,
  `modern-image-formats` and `efficient-animated-content`. The
  `uses-responsive-images-snapshot` audit no longer exists.

## Undersizing: `image-size-responsive`

This check uses **linear ratio thresholds**, so it maps directly onto our model.

### Rule

```text
qDPR = 2 if DPR >= 2; 1.5 if DPR >= 1.5; else 1     // quantizeDpr
factor = 1.0  if displayedWidth <= 64 AND displayedHeight <= 64   // "icon"
       = 0.75 otherwise
required = ceil(factor × qDPR × displayed)   // computed per dimension
pass  ⇔  natural.width >= required.width AND natural.height >= required.height
```

- Each dimension must pass, so a failure in either dimension fails the image.
  This is effectively an AND/min aggregation.
- Boundaries are inclusive: an image that exactly meets `required` passes.
- Lighthouse treats the audit as pass or fail. It has no warning level.
- The report's "Expected size" is `ceil(qDPR × displayed)` (100%). The pass
  limit is 75% for images larger than 64 × 64 CSS px.
- DPR is capped at 2. The source comment justifies this with a visual-acuity
  calculation: on a phone at 12 inches, roughly 68% of the extra pixels in a 3×
  image are imperceptible.

The test fixtures confirm the boundaries:

| DPR      | Displayed (CSS px) | Natural                  | Result                                  |
| -------- | ------------------ | ------------------------ | --------------------------------------- |
| 1        | 64×64              | 64×64 / 63×63            | pass / fail (icon, 100%)                |
| 1        | 65×65              | 49×49 / 48×48            | pass / fail (ceil(48.75) = 49)          |
| 2        | 64×64              | 128 / 127                | pass / fail                             |
| 2        | 65×65              | 98 / 97                  | pass / fail (ceil(97.5) = 98)           |
| 2.625, 3 | 64×64              | 128 passes               | DPR quantized to 2                      |
| 2.625, 3 | 65×65              | 98 passes, 97 fails      | DPR quantized to 2                      |
| 2.71     | 80×40              | expected shown as 160×80 | expected size uses qDPR, not actual DPR |

### Exclusions

The audit skips these images. They are not reported as passing or failing.

- Displayed width or height ≤ 1 px.
- No natural dimensions.
- SVG, detected by response MIME type first and then by guessing from the URL.
- CSS background images.
- `object-fit` other than `fill`.
- `image-rendering: pixelated | crisp-edges`.
- `srcset` containing a density descriptor, detected with the regex
  `/ \d+(\.\d+)?x/`.
- Images outside the viewport or with zero area.
- Images larger than the viewport in either dimension.
- Duplicate URLs: only the entry with the largest expected size is kept.

### Measurement details (gatherer)

- "Displayed" size is `img.width` / `img.height`: the rendered content-box size
  in CSS px.
- `naturalWidth/Height` are used directly only when the image has no `srcset`
  and is not inside `<picture>`. Otherwise Lighthouse **re-requests**
  `currentSrc` in a fresh `new Image()` to get the true resource pixel
  dimensions, with a 250 ms timeout. This confirms PLAN.md's warning that
  intrinsic dimensions can be density-corrected. Our plan rules out the extra
  request, so we need another source for resource dimensions or a lower
  reliability rating.

## Oversizing: `image-delivery-insight` (trace_engine `ImageDelivery`)

This check uses **no ratio threshold**. Oversizing is a byte-savings estimate.

### Rule

```text
// device px, corrected for host vs. emulated DPR
displayedPixels = largest paint of this URL
filePixels      = srcWidth × srcHeight
wastedPixelRatio = 1 − displayedPixels / filePixels          // area-based
byteSavings      = round(wastedPixelRatio × imageBytes)
flag RESPONSIVE_SIZE if wastedPixelRatio > 0
                      AND not a CSS image
                      AND (no srcset/<picture>  OR  byteSavings > 12288)
then keep only optimizations with byteSavings > 4096
```

- The rule uses the **actual DPR**. Unlike the undersizing audit, it does not
  quantize or cap DPR. PSI emulates DPR 1.75 (412×823, Moto G Power) for mobile
  and DPR 1 (1350×940) for desktop.
- The rule compares area, not width and height separately.
- The largest paint across every use of the URL is used. One large use excuses
  smaller uses of the same file.
- SVG, CSS images, and resources that were downloaded but never painted are
  skipped.
- `imageBytes = min(decodedBodyLength, encodedDataLength)`.
- `object-fit` is not handled explicitly. Lighthouse uses the `PaintImage` trace
  event as-is. See "`object-fit: cover` in the trace" below.
- Lighthouse 12's `uses-responsive-images` used the same area-and-bytes formula
  with the same 4 KiB / 12 KiB thresholds. That version was per element and used
  `displayed × DPR`. Zero-size images were assumed to be two viewports in size.
  Its snapshot-mode variant failed when `filePixels − displayedPixels > 1365`
  (pixel count, no bytes).

### `object-fit: cover` in the trace

Chromium source checked on 2026-11-17 (`main`):

- `third_party/blink/renderer/core/paint/image_painter.cc`,
  `ImagePainter::PaintImage` / `PaintIntoRect`
- `third_party/blink/renderer/core/inspector/inspector_trace_events.cc`,
  `inspector_paint_image_event::Data`

How Chromium fills in the event:

- `dest_rect` is `ReplacedContentRect()`, the **full scaled image**. For `cover`
  it extends beyond the content box.
- `src_rect` starts as the full intrinsic bitmap size. That is the real resource
  pixels, not density-corrected.
- If the content box does not contain `dest_rect`, Chromium clips. This is the
  default, because replaced elements clip to the content box. Clipping maps
  `src_rect` to the **visible crop**, and only the drawn destination is reduced
  to the content box.
- The trace event is then emitted with the clipped `src_rect` but the
  **unclipped** `dest_rect`.

So for a cropped image:

- `srcWidth × srcHeight` is the visible crop in source pixels.
- `width × height` is the full scaled image in device pixels.

ImageDelivery divides one by the other, which mixes two different areas.

Worked example: a 1000×500 image with `cover` in a 200×200 box at DPR 1. The
scale factor is 0.4. The scaled image is 400×200, and the visible crop is
500×500 source pixels.

|                              | Displayed area   | File area         | Wasted area | Linear ratio |
| ---------------------------- | ---------------- | ----------------- | ----------- | ------------ |
| ImageDelivery as implemented | 400×200 = 80,000 | 500×500 = 250,000 | 68%         | (mixed)      |
| Consistent, full image       | 400×200          | 1000×500          | 84%         | 250%         |
| Consistent, visible crop     | 200×200          | 500×500           | 84%         | 250%         |

Consequences:

- For cropped `cover` images, Lighthouse **underestimates** oversizing. The
  error grows with the amount of crop. In the example, Lighthouse estimates
  wasted area as 1 − 0.32 = 68%, while the true figure is 1 − 0.16 = 84%.
- The "file is larger than it needs to be (W×H)" message reports the crop
  dimensions, not the file dimensions.
- `contain`, `scale-down` and unclipped `fill` do not clip, so they are measured
  consistently.
- `none` with an image larger than the box clips. The displayed area then
  becomes the full unscaled image, which is larger than the crop's source area.
  Lighthouse therefore never flags it for size. That is the right outcome at DPR
  1, where `none` is exactly 100%, but only by accident.
- `overflow: visible` on the `<img>` disables clipping. The event is then
  consistent again.
- Both consistent methods give the same scale factor. Scale is uniform under
  `cover`, so the full-image ratio equals the visible-crop ratio. Our addon can
  therefore compute the ratio from the full scaled image and report the crop
  separately.
- `image-size-responsive` (undersizing) skips every `object-fit` value other
  than `fill`, so it gives no precedent for `cover`.

#### Empirical verification

Run on 2026-11-17 with Chrome 148.0.7778.97, Puppeteer and Lighthouse 13.6.0.

The test page served five copies of the same 1000×500 noise PNG (1.5 MB):

- `fill` in a 200×100 box
- `contain`, `cover` and `none` in 200×200 boxes
- `cover` with `overflow: visible` in a 200×200 box

**Raw `PaintImage` events** were identical at emulated DPR 1 and DPR 2. The DPR
2 values are unchanged because painting uses the host DPR, which was 1.

| Image                       | width × height | srcWidth × srcHeight |
| --------------------------- | -------------- | -------------------- |
| fill                        | 200 × 100      | 1000 × 500           |
| contain                     | 200 × 100      | 1000 × 500           |
| cover                       | **400 × 200**  | **500 × 500** (crop) |
| cover + `overflow: visible` | 400 × 200      | 1000 × 500           |
| none                        | 1000 × 500     | 200 × 200 (crop)     |

**Lighthouse's estimated size savings** below come from the `RESPONSIVE_SIZE`
sub-item, as a share of the file. The true wasted area is `1 − 1/r²`.

| Image                       | Desktop (DPR 1): Lighthouse | Desktop: true | Mobile (DPR 1.75): Lighthouse | Mobile: true |
| --------------------------- | --------------------------- | ------------- | ----------------------------- | ------------ |
| fill / contain              | 96.0%                       | 96.0%         | 87.8%                         | 87.8%        |
| cover                       | **68.0%**                   | 84.0%         | **2.0%**                      | 51.0%        |
| cover + `overflow: visible` | 84.0%                       | 84.0%         | 51.0%                         | 51.0%        |
| none                        | not flagged                 | 0%            | not flagged                   | (undersized) |

Every value matches the source-based prediction.

On PSI mobile, the cropped `cover` image is 142.9% of the needed size, yet
Lighthouse estimates only 2% waste. At DPR 1.8 or higher, Lighthouse would not
flag it for size at all.

Firefox and WebKit were not examined. These trace events exist only in Chromium,
and Lighthouse runs only on Chromium. Cross-engine behaviour matters for our own
DOM-based measurement and is covered by step 2 of PLAN.md.

The test script and page were temporary and kept only in the session scratchpad.

### Equivalent linear ratio

Linear ratio `r` gives an area waste of `1 − 1/r²`. The ratio at which an image
starts being flagged therefore depends on file size:

| File size | No srcset (> 4 KiB) | With srcset/picture (> 12 KiB) |
| --------- | ------------------- | ------------------------------ |
| 5 KiB     | > 223.6%            | never                          |
| 10 KiB    | > 129.1%            | never                          |
| 20 KiB    | > 111.8%            | > 158.1%                       |
| 50 KiB    | > 104.3%            | > 114.7%                       |
| 100 KiB   | > 102.1%            | > 106.6%                       |
| 200 KiB   | > 101.0%            | > 103.1%                       |
| 500 KiB   | > 100.4%            | > 101.2%                       |

This simplification ignores the format/compression savings that the real insight
subtracts first. In practice, Lighthouse flags almost any oversizing of a
photo-sized file. Small files are exempt because the possible savings are too
small to matter, not because of a ratio threshold.

| Linear ratio | Wasted area |
| ------------ | ----------- |
| 110%         | 17%         |
| 125%         | 36%         |
| 133.3%       | 44%         |
| 150%         | 56%         |
| 200%         | 75%         |

## Conclusions for the addon

1. **Lighthouse has no ratio threshold for oversizing.** As PLAN.md anticipates,
   we document this and choose an approximation. Because we exclude byte
   analysis, we cannot reproduce the file-size dependence.
2. **Undersizing has a usable ratio: 75%.** This applies to images larger than
   64×64 CSS px, with DPR quantized to 1 / 1.5 / 2. Icons must be at 100%.
   Lighthouse treats this limit as a failure, which corresponds to our "error".
3. The reciprocal of 75% is **133.3%**. This is a natural Lighthouse-anchored
   oversizing counterpart and wastes about 44% of the pixel area. Lighthouse
   would already flag that for any file larger than about 9 KiB without srcset.
4. Deliberate differences from Lighthouse to document:
   - We use the actual DPR, without quantizing or capping. At DPR 3, Lighthouse
     accepts a 2× image. We would report it at 66.7%.
   - We have no special 64 px icon tier.
   - We measure `object-fit` instead of skipping it.
   - We do not re-fetch resources.
   - We use linear ratios rather than area.
5. Aggregation precedent: undersizing fails if either dimension fails.
   Oversizing uses area.
6. For `object-fit: cover`, measure the full scaled image. Report the visible
   crop separately. Do not copy Lighthouse's mixed-area calculation.

## Decisions

Decided 2026-11-17.

**Boundaries follow Lighthouse.** A value exactly on a threshold passes.
Lighthouse passes when `natural >= required`, so exactly 75% passes. Findings
are therefore strict comparisons:

- Undersized when `ratio < threshold`.
- Oversized when `ratio > threshold`.

**Numerical defaults are deferred.** One option under consideration:

- Show the resolution percentage alone, without default warning or error
  thresholds.
- Report a Lighthouse-style result separately: undersizing below 75% with
  quantized DPR and the icon tier.

Candidate values recorded for later:

| Severity | Undersized                   | Oversized             |
| -------- | ---------------------------- | --------------------- |
| Warning  | < 90%                        | > 111.1%              |
| Error    | < 75% (Lighthouse fail line) | > 133.3% (reciprocal) |

Alternative: warning at 75% / 133.3% and error at 50% / 200%.

Still open:

- Default thresholds, if any.
- Shape of a separate Lighthouse-style result. It would need DPR quantization
  and the ≤ 64 px icon tier. There is no Lighthouse ratio to mirror for
  oversizing.

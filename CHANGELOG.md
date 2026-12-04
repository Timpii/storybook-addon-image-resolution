# Changelog

## 1.0.0

First release. The shape of the `imageResolution` global and of the inspection
report follows semantic versioning: an incompatible change comes with a new
major version.

- Works with Storybook 10 (10.3 or later) and Storybook 11.
- Compares each `<img>`'s selected resource resolution with its painted size at
  the current device pixel ratio, per axis, and grades it against undersized and
  oversized thresholds (warning 90% / 111.1%, error 75% / 133.3% by default).
- Handles `srcset`, `sizes`, `<picture>`, `object-fit`, transforms, scalable
  images, lazy, loading, stalled, hidden and broken images, and says what it
  could not inspect (shadow DOM, iframes, video posters, SVG images, image
  buttons).
- A results panel with filters, details and highlighting, outlines and labels
  over the story's images, and a toolbar popover to turn inspection on and set
  thresholds and overlays. Inspection is off by default; nothing runs while it
  is off.
- `inspectImages()` for play functions and browser tests, with a timeout and an
  abort signal.

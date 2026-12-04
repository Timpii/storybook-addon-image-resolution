// Example stories: one image for each kind of result, with its caption saying what to
// expect. Inspection is on, so the overlays and the panel show the results. Each story's
// `play` checks every image that has a `data-expect` against `inspectImages()`.
//
// The `1x`/`2x` sources make the results the same at DPR 1 and 2. Every image has its
// own query string, so no story finds another story's larger file already loaded
// (Chromium reuses it; see `NarrowSrcset` in Sample.stories.tsx).
import type { Meta, StoryObj } from '@storybook/react-vite';
import React, { type ReactNode } from 'react';
import { expect, waitFor } from 'storybook/test';
import { inspectImages } from '../src/measurement/automated.ts';
import type { ReportEntry } from '../src/measurement/report.ts';

/** `pass`, `warning:undersized`, `error:oversized`, or the code of an unassessed image. */
const outcome = (entry: ReportEntry): string => {
  if (entry.kind !== 'assessed') {
    return entry.code;
  }
  const { direction, severity } = entry.assessment;
  return severity === 'pass' ? severity : `${severity}:${direction}`;
};

/** The outcome under the default thresholds for an image at `percent` of its size. */
const outcomeAt = (percent: number): string => {
  if (percent < 75) {
    return 'error:undersized';
  }
  if (percent < 90) {
    return 'warning:undersized';
  }
  if (percent > 100 / 0.75) {
    return 'error:oversized';
  }
  if (percent > 100 / 0.9) {
    return 'warning:oversized';
  }
  return 'pass';
};

/** Compares each image's `data-expect` with its report entry (document order). */
const checkExpectations = async (canvasElement: HTMLElement): Promise<void> => {
  const report = await inspectImages({ root: canvasElement });
  const images = [...canvasElement.querySelectorAll('img')];
  await expect(report.entries).toHaveLength(images.length);
  const expected: string[] = [];
  const actual: string[] = [];
  for (const [index, image] of images.entries()) {
    const expectation = image.dataset['expect'];
    const entry = report.entries[index];
    if (expectation !== undefined && entry !== undefined) {
      expected.push(`${image.alt}: ${expectation}`);
      actual.push(`${image.alt}: ${outcome(entry)}`);
    }
  }
  await expect(actual).toEqual(expected);
};

const Grid = ({ children }: { readonly children: ReactNode }) => (
  <div
    style={{
      alignItems: 'start',
      display: 'flex',
      flexWrap: 'wrap',
      fontFamily: 'sans-serif',
      gap: 24,
    }}
  >
    {children}
  </div>
);

interface CardProps {
  readonly children: ReactNode;
  readonly expected: string;
  readonly title: string;
}

/** An image with a caption: what it is and what the addon should say about it. */
const Card = ({ children, expected, title }: CardProps) => (
  <figure style={{ margin: 0, maxWidth: '100%' }}>
    {children}
    <figcaption style={{ fontSize: 14, marginTop: 8 }}>
      <strong>{title}</strong>
      <br />
      Expected: {expected}
    </figcaption>
  </figure>
);

/** `r400.png` at 1x and `r800.png` at 2x: a 400 × 200 CSS pixel picture. */
const small = (tag: string): string => `r400.png?${tag} 1x, r800.png?${tag} 2x`;
/** `r800.png` at 1x and `r1600.png` at 2x: an 800 × 400 CSS pixel picture. */
const large = (tag: string): string => `r800.png?${tag} 1x, r1600.png?${tag} 2x`;

const block = { display: 'block' } as const;

const meta = {
  parameters: { imageResolution: { defaults: { enabled: true } } },
  title: 'Image resolution/Examples',
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

/** One image for each result, from sharp to oversized, plus the ones with no ratio. */
export const EveryResult: Story = {
  play: ({ canvasElement }) => checkExpectations(canvasElement),
  render: () => (
    <Grid>
      <Card expected="pass, 100%" title="Sized correctly">
        <img
          alt="Sized correctly"
          data-expect="pass"
          srcSet={small('every-ok')}
          style={{ ...block, width: 400 }}
        />
      </Card>
      <Card expected="warning, undersized 83%" title="A little blurry">
        <img
          alt="A little blurry"
          data-expect="warning:undersized"
          srcSet={small('every-warn-under')}
          style={{ ...block, width: 480 }}
        />
      </Card>
      <Card expected="error, undersized 50%" title="Blurry">
        <img
          alt="Blurry"
          data-expect="error:undersized"
          srcSet={small('every-error-under')}
          style={{ ...block, width: 800 }}
        />
      </Card>
      <Card expected="warning, oversized 114%" title="A little too large">
        <img
          alt="A little too large"
          data-expect="warning:oversized"
          srcSet={large('every-warn-over')}
          style={{ ...block, width: 700 }}
        />
      </Card>
      <Card expected="error, oversized 400%" title="Far too large">
        <img
          alt="Far too large"
          data-expect="error:oversized"
          srcSet={large('every-error-over')}
          style={{ ...block, width: 200 }}
        />
      </Card>
      <Card expected="not applicable (scalable)" title="SVG">
        <img
          alt="SVG"
          data-expect="not-applicable"
          src="vector.svg?every"
          style={{ ...block, width: 200 }}
        />
      </Card>
      <Card expected="unassessed, broken" title="Missing file">
        <img
          alt="Missing file"
          data-expect="broken"
          src="missing.png?every"
          style={{ ...block, height: 100, width: 200 }}
        />
      </Card>
    </Grid>
  ),
};

/** Responsive images: the addon follows the browser's own choice of source. */
export const Responsive: Story = {
  play: ({ canvasElement }) => checkExpectations(canvasElement),
  render: () => {
    const wide = window.matchMedia('(min-width: 600px)').matches;
    return (
      <Grid>
        <Card expected="pass" title="Width descriptors with a matching sizes">
          <img
            alt="Matching sizes"
            data-expect="pass"
            sizes="400px"
            srcSet="r400.png?sizes 400w, r800.png?sizes 800w, r1600.png?sizes 1600w"
            style={{ ...block, width: 400 }}
          />
        </Card>
        <Card
          expected="error, undersized: sizes says 200px, the image is painted at 800px"
          title="sizes smaller than the image"
        >
          <img
            alt="Wrong sizes"
            data-expect="error:undersized"
            sizes="200px"
            srcSet="r400.png?wrong-sizes 400w, r800.png?wrong-sizes 800w, r1600.png?wrong-sizes 1600w"
            style={{ ...block, width: 800 }}
          />
        </Card>
        <Card
          expected={`${wide ? 'pass' : 'error, oversized'}: the <source> applies from 600px wide; narrower, the 1600px fallback is used. Try the viewport tool.`}
          title="<picture> with a media query"
        >
          <picture>
            <source media="(min-width: 600px)" srcSet={small('picture')} />
            <img
              alt="Media query"
              data-expect={wide ? 'pass' : 'error:oversized'}
              src="r1600.png?picture-fallback"
              style={{ ...block, width: 400 }}
            />
          </picture>
        </Card>
        <Card
          expected="pass at DPR 1, blurry on a 2x screen (no srcset)"
          title="Natural size, no srcset"
        >
          <img
            alt="Natural size"
            data-expect={outcomeAt(100 / window.devicePixelRatio)}
            src="r400.png?natural"
            style={block}
          />
        </Card>
      </Grid>
    );
  },
};

/** The painted size is what counts: object-fit, stretching and transforms change it. */
export const PaintedSize: Story = {
  play: ({ canvasElement }) => checkExpectations(canvasElement),
  render: () => {
    const box = { ...block, height: 400, width: 400 };
    return (
      <Grid>
        <Card
          expected="pass: cropped, the height fills the box"
          title="object-fit: cover"
        >
          <img
            alt="Cover"
            data-expect="pass"
            srcSet={large('cover')}
            style={{ ...box, objectFit: 'cover' }}
          />
        </Card>
        <Card
          expected="error, oversized 200%: painted at 400 × 200 inside the box"
          title="object-fit: contain"
        >
          <img
            alt="Contain"
            data-expect="error:oversized"
            srcSet={large('contain')}
            style={{ ...box, objectFit: 'contain' }}
          />
        </Card>
        <Card
          expected="error, undersized: the width fits, the height is stretched to 200%"
          title="Stretched (object-fit: fill)"
        >
          <img
            alt="Stretched"
            data-expect="error:undersized"
            srcSet={small('fill')}
            style={box}
          />
        </Card>
        <Card expected="error, undersized 50%" title="transform: scale(2)">
          <div style={{ height: 400, width: 800 }}>
            <img
              alt="Scaled up"
              data-expect="error:undersized"
              srcSet={small('scale-up')}
              style={{
                ...block,
                transform: 'scale(2)',
                transformOrigin: '0 0',
                width: 400,
              }}
            />
          </div>
        </Card>
        <Card expected="error, oversized 200%" title="transform: scale(0.5)">
          <img
            alt="Scaled down"
            data-expect="error:oversized"
            srcSet={small('scale-down')}
            style={{
              ...block,
              transform: 'scale(0.5)',
              transformOrigin: '0 0',
              width: 400,
            }}
          />
        </Card>
        <Card
          expected="pass: an 800 × 400 file turned upright by its EXIF orientation"
          title="EXIF orientation"
        >
          <img
            alt="Rotated by EXIF"
            data-expect="pass"
            src="orient6.jpg?exif"
            style={{ ...block, width: 400 / window.devicePixelRatio }}
          />
        </Card>
      </Grid>
    );
  },
};

/**
 * Lazy images load only near the visible area, and the addon never forces them to.
 * Scroll down: the images further down are measured as they load.
 */
export const LazyGallery: Story = {
  play: ({ canvasElement }) => checkExpectations(canvasElement),
  render: () => (
    <div style={{ fontFamily: 'sans-serif' }}>
      <Card expected="pass: lazy, but in view, so it loads at once" title="Lazy, in view">
        <img
          alt="Lazy in view"
          data-expect="pass"
          loading="lazy"
          srcSet={small('lazy-top')}
          style={{ ...block, height: 200, width: 400 }}
        />
      </Card>
      <p style={{ height: 5000 }}>
        Scroll down: the images below are lazy and not loaded yet. The panel calls them
        “not loaded yet” until they come near the visible area.
      </p>
      {Array.from({ length: 6 }, (_, index) => (
        <Card
          expected="unassessed (not loaded yet) until scrolled to, then pass"
          // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
          key={index}
          title={`Lazy image ${index + 1}`}
        >
          <img
            alt={`Lazy ${index + 1}`}
            data-expect="deferred"
            loading="lazy"
            srcSet={small(`lazy-${index}`)}
            style={{ ...block, height: 200, marginBottom: 600, width: 400 }}
          />
        </Card>
      ))}
    </div>
  ),
};

/** The same lazy image, scrolled into view by `play`: it loads and is measured. */
export const LazyScrolledIntoView: Story = {
  play: async ({ canvasElement }) => {
    const image = canvasElement.querySelector('img');
    if (image === null) {
      throw new Error('no image');
    }
    image.scrollIntoView();
    await waitFor(() => expect(image.complete && image.naturalWidth > 0).toBe(true), {
      timeout: 10_000,
    });
    await checkExpectations(canvasElement);
  },
  render: () => (
    <div style={{ fontFamily: 'sans-serif' }}>
      <p style={{ height: 5000 }}>The image below is scrolled into view by the story.</p>
      <Card expected="pass, once scrolled to" title="Lazy, scrolled into view">
        <img
          alt="Lazy scrolled"
          data-expect="pass"
          loading="lazy"
          srcSet={small('lazy-scrolled')}
          style={{ ...block, height: 200, width: 400 }}
        />
      </Card>
    </div>
  ),
};

/**
 * Animated images: a transform changes the painted size without resizing the layout
 * box, so the result is measured again when each animation ends. Hover the second
 * card to zoom it; the panel follows once the zoom has finished.
 */
export const Animated: Story = {
  play: async ({ canvasElement }) => {
    const zooming = canvasElement.querySelector<HTMLImageElement>('img[alt="Zooms in"]');
    await Promise.all(zooming?.getAnimations().map((a) => a.finished) ?? []);
    await checkExpectations(canvasElement);
  },
  render: () => (
    <Grid>
      <style>
        {`@keyframes image-resolution-zoom { to { transform: scale(2) } }
        .image-resolution-zoom { animation: image-resolution-zoom 1s 1s forwards }
        .image-resolution-hover { transition: transform 300ms }
        .image-resolution-hover:hover { transform: scale(2) }`}
      </style>
      <Card
        expected="pass, then error, undersized 50% once it has zoomed to 2×"
        title="Zooms in after a second"
      >
        <div style={{ height: 400, width: 800 }}>
          <img
            alt="Zooms in"
            className="image-resolution-zoom"
            data-expect="error:undersized"
            srcSet={small('animated')}
            style={{ ...block, transformOrigin: '0 0', width: 400 }}
          />
        </div>
      </Card>
      <Card expected="pass; error, undersized 50% while hovered" title="Zoom on hover">
        <div style={{ height: 400, width: 800 }}>
          <img
            alt="Zooms on hover"
            className="image-resolution-hover"
            data-expect="pass"
            srcSet={small('hover')}
            style={{ ...block, transformOrigin: '0 0', width: 400 }}
          />
        </div>
      </Card>
    </Grid>
  ),
};

/** Images that are in the story but have nothing to measure. */
export const NothingToMeasure: Story = {
  play: ({ canvasElement }) => checkExpectations(canvasElement),
  render: () => (
    <Grid>
      <Card expected="unassessed, hidden (display: none)" title="Hidden">
        <img
          alt="Hidden"
          data-expect="hidden"
          src="r400.png?hidden"
          style={{ display: 'none' }}
        />
      </Card>
      <Card expected="unassessed, zero size" title="Zero width">
        <img
          alt="Zero width"
          data-expect="zero-size"
          src="r400.png?zero"
          style={{ ...block, width: 0 }}
        />
      </Card>
      <Card expected="unassessed, no source" title="No src">
        <img alt="No source" data-expect="no-source" style={{ ...block, height: 50 }} />
      </Card>
    </Grid>
  ),
};

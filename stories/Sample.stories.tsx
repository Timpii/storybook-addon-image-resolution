// Sample stories for the local Storybook and e2e/preview.test.ts.
import type { Meta, StoryObj } from '@storybook/react-vite';
import React from 'react';

const Gallery = ({ width }: { readonly width: number }) => (
  <div>
    <img alt="" src="r800.png" style={{ display: 'block', width }} />
    <img alt="" src="r400.png" style={{ display: 'block', width }} />
  </div>
);

const meta = {
  args: { width: 400 },
  component: Gallery,
  // A docs page, for checking that inspection stays off in docs mode.
  tags: ['autodocs'],
  title: 'Image resolution/Sample',
} satisfies Meta<typeof Gallery>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Inspection off, as for any story by default. */
export const Plain: Story = {};

/** Inspection on through parameters. */
export const Inspected: Story = {
  parameters: { imageResolution: { defaults: { enabled: true } } },
};

/** Inspection on by default, but this story opts out. */
export const Disabled: Story = {
  parameters: { imageResolution: { defaults: { enabled: true }, disable: true } },
};

/** A lazy image far below the fold: reported as not loaded until scrolled to. */
export const Lazy: Story = {
  parameters: { imageResolution: { defaults: { enabled: true } } },
  render: ({ width }) => (
    <div>
      <img alt="" src="r400.png" style={{ display: 'block', width }} />
      <img
        alt=""
        loading="lazy"
        src="r800.png?lazy-story"
        style={{ display: 'block', marginTop: 5000, width }}
      />
    </div>
  ),
};

const responsive = 'r400.png?srcset 400w, r800.png?srcset 800w, r1600.png?srcset 1600w';
const inspected = { imageResolution: { defaults: { enabled: true } } };

/** Loads the 1600w candidate, so a later story can find it already loaded. */
export const WideSrcset: Story = {
  parameters: inspected,
  render: () => <img alt="" sizes="1600px" srcSet={responsive} style={{ width: 1600 }} />,
};

/**
 * Needs only the 400w candidate. Chromium reuses the 1600w one when WideSrcset was
 * shown first in the same page; the panel then explains the larger selection.
 */
export const NarrowSrcset: Story = {
  parameters: inspected,
  render: () => <img alt="" sizes="400px" srcSet={responsive} style={{ width: 400 }} />,
};

/** No sizes attribute: browsers assume 100vw and select a larger candidate. */
export const MissingSizes: Story = {
  parameters: inspected,
  render: () => (
    <img
      alt=""
      srcSet="r400.png?nosizes 400w, r800.png?nosizes 800w, r1600.png?nosizes 1600w"
      style={{ width: 400 }}
    />
  ),
};

/** Image content v1 does not inspect: the panel lists what it skipped. */
export const NotInspected: Story = {
  parameters: inspected,
  render: () => (
    <div>
      <img alt="" src="r400.png" style={{ display: 'block', width: 400 }} />
      <div
        ref={(host) => {
          if (host && !host.shadowRoot) {
            host.attachShadow({ mode: 'open' }).innerHTML =
              '<img alt="" src="r800.png" style="width:200px"><img alt="" src="r400.png" style="width:200px">';
          }
        }}
      />
      <iframe src="about:blank" title="Embedded" />
      <video poster="r400.png">
        <track kind="captions" />
      </video>
      <svg height="20" width="20">
        <title>SVG image</title>
        <image height="20" href="r400.png" width="20" />
      </svg>
    </div>
  ),
};

/** An image whose response is held back for 20 s (the test server's `?delay=`). */
export const Stalled: Story = {
  parameters: inspected,
  render: () => (
    <img alt="" src="r800.png?delay=20000" style={{ display: 'block', width: 400 }} />
  ),
};

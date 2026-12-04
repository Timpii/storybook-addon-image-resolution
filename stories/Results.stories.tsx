import type { Meta, StoryObj } from '@storybook/react-vite';
import React, { useState } from 'react';
import { expect, userEvent, within } from 'storybook/test';
import { convert, ThemeProvider, themes } from 'storybook/theming';
import type { Report } from '../src/measurement/report.ts';
import { buildReport } from '../src/measurement/report.ts';
import { defaultFilter, type RowStatus, toRows } from '../src/panel-model.ts';
import { Results } from '../src/Results.tsx';
import { context, measuredImage, unmeasured } from '../test/builders.ts';

// At DPR 2: 400 px wide painted at 400 is 50% (error), 800 at 400 is 100% (pass), and a
// still loading image is unassessed.
const sample = buildReport(
  [
    {
      id: 'img-1',
      measurement: measuredImage(
        { height: 400, width: 800 },
        { height: 200, width: 400 },
      ),
    },
    {
      id: 'img-2',
      measurement: measuredImage(
        { height: 200, width: 400 },
        { height: 100, width: 400 },
      ),
    },
    { id: 'img-3', measurement: unmeasured('loading', 'Image is still loading.') },
  ],
  context,
  1,
);

// The manager keeps the filter and the highlight in addon state; here the wrapper does.
function Harness({ report = sample }: Readonly<{ report?: Report }>) {
  const [shown, setShown] = useState<readonly RowStatus[]>(defaultFilter);
  const [selectedId, setSelectedId] = useState<string>();
  return (
    <Results
      onHighlight={(id) => setSelectedId(id ?? undefined)}
      onShown={setShown}
      report={report}
      rows={toRows(report)}
      selectedId={selectedId}
      shown={shown}
    />
  );
}

const meta = {
  component: Harness,
  decorators: [
    (Story) => (
      <ThemeProvider theme={convert(themes.light)}>
        <Story />
      </ThemeProvider>
    ),
  ],
  parameters: { imageResolution: { disable: true } },
  title: 'Image resolution/Results',
} satisfies Meta<typeof Harness>;

export default meta;
type Story = StoryObj<typeof meta>;

export const FiltersAndShowAll: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Passing images are hidden by default, and the note says so.
    await expect(canvas.getAllByRole('row')).toHaveLength(3);
    await expect(canvas.getByText(/^1 passing image hidden by the filter/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'Show all' }));
    await expect(canvas.getAllByRole('row')).toHaveLength(4);
    await expect(canvas.getByRole('switch', { name: 'Passing (1)' })).toBeChecked();
    await userEvent.click(canvas.getByRole('switch', { name: 'Errors (1)' }));
    await expect(canvas.getByRole('switch', { name: 'Errors (1)' })).not.toBeChecked();
  },
};

export const DetailsAndHighlight: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [details] = canvas.getAllByRole('button', { name: /^Show details for / });
    await userEvent.click(details as HTMLElement);
    await expect(details).toHaveAttribute('aria-expanded', 'true');
    await expect(canvas.getByText('Source')).toBeVisible();
    const [highlight] = canvas.getAllByRole('switch', { name: /^Highlight / });
    await userEvent.click(highlight as HTMLElement);
    await expect(highlight).toBeChecked();
    // Pressing again clears the highlight.
    await userEvent.click(highlight as HTMLElement);
    await expect(highlight).not.toBeChecked();
  },
};

export const NoImages: Story = {
  args: { report: buildReport([], context, 1) },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText('No <img> elements in this story'),
    ).toBeVisible();
  },
};

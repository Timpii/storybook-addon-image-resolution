// Stories for e2e/lifecycle.test.ts. The probe (.storybook/lifecycle-probe.ts)
// records lifecycle events; `play` records what the watcher had reported by then.
import type { Meta, StoryObj } from '@storybook/react-vite';
import React from 'react';
import { probe } from '../.storybook/lifecycle-probe.ts';
import { inspectImages } from '../src/measurement/automated.ts';

const Images = ({ count }: { readonly count: number }) => (
  <div>
    {Array.from({ length: count }, (_, index) => (
      <img
        alt=""
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
        key={index}
        src={`r800.png?probe=${index}`}
        style={{ display: 'block', width: 400 }}
      />
    ))}
  </div>
);

const meta = {
  args: { count: 2 },
  component: Images,
  parameters: { lifecycleProbe: true },
  play: async () => {
    const log = probe();
    const latest = (): string => {
      const report = log.latest;
      const measured = report?.entries.filter((e) => e.kind === 'assessed').length ?? 0;
      return report ? `images=${report.entries.length} measured=${measured}` : 'none';
    };
    log.events.push(`play-start watcher=${latest()}`);
    const report = await inspectImages();
    log.events.push(`play-inspect images=${report.entries.length}`);
    // Give the watcher a few frames to catch up with the loads.
    for (
      let frame = 0;
      frame < 30 && !latest().endsWith(`measured=${report.entries.length}`);
      frame += 1
    ) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    log.events.push(`play-end watcher=${latest()}`);
  },
  title: 'Probe/Lifecycle',
} satisfies Meta<typeof Images>;

export default meta;
type Story = StoryObj<typeof meta>;

export const First: Story = {};
export const Second: Story = { args: { count: 1 } };

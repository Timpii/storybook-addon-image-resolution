// Records Storybook's lifecycle around an ImageWatcher, for e2e/lifecycle.test.ts.
// It answers the questions the preview controller depends on (PLAN.md, "Lifecycle
// integration"): does `beforeEach` run again on a globals or args change, does a
// decorator effect run before or after `play`, and does a watcher started in
// `beforeEach` already report the story's images during `play`?
// Active only in stories with `parameters.lifecycleProbe`.

import { useEffect } from 'storybook/preview-api';
import { defaultThresholds } from '../src/measurement/ratio.ts';
import type { Report } from '../src/measurement/report.ts';
import { ImageWatcher } from '../src/measurement/watch.ts';

export interface ProbeLog {
  events: string[];
  latest?: Report;
}

declare global {
  interface Window {
    probe?: ProbeLog;
  }
}

export const probe = (): ProbeLog => {
  window.probe ??= { events: [] };
  return window.probe;
};

const record = (event: string): void => {
  probe().events.push(event);
};

interface Context {
  globals: Record<string, unknown>;
  id: string;
  parameters: Record<string, unknown>;
}

const enabled = (context: Context): boolean =>
  context.parameters['lifecycleProbe'] === true;

export const beforeEach = (context: Context) => {
  if (!enabled(context)) {
    return;
  }
  record(`beforeEach ${context.id} probe=${String(context.globals['probe'])}`);
  const watcher = new ImageWatcher({
    onReport: (report) => {
      const measured = report.entries.filter((e) => e.kind === 'assessed').length;
      record(`report images=${report.entries.length} measured=${measured}`);
      probe().latest = report;
    },
    thresholds: defaultThresholds,
  });
  watcher.start();
  return () => {
    record(`cleanup ${context.id}`);
    watcher.stop();
  };
};

export const decorators = [
  (storyFn: () => unknown, context: Context) => {
    const on = enabled(context);
    const key = `${context.id} probe=${String(context.globals['probe'])}`;
    useEffect(() => {
      if (!on) {
        return;
      }
      record(`effect ${key}`);
      return () => record(`effect-cleanup ${key}`);
    }, [on, key]);
    if (on) {
      record(`render ${key}`);
    }
    return storyFn();
  },
];

/** Storybook ignores globals it does not know. */
export const initialGlobals = { probe: 0 };

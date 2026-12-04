// Storybook preview annotations: connects the PreviewController to the story
// lifecycle and the channel.
//
// Only `beforeEach` is used. It runs before render and `play`, and Storybook runs it
// again on every globals and args change (e2e/lifecycle.test.ts), so it also sees
// later settings changes. A decorator effect would only run after `play`. Each run's
// cleanup is kept until teardown, so a cleanup is returned once per story mount, and
// settings already applied are not applied again.
//
// While inspection is off nothing observes the story: the controller exists, but no
// watcher, observer or listener on the story DOM runs.

import { addons } from 'storybook/preview-api';
import {
  GLOBAL_KEY,
  PARAM_KEY,
  REPORT_EVENT,
  REQUEST_REPORT_EVENT,
  SELECT_EVENT,
} from './constants.ts';
import { PreviewController, type StoryState } from './controller.ts';
import { isSelectMessage, type ReportMessage } from './messages.ts';
import { resolve, sanitize } from './settings.ts';
import { isRecord } from './util.ts';

const warned = new Set<string>();
function warnOnce(message: string): void {
  if (!warned.has(message)) {
    warned.add(message);
    console.warn(`[storybook-addon-image-resolution] ${message}`);
  }
}

function emit(message: ReportMessage): void {
  try {
    // Stamped at every send, a resend included: the clock of `loadingSince`.
    addons
      .getChannel()
      .emit(
        REPORT_EVENT,
        message.state === 'on' ? { ...message, clock: performance.now() } : message,
      );
  } catch {
    // No channel (e.g. composed stories in a test).
  }
}

let controller: PreviewController | undefined;
const onRequest = (): void => controller?.resend();
const onSelect = (payload: unknown): void => {
  if (isSelectMessage(payload)) {
    controller?.select(payload.storyId, payload.id);
  }
};

function getController(): PreviewController {
  if (!controller) {
    controller = new PreviewController({ emit });
    try {
      // The manager may mount after the preview reported: let it ask again.
      const channel = addons.getChannel();
      channel.on(REQUEST_REPORT_EVENT, onRequest);
      channel.on(SELECT_EVENT, onSelect);
    } catch {
      // No channel.
    }
  }
  return controller;
}

interface StoryContext {
  globals: Record<string, unknown>;
  id: string;
  parameters: Record<string, unknown>;
  viewMode: string;
}

function readState(context: StoryContext): StoryState {
  const params = context.parameters[PARAM_KEY];
  const record = isRecord(params) ? params : {};
  const where = `parameters.${PARAM_KEY}`;
  const settings = resolve(
    [
      {
        input: sanitize(record['defaults'], {
          warn: warnOnce,
          where: `${where}.defaults`,
        }),
        where: `${where}.defaults`,
      },
      {
        input: sanitize(context.globals[GLOBAL_KEY], {
          warn: warnOnce,
          where: `globals.${GLOBAL_KEY}`,
        }),
        where: `globals.${GLOBAL_KEY}`,
      },
    ],
    warnOnce,
  );
  const base = {
    labels: settings.labels,
    overlays: settings.overlays,
    storyId: context.id,
    thresholds: settings.thresholds,
  };
  if (context.viewMode !== 'story') {
    return { ...base, active: false, offReason: 'docs' };
  }
  if (record['disable'] === true) {
    return { ...base, active: false, offReason: 'disabled' };
  }
  return settings.enabled
    ? { ...base, active: true }
    : { ...base, active: false, offReason: 'not-enabled' };
}

/** The story and settings inputs last applied, so a re-render with the same skips. */
let applied: string | undefined;
/** Stories whose cleanup Storybook holds until their teardown. */
const mounted = new Set<string>();

const appliedKey = (context: StoryContext): string =>
  JSON.stringify([
    context.id,
    context.viewMode,
    context.parameters[PARAM_KEY] ?? null,
    context.globals[GLOBAL_KEY] ?? null,
  ]);

export const beforeEach = (context: StoryContext) => {
  if (typeof document === 'undefined') {
    return;
  }
  const current = getController();
  const key = appliedKey(context);
  if (key !== applied) {
    applied = key;
    current.sync(readState(context));
  }
  if (mounted.has(context.id)) {
    return;
  }
  mounted.add(context.id);
  return () => {
    mounted.delete(context.id);
    applied = undefined;
    current.teardown(context.id);
  };
};

/** Storybook ignores globals it does not know. */
export const initialGlobals = { [GLOBAL_KEY]: {} };

// Stop observing when the module is replaced during development.
(import.meta as { hot?: { dispose(callback: () => void): void } }).hot?.dispose(() => {
  controller?.dispose();
  controller = undefined;
  try {
    const channel = addons.getChannel();
    channel.off(REQUEST_REPORT_EVENT, onRequest);
    channel.off(SELECT_EVENT, onSelect);
  } catch {
    // No channel.
  }
});

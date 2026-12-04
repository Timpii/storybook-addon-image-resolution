// Manual check: hot module replacement leaves the addon's live state in the preview as
// it was (channel listeners, timers, observers, and one overlay), and updates in
// place rather than reloading the page. The same script in all three addons; only the
// configuration below differs.
//   npm run check:hmr
// It starts the Storybook dev server, opens a story with the addon active in Chromium,
// Firefox and WebKit, and appends a comment to source files (then restores them) to
// trigger HMR. Not part of `npm run check`, because it edits files in src/.
import { type ChildProcess, spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Frame, Page } from 'playwright';
import { chromium, firefox, webkit } from 'playwright';
import { REQUEST_REPORT_EVENT, SELECT_EVENT } from '../src/constants.ts';
import { OVERLAY_TAG } from '../src/overlay.ts';

// --- Configuration ---

const STORY = 'image-resolution-sample--inspected';
// Not src/measurement/: the lifecycle probe and its stories import from there, so an
// edit hot-updates them and the preview at once, and Storybook 10.6.7 gives up the
// render ("cannot render when not prepared"). Only this repository has that; the
// watcher is torn down and rebuilt by these files' reloads all the same.
const FILES = ['src/preview.ts', 'src/controller.ts', 'src/overlay.ts'];
const EVENTS = [REQUEST_REPORT_EVENT, SELECT_EVENT];
const ELEMENT = OVERLAY_TAG;

/** Waits for the overlay: inspection is on in this story. */
async function prepare(page: Page): Promise<void> {
  await preview(page).waitForSelector(OVERLAY_TAG, {
    state: 'attached',
    timeout: 30_000,
  });
}

// --- The check ---

const PORT = 6107;
const project = join(import.meta.dirname, '..');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

declare global {
  interface Window {
    hmr?: { intervals: Set<unknown>; observers: Set<unknown>; rendered: number };
    hmrMarker?: boolean;
  }
}

/** Counts live intervals, observing MutationObservers and rendered stories. */
function instrument(): void {
  const state = {
    intervals: new Set<unknown>(),
    observers: new Set<unknown>(),
    rendered: 0,
  };
  window.hmr = state;
  const { setInterval: start, clearInterval: stop } = window;
  window.setInterval = ((...args: Parameters<typeof setInterval>) => {
    const id = start(...args);
    state.intervals.add(id);
    return id;
  }) as typeof setInterval;
  window.clearInterval = (id?: Parameters<typeof clearInterval>[0]) => {
    state.intervals.delete(id);
    stop(id);
  };
  const { disconnect, observe } = MutationObserver.prototype;
  MutationObserver.prototype.observe = function (this: MutationObserver, ...args) {
    state.observers.add(this);
    return observe.apply(this, args);
  };
  MutationObserver.prototype.disconnect = function (this: MutationObserver) {
    state.observers.delete(this);
    return disconnect.call(this);
  };
  let channel: unknown;
  Object.defineProperty(window, '__STORYBOOK_ADDONS_CHANNEL__', {
    configurable: true,
    get: () => channel,
    set: (value: { on(event: string, listener: () => void): void }) => {
      value.on('storyRendered', () => {
        state.rendered += 1;
      });
      channel = value;
    },
  });
}

interface Snapshot {
  /** Elements matching ELEMENT: the addon's one style element or overlay. */
  elements: number;
  intervals: number;
  listeners: Record<string, number>;
  /** False after a full page reload. */
  marker: boolean;
  observers: number;
  rendered: number;
}

const snapshot = (frame: Frame): Promise<Snapshot> =>
  frame.evaluate(
    ([events, selector]) => {
      const channel = Reflect.get(window, '__STORYBOOK_ADDONS_CHANNEL__') as {
        listeners(event: string): unknown[] | undefined;
      };
      return {
        elements: document.querySelectorAll(selector).length,
        intervals: window.hmr?.intervals.size ?? -1,
        listeners: Object.fromEntries(
          events.map((event) => [event, channel.listeners(event)?.length ?? 0]),
        ),
        marker: window.hmrMarker === true,
        observers: window.hmr?.observers.size ?? -1,
        rendered: window.hmr?.rendered ?? 0,
      };
    },
    [EVENTS, ELEMENT] as const,
  );

/** What changed from the first snapshot, as readable lines. */
function verify(label: string, state: Snapshot, first: Snapshot): string[] {
  const problems: string[] = [];
  if (!state.marker) {
    problems.push(`${label}: full page reload instead of HMR`);
  }
  if (state.elements !== 1) {
    problems.push(`${label}: ${state.elements} of ${ELEMENT}`);
  }
  for (const key of ['intervals', 'observers'] as const) {
    if (state[key] !== first[key]) {
      problems.push(`${label}: ${state[key]} ${key}, ${first[key]} at first`);
    }
  }
  for (const [event, count] of Object.entries(state.listeners)) {
    if (count !== first.listeners[event]) {
      problems.push(
        `${label}: ${count} ${event} listeners, ${first.listeners[event]} at first`,
      );
    }
  }
  return problems;
}

/** Waits until the story has rendered again, then a little longer. */
async function settle(frame: Frame, rendered: number): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if ((await snapshot(frame)).rendered > rendered) {
      break;
    }
    await sleep(100);
  }
  await sleep(1500);
}

async function startServer(): Promise<ChildProcess> {
  const cli = join(project, 'node_modules/storybook/dist/bin/dispatcher.js');
  const server = spawn(
    process.execPath,
    [cli, 'dev', '-p', String(PORT), '--no-open', '--ci', '--disable-telemetry'],
    { cwd: project, stdio: 'ignore' },
  );
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const ok = await fetch(`http://localhost:${PORT}/iframe.html`).then(
      (response) => response.ok,
      () => false,
    );
    if (ok) {
      return server;
    }
    await sleep(500);
  }
  server.kill();
  throw new Error('The dev server did not start.');
}

const preview = (page: Page): Frame => {
  const frame = page.frame({ name: 'storybook-preview-iframe' });
  if (!frame) {
    throw new Error('no preview iframe');
  }
  return frame;
};

const server = await startServer();
const problems: string[] = [];
try {
  for (const type of [chromium, firefox, webkit]) {
    const browser = await type.launch();
    try {
      const page = await browser.newPage();
      await page.addInitScript(instrument);
      await page.goto(`http://localhost:${PORT}/?path=/story/${STORY}`);
      await page
        .frameLocator('#storybook-preview-iframe')
        .locator('#storybook-root > *')
        .first()
        .waitFor({ timeout: 60_000 });
      await prepare(page);
      await sleep(1500);
      const frame = preview(page);
      await frame.evaluate(() => {
        window.hmrMarker = true;
      });
      const first = await snapshot(frame);
      problems.push(...verify(`${type.name()} loaded`, first, first));
      for (const file of FILES) {
        const path = join(project, file);
        const original = await readFile(path, 'utf8');
        try {
          await writeFile(path, `${original}\n// hmr check ${Date.now()}\n`);
          await settle(frame, (await snapshot(frame)).rendered);
          problems.push(
            ...verify(`${type.name()} ${file} edited`, await snapshot(frame), first),
          );
        } finally {
          await writeFile(path, original);
        }
        await settle(frame, (await snapshot(frame)).rendered);
        problems.push(
          ...verify(`${type.name()} ${file} restored`, await snapshot(frame), first),
        );
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.kill();
}

if (problems.length > 0) {
  process.stderr.write(`${problems.join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write('HMR check passed in Chromium, Firefox and WebKit.\n');
}

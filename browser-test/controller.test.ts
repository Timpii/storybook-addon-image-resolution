// PreviewController: one watcher per story however often `sync` runs, idempotent
// teardown, off messages, increasing sequences and resend for a late manager.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreviewController, type StoryState } from '../src/controller.ts';
import { Inspector } from '../src/measurement/inspect.ts';
import { defaultThresholds } from '../src/measurement/ratio.ts';
import { ImageWatcher } from '../src/measurement/watch.ts';
import type { ReportMessage } from '../src/messages.ts';
import { Overlay } from '../src/overlay.ts';
import { fixture, mount } from './helpers.ts';

const controllers: PreviewController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) {
    controller.dispose();
  }
  vi.restoreAllMocks();
});

async function setup(): Promise<{
  readonly controller: PreviewController;
  readonly messages: ReportMessage[];
  next: (predicate: (message: ReportMessage) => boolean) => Promise<ReportMessage>;
}> {
  const image = await mount(`<img src="${fixture('r800.png')}" style="width:400px">`);
  const root = image.parentElement ?? document.body;
  const messages: ReportMessage[] = [];
  const waiting: Array<{
    predicate: (message: ReportMessage) => boolean;
    resolve: (message: ReportMessage) => void;
  }> = [];
  const controller = new PreviewController({
    emit: (message) => {
      messages.push(message);
      for (const waiter of [...waiting]) {
        if (waiter.predicate(message)) {
          waiting.splice(waiting.indexOf(waiter), 1);
          waiter.resolve(message);
        }
      }
    },
    root,
    session: 'test',
  });
  controllers.push(controller);
  const next = (
    predicate: (message: ReportMessage) => boolean,
  ): Promise<ReportMessage> => {
    const found = messages.find(predicate);
    if (found) {
      return Promise.resolve(found);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No matching message.')), 3000);
      waiting.push({
        predicate,
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      });
    });
  };
  return { controller, messages, next };
}

const on = (storyId: string, thresholds = defaultThresholds): StoryState => ({
  active: true,
  storyId,
  thresholds,
});
const offState = (storyId: string): StoryState => ({
  active: false,
  storyId,
  thresholds: defaultThresholds,
});

describe('PreviewController', () => {
  it('reports with story id, session and increasing sequence', async () => {
    const { controller, messages, next } = await setup();
    controller.sync(on('a'));
    const message = await next((m) => m.state === 'on');
    expect(message).toMatchObject({ session: 'test', state: 'on', storyId: 'a' });
    const sequences = messages.map((m) => m.sequence);
    expect(sequences).toEqual([...sequences].sort((x, y) => x - y));
  });

  it('says it is measuring as soon as the watcher starts, before the first report', async () => {
    const { controller, messages, next } = await setup();
    controller.sync(on('a'));
    expect(messages.map((m) => [m.state, m.storyId])).toEqual([['measuring', 'a']]);
    await next((m) => m.state === 'on');
    expect(messages.filter((m) => m.state === 'measuring')).toHaveLength(1);
  });

  it('keeps one watcher when sync repeats for the same story', async () => {
    const start = vi.spyOn(ImageWatcher.prototype, 'start');
    const { controller, next } = await setup();
    controller.sync(on('a'));
    controller.sync(on('a'));
    controller.sync(on('a'));
    await next((m) => m.state === 'on');
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('applies new thresholds to the running watcher', async () => {
    const start = vi.spyOn(ImageWatcher.prototype, 'start');
    const { controller, next } = await setup();
    controller.sync(on('a'));
    await next((m) => m.state === 'on');
    const stricter = { ...defaultThresholds, undersized: { error: 50, warning: 60 } };
    controller.sync(on('a', stricter));
    const message = await next(
      (m) => m.state === 'on' && m.report.context.thresholds.undersized.error === 50,
    );
    expect(message.state).toBe('on');
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('teardown stops once and sends one off message', async () => {
    const stop = vi.spyOn(ImageWatcher.prototype, 'stop');
    const { controller, messages, next } = await setup();
    controller.sync(on('a'));
    await next((m) => m.state === 'on');
    controller.teardown('a');
    controller.teardown('a');
    controller.teardown('a');
    expect(controller.active).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(messages.filter((m) => m.state === 'off')).toHaveLength(1);
    expect(messages.at(-1)).toMatchObject({
      reason: 'teardown',
      state: 'off',
      storyId: 'a',
    });
  });

  it('a late teardown for another story leaves the current one running', async () => {
    const { controller, next } = await setup();
    controller.sync(on('b'));
    await next((m) => m.state === 'on');
    controller.teardown('a');
    expect(controller.active).toBe(true);
  });

  it('switching story restarts the watcher for the new story', async () => {
    const { controller, next } = await setup();
    controller.sync(on('a'));
    await next((m) => m.state === 'on' && m.storyId === 'a');
    controller.teardown('a');
    controller.sync(on('b'));
    const message = await next((m) => m.state === 'on' && m.storyId === 'b');
    expect(message.storyId).toBe('b');
  });

  it('sends the off reason, and again when only the reason changes', async () => {
    const { controller, messages } = await setup();
    controller.sync({ ...offState('a'), offReason: 'docs' });
    controller.sync({ ...offState('a'), offReason: 'docs' });
    controller.sync({ ...offState('a'), offReason: 'disabled' });
    expect(messages.map((m) => m.state === 'off' && m.reason)).toEqual([
      'docs',
      'disabled',
    ]);
  });

  it('inactive: no watcher, and one off message per story', async () => {
    const start = vi.spyOn(ImageWatcher.prototype, 'start');
    const { controller, messages } = await setup();
    controller.sync(offState('a'));
    controller.sync(offState('a'));
    controller.sync(offState('b'));
    expect(start).not.toHaveBeenCalled();
    expect(
      messages.map((m) => [m.state, m.storyId, m.state === 'off' && m.reason]),
    ).toEqual([
      ['off', 'a', 'not-enabled'],
      ['off', 'b', 'not-enabled'],
    ]);
  });

  it('disabling a running story stops the watcher and says so', async () => {
    const { controller, messages, next } = await setup();
    controller.sync(on('a'));
    await next((m) => m.state === 'on');
    controller.sync(offState('a'));
    expect(controller.active).toBe(false);
    expect(messages.at(-1)).toMatchObject({ state: 'off', storyId: 'a' });
  });

  it('reports a failed inspection, and the next report replaces it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { controller, next } = await setup();
    vi.spyOn(Inspector.prototype, 'inspect').mockRejectedValueOnce(new Error('boom'));
    controller.sync(on('a'));
    const failed = await next((m) => m.state === 'error');
    expect(failed).toMatchObject({ error: 'Error: boom', state: 'error', storyId: 'a' });
    controller.sync(
      on('a', { ...defaultThresholds, undersized: { error: 50, warning: 60 } }),
    );
    expect((await next((m) => m.state === 'on')).storyId).toBe('a');
  });

  it('sends no message and keeps the overlay for a report that changed nothing', async () => {
    const { controller, messages, next } = await setup();
    controller.sync(on('a'));
    await next((m) => m.state === 'on' && m.report.entries[0]?.kind === 'assessed');
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    for (let step = 0; step < 5; step += 1) {
      await frame();
    }
    const sent = messages.length;
    const inspect = vi.spyOn(Inspector.prototype, 'inspect');
    const update = vi.spyOn(Overlay.prototype, 'update');
    // A script animating the story writes a style every frame; nothing changes for the
    // image.
    const image = document.querySelector('img');
    for (let step = 0; step < 10; step += 1) {
      if (image?.parentElement) {
        image.parentElement.style.outline = `${step % 2}px solid red`;
      }
      await frame();
    }
    await frame();
    expect(inspect).toHaveBeenCalled();
    expect(messages).toHaveLength(sent);
    expect(update).not.toHaveBeenCalled();
  });

  it('resend repeats the latest message unchanged', async () => {
    const { controller, messages, next } = await setup();
    controller.resend();
    expect(messages).toHaveLength(0);
    controller.sync(on('a'));
    await next((m) => m.state === 'on');
    const last = messages.at(-1);
    controller.resend();
    expect(messages.at(-1)).toBe(last);
  });

  it('shows an overlay box per image while active, and removes it when off', async () => {
    const { controller, next } = await setup();
    const host = () => document.querySelector('image-resolution-overlay');
    expect(host()).toBeNull();
    controller.sync(on('a'));
    await next((m) => m.state === 'on' && m.report.entries[0]?.kind === 'assessed');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const boxes = host()?.shadowRoot?.querySelectorAll('[data-box]') ?? [];
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.textContent).toMatch(/^[✕!✓] \d+%$/);
    controller.sync(offState('a'));
    expect(host()).toBeNull();
  });

  it('highlights the selected image of its own story only, until teardown', async () => {
    const { controller, next } = await setup();
    const selected = () =>
      [
        ...(document
          .querySelector('image-resolution-overlay')
          ?.shadowRoot?.querySelectorAll<HTMLElement>('[data-selected]') ?? []),
      ].map((box) => box.dataset['id']);
    controller.sync(on('a'));
    const message = await next((m) => m.state === 'on' && m.report.entries.length === 1);
    const id = message.state === 'on' ? message.report.entries[0]?.id : undefined;
    controller.select('other-story', id ?? null);
    expect(selected()).toEqual([]);
    controller.select('a', id ?? null);
    expect(selected()).toEqual([id]);
    // A later report keeps the highlight.
    controller.sync(
      on('a', { ...defaultThresholds, undersized: { error: 50, warning: 60 } }),
    );
    await next(
      (m) => m.state === 'on' && m.report.context.thresholds.undersized.error === 50,
    );
    expect(selected()).toEqual([id]);
    controller.teardown('a');
    controller.sync(on('a'));
    await next((m) => m.state === 'on' && m.sequence > message.sequence + 2);
    expect(selected()).toEqual([]);
  });

  it('draws no box for an image that is not rendered, unless it is highlighted', async () => {
    const { controller, next } = await setup();
    const image = document.querySelector('img');
    if (image) {
      image.style.visibility = 'hidden';
    }
    const boxes = () =>
      document
        .querySelector('image-resolution-overlay')
        ?.shadowRoot?.querySelectorAll('[data-box]').length ?? 0;
    controller.sync({ ...on('a'), overlays: 'all' });
    const message = await next(
      (m) => m.state === 'on' && m.report.entries[0]?.measurement.status === 'hidden',
    );
    expect(boxes()).toBe(0);
    const id = message.state === 'on' ? message.report.entries[0]?.id : undefined;
    controller.select('a', id ?? null);
    expect(boxes()).toBe(1);
  });

  it('applies the overlay mode at once, always showing the highlighted image', async () => {
    const { controller, next } = await setup();
    // Everything passes at DPR 1 and 2 with these thresholds.
    const lenient = {
      oversized: { error: 1000, warning: 1000 },
      undersized: { error: 1, warning: 1 },
    };
    const boxes = () =>
      [
        ...(document
          .querySelector('image-resolution-overlay')
          ?.shadowRoot?.querySelectorAll<HTMLElement>('[data-box]') ?? []),
      ].map((box) => box.dataset['status']);
    controller.sync({ ...on('a', lenient), overlays: 'all' });
    const message = await next(
      (m) => m.state === 'on' && m.report.entries[0]?.kind === 'assessed',
    );
    const id = message.state === 'on' ? (message.report.entries[0]?.id ?? '') : '';
    expect(boxes()).toEqual(['pass']);

    controller.sync({ ...on('a', lenient), overlays: 'findings' });
    expect(boxes()).toEqual([]);
    controller.select('a', id);
    expect(boxes()).toEqual(['pass']);
    controller.sync({ ...on('a', lenient), overlays: 'off' });
    expect(boxes()).toEqual(['pass']);
    controller.select('a', null);
    expect(boxes()).toEqual([]);
    controller.sync({ ...on('a', lenient), overlays: 'all' });
    expect(boxes()).toEqual(['pass']);
  });

  it('applies the label mode at once', async () => {
    const { controller, next } = await setup();
    const texts = () =>
      [
        ...(document
          .querySelector('image-resolution-overlay')
          ?.shadowRoot?.querySelectorAll<HTMLElement>('[data-label]') ?? []),
      ].map((label) => label.textContent);
    controller.sync(on('a'));
    await next((m) => m.state === 'on' && m.report.entries[0]?.kind === 'assessed');
    expect(texts()).toEqual([expect.stringMatching(/^[✕!✓] \d+%$/)]);
    controller.sync({ ...on('a'), labels: 'axes' });
    expect(texts()).toEqual([expect.stringMatching(/^[✕!✓] W \d+% H \d+%$/)]);
    controller.sync({ ...on('a'), labels: 'ratio' });
    expect(texts()).toEqual([expect.stringMatching(/^[✕!✓] \d+%$/)]);
  });

  it("never changes the story's markup: inspection, overlays and highlighting", async () => {
    const { controller, next } = await setup();
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => changes.push(...records));
    observer.observe(document.body, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
    controller.sync({ ...on('a'), overlays: 'all' });
    const message = await next(
      (m) => m.state === 'on' && m.report.entries[0]?.kind === 'assessed',
    );
    const id = message.state === 'on' ? (message.report.entries[0]?.id ?? null) : null;
    controller.select('a', id);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    controller.sync({ ...on('a'), overlays: 'findings' });
    controller.select('a', null);
    controller.teardown('a');
    changes.push(...observer.takeRecords());
    observer.disconnect();
    expect(changes.map((record) => `${record.type} ${record.target.nodeName}`)).toEqual(
      [],
    );
  });

  it('removes the overlay on teardown and dispose', async () => {
    const { controller, next } = await setup();
    controller.sync(on('a'));
    await next((m) => m.state === 'on');
    controller.teardown('a');
    expect(document.querySelector('image-resolution-overlay')).toBeNull();
    controller.sync(on('b'));
    await next((m) => m.state === 'on' && m.storyId === 'b');
    controller.dispose();
    expect(document.querySelector('image-resolution-overlay')).toBeNull();
  });

  it('dispose stops without a message', async () => {
    const { controller, messages, next } = await setup();
    controller.sync(on('a'));
    await next((m) => m.state === 'on');
    const count = messages.length;
    controller.dispose();
    expect(controller.active).toBe(false);
    expect(messages).toHaveLength(count);
  });
});

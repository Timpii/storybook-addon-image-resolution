// The preview annotations: Storybook runs `beforeEach` again on every args or globals
// change and keeps each returned cleanup until teardown (e2e/lifecycle.test.ts). The
// preview applies a story's settings once and hands out one cleanup per mount.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreviewController } from '../src/controller.ts';
import { OVERLAY_TAG } from '../src/overlay.ts';
import { beforeEach as previewBeforeEach } from '../src/preview.ts';

const context = (input: Record<string, unknown>, id = 'story--one') => ({
  globals: { imageResolution: input },
  id,
  parameters: {},
  viewMode: 'story',
});

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
  vi.restoreAllMocks();
});

function mount(input: Record<string, unknown>, id?: string): (() => void) | undefined {
  const cleanup = previewBeforeEach(context(input, id));
  if (cleanup) {
    cleanups.push(cleanup);
  }
  return cleanup;
}

const overlay = (): Element | null => document.querySelector(OVERLAY_TAG);

describe('preview beforeEach', () => {
  it('returns one cleanup per story mount, not one per render', () => {
    expect(mount({ enabled: true })).toBeTypeOf('function');
    expect(mount({ enabled: true })).toBeUndefined();
    expect(mount({ enabled: true, overlays: 'off' })).toBeUndefined();
  });

  it('applies identical settings only once', () => {
    const sync = vi.spyOn(PreviewController.prototype, 'sync');
    mount({ enabled: true });
    mount({ enabled: true });
    mount({ enabled: true });
    expect(sync).toHaveBeenCalledTimes(1);
    mount({ enabled: true, overlays: 'off' });
    expect(sync).toHaveBeenCalledTimes(2);
  });

  it('starts again after teardown, for the same story and settings', () => {
    const first = mount({ enabled: true });
    expect(overlay()).not.toBeNull();
    first?.();
    cleanups.splice(0);
    expect(overlay()).toBeNull();
    expect(mount({ enabled: true })).toBeTypeOf('function');
    expect(overlay()).not.toBeNull();
  });

  it('hands out a cleanup to each story of a docs page', () => {
    const docs = (id: string) => ({ ...context({}, id), viewMode: 'docs' });
    const a = previewBeforeEach(docs('story--a'));
    const b = previewBeforeEach(docs('story--b'));
    for (const cleanup of [a, b]) {
      if (cleanup) {
        cleanups.push(cleanup);
      }
    }
    expect(a).toBeTypeOf('function');
    expect(b).toBeTypeOf('function');
    expect(previewBeforeEach(docs('story--a'))).toBeUndefined();
  });
});

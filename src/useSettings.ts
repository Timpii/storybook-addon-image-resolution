// The user's settings in the manager: read from the `imageResolution` global and
// written back with `updateGlobals`. Shared by the toolbar popover and the panel.
//
// A write only reaches the manager's globals after a round trip through the
// preview, so a second change made before that would build on the old settings and
// undo the first (see latest.ts, from the sibling addons). The newest state is kept
// at module level, so the toolbar and the panel build on the same writes.

import { useReducer } from 'react';
import { useGlobals, useParameter } from 'storybook/manager-api';
import { GLOBAL_KEY, PARAM_KEY } from './constants.ts';
import { afterGlobal, afterWrite, latestFrom, storedForm } from './latest.ts';
import type { Thresholds } from './measurement/ratio.ts';
import {
  type ImageResolutionInput,
  type ResolvedSettings,
  resolve,
  sanitize,
} from './settings.ts';
import { isRecord } from './util.ts';

let latest = latestFrom<ImageResolutionInput>({});
let seen: string | undefined;

export interface SettingsStore {
  /** Whether the story's parameters disable the addon. */
  readonly disabled: boolean;
  /**
   * Whether inspection is on with the newest settings, read at call time: two
   * clicks before React re-renders must see each other's writes.
   */
  readonly enabledNow: () => boolean;
  /** The newest settings, including writes that have not come back yet. */
  readonly latest: () => ImageResolutionInput;
  /** Built-in defaults, the story's parameters and the newest user settings. */
  readonly resolved: ResolvedSettings;
  /** The thresholds in effect with the newest settings, read at call time. */
  readonly thresholdsNow: () => Thresholds;
  /** Stores the user's settings in the global; undefined removes them (reset). */
  readonly write: (next: ImageResolutionInput | undefined) => void;
}

export function useSettings(): SettingsStore {
  const [globals, updateGlobals] = useGlobals();
  // A write changes the module-level state; re-render so controls show it at once.
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const params = useParameter<unknown>(PARAM_KEY, {});
  const raw: unknown = globals?.[GLOBAL_KEY];
  const user = sanitize(raw);
  const stored = storedForm(raw);
  if (seen !== stored) {
    seen = stored;
    latest = afterGlobal(latest, stored, user);
  }
  const record = isRecord(params) ? params : {};
  // Controls show the newest settings, including writes still on their way: showing
  // the global alone would put a switch back until its write returns, and a second
  // click would repeat the first change instead of reversing it.
  const defaults = sanitize(record['defaults']);
  const current = (): ResolvedSettings =>
    resolve([
      { input: defaults, where: `parameters.${PARAM_KEY}.defaults` },
      { input: latest.value, where: `globals.${GLOBAL_KEY}` },
    ]);
  const resolved = current();
  return {
    disabled: record['disable'] === true,
    enabledNow: () => current().enabled,
    latest: () => latest.value,
    resolved,
    thresholdsNow: () => current().thresholds,
    write: (next) => {
      // Stored as the global comes back: a reset comes back as the initial {}.
      latest = afterWrite(latest, storedForm(next), next ?? {});
      updateGlobals({ [GLOBAL_KEY]: next });
      rerender();
    },
  };
}

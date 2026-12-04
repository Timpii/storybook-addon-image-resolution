// The settings popover's handlers, for the toolbar and for the stories alike (as in the
// sibling addons). A reset can be undone until the next change.
import { useState } from 'react';
import type { Thresholds } from './measurement/ratio.ts';
import type { SettingsFormProps } from './SettingsForm.tsx';
import type { ImageResolutionInput } from './settings.ts';

interface Store {
  /** The newest enabled state, including a write that has not come back yet. */
  enabledNow: () => boolean;
  /** The newest user settings, including writes that have not come back yet. */
  latest: () => ImageResolutionInput;
  /** The thresholds in effect with the newest settings (defaults and the user's). */
  thresholdsNow: () => Thresholds;
  /** Stores the user settings; undefined goes back to the defaults. */
  write: (next: ImageResolutionInput | undefined) => void;
}

type Handlers = Pick<
  SettingsFormProps,
  | 'canReset'
  | 'onLabels'
  | 'onOverlays'
  | 'onReset'
  | 'onThreshold'
  | 'onToggle'
  | 'onUndoReset'
>;

export function useSettingsHandlers({
  enabledNow,
  latest,
  thresholdsNow,
  write,
}: Readonly<Store>): Handlers {
  // What a reset replaced, until the next change. Kept by the caller's component: the
  // popover's content unmounts when it closes.
  const [undo, setUndo] = useState<ImageResolutionInput>();
  const change = (next: ImageResolutionInput): void => {
    setUndo(undefined);
    write(next);
  };
  return {
    // Inspection is not part of a reset (the user, 2026-11-23).
    canReset: Object.keys(latest()).some((key) => key !== 'enabled'),
    onLabels: (mode) => change({ ...latest(), labels: mode }),
    onOverlays: (mode) => change({ ...latest(), overlays: mode }),
    onReset: () => {
      const current = latest();
      setUndo(current);
      write(current.enabled === undefined ? undefined : { enabled: current.enabled });
    },
    // Both levels of the pair, as shown: a lone level could be out of order with
    // another story's defaults, and that story would then ignore it.
    onThreshold: (direction, level, value) => {
      const current = latest();
      change({
        ...current,
        thresholds: {
          ...current.thresholds,
          [direction]: { ...thresholdsNow()[direction], [level]: value },
        },
      });
    },
    // Toggle from the newest state, not the render's: robust to clicks that arrive
    // before React has re-rendered.
    onToggle: () => change({ ...latest(), enabled: !enabledNow() }),
    onUndoReset:
      undo &&
      (() => {
        write(undo);
        setUndo(undefined);
      }),
  };
}

// Toolbar button and settings popover. Shown in the story view only, once the preview
// is ready (before that, updateGlobals goes nowhere and the preview's first globals
// would replace the change, as in the sibling addons).

import React, { useCallback, useRef, useState } from 'react';
import { Button, PopoverProvider } from 'storybook/internal/components';
import { useStorybookState } from 'storybook/manager-api';
import { styled } from 'storybook/theming';
import { useSettingsHandlers } from './handlers.ts';
import { ImageResolutionIcon } from './Icon.tsx';
import { SettingsForm } from './SettingsForm.tsx';
import { themed, toolButtonStyles } from './ui.ts';
import { useSettings } from './useSettings.ts';

const ToolButton = styled(Button)(themed(toolButtonStyles));

export function Tool() {
  const { previewInitialized } = useStorybookState();
  const { disabled, enabledNow, latest, resolved, thresholdsNow, write } = useSettings();
  const handlers = useSettingsHandlers({ enabledNow, latest, thresholdsNow, write });
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const onVisibleChange = useCallback((visible: boolean) => {
    setOpen(visible);
    if (visible) {
      return;
    }
    // Bring focus back to the button when closing left it nowhere (sibling addons).
    setTimeout(() => {
      const focused = document.activeElement;
      if (!focused || focused === document.body || !focused.isConnected) {
        buttonRef.current?.focus();
      }
    }, 0);
  }, []);

  if (!previewInitialized || disabled) {
    return null;
  }
  const { enabled } = resolved;
  return (
    <PopoverProvider
      ariaLabel="Image resolution"
      onVisibleChange={onVisibleChange}
      placement="bottom"
      popover={
        <SettingsForm
          {...handlers}
          enabled={enabled}
          labels={resolved.labels}
          overlays={resolved.overlays}
          thresholds={resolved.thresholds}
        />
      }
      visible={open}
    >
      <ToolButton
        ariaLabel={enabled ? 'Image resolution (inspecting)' : 'Image resolution'}
        data-active={enabled}
        padding="small"
        ref={buttonRef}
        variant="ghost"
      >
        <ImageResolutionIcon />
      </ToolButton>
    </PopoverProvider>
  );
}

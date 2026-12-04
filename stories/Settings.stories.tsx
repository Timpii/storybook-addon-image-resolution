import type { Meta, StoryObj } from '@storybook/react-vite';
import React, { useRef, useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { convert, ThemeProvider, themes } from 'storybook/theming';
import { useSettingsHandlers } from '../src/handlers.ts';
import { SettingsForm } from '../src/SettingsForm.tsx';
import type { ImageResolutionInput } from '../src/settings.ts';
import { resolve } from '../src/settings.ts';

// The manager hooks don't work inside a story, so this wrapper keeps the settings itself
// and uses the same handlers as the toolbar (as in the sibling addons). `defaults` stands
// for the story's parameters; the stored user settings are shown for the tests.
function Harness({
  defaults = {},
  initial = {},
}: Readonly<{ defaults?: ImageResolutionInput; initial?: ImageResolutionInput }>) {
  const [user, setUser] = useState<ImageResolutionInput>(initial);
  const latest = useRef(user);
  const layers = (input: ImageResolutionInput) => [
    { input: defaults, where: 'defaults' },
    { input, where: 'story' },
  ];
  const current = () => resolve(layers(latest.current));
  const handlers = useSettingsHandlers({
    enabledNow: () => current().enabled,
    latest: () => latest.current,
    thresholdsNow: () => current().thresholds,
    write: (next) => {
      latest.current = next ?? {};
      setUser(latest.current);
    },
  });
  const resolved = resolve(layers(user));
  return (
    <>
      <SettingsForm
        {...handlers}
        enabled={resolved.enabled}
        labels={resolved.labels}
        overlays={resolved.overlays}
        thresholds={resolved.thresholds}
      />
      <pre data-testid="stored">{JSON.stringify(user)}</pre>
    </>
  );
}

const stored = (canvasElement: HTMLElement): unknown =>
  JSON.parse(within(canvasElement).getByTestId('stored').textContent ?? '');

/**
 * Replaces what is in a field and commits it with Enter. Selects it all, then types: not
 * `userEvent.clear` followed by `type`, which in a built Storybook leaves the old text in
 * fields whose first value came from React (as in the sibling addons).
 */
const enter = (field: HTMLElement, text: string) =>
  userEvent.type(field, `${text}{Enter}`, {
    initialSelectionEnd: (field as HTMLInputElement).value.length,
    initialSelectionStart: 0,
  });

const meta = {
  component: Harness,
  // The manager's theme is not available in the preview.
  decorators: [
    (Story) => (
      <ThemeProvider theme={convert(themes.light)}>
        <Story />
      </ThemeProvider>
    ),
  ],
  parameters: { imageResolution: { disable: true } },
  title: 'Image resolution/Settings',
} satisfies Meta<typeof Harness>;

export default meta;
type Story = StoryObj<typeof meta>;

export const SwitchAndOverlays: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const inspect = canvas.getByRole('switch', { name: 'Inspect images' });
    await expect(inspect).not.toBeChecked();
    await userEvent.click(inspect);
    await expect(inspect).toBeChecked();
    await expect(inspect).toHaveAccessibleDescription(/Measures every image/);
    await expect(canvas.getByRole('radio', { name: 'All images' })).toBeChecked();
    await userEvent.click(canvas.getByRole('radio', { name: 'Findings only' }));
    await expect(canvas.getByRole('radio', { name: 'Findings only' })).toBeChecked();
    const labels = canvas.getByRole('group', { name: 'Labels' });
    await expect(within(labels).getByRole('radio', { name: 'Worse side' })).toBeChecked();
    await userEvent.click(
      within(labels).getByRole('radio', { name: 'Width and height' }),
    );
    await expect(
      within(labels).getByRole('radio', { name: 'Width and height' }),
    ).toBeChecked();
    // The overlay mode is kept.
    await expect(canvas.getByRole('radio', { name: 'Findings only' })).toBeChecked();
  },
};

export const ThresholdsAreChecked: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole('textbox', { name: 'Warning below in percent' });
    await enter(field, 'abc');
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    await expect(field).toHaveAccessibleErrorMessage(
      'Enter a number from 1 to 99. Still using 90%.',
    );
    // One "%" may follow the number, as the field shows one.
    await enter(field, '80%');
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'false'));
    await expect(canvas.queryByRole('alert')).toBeNull();
  },
};

export const OrderErrorFollowsTheOtherThreshold: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const warning = canvas.getByRole('textbox', { name: 'Warning above in percent' });
    await enter(warning, '300');
    await waitFor(() =>
      expect(warning).toHaveAccessibleErrorMessage(/error threshold \(133\.3%\)/),
    );
    await enter(canvas.getByRole('textbox', { name: 'Error above in percent' }), '400');
    await waitFor(() => expect(canvas.queryByRole('alert')).toBeNull());
  },
};

export const ResetKeepsInspection: Story = {
  args: { initial: { enabled: true, overlays: 'off' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const inspect = canvas.getByRole('switch', { name: 'Inspect images' });
    await userEvent.click(canvas.getByRole('button', { name: 'Reset to defaults' }));
    await expect(inspect).toBeChecked();
    await expect(canvas.getByRole('radio', { name: 'All images' })).toBeChecked();
    await expect(stored(canvasElement)).toEqual({ enabled: true });
    // Nothing left to reset: inspection is not part of it.
    await expect(
      canvas.getByRole('button', { name: 'Reset to defaults' }),
    ).toHaveAttribute('aria-disabled', 'true');
    await expect(canvas.getByRole('status')).toHaveTextContent(
      "Thresholds, overlays and labels reset to the story's defaults.",
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Undo reset' }));
    await expect(stored(canvasElement)).toEqual({ enabled: true, overlays: 'off' });
  },
};

export const ThresholdStoredWithItsPair: Story = {
  args: { defaults: { thresholds: { undersized: { error: 90, warning: 95 } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await enter(canvas.getByRole('textbox', { name: 'Error below in percent' }), '85');
    // Both levels, so that the pair stays in order on a story with other defaults.
    await waitFor(() =>
      expect(stored(canvasElement)).toEqual({
        thresholds: { undersized: { error: 85, warning: 95 } },
      }),
    );
  },
};

export const ResetCanBeUndone: Story = {
  args: { initial: { thresholds: { undersized: { warning: 80 } } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = () => canvas.getByRole('textbox', { name: 'Warning below in percent' });
    await expect(field()).toHaveValue('80');
    await userEvent.click(canvas.getByRole('button', { name: 'Reset to defaults' }));
    await expect(field()).toHaveValue('90');
    // Reset is disabled now, so focus moves to Undo, and back after undoing.
    const undo = canvas.getByRole('button', { name: 'Undo reset' });
    await waitFor(() => expect(undo).toHaveFocus());
    await userEvent.click(undo);
    await expect(field()).toHaveValue('80');
    await waitFor(() =>
      expect(canvas.getByRole('button', { name: 'Reset to defaults' })).toHaveFocus(),
    );
  },
};

// The settings popover's content: the inspection switch, overlay modes, thresholds,
// reset and undo. Plain props, so that stories can render it (stories/Settings.stories.tsx).
import React, { useEffect, useId, useRef, useState } from 'react';
import { Button, Form, ToggleButton } from 'storybook/internal/components';
import type { ThresholdPair, Thresholds } from './measurement/ratio.ts';
import {
  type Direction,
  type LabelMode,
  type Level,
  labelModes,
  type OverlayMode,
  overlayModes,
  parseThreshold,
  ranges,
  readDecimal,
} from './settings.ts';
import {
  Actions,
  ErrorText,
  Fieldset,
  Heading,
  Hidden,
  Legend,
  Muted,
  RadioRow,
  Radios,
  Unit,
  Wrapper,
} from './ui.ts';
import { oneDecimal } from './util.ts';

interface ThresholdFieldProps {
  readonly direction: Direction;
  readonly label: string;
  readonly level: Level;
  readonly onValue: (value: number) => void;
  readonly pair: ThresholdPair;
}

/**
 * One threshold. The typed text is a draft: it is checked and stored on blur or
 * Enter, so nothing is announced or re-inspected while the user is still typing.
 * An invalid draft keeps the last valid value and says so.
 */
function ThresholdField({ direction, label, level, onValue, pair }: ThresholdFieldProps) {
  const id = useId();
  const value = pair[level];
  const [draft, setDraft] = useState(oneDecimal(value));
  const [error, setError] = useState<string>();

  // Follow outside changes (reset, URL), but keep a draft that already means this
  // value. Only the stored value matters: `pair` is a new object on every render.
  useEffect(() => {
    setDraft((current) => {
      return readDecimal(current) === value ? current : oneDecimal(value);
    });
    setError(undefined);
  }, [value]);

  // When the other threshold changes, an order error may be gone or name a new number.
  const other = pair[level === 'error' ? 'warning' : 'error'];
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the other threshold changes
  useEffect(() => {
    setError((current) => {
      if (current === undefined) {
        return undefined;
      }
      const parsed = parseThreshold(draft, direction, level, pair);
      return 'error' in parsed ? parsed.error : undefined;
    });
  }, [other]);

  const commit = (): void => {
    // The shown value is rounded (111.1 for 100 / 0.9): an untouched field is no edit.
    if (draft === oneDecimal(value)) {
      setError(undefined);
      return;
    }
    const parsed = parseThreshold(draft, direction, level, pair);
    if ('error' in parsed) {
      setError(parsed.error);
    } else {
      setError(undefined);
      if (parsed.value !== value) {
        onValue(parsed.value);
      }
    }
  };

  const errorId = `${id}-error`;
  return (
    <>
      <label htmlFor={id}>
        {label}
        <Hidden> in percent</Hidden>
      </label>
      <Form.Input
        // Storybook's Form.Input (10.6.7) always writes aria-describedby itself (for
        // its suffix), so the error is linked with aria-errormessage instead.
        {...(error ? { 'aria-errormessage': errorId, valid: 'error' as const } : {})}
        aria-invalid={error !== undefined}
        autoComplete="off"
        id={id}
        inputMode="decimal"
        onBlur={commit}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setDraft(text);
          // Clear a shown error as soon as the draft is valid again.
          if (error && 'value' in parseThreshold(text, direction, level, pair)) {
            setError(undefined);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            commit();
          }
        }}
        type="text"
        value={draft}
      />
      <Unit aria-hidden="true">%</Unit>
      {error ? (
        <ErrorText id={errorId} role="alert">
          {error} Still using {oneDecimal(value)}%.
        </ErrorText>
      ) : null}
    </>
  );
}

export interface SettingsFormProps {
  /** False while there are no user settings to reset. */
  readonly canReset: boolean;
  readonly enabled: boolean;
  readonly labels: LabelMode;
  readonly onLabels: (mode: LabelMode) => void;
  readonly onOverlays: (mode: OverlayMode) => void;
  readonly onReset: () => void;
  readonly onThreshold: (direction: Direction, level: Level, value: number) => void;
  readonly onToggle: () => void;
  /** Given while the last reset can still be undone. */
  readonly onUndoReset?: (() => void) | undefined;
  readonly overlays: OverlayMode;
  readonly thresholds: Thresholds;
}

const labelLabels: Record<LabelMode, string> = {
  axes: 'Width and height',
  ratio: 'Worse side',
};

const overlayLabels: Record<OverlayMode, string> = {
  all: 'All images',
  findings: 'Findings only',
  off: 'Off',
};

export function SettingsForm({
  canReset,
  enabled,
  labels,
  onLabels,
  onOverlays,
  onReset,
  onThreshold,
  onToggle,
  onUndoReset,
  overlays,
  thresholds,
}: SettingsFormProps) {
  const hintId = useId();
  const radioName = useId();
  const labelsName = useId();
  const resetRef = useRef<HTMLButtonElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  // The count makes the same text twice in a row a new announcement (sibling addons).
  const [announcement, setAnnouncement] = useState({ count: 0, text: '' });
  const announce = (text: string): void =>
    setAnnouncement((last) => ({ count: last.count + 1, text }));
  const field = (direction: Direction, level: Level, label: string) => (
    <ThresholdField
      direction={direction}
      label={label}
      level={level}
      onValue={(value) => onThreshold(direction, level, value)}
      pair={thresholds[direction]}
    />
  );
  return (
    <Wrapper data-image-resolution="settings">
      <Heading>Image resolution</Heading>
      {/* Storybook's ToggleButton renders a stock switch (role="switch"). */}
      <ToggleButton
        aria-describedby={hintId}
        ariaLabel={false}
        onClick={onToggle}
        pressed={enabled}
      >
        Inspect images
      </ToggleButton>
      <Muted id={hintId}>
        Measures every image in the story and shows the results in the Image resolution
        panel. Nothing runs while this is off.
      </Muted>
      <Radios>
        <Legend>Overlays</Legend>
        {overlayModes.map((mode) => (
          <RadioRow key={mode}>
            <Form.Radio
              checked={overlays === mode}
              name={radioName}
              onChange={() => onOverlays(mode)}
              value={mode}
            />
            {overlayLabels[mode]}
          </RadioRow>
        ))}
      </Radios>
      <Radios>
        <Legend>Labels</Legend>
        {labelModes.map((mode) => (
          <RadioRow key={mode}>
            <Form.Radio
              checked={labels === mode}
              name={labelsName}
              onChange={() => onLabels(mode)}
              value={mode}
            />
            {labelLabels[mode]}
          </RadioRow>
        ))}
      </Radios>
      <Fieldset>
        <Legend>
          Undersized ({ranges.undersized.min}–{ranges.undersized.max}%)
        </Legend>
        {field('undersized', 'warning', 'Warning below')}
        {field('undersized', 'error', 'Error below')}
      </Fieldset>
      <Fieldset>
        <Legend>
          Oversized ({ranges.oversized.min}–{ranges.oversized.max}%)
        </Legend>
        {field('oversized', 'warning', 'Warning above')}
        {field('oversized', 'error', 'Error above')}
      </Fieldset>
      <Muted>100% is an exact match. A value exactly on a threshold passes.</Muted>
      <Actions>
        <Button
          ariaLabel={false}
          disabled={!canReset}
          onClick={() => {
            onReset();
            announce("Thresholds, overlays and labels reset to the story's defaults.");
            // Reset is now disabled and would drop focus: move it to Undo.
            setTimeout(() => undoRef.current?.focus(), 0);
          }}
          ref={resetRef}
        >
          Reset to defaults
        </Button>
        {onUndoReset ? (
          <Button
            ariaLabel={false}
            onClick={() => {
              onUndoReset();
              announce('Reset undone.');
              // The undo button goes away: keep focus in the popover.
              setTimeout(() => resetRef.current?.focus(), 0);
            }}
            ref={undoRef}
          >
            Undo reset
          </Button>
        ) : null}
      </Actions>
      <Hidden aria-live="polite" as="div" role="status">
        <span key={announcement.count}>{announcement.text}</span>
      </Hidden>
    </Wrapper>
  );
}

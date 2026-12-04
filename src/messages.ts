// The preview-to-manager report protocol (PLAN.md, "Lifecycle integration").
// Pure: no DOM, no Storybook.
//
// Every message names the preview session (random per preview module load), the
// story and a sequence number that increases with every message of that session. The
// manager keeps the newest message for the current story and drops everything else,
// so a late message from a previous story or an earlier inspection can never replace
// current results.

import type { Report, ReportEntry } from './measurement/report.ts';
import { isRecord } from './util.ts';

interface MessageBase {
  /** Increases with every message of one session. */
  readonly sequence: number;
  /** Random per preview module load; a new session replaces the old one. */
  readonly session: string;
  readonly storyId: string;
}

/** Inspection is running; `report` is the newest result. */
export interface ReportOnMessage extends MessageBase {
  /** The preview's `performance.now()` when sent, the clock of `loadingSince`. */
  readonly clock?: number;
  readonly report: Report;
  readonly state: 'on';
}

/**
 * Why inspection is off, so the panel can say what to do:
 * - `not-enabled`: the settings do not enable it (the default).
 * - `disabled`: `parameters.imageResolution.disable` is set for the story.
 * - `docs`: the story is shown in docs mode; inspection runs in the story view.
 * - `teardown`: the story is being left; the next story's message follows.
 */
export type OffReason = 'disabled' | 'docs' | 'not-enabled' | 'teardown';

const offReasons: readonly string[] = ['disabled', 'docs', 'not-enabled', 'teardown'];

/** Inspection is off for the story. */
export interface ReportOffMessage extends MessageBase {
  readonly reason: OffReason;
  readonly state: 'off';
}

/** Inspection has started; the first report follows. */
export interface ReportMeasuringMessage extends MessageBase {
  readonly state: 'measuring';
}

/** An inspection failed; the preview keeps watching, and a new report replaces this. */
export interface ReportErrorMessage extends MessageBase {
  /** The error as text, e.g. `TypeError: …`; the preview logs the full error. */
  readonly error: string;
  readonly state: 'error';
}

export type ReportMessage =
  | ReportErrorMessage
  | ReportMeasuringMessage
  | ReportOffMessage
  | ReportOnMessage;

/**
 * Whether the manager should replace `current` with `incoming`. Messages for another
 * story are dropped. Within one session only a higher sequence wins; a message from
 * another session wins, because the preview was reloaded.
 */
export function accepts(
  current: ReportMessage | undefined,
  incoming: ReportMessage,
  storyId: string,
): boolean {
  if (incoming.storyId !== storyId) {
    return false;
  }
  if (!current || current.storyId !== storyId || current.session !== incoming.session) {
    return true;
  }
  return incoming.sequence > current.sequence;
}

/**
 * Checks the envelope of an untrusted channel payload. The report inside is produced
 * by the same package version as the preview, so it is not re-validated field by
 * field.
 */
export function isReportMessage(value: unknown): value is ReportMessage {
  if (!isRecord(value)) {
    return false;
  }
  const { clock, error, reason, report, sequence, session, state, storyId } = value;
  if (
    typeof session !== 'string' ||
    typeof storyId !== 'string' ||
    typeof sequence !== 'number' ||
    !Number.isSafeInteger(sequence)
  ) {
    return false;
  }
  if (state === 'off') {
    return typeof reason === 'string' && offReasons.includes(reason);
  }
  if (state === 'error') {
    return typeof error === 'string';
  }
  if (state === 'measuring') {
    return true;
  }
  return (
    state === 'on' &&
    isRecord(report) &&
    Array.isArray(report['entries']) &&
    (clock === undefined || typeof clock === 'number')
  );
}

/**
 * The message with each `loadingSince` moved from the preview's clock to the manager's:
 * how long the image had been loading when sent, counted back from `receivedAt`
 * (the manager's `Date.now()` on receipt). Two clocks are never compared directly, so a
 * preview that freezes `Date` cannot skew the elapsed time.
 */
export function onManagerClock(
  message: ReportMessage,
  receivedAt: number,
): ReportMessage {
  if (message.state !== 'on' || message.clock === undefined) {
    return message;
  }
  const { clock } = message;
  const entries = message.report.entries.map((entry): ReportEntry => {
    if (entry.kind === 'assessed') {
      return entry;
    }
    const { measurement } = entry;
    if (measurement.status !== 'loading' || measurement.loadingSince === undefined) {
      return entry;
    }
    const loadingSince = receivedAt - (clock - measurement.loadingSince);
    return { ...entry, measurement: { ...measurement, loadingSince } };
  });
  return { ...message, report: { ...message.report, entries } };
}

/** Manager to preview: highlight one reported image of the story, or none. */
export interface SelectMessage {
  /** A report entry id, or null to clear the highlight. */
  readonly id: string | null;
  readonly storyId: string;
}

export function isSelectMessage(value: unknown): value is SelectMessage {
  if (!isRecord(value)) {
    return false;
  }
  const { id, storyId } = value;
  return typeof storyId === 'string' && (id === null || typeof id === 'string');
}

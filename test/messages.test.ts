import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildReport } from '../src/measurement/report.ts';
import {
  accepts,
  isReportMessage,
  isSelectMessage,
  onManagerClock,
  type ReportMessage,
} from '../src/messages.ts';
import { context } from './builders.ts';

const off = (storyId: string, sequence: number, session = 'a'): ReportMessage => ({
  reason: 'not-enabled',
  sequence,
  session,
  state: 'off',
  storyId,
});

describe('accepts', () => {
  it('accepts the first message for the current story', () => {
    assert.equal(accepts(undefined, off('s', 1), 's'), true);
  });

  it('drops messages for another story', () => {
    assert.equal(accepts(undefined, off('other', 5), 's'), false);
    assert.equal(accepts(off('s', 1), off('other', 5), 's'), false);
  });

  it('accepts only newer messages within a session', () => {
    assert.equal(accepts(off('s', 3), off('s', 4), 's'), true);
    assert.equal(accepts(off('s', 3), off('s', 3), 's'), false);
    assert.equal(accepts(off('s', 3), off('s', 2), 's'), false);
  });

  it('accepts a message from a new session, whatever its sequence', () => {
    assert.equal(accepts(off('s', 30, 'a'), off('s', 1, 'b'), 's'), true);
  });

  it('accepts any message once the current one belongs to another story', () => {
    assert.equal(accepts(off('old', 30), off('s', 2), 's'), true);
  });
});

describe('isReportMessage', () => {
  it('accepts off and on messages', () => {
    assert.equal(isReportMessage(off('s', 1)), true);
    assert.equal(
      isReportMessage({ ...off('s', 1), report: { entries: [] }, state: 'on' }),
      true,
    );
    assert.equal(
      isReportMessage({ ...off('s', 1), error: 'Error: x', state: 'error' }),
      true,
    );
    assert.equal(isReportMessage({ ...off('s', 1), state: 'measuring' }), true);
  });

  it('rejects malformed envelopes', () => {
    for (const value of [
      null,
      'off',
      { ...off('s', 1), sequence: 1.5 },
      { ...off('s', 1), session: 1 },
      { ...off('s', 1), storyId: undefined },
      { ...off('s', 1), state: 'maybe' },
      { ...off('s', 1), reason: undefined },
      { ...off('s', 1), reason: 'bored' },
      { ...off('s', 1), state: 'on' },
      { ...off('s', 1), report: { entries: {} }, state: 'on' },
      { ...off('s', 1), state: 'error' },
    ]) {
      assert.equal(isReportMessage(value), false, JSON.stringify(value));
    }
  });
});

describe('isSelectMessage', () => {
  it('accepts a story and an image id, or null to clear', () => {
    assert.equal(isSelectMessage({ id: 'img-2', storyId: 's' }), true);
    assert.equal(isSelectMessage({ id: null, storyId: 's' }), true);
  });

  it('rejects malformed payloads', () => {
    for (const value of [
      null,
      'img-2',
      { id: 'img-2' },
      { id: 2, storyId: 's' },
      { storyId: 's' },
    ]) {
      assert.equal(isSelectMessage(value), false, JSON.stringify(value));
    }
  });
});

describe('onManagerClock', () => {
  // The preview stamps loading starts on its own `performance.now()` clock and sends
  // that clock's time with the message; a mocked `Date` in the preview cannot skew it.
  const loading = (loadingSince: number): ReportMessage => ({
    clock: 50_000,
    report: buildReport(
      [
        {
          id: 'a',
          measurement: {
            currentSrc: 'https://example.test/slow.png',
            dpr: 1,
            loadingSince,
            reason: 'Image is still loading.',
            status: 'loading',
          },
        },
      ],
      context,
      1,
    ),
    sequence: 1,
    session: 's',
    state: 'on',
    storyId: 'story',
  });
  const since = (message: ReportMessage) =>
    message.state === 'on' && message.report.entries[0]?.measurement.status === 'loading'
      ? message.report.entries[0].measurement.loadingSince
      : undefined;

  it('moves loading starts to the time the manager received the message', () => {
    // Loading for 8 s when sent; received at 1_700_000_000_000 on the manager's clock.
    assert.equal(
      since(onManagerClock(loading(42_000), 1_700_000_000_000)),
      1_699_999_992_000,
    );
  });

  it('leaves messages without a clock or without a report as they are', () => {
    const { clock: _, ...old } = loading(42_000) as ReportMessage & { clock: number };
    assert.equal(since(onManagerClock(old as ReportMessage, 1)), 42_000);
    const off = {
      reason: 'not-enabled',
      sequence: 1,
      session: 's',
      state: 'off',
      storyId: 'x',
    } as const;
    assert.equal(onManagerClock(off, 1), off);
  });

  it('accepts a message with a clock and rejects a clock that is not a number', () => {
    assert.equal(isReportMessage(loading(1)), true);
    assert.equal(isReportMessage({ ...loading(1), clock: '5' }), false);
  });
});

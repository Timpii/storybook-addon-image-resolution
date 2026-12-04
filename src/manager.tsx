// Manager entry: the results panel. Modelled on the official Accessibility addon:
// the receiver is mounted whether or not the panel tab is selected, so the tab badge
// stays current, and the panel content renders only when the tab is active.
//
// Messages come from the preview's PreviewController. `accepts` keeps the newest
// message for the current story. A message for a new story can arrive before the
// manager knows the story changed and is then dropped, so the receiver asks the
// preview for its latest message whenever the story changes (and on mount).

import React, { type ReactNode, useEffect, useRef, useState } from 'react';
import {
  Badge,
  Button,
  EmptyTabContent,
  ScrollArea,
} from 'storybook/internal/components';
import {
  addons,
  types,
  useAddonState,
  useChannel,
  useStorybookApi,
  useStorybookState,
} from 'storybook/manager-api';
import {
  ADDON_ID,
  PARAM_KEY,
  REPORT_EVENT,
  REQUEST_REPORT_EVENT,
  SELECT_EVENT,
} from './constants.ts';
import type { Report } from './measurement/report.ts';
import {
  accepts,
  isReportMessage,
  onManagerClock,
  type ReportMessage,
} from './messages.ts';
import {
  defaultFilter,
  findingCount,
  hasLoading,
  noPreviewAfterMs,
  offTexts,
  panelView,
  type Row,
  type RowStatus,
  waitingText,
} from './panel-model.ts';
import { Results } from './Results.tsx';
import { inStoryView } from './story-view.ts';
import { Tool } from './Tool.tsx';
import { useSettings } from './useSettings.ts';

const PANEL_ID = `${ADDON_ID}/panel`;

/** Whether the preview has sent any message since the manager loaded. */
let heard = false;
const STATE_ID = `${ADDON_ID}/message`;

function useMessage() {
  return useAddonState<ReportMessage | undefined>(STATE_ID, undefined);
}

interface Selection {
  readonly id: string;
  readonly storyId: string;
}

/**
 * The highlighted image, kept while the panel unmounts; cleared on story change.
 * Wrapped in an object: Storybook's `getAddonState` (10.6.7) is
 * `store.addons[id] || STORYBOOK_ADDON_STATE[id]`, so a falsy state falls back to a
 * cached earlier value and could never be cleared.
 */
function useSelection() {
  return useAddonState<{ readonly current: Selection | null }>(`${ADDON_ID}/selection`, {
    current: null,
  });
}

function Receiver({ children }: { readonly children: ReactNode }) {
  const [, setMessage] = useMessage();
  const [{ current: selection }, setSelection] = useSelection();
  const { storyId } = useStorybookState();
  const storyRef = useRef(storyId);
  storyRef.current = storyId;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const sessionRef = useRef<string>(undefined);
  const emit = useChannel({
    [REPORT_EVENT]: (payload: unknown) => {
      if (!isReportMessage(payload)) {
        return;
      }
      heard = true;
      const message = onManagerClock(payload, Date.now());
      void setMessage((current) =>
        accepts(current, message, storyRef.current) ? message : current,
      );
      // Inspection off for this story: its watcher, and the highlight with it, is gone,
      // and a new one numbers its images again. Forget the highlight.
      if (
        payload.state === 'off' &&
        payload.storyId === storyRef.current &&
        selectionRef.current !== null
      ) {
        void setSelection({ current: null });
      }
      // A reloaded preview starts without a highlight: send it again.
      if (payload.session !== sessionRef.current) {
        sessionRef.current = payload.session;
        const selected = selectionRef.current;
        if (selected && selected.storyId === payload.storyId) {
          emit(SELECT_EVENT, selected);
        }
      }
    },
  });
  useEffect(() => {
    if (storyId) {
      emit(REQUEST_REPORT_EVENT);
    }
    // A new story's watcher starts without a highlight; forget the old one.
    void setSelection((state) =>
      state?.current?.storyId === storyId ? state : { current: null },
    );
  }, [emit, setSelection, storyId]);
  return children;
}

function Title() {
  const [message] = useMessage();
  const { storyId } = useStorybookState();
  const selected = useStorybookApi().getSelectedPanel() === PANEL_ID;
  const count = findingCount(message, storyId);
  return (
    <div style={{ alignItems: 'center', display: 'flex', gap: 6 }}>
      Image resolution
      {count > 0 ? (
        <Badge compact status={selected ? 'active' : 'neutral'}>
          {count}
        </Badge>
      ) : null}
    </div>
  );
}

/** The results, with the filter and the highlight kept in Storybook's addon state. */
function ManagedResults({
  report,
  rows,
}: {
  readonly report: Report;
  readonly rows: readonly Row[];
}) {
  const { storyId } = useStorybookState();
  const [{ current: selection }, setSelection] = useSelection();
  const emit = useChannel({});
  const [shown, setShown] = useAddonState<readonly RowStatus[]>(
    `${ADDON_ID}/filter`,
    defaultFilter,
  );
  return (
    <Results
      onHighlight={(id) => {
        void setSelection({ current: id === null ? null : { id, storyId } });
        emit(SELECT_EVENT, { id, storyId });
      }}
      onShown={(next) => void setShown(next)}
      report={report}
      rows={rows}
      selectedId={selection?.storyId === storyId ? selection.id : undefined}
      shown={shown}
    />
  );
}

/** Milliseconds since mount, updated once `after` has passed (not before). */
function useWaited(after: number): number {
  const [start] = useState(() => Date.now());
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(Date.now() - start), after);
    return () => clearTimeout(timer);
  }, [after, start]);
  return waited;
}

/** `Date.now()`, updated every second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) {
      return;
    }
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

function Panel() {
  const [message] = useMessage();
  const { latest, write } = useSettings();
  const { storyId } = useStorybookState();
  const ticking =
    message?.state === 'on' && message.storyId === storyId && hasLoading(message.report);
  const now = useNow(ticking);
  const waited = useWaited(noPreviewAfterMs);
  const view = panelView(message, storyId, now);
  if (view.kind === 'waiting') {
    const { description, title } = waitingText(heard, waited);
    return <EmptyTabContent description={description} title={title} />;
  }
  if (view.kind === 'measuring') {
    return <EmptyTabContent title="Measuring images…" />;
  }
  if (view.kind === 'error') {
    return (
      <EmptyTabContent
        description={`${view.error} (details in the preview's browser console). Inspection runs again on the next change to the story.`}
        title="Image inspection failed"
      />
    );
  }
  if (view.kind === 'off') {
    const { description, title } = offTexts[view.reason];
    return (
      <EmptyTabContent
        description={description}
        footer={
          view.reason === 'not-enabled' ? (
            <Button
              ariaLabel={false}
              onClick={() => write({ ...latest(), enabled: true })}
              variant="solid"
            >
              Enable inspection
            </Button>
          ) : null
        }
        title={title}
      />
    );
  }
  return <ManagedResults report={view.report} rows={view.rows} />;
}

addons.register(ADDON_ID, () => {
  addons.add(`${ADDON_ID}/tool`, {
    match: inStoryView,
    render: () => <Tool />,
    title: 'Image resolution',
    type: types.TOOL,
  });
  addons.add(PANEL_ID, {
    paramKey: PARAM_KEY,
    render: ({ active = true }) => (
      <Receiver>
        {active ? (
          // Storybook clips a panel tab at its height, so the panel scrolls by itself, as
          // Storybook's own panels do. The attribute scopes accessibility scans to the
          // addon's own UI.
          <ScrollArea vertical>
            <div data-image-resolution="panel">
              <Panel />
            </div>
          </ScrollArea>
        ) : null}
      </Receiver>
    ),
    title: Title,
    type: types.PANEL,
  });
});

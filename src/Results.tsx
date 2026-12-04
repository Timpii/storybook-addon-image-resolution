// The results panel's content: summary, filters, the table of images, details and
// highlighting. Plain props, so that stories can render it (stories/Results.stories.tsx).
import React, { useState } from 'react';
import { Button, EmptyTabContent, ToggleButton } from 'storybook/internal/components';
import { ADDON_ID } from './constants.ts';
import type { Report, ReportEntry } from './measurement/report.ts';
import {
  contextText,
  filterLabels,
  filterOrder,
  filterRows,
  hiddenText,
  type Row,
  type RowStatus,
  scopeText,
  statusSymbols,
  toDetails,
  uninspectedText,
} from './panel-model.ts';
import {
  Context,
  DetailList,
  FilterBar,
  Hidden,
  Note,
  PanelWrapper,
  RowActions,
  Status,
  Table,
} from './ui.ts';

export interface ResultsProps {
  /** Highlights a row's image in the story, or clears the highlight (null). */
  readonly onHighlight: (id: string | null) => void;
  readonly onShown: (shown: readonly RowStatus[]) => void;
  readonly report: Report;
  readonly rows: readonly Row[];
  /** The highlighted row, if any. */
  readonly selectedId: string | undefined;
  /** The statuses the filter shows. */
  readonly shown: readonly RowStatus[];
}

/** The panel's results. Plain props, so that stories can render it. */
export function Results({
  onHighlight,
  onShown,
  report,
  rows,
  selectedId,
  shown,
}: ResultsProps) {
  const highlight = (id: string): void => onHighlight(selectedId === id ? null : id);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const entries = new Map<string, ReportEntry>(report.entries.map((e) => [e.id, e]));
  const toggle = (id: string): void =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  const visible = filterRows(rows, shown);
  const uninspected = uninspectedText(report.uninspected);
  const hidden = hiddenText(rows, shown);
  const flip = (status: RowStatus): void => {
    onShown(
      shown.includes(status)
        ? shown.filter((s) => s !== status)
        : filterOrder.filter((s) => s === status || shown.includes(s)),
    );
  };
  return (
    <PanelWrapper>
      <Context>{contextText(report)}</Context>
      {uninspected ? (
        <Note>
          {uninspected} {scopeText}
        </Note>
      ) : null}
      {rows.length === 0 ? (
        <EmptyTabContent
          description={scopeText}
          title="No <img> elements in this story"
        />
      ) : (
        <>
          <FilterBar aria-label="Show images" role="group">
            {filterOrder.map((status) => {
              const pressed = shown.includes(status);
              const count = rows.filter((row) => row.status === status).length;
              return (
                <ToggleButton
                  ariaLabel={false}
                  key={status}
                  onClick={() => flip(status)}
                  pressed={pressed}
                >
                  {filterLabels[status]} ({count})
                </ToggleButton>
              );
            })}
          </FilterBar>
          {hidden ? (
            <Note>
              {hidden}.
              <Button ariaLabel={false} onClick={() => onShown(filterOrder)}>
                Show all
              </Button>
            </Note>
          ) : null}
          {visible.length === 0 ? null : (
            <Table>
              <Hidden as="caption">Images by resolution status</Hidden>
              <thead>
                <tr>
                  <th scope="col">Status</th>
                  <th scope="col">Image</th>
                  <th className="number" scope="col">
                    Width
                  </th>
                  <th className="number" scope="col">
                    Height
                  </th>
                  <th scope="col">Details</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const open = expanded.has(row.id);
                  const detailsId = `${ADDON_ID}-details-${row.id}`;
                  const entry = entries.get(row.id);
                  return (
                    <React.Fragment key={row.id}>
                      <tr data-image-id={row.id}>
                        <td>
                          <Status status={row.status}>
                            <span aria-hidden="true">{statusSymbols[row.status]} </span>
                            {row.label}
                          </Status>
                        </td>
                        <td>{row.source}</td>
                        <td className="number">{row.width}</td>
                        <td className="number">{row.height}</td>
                        <td>
                          {row.explanation}
                          <RowActions>
                            <Button
                              aria-controls={open ? detailsId : undefined}
                              aria-expanded={open}
                              ariaLabel={false}
                              onClick={() => toggle(row.id)}
                            >
                              {open ? 'Hide details' : 'Show details'}
                              <Hidden> for {row.source}</Hidden>
                            </Button>
                            <ToggleButton
                              ariaLabel={false}
                              onClick={() => highlight(row.id)}
                              pressed={selectedId === row.id}
                            >
                              Highlight<Hidden> {row.source}</Hidden>
                            </ToggleButton>
                          </RowActions>
                        </td>
                      </tr>
                      {open && entry ? (
                        <tr data-details-for={row.id} id={detailsId}>
                          <td colSpan={5}>
                            <DetailList>
                              {toDetails(entry).map((detail) => (
                                <React.Fragment key={detail.label}>
                                  <dt>{detail.label}</dt>
                                  <dd>{detail.value}</dd>
                                </React.Fragment>
                              ))}
                            </DetailList>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </Table>
          )}
        </>
      )}
    </PanelWrapper>
  );
}

// What the results panel shows, derived from a report message. Pure: no DOM, no
// Storybook, no React.

import type { FormatInfo, FormatProvenance } from './measurement/format.ts';
import {
  candidateText,
  formatDpr,
  formatPercent,
  isNotRendered,
  type Report,
  type ReportEntry,
} from './measurement/report.ts';
import type { ResourceProvenance } from './measurement/resource.ts';
import type { Size } from './measurement/types.ts';
import type { Uninspected } from './measurement/uninspected.ts';
import type { OffReason, ReportMessage } from './messages.ts';
import type { LabelMode } from './settings.ts';
import { oneDecimal, plural } from './util.ts';

export type RowStatus =
  | 'error'
  | 'not-applicable'
  | 'not-rendered'
  | 'pass'
  | 'unassessed'
  | 'warning';

export interface Row {
  readonly explanation: string;
  /** Height resolution ratio, e.g. `150%`; empty when not measured. */
  readonly height: string;
  readonly id: string;
  /** Short status text, never colour alone: `Undersized error`, `Loading`, … */
  readonly label: string;
  /**
   * The selected source's file name, or the whole URL for data: URLs; with its query
   * or its place in the document when another row has the same name.
   */
  readonly source: string;
  readonly status: RowStatus;
  readonly width: string;
}

/** What the panel shows for the current story. */
export type PanelView =
  | { readonly kind: 'off'; readonly reason: Exclude<OffReason, 'teardown'> }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'measuring' }
  | { readonly error: string; readonly kind: 'error' }
  | { readonly kind: 'report'; readonly report: Report; readonly rows: readonly Row[] };

const unassessedLabels: Record<string, string> = {
  broken: 'Broken',
  deferred: 'Not loaded (lazy)',
  hidden: 'Hidden',
  loading: 'Loading',
  'no-source': 'No source',
  'not-applicable': 'Scalable',
  unavailable: 'Unavailable',
  'zero-size': 'Zero size',
};

/** The longest query a source name keeps whole, with its `?`. */
const maxQuery = 20;

/**
 * The last path segment of a URL, without query unless `withQuery` (shortened to
 * `maxQuery` characters); long data: URLs are shortened.
 */
export function sourceName(url: string, withQuery = false): string {
  if (url.startsWith('data:')) {
    return url.length > 40 ? `${url.slice(0, 37)}…` : url;
  }
  try {
    const { pathname, search } = new URL(url);
    const name = decodeURIComponent(pathname.split('/').pop() || pathname);
    if (!withQuery) {
      return name;
    }
    return search.length > maxQuery
      ? `${name}${search.slice(0, maxQuery)}…`
      : name + search;
  } catch {
    return url;
  }
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The selected source, else the declared one (not selected yet), else none (''). */
function rowSource(entry: ReportEntry): {
  readonly selected: boolean;
  readonly url: string;
} {
  const { measurement } = entry;
  if (measurement.currentSrc) {
    return { selected: true, url: measurement.currentSrc };
  }
  const declared =
    measurement.status === 'measured' ? undefined : measurement.declaredSrc;
  return { selected: false, url: declared ?? '' };
}

/** A name with its notes in one bracket: `avatar.png (image 2 of 5, not selected yet)`. */
function withNotes(name: string, notes: readonly (string | false)[]): string {
  const shown = notes.filter((note) => note !== false);
  return shown.length > 0 ? `${name} (${shown.join(', ')})` : name;
}

/** How long an image may load before the panel calls it possibly stalled. */
export const stalledAfterMs = 5000;

/**
 * For an image that has been loading for `stalledAfterMs` or longer at `now`, a note
 * that says so and where to look; otherwise undefined.
 */
export function stalledText(
  entry: ReportEntry,
  now: number | undefined,
): string | undefined {
  const { measurement } = entry;
  if (
    now === undefined ||
    measurement.status !== 'loading' ||
    measurement.loadingSince === undefined
  ) {
    return undefined;
  }
  const elapsed = now - measurement.loadingSince;
  if (elapsed < stalledAfterMs) {
    return undefined;
  }
  return (
    `Still loading after ${Math.floor(elapsed / 1000)} s. If it does not finish, check ` +
    "the browser's network panel: the request may be slow, stalled or blocked."
  );
}

/** Whether any image is loading, so elapsed times need a clock. */
export const hasLoading = (report: Report): boolean =>
  report.entries.some((entry) => entry.measurement.status === 'loading');

function unassessedStatus(entry: ReportEntry): RowStatus {
  if (entry.kind === 'not-applicable') {
    return 'not-applicable';
  }
  return isNotRendered(entry) ? 'not-rendered' : 'unassessed';
}

export function toRow(entry: ReportEntry, now?: number): Row {
  const { selected, url } = rowSource(entry);
  const source = url ? withNotes(sourceName(url), [!selected && 'not selected yet']) : '';
  if (entry.kind === 'assessed') {
    const { assessment, measurement } = entry;
    const { severity } = assessment;
    const label =
      severity === 'pass' ? 'Pass' : `${capitalize(assessment.direction)} ${severity}`;
    return {
      explanation: assessment.explanation,
      height: formatPercent(measurement.ratios.ratios.height),
      id: entry.id,
      label,
      source,
      status: severity,
      width: formatPercent(measurement.ratios.ratios.width),
    };
  }
  return {
    explanation: stalledText(entry, now) ?? entry.explanation,
    height: '',
    id: entry.id,
    label: unassessedLabels[entry.code] ?? entry.code,
    source,
    status: unassessedStatus(entry),
    width: '',
  };
}

// Findings first, then images without an assessment (kept conspicuous), then the rest.
const order: Record<RowStatus, number> = {
  error: 0,
  'not-applicable': 3,
  'not-rendered': 5,
  pass: 4,
  unassessed: 2,
  warning: 1,
};

/**
 * Rows in display order; document order within one status. Every row gets a name of
 * its own, also for its buttons' accessible names: a file name that repeats keeps its
 * query (`photo.jpg?w=400`), and one that still repeats, or an image without any
 * source, is named by its place in the document (`image 3 of 12`).
 */
export function toRows(report: Report, now?: number): Row[] {
  const { entries } = report;
  const sources = entries.map(rowSource);
  const repeats = (names: readonly string[], name: string): boolean =>
    names.filter((other) => other === name).length > 1;
  const plain = sources.map(({ url }) => (url ? sourceName(url) : ''));
  const names = plain.map((name, index) =>
    name && repeats(plain, name) ? sourceName(sources[index]?.url ?? '', true) : name,
  );
  return entries
    .map((entry, index) => {
      const name = names[index] ?? '';
      const place = `image ${index + 1} of ${entries.length}`;
      const selected = sources[index]?.selected ?? false;
      const source = name
        ? withNotes(name, [
            repeats(names, name) && place,
            !selected && 'not selected yet',
          ])
        : `${place} (no source)`;
      return { index, row: { ...toRow(entry, now), source } };
    })
    .sort((a, b) => order[a.row.status] - order[b.row.status] || a.index - b.index)
    .map(({ row }) => row);
}

export function panelView(
  message: ReportMessage | undefined,
  storyId: string,
  now?: number,
): PanelView {
  if (!message || message.storyId !== storyId) {
    return { kind: 'waiting' };
  }
  if (message.state === 'off') {
    // Leaving a story: the next story's message follows.
    return message.reason === 'teardown'
      ? { kind: 'waiting' }
      : { kind: 'off', reason: message.reason };
  }
  if (message.state === 'error') {
    return { error: message.error, kind: 'error' };
  }
  if (message.state === 'measuring') {
    return { kind: 'measuring' };
  }
  return { kind: 'report', report: message.report, rows: toRows(message.report, now) };
}

/**
 * The panel's context line: `DPR 2 · viewport 1280 × 800 · 6 images: 2 errors, …`.
 */
export function contextText(report: Report): string {
  const { dpr, viewport } = report.context;
  const { summary } = report;
  const parts = [
    plural(summary.error, 'error'),
    plural(summary.warning, 'warning'),
    `${summary.unassessed} unassessed`,
    `${summary.notApplicable} not applicable`,
    `${summary.pass} passing`,
    `${summary.notRendered} not rendered`,
  ];
  return (
    `DPR ${formatDpr(dpr)} · viewport ${viewport.width} × ${viewport.height} · ` +
    `${plural(summary.total, 'image')}: ${parts.join(', ')}`
  );
}

/** Errors, warnings and broken images for the current story, for the tab badge. */
export function findingCount(
  message: ReportMessage | undefined,
  storyId: string,
): number {
  if (!message || message.storyId !== storyId || message.state !== 'on') {
    return 0;
  }
  const { entries, summary } = message.report;
  const broken = entries.filter(
    (entry) => entry.kind === 'unassessed' && entry.code === 'broken',
  ).length;
  return summary.error + summary.warning + broken;
}

/** One line of an image's details: a term and its description. */
export interface Detail {
  readonly label: string;
  readonly value: string;
}

/** `400 × 200`, rounded to at most one decimal. */
export const formatSize = (size: Size): string =>
  `${oneDecimal(size.width)} × ${oneDecimal(size.height)}`;

const resourceProvenance: Record<ResourceProvenance, string> = {
  bitmap: 'decoded image',
  natural: 'natural size',
  'srcset-descriptor': 'srcset descriptor',
};

const formatProvenance: Record<FormatProvenance, string> = {
  blob: 'blob URL',
  'data-url': 'data URL',
  extension: 'file extension',
  'no-intrinsic-size': 'no intrinsic size',
  none: 'no signal',
  'resource-timing': 'response type',
  'source-type': '<source type>',
};

function formatText(format: FormatInfo): string {
  const kind = format.kind === 'unknown' ? 'Unknown format' : capitalize(format.kind);
  const type = format.mimeType ? ` (${format.mimeType})` : '';
  return `${kind}${type}, from ${formatProvenance[format.provenance]}, ${format.reliability}`;
}

/**
 * Everything the panel can say about one image, in reading order. Nothing here is
 * shown only on hover.
 */
export function toDetails(entry: ReportEntry): Detail[] {
  const { measurement } = entry;
  const source = measurement.currentSrc || 'none';
  if (entry.kind !== 'assessed') {
    const declared = entry.measurement.declaredSrc;
    const details: Detail[] = [
      {
        label: 'Source',
        value:
          !measurement.currentSrc && declared
            ? `${declared} (declared in the markup; the browser has not selected a source yet)`
            : source,
      },
      { label: 'Status', value: entry.explanation },
    ];
    if (entry.measurement.format) {
      details.push({ label: 'Format', value: formatText(entry.measurement.format) });
    }
    return details;
  }
  const m = entry.measurement;
  const { ratios, required, suggested } = m.ratios;
  const details: Detail[] = [
    { label: 'Source', value: source },
    { label: 'Format', value: formatText(m.format) },
    {
      label: 'Painted size',
      value: `${formatSize(m.painted.scaled)} CSS px (object-fit: ${m.objectFit})`,
    },
  ];
  if (m.fit.cropped) {
    details.push({
      label: 'Visible crop',
      value:
        `${formatSize(m.painted.visible)} CSS px, showing ` +
        `${formatSize(m.visibleResource)} of the resource's ${formatSize(m.resource.size)} px`,
    });
  }
  details.push(
    {
      label: 'Resource size',
      value:
        `${formatSize(m.resource.size)} px, from ${resourceProvenance[m.resource.provenance]}` +
        `, ${m.resource.reliability}`,
    },
    { label: `Needed at DPR ${formatDpr(m.dpr)}`, value: `${formatSize(required)} px` },
    {
      label: 'Resolution',
      value: `width ${formatPercent(ratios.width)}, height ${formatPercent(ratios.height)}`,
    },
    {
      label: `Suggested at DPR ${formatDpr(m.dpr)}`,
      value: `${formatSize(suggested)} px (a 100% match)`,
    },
    ...(m.selection
      ? [
          {
            label: 'Selection',
            value:
              `${candidateText(m.selection.closer)} would cover the ` +
              `${oneDecimal(required.width)} px width needed. ` +
              (m.selection.sizesMissing
                ? 'The srcset has no sizes attribute, so browsers assume the image is as ' +
                  'wide as the viewport (100vw). Add sizes that match the rendered width.'
                : 'The browser kept a larger image: Chromium-based browsers reuse a ' +
                  'larger candidate already loaded in this page (for example by another ' +
                  'story), and some browsers keep a larger one when the viewport shrinks. ' +
                  'Reload the page for a fresh selection; if it stays, check that sizes ' +
                  'matches the rendered width.'),
          },
        ]
      : []),
    {
      label: 'Reliability',
      value:
        m.reliability === 'reliable'
          ? 'Reliable'
          : `Estimate: ${m.reliabilityNotes.join(' ')}`,
    },
    { label: 'Assessment', value: entry.assessment.explanation },
  );
  return details;
}

/** Filter categories, in display order. */
export const filterOrder: readonly RowStatus[] = [
  'error',
  'warning',
  'unassessed',
  'not-applicable',
  'pass',
  'not-rendered',
];

export const filterLabels: Record<RowStatus, string> = {
  error: 'Errors',
  'not-applicable': 'Not applicable',
  'not-rendered': 'Not rendered',
  pass: 'Passing',
  unassessed: 'Unassessed',
  warning: 'Warnings',
};

/**
 * Findings and unfinished images by default; passing, scalable and not rendered images
 * hidden.
 */
export const defaultFilter: readonly RowStatus[] = ['error', 'warning', 'unassessed'];

/** Rows of the shown statuses, in their existing order. */
export function filterRows(rows: readonly Row[], shown: readonly RowStatus[]): Row[] {
  return rows.filter((row) => shown.includes(row.status));
}

const hiddenNouns: Record<RowStatus, readonly [string, string]> = {
  error: ['error', 'errors'],
  'not-applicable': ['not applicable', 'not applicable'],
  'not-rendered': ['not rendered', 'not rendered'],
  pass: ['passing', 'passing'],
  unassessed: ['unassessed', 'unassessed'],
  warning: ['warning', 'warnings'],
};

/**
 * What the filter hides, e.g. `2 passing and 1 not applicable images hidden`, or
 * undefined when nothing is hidden.
 */
export function hiddenText(
  rows: readonly Row[],
  shown: readonly RowStatus[],
): string | undefined {
  const parts: string[] = [];
  let total = 0;
  for (const status of filterOrder) {
    if (shown.includes(status)) {
      continue;
    }
    const count = rows.filter((row) => row.status === status).length;
    if (count > 0) {
      const [one, many] = hiddenNouns[status];
      parts.push(plural(count, one, many));
      total += count;
    }
  }
  if (total === 0) {
    return undefined;
  }
  const list =
    parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return `${list} ${total === 1 ? 'image' : 'images'} hidden by the filter`;
}

/** How long the panel waits for a first message before it suspects the setup. */
export const noPreviewAfterMs = 5000;

/**
 * What the panel says while it waits for the story. `heard` is whether the preview has
 * sent anything at all. With CSF factories the addon's preview part runs only when it
 * is in `definePreview`'s addons; without it, nothing ever comes, so after
 * `noPreviewAfterMs` the panel says where to look.
 */
export function waitingText(
  heard: boolean,
  waitedMs: number,
): { readonly description?: string; readonly title: string } {
  if (heard || waitedMs < noPreviewAfterMs) {
    return { title: 'Waiting for the story' };
  }
  return {
    description:
      "Is the addon in your preview's addons? With CSF factories, add it to " +
      'definePreview({ addons: [imageResolution()] }) in .storybook/preview, ' +
      "imported from 'storybook-addon-image-resolution'.",
    title: 'No report from the preview',
  };
}

/** What the panel says while inspection is off, by reason. */
export const offTexts: Record<
  Exclude<OffReason, 'teardown'>,
  { readonly description: string; readonly title: string }
> = {
  disabled: {
    description: 'parameters.imageResolution.disable is set for this story.',
    title: 'Image resolution inspection is disabled for this story',
  },
  docs: {
    description: "Open the story's canvas to inspect its images.",
    title: 'Image resolution inspection runs in the story view only',
  },
  'not-enabled': {
    description:
      'Enable it with parameters.imageResolution.defaults.enabled or the imageResolution global.',
    title: 'Image resolution inspection is off',
  },
};

/** Image content v1 never inspects and cannot count. */
export const scopeText =
  'CSS background images and images in closed shadow roots are not inspected.';

/**
 * What was found but not inspected, e.g. `Not inspected: 3 images in 2 web
 * components (shadow DOM), 1 iframe.`, or undefined when nothing was found.
 */
export function uninspectedText(u: Uninspected): string | undefined {
  const parts: string[] = [];
  if (u.shadowImages > 0) {
    parts.push(
      `${plural(u.shadowImages, 'image', 'images')} in ` +
        `${plural(u.shadowHosts, 'web component', 'web components')} (shadow DOM)`,
    );
  }
  if (u.frames > 0) {
    parts.push(plural(u.frames, 'iframe', 'iframes'));
  }
  if (u.videoPosters > 0) {
    parts.push(plural(u.videoPosters, 'video poster', 'video posters'));
  }
  if (u.svgImages > 0) {
    parts.push(plural(u.svgImages, 'SVG <image> element', 'SVG <image> elements'));
  }
  if (u.imageInputs > 0) {
    parts.push(plural(u.imageInputs, 'image button', 'image buttons'));
  }
  return parts.length > 0 ? `Not inspected: ${parts.join(', ')}.` : undefined;
}

/** Status symbols, shown with the text so colour is never the only signal. */
export const statusSymbols: Record<RowStatus, string> = {
  error: '✕',
  'not-applicable': '–',
  'not-rendered': '∅',
  pass: '✓',
  unassessed: '?',
  warning: '!',
};

/**
 * The compact overlay label: the symbol and the deciding axis's ratio for an
 * assessed image (`✕ 200%`), else the symbol and the short status (`? Loading`).
 */
export function overlayLabel(
  entry: ReportEntry,
  labels: LabelMode = 'ratio',
): {
  status: RowStatus;
  symbol: string;
  text: string;
} {
  const row = toRow(entry);
  const symbol = statusSymbols[row.status];
  if (entry.kind === 'assessed') {
    const { ratios } = entry.measurement.ratios;
    if (labels === 'axes') {
      const text = `${symbol} W ${formatPercent(ratios.width)} H ${formatPercent(ratios.height)}`;
      return { status: row.status, symbol, text };
    }
    const ratio = ratios[entry.assessment.axis];
    return { status: row.status, symbol, text: `${symbol} ${formatPercent(ratio)}` };
  }
  return { status: row.status, symbol, text: `${symbol} ${row.label}` };
}

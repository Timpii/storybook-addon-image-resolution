import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AssessedEntry } from '../src/measurement/report.ts';
import { buildReport } from '../src/measurement/report.ts';
import type { ReportMessage } from '../src/messages.ts';
import {
  contextText,
  defaultFilter,
  filterOrder,
  filterRows,
  findingCount,
  formatSize,
  hasLoading,
  hiddenText,
  offTexts,
  overlayLabel,
  panelView,
  sourceName,
  stalledAfterMs,
  stalledText,
  toDetails,
  toRow,
  toRows,
  uninspectedText,
  waitingText,
} from '../src/panel-model.ts';
import { context, measuredImage, unmeasured } from './builders.ts';

// At DPR 2: 400 px painted at 400 px wide is 50% (error), 800 at 400 is 100% (pass),
// 1600 at 400 is 200% (error, oversized), 600 at 400 is 75% (warning: below 80%,
// above 66.7%).
const report = buildReport(
  [
    {
      id: 'img-1',
      measurement: measuredImage(
        { height: 400, width: 800 },
        { height: 200, width: 400 },
      ),
    },
    { id: 'img-2', measurement: unmeasured('loading', 'Image is still loading.') },
    {
      id: 'img-3',
      measurement: measuredImage(
        { height: 200, width: 400 },
        { height: 100, width: 400 },
      ),
    },
    {
      id: 'img-4',
      measurement: unmeasured(
        'not-applicable',
        'Scalable sources have no fixed resolution.',
      ),
    },
    {
      id: 'img-5',
      measurement: measuredImage(
        { height: 400, width: 600 },
        { height: 200, width: 400 },
        2,
        'https://example.test/a/b/photo%20one.jpg?v=2',
      ),
    },
    {
      id: 'img-6',
      measurement: measuredImage(
        { height: 800, width: 1600 },
        { height: 200, width: 400 },
      ),
    },
  ],
  context,
  4,
);

const on = (storyId: string): ReportMessage => ({
  report,
  sequence: 1,
  session: 's',
  state: 'on',
  storyId,
});

describe('toRows', () => {
  it('puts errors, warnings, unassessed, not applicable, then passes first; document order within', () => {
    assert.deepEqual(
      toRows(report).map((row) => [row.id, row.status, row.label]),
      [
        ['img-3', 'error', 'Undersized error'],
        ['img-6', 'error', 'Oversized error'],
        ['img-5', 'warning', 'Undersized warning'],
        ['img-2', 'unassessed', 'Loading'],
        ['img-4', 'not-applicable', 'Scalable'],
        ['img-1', 'pass', 'Pass'],
      ],
    );
  });

  it('formats both axes and keeps the explanation', () => {
    const row = toRows(report).find((r) => r.id === 'img-3');
    assert.equal(row?.width, '50%');
    assert.equal(row?.height, '100%');
    assert.match(row?.explanation ?? '', /^Undersized: width is 50%/);
    const loading = toRows(report).find((r) => r.id === 'img-2');
    assert.equal(loading?.width, '');
    assert.equal(loading?.explanation, 'Image is still loading.');
  });
});

describe('sourceName', () => {
  it('shows the file name without query, decoded', () => {
    assert.equal(
      sourceName('https://example.test/a/b/photo%20one.jpg?v=2'),
      'photo one.jpg',
    );
  });

  it('shortens long data: URLs and keeps short ones', () => {
    assert.equal(sourceName('data:image/png;base64,AAAA'), 'data:image/png;base64,AAAA');
    assert.equal(sourceName(`data:image/png;base64,${'A'.repeat(100)}`).length, 38);
  });

  it('falls back to the input for empty or invalid URLs', () => {
    assert.equal(sourceName(''), '');
    assert.equal(sourceName('https://example.test/'), '/');
  });
});

describe('panelView and findingCount', () => {
  it('waits without a message or with one for another story', () => {
    assert.deepEqual(panelView(undefined, 'a'), { kind: 'waiting' });
    assert.deepEqual(panelView(on('b'), 'a'), { kind: 'waiting' });
    assert.equal(findingCount(on('b'), 'a'), 0);
  });

  it('is off for an off message, with its reason', () => {
    for (const reason of ['disabled', 'docs', 'not-enabled'] as const) {
      const off: ReportMessage = {
        reason,
        sequence: 2,
        session: 's',
        state: 'off',
        storyId: 'a',
      };
      assert.deepEqual(panelView(off, 'a'), { kind: 'off', reason });
      assert.equal(findingCount(off, 'a'), 0);
      assert.ok(offTexts[reason].title.length > 0);
    }
  });

  it('waits while a story is being left', () => {
    const off: ReportMessage = {
      reason: 'teardown',
      sequence: 2,
      session: 's',
      state: 'off',
      storyId: 'a',
    };
    assert.deepEqual(panelView(off, 'a'), { kind: 'waiting' });
  });

  it('is measuring from the start of inspection until the first report', () => {
    const measuring: ReportMessage = {
      sequence: 2,
      session: 's',
      state: 'measuring',
      storyId: 'a',
    };
    assert.deepEqual(panelView(measuring, 'a'), { kind: 'measuring' });
    assert.equal(findingCount(measuring, 'a'), 0);
  });

  it('counts broken images in the badge, not images that are not rendered', () => {
    const message: ReportMessage = {
      report: buildReport(
        [
          { id: 'a', measurement: unmeasured('broken', 'Failed to load.') },
          { id: 'b', measurement: unmeasured('hidden', 'The image is not rendered.') },
          { id: 'c', measurement: unmeasured('loading', 'Image is still loading.') },
        ],
        context,
        1,
      ),
      sequence: 2,
      session: 's',
      state: 'on',
      storyId: 'a',
    };
    assert.equal(findingCount(message, 'a'), 1);
  });

  it('shows a failed inspection, without findings', () => {
    const failed: ReportMessage = {
      error: 'TypeError: x',
      sequence: 2,
      session: 's',
      state: 'error',
      storyId: 'a',
    };
    assert.deepEqual(panelView(failed, 'a'), { error: 'TypeError: x', kind: 'error' });
    assert.equal(findingCount(failed, 'a'), 0);
  });

  it('shows the report and counts errors and warnings', () => {
    const view = panelView(on('a'), 'a');
    assert.equal(view.kind, 'report');
    assert.equal(view.kind === 'report' ? view.rows.length : -1, 6);
    assert.equal(findingCount(on('a'), 'a'), 3);
  });
});

describe('toDetails', () => {
  const assessed = (id: string): AssessedEntry => {
    const entry = report.entries.find((e) => e.id === id);
    if (entry?.kind !== 'assessed') {
      throw new Error(`${id} is not assessed`);
    }
    return entry;
  };

  it('lists every measurement of an assessed image, in order', () => {
    assert.deepEqual(toDetails(assessed('img-3')), [
      { label: 'Source', value: 'https://example.test/image.png' },
      { label: 'Format', value: 'Raster (image/png), from response type, reliable' },
      { label: 'Painted size', value: '400 × 100 CSS px (object-fit: fill)' },
      { label: 'Resource size', value: '400 × 200 px, from decoded image, reliable' },
      { label: 'Needed at DPR 2', value: '800 × 200 px' },
      { label: 'Resolution', value: 'width 50%, height 100%' },
      { label: 'Suggested at DPR 2', value: '800 × 200 px (a 100% match)' },
      { label: 'Reliability', value: 'Reliable' },
      {
        label: 'Assessment',
        value:
          'Undersized: width is 50% of the 800 px needed at DPR 2, below the 66.7% error threshold.',
      },
    ]);
  });

  it('shows the DPR rounded, as everywhere', () => {
    const base = assessed('img-3');
    const dpr = 1.100000023841858;
    const entry: AssessedEntry = { ...base, measurement: { ...base.measurement, dpr } };
    const labels = toDetails(entry).map((detail) => detail.label);
    assert.ok(labels.includes('Needed at DPR 1.1'), labels.join(' | '));
    assert.ok(labels.includes('Suggested at DPR 1.1'), labels.join(' | '));
    assert.match(
      contextText({ ...report, context: { ...report.context, dpr } }),
      /^DPR 1\.1 · viewport 1280 × 800 · \d+ images: /,
    );
  });

  it('adds the visible crop and estimate notes when they apply', () => {
    const base = assessed('img-1');
    const entry: AssessedEntry = {
      ...base,
      measurement: {
        ...base.measurement,
        fit: {
          cropped: true,
          scaled: { height: 200, width: 400 },
          visible: { height: 200, width: 300 },
        },
        objectFit: 'cover',
        painted: {
          scaled: { height: 200, width: 400 },
          visible: { height: 200, width: 300 },
        },
        reliability: 'estimate',
        reliabilityNotes: ['Resource size estimated from srcset-descriptor.'],
        resource: {
          provenance: 'srcset-descriptor',
          reliability: 'estimate',
          size: { height: 400, width: 800 },
        },
        visibleResource: { height: 400, width: 600 },
      },
    };
    const details = toDetails(entry);
    assert.deepEqual(
      details.find((d) => d.label === 'Visible crop'),
      {
        label: 'Visible crop',
        value: "300 × 200 CSS px, showing 600 × 400 of the resource's 800 × 400 px",
      },
    );
    assert.equal(
      details.find((d) => d.label === 'Resource size')?.value,
      '800 × 400 px, from srcset descriptor, estimate',
    );
    assert.equal(
      details.find((d) => d.label === 'Reliability')?.value,
      'Estimate: Resource size estimated from srcset-descriptor.',
    );
    assert.equal(
      details
        .find((d) => d.label === 'Painted size')
        ?.value.endsWith('(object-fit: cover)'),
      true,
    );
  });

  it('explains unassessed images and shows a known format', () => {
    const loading = report.entries.find((e) => e.id === 'img-2');
    assert.ok(loading);
    assert.deepEqual(toDetails(loading), [
      { label: 'Source', value: 'none' },
      { label: 'Status', value: 'Image is still loading.' },
    ]);
    const scalable = buildReport(
      [
        {
          id: 'svg',
          measurement: {
            currentSrc: 'https://example.test/icon.svg',
            dpr: 2,
            format: {
              kind: 'scalable',
              mimeType: 'image/svg+xml',
              provenance: 'resource-timing',
              reliability: 'reliable',
            },
            reason: 'Scalable sources have no fixed resolution.',
            status: 'not-applicable',
          },
        },
      ],
      context,
      1,
    ).entries[0];
    assert.ok(scalable);
    assert.deepEqual(toDetails(scalable).at(-1), {
      label: 'Format',
      value: 'Scalable (image/svg+xml), from response type, reliable',
    });
  });
});

describe('formatSize', () => {
  it('rounds to at most one decimal', () => {
    assert.equal(formatSize({ height: 100.04, width: 133.333 }), '133.3 × 100');
  });
});

describe('filters', () => {
  const rows = toRows(report);

  it('shows findings and unassessed images by default', () => {
    assert.deepEqual(
      filterRows(rows, defaultFilter).map((row) => row.id),
      ['img-3', 'img-6', 'img-5', 'img-2'],
    );
  });

  it('says what the filter hides', () => {
    assert.equal(
      hiddenText(rows, defaultFilter),
      '1 not applicable and 1 passing images hidden by the filter',
    );
    assert.equal(
      hiddenText(rows, ['error', 'warning', 'unassessed', 'pass']),
      '1 not applicable image hidden by the filter',
    );
    assert.equal(
      hiddenText(rows, ['pass']),
      '2 errors, 1 warning, 1 unassessed and 1 not applicable images hidden by the filter',
    );
    assert.equal(hiddenText(rows, filterOrder), undefined);
  });

  it('shows nothing hidden when the hidden statuses have no rows', () => {
    const onlyErrors = rows.filter((row) => row.status === 'error');
    assert.equal(hiddenText(onlyErrors, defaultFilter), undefined);
  });
});

describe('images without a source', () => {
  const noSource = (id: string) =>
    buildReport(
      [
        {
          id,
          measurement: {
            currentSrc: '',
            declaredSrc: '',
            dpr: 1,
            reason: 'The image has no selected source.',
            status: 'no-source',
          },
        },
      ],
      context,
      1,
    ).entries[0];

  it('are named by their place in the document, so that each row has its own name', () => {
    const first = noSource('a');
    const second = noSource('b');
    assert.ok(first && second);
    const rows = toRows({ ...report, entries: [first, second] });
    assert.deepEqual(
      rows.map((row) => row.source),
      ['image 1 of 2 (no source)', 'image 2 of 2 (no source)'],
    );
  });
});

describe('waitingText', () => {
  it('only waits while the preview has reported, or briefly', () => {
    assert.deepEqual(waitingText(true, 60_000), { title: 'Waiting for the story' });
    assert.deepEqual(waitingText(false, 4999), { title: 'Waiting for the story' });
  });

  it('asks whether the addon is in the preview after a few seconds of silence', () => {
    const text = waitingText(false, 5000);
    assert.equal(text.title, 'No report from the preview');
    assert.match(text.description ?? '', /preview's addons/);
    assert.match(
      text.description ?? '',
      /definePreview\(\{ addons: \[imageResolution\(\)\] \}\)/,
    );
  });
});

describe('images that are not rendered', () => {
  const entries = buildReport(
    [
      { id: 'a', measurement: unmeasured('hidden', 'The image is not rendered.') },
      { id: 'b', measurement: unmeasured('zero-size', 'The content box has no area.') },
      { id: 'c', measurement: unmeasured('deferred', 'Not loaded yet.') },
      { id: 'd', measurement: unmeasured('broken', 'Failed to load.') },
    ],
    context,
    1,
  );

  it('have a status of their own, kept out of the default view', () => {
    const rows = toRows(entries);
    assert.deepEqual(
      rows.map((row) => [row.id, row.status, row.label]),
      [
        ['d', 'unassessed', 'Broken'],
        ['a', 'not-rendered', 'Hidden'],
        ['b', 'not-rendered', 'Zero size'],
        ['c', 'not-rendered', 'Not loaded (lazy)'],
      ],
    );
    assert.deepEqual(
      filterRows(rows, defaultFilter).map((row) => row.id),
      ['d'],
    );
    assert.equal(filterOrder.at(-1), 'not-rendered');
    assert.equal(
      hiddenText(rows, defaultFilter),
      '3 not rendered images hidden by the filter',
    );
  });

  it('are counted on their own in the context line', () => {
    assert.match(contextText(entries), /4 images: .*1 unassessed, .*3 not rendered$/);
  });
});

describe('rows for the same file', () => {
  const image = (id: string, url: string, painted = 400) => ({
    id,
    measurement: measuredImage(
      { height: 400, width: 800 },
      { height: painted / 2, width: painted },
      2,
      url,
    ),
  });
  const sources = (entries: ReturnType<typeof image>[]): string[] =>
    toRows(buildReport(entries, context, 1))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((row) => row.source);

  it('keeps a short query when it tells them apart', () => {
    assert.deepEqual(
      sources([
        image('img-1', 'https://example.test/photo.jpg?w=400'),
        image('img-2', 'https://example.test/photo.jpg?w=800'),
        image('img-3', 'https://example.test/other.jpg?w=800'),
      ]),
      ['photo.jpg?w=400', 'photo.jpg?w=800', 'other.jpg'],
    );
  });

  it('shortens a long query', () => {
    assert.equal(
      sourceName('https://example.test/photo.jpg?width=400&quality=80&format=auto', true),
      'photo.jpg?width=400&quality=8…',
    );
  });

  it('adds the place in the document when the name still repeats', () => {
    assert.deepEqual(
      sources([
        image('img-1', 'https://example.test/avatar.png'),
        image('img-2', 'https://example.test/photo.jpg', 200),
        image('img-3', 'https://example.test/avatar.png', 800),
        image('img-4', 'https://example.test/b/avatar.png'),
      ]),
      [
        'avatar.png (image 1 of 4)',
        'photo.jpg',
        'avatar.png (image 3 of 4)',
        'avatar.png (image 4 of 4)',
      ],
    );
  });

  it('gives the place and the not-selected note in one bracket', () => {
    const lazy = {
      id: 'img-2',
      measurement: {
        currentSrc: '',
        declaredSrc: 'https://example.test/avatar.png',
        dpr: 2,
        reason: 'Not loaded yet.',
        status: 'deferred' as const,
      },
    };
    const rows = toRows(
      buildReport([image('img-1', 'https://example.test/avatar.png'), lazy], context, 1),
    );
    assert.deepEqual(rows.map((row) => row.source).sort(), [
      'avatar.png (image 1 of 2)',
      'avatar.png (image 2 of 2, not selected yet)',
    ]);
  });
});

describe('declared sources', () => {
  const lazy = buildReport(
    [
      {
        id: 'lazy',
        measurement: {
          currentSrc: '',
          declaredSrc: 'https://example.test/photos/big.jpg',
          dpr: 1,
          reason: 'Not loaded yet: lazy image outside the visible area.',
          status: 'deferred',
        },
      },
    ],
    context,
    1,
  ).entries[0];

  it('names the declared source while none is selected', () => {
    assert.ok(lazy);
    const [row] = toRows({ ...report, entries: [lazy] });
    assert.equal(row?.source, 'big.jpg (not selected yet)');
    assert.equal(row?.label, 'Not loaded (lazy)');
    assert.equal(row?.status, 'not-rendered');
    assert.deepEqual(toDetails(lazy)[0], {
      label: 'Source',
      value:
        'https://example.test/photos/big.jpg (declared in the markup; the browser has not selected a source yet)',
    });
  });
});

describe('selection details', () => {
  const entry = (sizesMissing: boolean): AssessedEntry => {
    const measurement = {
      ...measuredImage({ height: 800, width: 1600 }, { height: 100, width: 200 }),
      selection: {
        closer: {
          descriptor: { kind: 'width', value: 400 } as const,
          url: 'https://example.test/r400.png',
        },
        sizesMissing,
      },
    };
    const built = buildReport([{ id: 'x', measurement }], context, 1).entries[0];
    assert.equal(built?.kind, 'assessed');
    return built as AssessedEntry;
  };
  const line = (e: AssessedEntry) =>
    toDetails(e).find((d) => d.label === 'Selection')?.value;

  it('blames a missing sizes attribute when there is none', () => {
    assert.equal(
      line(entry(true)),
      'r400.png (400w) would cover the 400 px width needed. The srcset has no sizes ' +
        'attribute, so browsers assume the image is as wide as the viewport (100vw). Add ' +
        'sizes that match the rendered width.',
    );
  });

  it('otherwise explains the kept larger image and suggests a reload', () => {
    assert.match(
      line(entry(false)) ?? '',
      /^r400\.png \(400w\) would cover the 400 px width needed\. The browser kept a larger image: Chromium-based browsers reuse/,
    );
    assert.match(line(entry(false)) ?? '', /Reload the page for a fresh selection/);
  });

  it('has no selection line without a hint', () => {
    const plain = report.entries.find((e) => e.id === 'img-1');
    assert.ok(plain);
    assert.equal(
      toDetails(plain).some((d) => d.label === 'Selection'),
      false,
    );
  });
});

describe('uninspectedText', () => {
  const none = {
    frames: 0,
    imageInputs: 0,
    shadowHosts: 0,
    shadowImages: 0,
    svgImages: 0,
    videoPosters: 0,
  };

  it('says nothing when nothing was skipped', () => {
    assert.equal(uninspectedText(none), undefined);
  });

  it('lists what was skipped, singular and plural', () => {
    assert.equal(
      uninspectedText({
        ...none,
        frames: 1,
        shadowHosts: 2,
        shadowImages: 3,
        videoPosters: 2,
      }),
      'Not inspected: 3 images in 2 web components (shadow DOM), 1 iframe, 2 video posters.',
    );
    assert.equal(
      uninspectedText({
        ...none,
        imageInputs: 1,
        shadowHosts: 1,
        shadowImages: 1,
        svgImages: 2,
      }),
      'Not inspected: 1 image in 1 web component (shadow DOM), 2 SVG <image> elements, 1 image button.',
    );
  });

  it('reports have nothing uninspected by default', () => {
    assert.deepEqual(report.uninspected, none);
  });
});

describe('stalled loading', () => {
  const loadingSince = 1_000_000;
  const entry = buildReport(
    [
      {
        id: 'slow',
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
  ).entries[0];

  it('says nothing before the threshold or without a clock', () => {
    assert.ok(entry);
    assert.equal(stalledText(entry, undefined), undefined);
    assert.equal(stalledText(entry, loadingSince + stalledAfterMs - 1), undefined);
    assert.equal(
      toRow(entry, loadingSince + 1000).explanation,
      'Image is still loading.',
    );
  });

  it('says how long and where to look from the threshold on', () => {
    assert.ok(entry);
    assert.equal(
      toRow(entry, loadingSince + 7_900).explanation,
      "Still loading after 7 s. If it does not finish, check the browser's network panel: " +
        'the request may be slow, stalled or blocked.',
    );
    assert.match(stalledText(entry, loadingSince + stalledAfterMs) ?? '', /after 5 s/);
  });

  it('knows whether a report has loading images', () => {
    assert.equal(hasLoading(report), true);
    assert.equal(hasLoading({ ...report, entries: [] }), false);
  });
});

describe('overlayLabel', () => {
  const label = (id: string) => {
    const entry = report.entries.find((e) => e.id === id);
    assert.ok(entry);
    return overlayLabel(entry);
  };

  it('shows the symbol and the deciding axis ratio for assessed images', () => {
    assert.deepEqual(label('img-3'), { status: 'error', symbol: '✕', text: '✕ 50%' });
    assert.deepEqual(label('img-6'), { status: 'error', symbol: '✕', text: '✕ 200%' });
    assert.deepEqual(label('img-5'), { status: 'warning', symbol: '!', text: '! 75%' });
    assert.deepEqual(label('img-1'), { status: 'pass', symbol: '✓', text: '✓ 100%' });
  });

  it('shows both axes with the axes mode, the status otherwise', () => {
    const axes = (id: string) => {
      const entry = report.entries.find((e) => e.id === id);
      assert.ok(entry);
      return overlayLabel(entry, 'axes').text;
    };
    assert.equal(axes('img-3'), '✕ W 50% H 100%');
    assert.equal(axes('img-2'), '? Loading');
  });

  it('shows the symbol and the short status otherwise', () => {
    assert.deepEqual(label('img-2'), {
      status: 'unassessed',
      symbol: '?',
      text: '? Loading',
    });
    assert.deepEqual(label('img-4'), {
      status: 'not-applicable',
      symbol: '–',
      text: '– Scalable',
    });
  });
});

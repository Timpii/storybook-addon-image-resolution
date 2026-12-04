// Report fixtures shared by the unit tests.
import type { MeasuredImage, UnmeasuredImage } from '../src/measurement/measure.ts';
import { resolutionRatios, type Thresholds } from '../src/measurement/ratio.ts';
import type { ReportContext } from '../src/measurement/report.ts';
import type { Size } from '../src/measurement/types.ts';

// Placeholder values for the tests only; defaults are deferred.
export const thresholds: Thresholds = {
  oversized: { error: 150, warning: 125 },
  undersized: { error: 100 / 1.5, warning: 80 },
};

export const context: ReportContext = {
  dpr: 2,
  thresholds,
  viewport: { height: 800, width: 1280 },
};

/** A measured image painted at `painted` CSS px from a resource of `resource` px. */
export function measuredImage(
  resource: Size,
  painted: Size,
  dpr = 2,
  currentSrc = 'https://example.test/image.png',
): MeasuredImage {
  return {
    box: {
      axisAligned: true,
      contentBox: painted,
      estimate: false,
      scale: { height: 1, width: 1 },
    },
    currentSrc,
    dpr,
    fit: { cropped: false, scaled: painted, visible: painted },
    format: {
      kind: 'raster',
      mimeType: 'image/png',
      provenance: 'resource-timing',
      reliability: 'reliable',
    },
    natural: resource,
    objectFit: 'fill',
    painted: { scaled: painted, visible: painted },
    ratios: resolutionRatios(resource, painted, dpr),
    reliability: 'reliable',
    reliabilityNotes: [],
    resource: { provenance: 'bitmap', reliability: 'reliable', size: resource },
    status: 'measured',
    visibleResource: resource,
  };
}

export function unmeasured(
  status: UnmeasuredImage['status'],
  reason: string,
): UnmeasuredImage {
  return { currentSrc: '', dpr: 2, reason, status };
}

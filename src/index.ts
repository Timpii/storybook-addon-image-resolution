import { definePreviewAddon } from 'storybook/internal/csf';
import * as addonAnnotations from './preview.ts';
import type { ImageResolutionInput, ImageResolutionParameters } from './settings.ts';

export type { InspectImagesOptions } from './measurement/automated.ts';
export { InspectionTimeoutError, inspectImages } from './measurement/automated.ts';
export type { ThresholdPair, Thresholds } from './measurement/ratio.ts';
export type {
  AssessedEntry,
  Axis,
  Report,
  ReportEntry,
  ReportSummary,
  ResolutionCode,
  UnassessedCode,
  UnassessedEntry,
} from './measurement/report.ts';
export type {
  ImageResolutionInput,
  ImageResolutionParameters,
  OverlayMode,
  ThresholdsInput,
} from './settings.ts';

/** Types for CSF factories: `definePreview({ addons: [imageResolution()] })`. */
export default function imageResolution() {
  return definePreviewAddon<{
    parameters: { imageResolution?: ImageResolutionParameters };
    globals: { imageResolution?: ImageResolutionInput };
  }>(addonAnnotations);
}

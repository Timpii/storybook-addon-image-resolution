// Shared shapes for the measurement prototype (PLAN.md step 2). The public report
// shape is designed in step 3; these types only need to be precise enough to prove
// the measurements in real browsers.

export interface Size {
  readonly height: number;
  readonly width: number;
}

/**
 * - `reliable`: measured from the browser's own data for the selected resource.
 * - `estimate`: derived from markup or heuristics that can be wrong.
 * - `unavailable`: no usable value.
 */
export type Reliability = 'estimate' | 'reliable' | 'unavailable';

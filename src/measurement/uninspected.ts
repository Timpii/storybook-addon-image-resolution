// Counts of image content that v1 does not inspect, so the panel can say why an
// image the user sees has no row (PLAN.md, "V1 scope"). Cheap DOM queries only.
// Closed shadow roots cannot be seen, and CSS background images would need the
// computed style of every element, so neither is counted.

export interface Uninspected {
  /** <iframe> and <frame> elements: their documents are not inspected. */
  readonly frames: number;
  /** <input type="image"> elements. */
  readonly imageInputs: number;
  /** Elements with an open shadow root that contains <img> elements. */
  readonly shadowHosts: number;
  /** <img> elements inside open shadow roots. */
  readonly shadowImages: number;
  /** SVG <image> elements. */
  readonly svgImages: number;
  /** <video poster> elements. */
  readonly videoPosters: number;
}

export const noneUninspected: Uninspected = {
  frames: 0,
  imageInputs: 0,
  shadowHosts: 0,
  shadowImages: 0,
  svgImages: 0,
  videoPosters: 0,
};

interface Counts {
  frames: number;
  imageInputs: number;
  shadowHosts: number;
  shadowImages: number;
  svgImages: number;
  videoPosters: number;
}

/** Adds the counts of one tree; returns its number of <img> elements in shadow roots. */
function walk(tree: ParentNode, counts: Counts, inShadow: boolean): number {
  counts.frames += tree.querySelectorAll('iframe, frame').length;
  counts.imageInputs += tree.querySelectorAll('input[type="image" i]').length;
  counts.svgImages += tree.querySelectorAll('svg image').length;
  counts.videoPosters += tree.querySelectorAll('video[poster]').length;
  let images = inShadow ? tree.querySelectorAll('img').length : 0;
  for (const element of tree.querySelectorAll('*')) {
    const shadow = element.shadowRoot;
    if (shadow) {
      const inside = walk(shadow, counts, true);
      if (inside > 0) {
        counts.shadowHosts += 1;
      }
      images += inside;
    }
  }
  return images;
}

export function countUninspected(root: ParentNode): Uninspected {
  const counts: Counts = { ...noneUninspected };
  counts.shadowImages = walk(root, counts, false);
  return counts;
}

// Painted size of an <img> content box, including transforms and CSS `zoom` on the
// element and its ancestors (docs/measurement-research.md, section 2).

import type { Size } from './types.ts';

export interface PaintedBox {
  /** False when a rotation, skew or 3D transform applies to the image. */
  readonly axisAligned: boolean;
  /** Content box in layout CSS pixels, before transforms and zoom. */
  readonly contentBox: Size;
  /**
   * True when the scale is a bounding-box estimate: skew, 3D, or a transform that
   * could not be read. Rotation and scale alone are measured exactly.
   */
  readonly estimate: boolean;
  /** Effective per-axis scale from transforms and CSS `zoom`. */
  readonly scale: Size;
}

const px = (value: string): number => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const epsilon = 1e-6;

/**
 * The parent in the flat tree, which layout and rendering follow: a slotted element's
 * slot, a shadow root's host, otherwise the parent element.
 */
export function flatParent(element: Element): Element | null {
  if (element.assignedSlot) {
    return element.assignedSlot;
  }
  if (element.parentElement) {
    return element.parentElement;
  }
  const parent = element.parentNode;
  return parent instanceof ShadowRoot ? parent.host : null;
}

function matrixIsAxisAligned(transform: string): boolean {
  if (transform === 'none' || transform === '') {
    return true;
  }
  const match = /^matrix(3d)?\(([^)]*)\)$/.exec(transform);
  if (!match?.[2]) {
    return false;
  }
  const values = match[2].split(',').map(Number);
  // 2D: matrix(a, b, c, d, e, f). Off-diagonal b and c rotate or skew.
  // 3D: column-major 4×4. Indices 1, 2, 4, 6, 8 and 9 rotate or skew; 3, 7 and 11
  // add perspective.
  const offDiagonal = match[1] ? [1, 2, 3, 4, 6, 7, 8, 9, 11] : [1, 2];
  return offDiagonal.every((index) => Math.abs(values[index] ?? 0) < epsilon);
}

function rotateIsNone(rotate: string): boolean {
  // The individual `rotate` property is not part of computed `transform`.
  return rotate === 'none' || rotate === '' || /^0(deg|rad|turn|grad)?$/.test(rotate);
}

function isAxisAligned(element: Element): boolean {
  for (let current: Element | null = element; current; current = flatParent(current)) {
    const style = getComputedStyle(current);
    if (!(matrixIsAxisAligned(style.transform) && rotateIsNone(style.rotate))) {
      return false;
    }
  }
  return true;
}

/**
 * The linear part (rotation, scale, skew) of every transform from the element up,
 * including the individual `rotate` and `scale` properties, or undefined when one
 * cannot be read (such as a `rotate` around another axis).
 */
function linearTransform(element: Element): DOMMatrix | undefined {
  let total = new DOMMatrix();
  for (let current: Element | null = element; current; current = flatParent(current)) {
    const style = getComputedStyle(current);
    // Applied in the order translate, rotate, scale, transform; translation and
    // transform-origin do not change the linear part.
    let local = new DOMMatrix();
    try {
      if (!rotateIsNone(style.rotate)) {
        local = local.multiply(new DOMMatrix(`rotate(${style.rotate})`));
      }
      if (style.scale !== 'none' && style.scale !== '') {
        const parts = style.scale.split(' ');
        const fn = parts.length === 3 ? 'scale3d' : 'scale';
        local = local.multiply(new DOMMatrix(`${fn}(${parts.join(',')})`));
      }
      if (style.transform !== 'none' && style.transform !== '') {
        local = local.multiply(new DOMMatrix(style.transform));
      }
    } catch {
      return undefined;
    }
    total = local.multiply(total);
  }
  return total;
}

/**
 * Per-axis scale under rotation and scaling: the lengths of the transformed axes.
 * CSS zoom is not in the matrix; it is the ratio of the real bounding box to the one
 * the matrix predicts. Undefined for skew, 3D or an unreadable transform.
 */
function rotatedScale(image: Element, borderBox: Size, rect: DOMRect): Size | undefined {
  const m = linearTransform(image);
  if (!m?.is2D) {
    return undefined;
  }
  const { a, b, c, d } = m;
  const x = Math.hypot(a, b);
  const y = Math.hypot(c, d);
  // Skew leaves the transformed axes non-perpendicular.
  if (x === 0 || y === 0 || Math.abs(a * c + b * d) > epsilon * x * y) {
    return undefined;
  }
  const predicted = Math.abs(a) * borderBox.width + Math.abs(c) * borderBox.height;
  if (predicted <= 0) {
    return undefined;
  }
  const zoom = rect.width / predicted;
  return { height: zoom * y, width: zoom * x };
}

/** Returns undefined when the image generates no box (for example `display: none`). */
export function measurePaintedBox(image: HTMLImageElement): PaintedBox | undefined {
  if (image.getClientRects().length === 0) {
    return undefined;
  }
  const style = getComputedStyle(image);
  const paddingX = px(style.paddingLeft) + px(style.paddingRight);
  const paddingY = px(style.paddingTop) + px(style.paddingBottom);
  const borderX = px(style.borderLeftWidth) + px(style.borderRightWidth);
  const borderY = px(style.borderTopWidth) + px(style.borderBottomWidth);
  const width = px(style.width);
  const height = px(style.height);
  const borderBox =
    style.boxSizing === 'border-box'
      ? { height, width }
      : { height: height + paddingY + borderY, width: width + paddingX + borderX };
  const contentBox = {
    height: Math.max(0, borderBox.height - paddingY - borderY),
    width: Math.max(0, borderBox.width - paddingX - borderX),
  };
  const rect = image.getBoundingClientRect();
  const boundingScale = {
    height: borderBox.height > 0 ? rect.height / borderBox.height : 1,
    width: borderBox.width > 0 ? rect.width / borderBox.width : 1,
  };
  if (isAxisAligned(image)) {
    return { axisAligned: true, contentBox, estimate: false, scale: boundingScale };
  }
  const rotated = rotatedScale(image, borderBox, rect);
  return rotated
    ? { axisAligned: false, contentBox, estimate: false, scale: rotated }
    : { axisAligned: false, contentBox, estimate: true, scale: boundingScale };
}

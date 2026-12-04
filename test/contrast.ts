// WCAG 2.x contrast for tests, without a dependency. Colours are `#rgb` or `#rrggbb`,
// as the overlay stylesheet writes them.

interface Rgb {
  readonly b: number;
  readonly g: number;
  readonly r: number;
}

export function parseColor(value: string): Rgb {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value.trim());
  const full = short
    ? `#${short
        .slice(1)
        .map((d) => d + d)
        .join('')}`
    : value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(full);
  if (!hex?.[1]) {
    throw new Error(`Unsupported colour: ${value}`);
  }
  const n = Number.parseInt(hex[1], 16);
  return { b: n & 255, g: (n >> 8) & 255, r: n >> 16 };
}

function luminance({ b, g, r }: Rgb): number {
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Contrast ratio of two opaque colours, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

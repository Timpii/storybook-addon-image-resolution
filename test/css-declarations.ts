// Every CSS declaration the addon writes: the panel's and the popover's styles (in both
// Storybook themes) and the overlay's stylesheet in the story. The CSS support tests
// check them against the browsers Storybook supports, as in the sibling addons.
import type { CSSObject } from 'storybook/theming';
import { convert, themes } from 'storybook/theming';
import { OVERLAY_STYLES } from '../src/overlay-styles.ts';
import * as ui from '../src/ui.ts';

export interface CssDeclaration {
  /** An at-rule around it, such as `@media (prefers-reduced-motion: reduce)`. */
  atRule?: string;
  property: string;
  selector: string;
  /** Where it comes from, for messages. */
  source: string;
  value: string;
}

// Emotion adds "px" to numbers, except for these properties (@emotion/unitless).
const UNITLESS = new Set([
  'animation-iteration-count',
  'aspect-ratio',
  'border-image-outset',
  'border-image-slice',
  'border-image-width',
  'box-flex',
  'box-flex-group',
  'box-ordinal-group',
  'column-count',
  'columns',
  'fill-opacity',
  'flex',
  'flex-grow',
  'flex-negative',
  'flex-order',
  'flex-positive',
  'flex-shrink',
  'flood-opacity',
  'font-weight',
  'grid-column',
  'grid-column-end',
  'grid-column-span',
  'grid-column-start',
  'grid-row',
  'grid-row-end',
  'grid-row-span',
  'grid-row-start',
  'line-clamp',
  'line-height',
  'opacity',
  'order',
  'orphans',
  'scale',
  'stop-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',
  'stroke-width',
  'tab-size',
  'widows',
  'z-index',
  'zoom',
]);

/** `fontSize` → `font-size`, as emotion writes it. */
function kebab(name: string): string {
  return name.startsWith('--')
    ? name
    : name.replaceAll(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/** Flattens an emotion style object, with nested selectors, into declarations. */
export function flatten(
  source: string,
  style: CSSObject,
  selector = '&',
  atRule?: string,
): CssDeclaration[] {
  const out: CssDeclaration[] = [];
  for (const [key, value] of Object.entries(style)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (typeof value === 'object' && key.startsWith('@')) {
      out.push(...flatten(source, value as CSSObject, selector, key));
      continue;
    }
    if (typeof value === 'object') {
      // A list such as `th, td` nests each of its selectors, as emotion does.
      for (const part of key.split(',').map((item) => item.trim())) {
        const nested = part.includes('&')
          ? part.replaceAll('&', selector)
          : `${selector} ${part}`;
        out.push(...flatten(source, value as CSSObject, nested, atRule));
      }
      continue;
    }
    const property = kebab(key);
    let text =
      typeof value === 'number' && value !== 0 && !UNITLESS.has(property)
        ? `${value}px`
        : String(value);
    // A `keyframes` value is a placeholder holding the rule, which emotion swaps for the
    // animation's name. Do the same, and check the rule's declarations as well.
    text = text.replaceAll(/_EMO_([\w-]+)_(@keyframes.*?)_EMO_/gs, (_, name, rule) => {
      for (const [, frameProperty = '', frameValue = ''] of String(rule).matchAll(
        /([a-z-]+):([^;{}]+);/g,
      )) {
        out.push({
          atRule: '@keyframes',
          property: frameProperty,
          selector: '&',
          source,
          value: frameValue,
        });
      }
      return String(name);
    });
    out.push({ property, selector, source, value: text, ...(atRule ? { atRule } : {}) });
  }
  return out;
}

type StyleArg = CSSObject | ((props: { theme: unknown }) => CSSObject);

/** The panel's and the popover's styles, in Storybook's light and dark themes. */
export function panelDeclarations(): CssDeclaration[] {
  const out: CssDeclaration[] = [];
  for (const [name, vars] of Object.entries(themes)) {
    const theme = convert(vars);
    for (const [exported, value] of Object.entries(ui)) {
      // biome-ignore lint/style/useNamingConvention: emotion's own property
      const styles = (value as { __emotion_styles?: StyleArg[] }).__emotion_styles ?? [];
      for (const style of styles) {
        const object = typeof style === 'function' ? style({ theme }) : style;
        out.push(...flatten(`ui.ts ${exported} (${name})`, object));
      }
    }
    out.push(...flatten(`ui.ts toolButtonStyles (${name})`, ui.toolButtonStyles(theme)));
  }
  return out;
}

/** Declarations from a plain stylesheet: flat rules, no at-rules, no nesting. */
export function parseStylesheet(source: string, css: string): CssDeclaration[] {
  const out: CssDeclaration[] = [];
  const text = css.replaceAll(/\/\*[\s\S]*?\*\//g, '');
  for (const [, selectors = '', body = ''] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const declaration of body.split(';')) {
      const colon = declaration.indexOf(':');
      if (colon < 0) {
        continue;
      }
      const property = declaration.slice(0, colon).trim();
      const value = declaration
        .slice(colon + 1)
        .replace('!important', '')
        .trim();
      for (const selector of selectors.split(',')) {
        out.push({ property, selector: selector.trim(), source, value });
      }
    }
  }
  return out;
}

/** What the addon adds to the story: the overlay's stylesheet, in its shadow root. */
export function storyDeclarations(): CssDeclaration[] {
  return parseStylesheet('overlay-styles.ts OVERLAY_STYLES', OVERLAY_STYLES);
}

export function allDeclarations(): CssDeclaration[] {
  return [...panelDeclarations(), ...storyDeclarations()];
}

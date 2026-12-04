// Every CSS feature the addon writes must work, unprefixed and without flags, in the
// oldest browsers Storybook supports (its BROWSER_TARGETS), by MDN's browser-compat-data.
// e2e/css-support.test.ts asks real browsers as well.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import bcd from '@mdn/browser-compat-data' with { type: 'json' };
import type {
  CompatStatement,
  Identifier,
  SimpleSupportStatement,
} from '@mdn/browser-compat-data';
import type { CssDeclaration } from './css-declarations.ts';
import { allDeclarations } from './css-declarations.ts';

/**
 * Features known not to work in some browsers, and why that is fine. The key is the BCD
 * path, or its start followed by `*`, and a browser.
 */
const KNOWN_GAPS: Record<string, string> = {
  'css.properties.cursor.* safari_ios': 'iOS has no mouse pointer to show.',
};

function knownGap(path: string, browser: string): string | undefined {
  return Object.keys(KNOWN_GAPS).find((key) => {
    const [pattern = '', gapBrowser] = key.split(' ');
    const matches = pattern.endsWith('*')
      ? path.startsWith(pattern.slice(0, -1))
      : path === pattern;
    return matches && gapBrowser === browser;
  });
}

/** BCD's name for each browser in Storybook's list. */
const BROWSER_NAMES: Record<string, string> = {
  chrome: 'chrome',
  edge: 'edge',
  firefox: 'firefox',
  ios: 'safari_ios',
  opera: 'opera',
  safari: 'safari',
};

/** Storybook's BROWSER_TARGETS, such as `safari18.3`. Storybook does not export them. */
function browserTargets(): [browser: string, version: string][] {
  const dir = join(import.meta.dirname, '../node_modules/storybook/dist/_node-chunks');
  for (const file of readdirSync(dir)) {
    const match = /BROWSER_TARGETS = \[([^\]]*)\]/.exec(
      readFileSync(join(dir, file), 'utf8'),
    );
    if (match) {
      return [...(match[1] ?? '').matchAll(/"([a-z]+)([\d.]+)"/g)].map((m) => [
        BROWSER_NAMES[m[1] ?? ''] ?? `unknown browser ${m[1]}`,
        m[2] ?? '',
      ]);
    }
  }
  throw new Error('BROWSER_TARGETS not found in Storybook');
}

function compare(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
}

/** Whether one support statement covers `version`: unprefixed, no flags, not removed. */
function covers(statement: SimpleSupportStatement, version: string): boolean {
  const { version_added: added, version_removed: removed } = statement;
  if (statement.flags || statement.prefix || statement.alternative_name) {
    return false;
  }
  if (typeof added !== 'string' || added === 'preview') {
    return false;
  }
  if (compare(added.replace('≤', ''), version) > 0) {
    return false;
  }
  return typeof removed !== 'string' || compare(removed.replace('≤', ''), version) > 0;
}

function supported(
  compat: CompatStatement,
  browser: string,
  version: string,
): string | true {
  const support = compat.support[browser as keyof typeof compat.support];
  const statements = [support ?? []].flat();
  if (statements.some((statement) => covers(statement, version))) {
    return true;
  }
  const added = statements.map((s) => String(s.version_added)).join(' or ') || 'no data';
  return `${browser} ${version} (added: ${added})`;
}

function at(path: string): Identifier | undefined {
  let node: unknown = bcd;
  for (const part of path.split('.')) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  return node as Identifier | undefined;
}

/** The BCD features one declaration uses. Unknown properties and selectors count too. */
function features(declaration: CssDeclaration): { path: string; required: boolean }[] {
  const { property, value, selector, atRule } = declaration;
  const out: { path: string; required: boolean }[] = [];
  const propertyPath = property.startsWith('--')
    ? 'css.properties.custom-property'
    : `css.properties.${property}`;
  out.push({ path: propertyPath, required: true });

  const bare = value.replaceAll(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
  // Keywords BCD lists under the property, such as `overflow-wrap: anywhere`.
  for (const [word] of bare.matchAll(/[a-z][a-z0-9-]*/gi)) {
    const path = `${propertyPath}.${word.toLowerCase()}`;
    if (at(path)?.__compat) {
      out.push({ path, required: false });
    }
  }
  // Functions such as `inset()`, `rotate()` or `hsl()`, under `css.types`.
  for (const [, name] of bare.matchAll(/([a-z-]+)\(/gi)) {
    const fn = (name ?? '').toLowerCase();
    const types = at('css.types') as unknown as Record<string, Identifier>;
    const path = types[fn]?.__compat
      ? `css.types.${fn}`
      : Object.keys(types)
          .map((type) => `css.types.${type}.${fn}`)
          .find((candidate) => at(candidate)?.__compat);
    out.push({ path: path ?? `css.types.${fn}`, required: true });
  }
  // Pseudo-classes and pseudo-elements, such as `:focus-visible` and `::after`.
  const plainSelector = selector.replaceAll(/\[[^\]]*\]/g, '');
  for (const [, name] of plainSelector.matchAll(/::?([a-z-]+)/g)) {
    out.push({ path: `css.selectors.${name}`, required: true });
  }
  // Media features, such as `prefers-reduced-motion`, and `@keyframes`.
  for (const [, name] of (atRule ?? '').matchAll(/\(([a-z-]+)\s*:/g)) {
    out.push({ path: `css.at-rules.media.${name}`, required: true });
  }
  if (atRule === '@keyframes') {
    out.push({ path: 'css.at-rules.keyframes', required: true });
  }
  return out;
}

const targets = browserTargets();

test('Storybook browser targets are found', () => {
  assert.ok(targets.length >= 4, JSON.stringify(targets));
  for (const [browser] of targets) {
    assert.ok(browser in bcd.browsers, browser);
  }
});

test('every CSS feature works in the browsers Storybook supports', () => {
  const problems = new Map<string, Set<string>>();
  const gapsSeen = new Set<string>();
  for (const declaration of allDeclarations()) {
    for (const { path } of features(declaration)) {
      const compat = at(path)?.__compat;
      const where = `${declaration.source}: ${declaration.property}: ${declaration.value}`;
      const add = (problem: string) =>
        problems.set(
          path,
          (problems.get(path) ?? new Set()).add(`${problem} in ${where}`),
        );
      if (!compat) {
        add('not in browser-compat-data');
        continue;
      }
      for (const [browser, version] of targets) {
        const result = supported(compat, browser, version);
        const gap = knownGap(path, browser);
        if (result !== true && gap) {
          gapsSeen.add(gap);
        } else if (result !== true) {
          add(`unsupported in ${result}`);
        }
      }
    }
  }
  const unexpected = [...problems].map(
    ([path, messages]) => `${path}:\n  ${[...messages].slice(0, 3).join('\n  ')}`,
  );
  assert.deepEqual(unexpected, []);
  // A gap that has closed should leave the list. A gap for a browser that is not a target
  // of this Storybook version is not judged: Storybook 11 dropped Opera.
  const browsers = new Set(targets.map(([browser]) => browser));
  assert.deepEqual(
    Object.keys(KNOWN_GAPS).filter(
      (gap) => browsers.has(gap.split(' ')[1] ?? '') && !gapsSeen.has(gap),
    ),
    [],
    'known gaps that no longer apply',
  );
});

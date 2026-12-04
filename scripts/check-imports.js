// Fails when a built file imports something outside its allowlist. Needs `npm run build` first.
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname;

// What Storybook's manager provides (globalsNameReferenceMap in storybook's manager globals).
const MANAGER = new Set([
  'react',
  'react-dom',
  'react-dom/client',
  '@storybook/icons',
  'storybook/manager-api',
  'storybook/theming',
  'storybook/theming/create',
  'storybook/test',
  'storybook/internal/channels',
  'storybook/internal/client-logger',
  'storybook/internal/components',
  'storybook/internal/core-events',
  'storybook/internal/manager-errors',
  'storybook/internal/router',
  'storybook/internal/types',
]);

// Relative paths such as `measurement/watch.js`, also in subfolders.
const files = readdirSync(dist, { recursive: true })
  .map(String)
  .filter((name) => name.endsWith('.js'));

/**
 * The file a relative specifier points at, from the file that imports it.
 * @param {string} from
 * @param {string} spec
 */
const resolveFrom = (from, spec) =>
  posix.normalize(posix.join(posix.dirname(from), spec));

/**
 * The module specifiers a built file imports.
 * @param {string} file
 * @returns {string[]}
 */
function imports(file) {
  const source = readFileSync(join(dist, file), 'utf8');
  return [
    ...source.matchAll(
      /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g,
    ),
  ]
    .map((m) => m[1] ?? m[2] ?? m[3])
    .filter((spec) => spec !== undefined);
}

/**
 * Files reachable from an entry through relative imports.
 * @param {string} entry
 */
function reachable(entry) {
  /** @type {Set<string>} */
  const seen = new Set();
  const stack = [entry];
  for (let file = stack.pop(); file !== undefined; file = stack.pop()) {
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const spec of imports(file)) {
      if (spec.startsWith('.')) {
        stack.push(resolveFrom(file, spec));
      }
    }
  }
  return seen;
}

/** @type {Record<string, (spec: string) => boolean>} */
const rules = {
  'index.js': (spec) => spec.startsWith('storybook/'),
  'manager.js': (spec) => MANAGER.has(spec),
  'preview.js': (spec) => spec.startsWith('storybook/'),
};

let failed = false;
for (const [entry, allowed] of Object.entries(rules)) {
  if (!files.includes(entry)) {
    console.error(`Missing dist/${entry}. Run "npm run build" first.`);
    failed = true;
    continue;
  }
  for (const file of reachable(entry)) {
    if (!files.includes(file)) {
      console.error(`dist/${entry} imports missing file ${file}`);
      failed = true;
      continue;
    }
    for (const spec of imports(file)) {
      if (spec.startsWith('.')) {
        if (!spec.endsWith('.js')) {
          console.error(`dist/${file}: relative import "${spec}" must end in .js`);
          failed = true;
        }
      } else if (!allowed(spec)) {
        console.error(
          `dist/${file} (reached from ${entry}) imports "${spec}", which is not allowed there`,
        );
        failed = true;
      }
    }
  }
}
if (failed) {
  process.exit(1);
}
console.log('Imports OK');

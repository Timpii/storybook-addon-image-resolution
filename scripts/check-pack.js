// Fails when the package would contain anything but LICENSE, README.md, package.json and
// the built `.js` and `.d.ts` of each source file, such as a stray `.env` or test file.
// Needs `npm run build` first.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('../', import.meta.url);

const expected = new Set(['LICENSE', 'README.md', 'package.json']);
const sources = readdirSync(new URL('src/', root), {
  recursive: true,
  withFileTypes: true,
});
for (const entry of sources.filter((item) => item.isFile())) {
  const file = join(
    relative(new URL('src/', root).pathname, entry.parentPath),
    entry.name,
  );
  const base = file.replace(/\.tsx?$/, '');
  expected.add(`dist/${base}.js`);
  expected.add(`dist/${base}.d.ts`);
}

/** @type {{ files: { path: string }[] }[]} */
const packs = JSON.parse(
  execFileSync('npm', ['pack', '--dry-run', '--json'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }),
);
const entries = Array.isArray(packs) ? packs : Object.values(packs);
if (entries.length !== 1 || !Array.isArray(entries[0]?.files)) {
  throw new Error('Unexpected output from npm pack --dry-run --json');
}
/** @type {{ path: string }[]} */
const files = entries[0].files;
const packed = new Set(files.map(({ path }) => path));

const extra = [...packed].filter((path) => !expected.has(path)).sort();
const missing = [...expected].filter((path) => !packed.has(path)).sort();
for (const path of extra) {
  console.error(`The package would contain ${path}, which is not expected.`);
}
for (const path of missing) {
  console.error(`The package would not contain ${path}. Run "npm run build" first.`);
}
// Paths that differ only in case (`settings.js`, `Settings.js`) are one file on macOS
// and Windows, and bundlers can resolve one to the other (found 2026-11-23 by
// `npx storybook add`: the consumer's build failed).
const byLowerCase = Map.groupBy(packed, (path) => path.toLowerCase());
const clashes = [...byLowerCase.values()].filter((paths) => paths.length > 1);
for (const paths of clashes) {
  console.error(
    `The package would contain ${paths.join(' and ')}, which differ only in case.`,
  );
}
if (extra.length > 0 || missing.length > 0 || clashes.length > 0) {
  process.exit(1);
}
console.log(`Package contents OK (${packed.size} files)`);

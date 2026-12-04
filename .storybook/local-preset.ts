// Loads the addon from src/ (compiled by Storybook itself), or from dist/ for the
// pre-release smoke test: IMAGE_RESOLUTION_DIST=1 npm run storybook. Also the test-only
// lifecycle probe, which records what Storybook does when, for e2e/lifecycle.test.ts.
import { fileURLToPath } from 'node:url';

const fromDist = process.env['IMAGE_RESOLUTION_DIST'] === '1';
const file = (name: string) =>
  fileURLToPath(
    new URL(
      fromDist ? `../dist/${name.replace(/\.tsx?$/, '')}.js` : `../src/${name}`,
      import.meta.url,
    ),
  );

export function managerEntries(entry: string[] = []) {
  return [...entry, file('manager.tsx')];
}

export function previewAnnotations(entry: string[] = []) {
  return [
    ...entry,
    file('preview.ts'),
    fileURLToPath(new URL('./lifecycle-probe.ts', import.meta.url)),
  ];
}

// Builds Storybook once for the whole e2e run (`npm run test:e2e`), instead of once per
// test file. The test files run in their own processes and find the build through the
// environment.
import { rm } from 'node:fs/promises';
import { buildStorybook, SHARED_BUILD } from './static-storybook.ts';

export async function globalSetup(): Promise<void> {
  process.env[SHARED_BUILD] = await buildStorybook();
}

export async function globalTeardown(): Promise<void> {
  const dir = process.env[SHARED_BUILD];
  if (dir) {
    await rm(dir, { force: true, recursive: true });
  }
}

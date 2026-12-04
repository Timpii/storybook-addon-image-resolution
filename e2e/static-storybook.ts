// Serves this project's built Storybook, for tests that need the real preview in a
// browser. `npm run test:e2e` builds it once for all test files (global-setup.ts); a
// test file run on its own builds its own. The same file in all three addons.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import type { Browser, BrowserType } from 'playwright';

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

function run(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${command} ${args.join(' ')} failed:\n${output}`)),
    );
  });
}

export interface StaticStorybook {
  close(): Promise<void>;
  /** Without a trailing slash. */
  url: string;
}

/** Set by `global-setup.ts` to the build that every test file shares. */
export const SHARED_BUILD = 'STORYBOOK_STATIC_DIR';

/** Builds this project's Storybook into a new temporary folder and returns its path. */
export async function buildStorybook(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'storybook-static-'));
  const cli = join(
    import.meta.dirname,
    '../node_modules/storybook/dist/bin/dispatcher.js',
  );
  await run(process.execPath, [cli, 'build', '--output-dir', dir, '--disable-telemetry']);
  return dir;
}

/**
 * Serves the shared build when `npm run test:e2e` made one, or builds its own (a test
 * file run on its own).
 */
export async function startStaticStorybook(): Promise<StaticStorybook> {
  const shared = process.env[SHARED_BUILD];
  const dir = shared ?? (await buildStorybook());
  const server = createServer(async (request, response) => {
    // `?delay=ms` holds the response back, for images that are still loading.
    const delay = Number(
      new URL(request.url ?? '/', 'http://x.invalid').searchParams.get('delay'),
    );
    if (delay > 0) {
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    const path = normalize(decodeURIComponent((request.url ?? '/').split('?')[0] ?? '/'));
    const file = join(dir, path.endsWith('/') ? `${path}index.html` : path);
    try {
      if (!file.startsWith(dir)) {
        throw new Error('outside the build');
      }
      const body = await readFile(file);
      response.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    close: async () => {
      // Deliberately slow responses (`?delay=`) must not hold the close up.
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      if (!shared) {
        await rm(dir, { force: true, recursive: true });
      }
    },
    url: `http://127.0.0.1:${port}`,
  };
}

/** Runs `fn` with a new browser of the given type, and closes the browser afterwards. */
export async function withBrowser<T>(
  type: BrowserType,
  fn: (browser: Browser) => Promise<T>,
): Promise<T> {
  const browser = await type.launch();
  try {
    return await fn(browser);
  } finally {
    await browser.close();
  }
}

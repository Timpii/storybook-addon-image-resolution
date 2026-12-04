// Two Vitest projects, both in real browsers:
// - browser (npm run test:browser): the measurement's browser tests in browser-test/,
//   every engine at DPR 1 and DPR 2, with the fixture server below.
// - stories (npm run test:stories): every story's play function, as in the sibling addons.
// The unit tests in test/ use node --test.
import { createReadStream } from 'node:fs';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const fixtureDirectory = new URL('./browser-test/fixtures/', import.meta.url);

/**
 * Fixture routes with an explicit Content-Type, so URL and format can disagree on
 * purpose. `?cors` adds CORS and Timing-Allow-Origin headers; `?delay=ms` holds the
 * response back.
 */
const fixtureRoutes: Record<string, readonly [file: string, contentType: string]> = {
  'lie800.png': ['lie800.png', 'image/png'],
  'orient6.jpg': ['orient6.jpg', 'image/jpeg'],
  'r400.png': ['r400.png', 'image/png'],
  'r800.png': ['r800.png', 'image/png'],
  'r1600.png': ['r1600.png', 'image/png'],
  'raster-named.svg': ['r800.png', 'image/png'],
  'vector-named.png': ['vector.svg', 'image/svg+xml'],
  'vector-noext': ['vector.svg', 'image/svg+xml'],
  'vector.svg': ['vector.svg', 'image/svg+xml'],
  'viewbox.svg': ['viewbox.svg', 'image/svg+xml'],
};

function fixtures(): Plugin {
  return {
    configureServer(server) {
      server.middlewares.use('/__fixtures/', (request, response) => {
        const url = new URL(request.url ?? '/', 'http://fixtures.invalid');
        const route = fixtureRoutes[url.pathname.slice(1)];
        if (!route) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader('Content-Type', route[1]);
        response.setHeader('Cache-Control', 'max-age=60');
        if (url.searchParams.has('cors')) {
          response.setHeader('Access-Control-Allow-Origin', '*');
          response.setHeader('Timing-Allow-Origin', '*');
        }
        const send = (): void => {
          createReadStream(new URL(route[0], fixtureDirectory)).pipe(response);
        };
        const delay = Number(url.searchParams.get('delay') ?? 0);
        if (delay > 0) {
          setTimeout(send, delay);
        } else {
          send();
        }
      });
    },
    name: 'image-fixtures',
  };
}

const engines = ['chromium', 'firefox', 'webkit'] as const;
const densities = [1, 2] as const;

export default defineConfig({
  server: { host: '127.0.0.1' },
  test: {
    projects: [
      {
        extends: true,
        plugins: [fixtures()],
        test: {
          browser: {
            enabled: true,
            headless: true,
            instances: engines.flatMap((browser) =>
              densities.map((deviceScaleFactor) => ({
                browser,
                name: `${browser}-dpr${deviceScaleFactor}`,
                provider: playwright({ contextOptions: { deviceScaleFactor } }),
              })),
            ),
            provider: playwright(),
            viewport: { height: 800, width: 1280 },
          },
          include: ['browser-test/**/*.test.ts'],
          name: 'browser',
        },
      },
      {
        extends: true,
        plugins: [storybookTest({ configDir: '.storybook' })],
        test: {
          browser: {
            enabled: true,
            headless: true,
            instances: engines.map((browser) => ({ browser })),
            provider: playwright(),
          },
          name: 'stories',
        },
      },
    ],
  },
});

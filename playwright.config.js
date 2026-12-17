// @ts-check
// Browser regression tests: `npm run test:e2e` (see test/e2e/README.md)
const { defineConfig } = require('@playwright/test');

const port = require('./test/e2e/port.js');
const ci = !!process.env.CI;
const site = !!process.env.E2E_SITE;

// Spec files run side by side, each in its own browser context (so its own storage),
// against the one static server; the tests within a file still run in order. A full
// run took about 25 minutes on one worker. Software WebGL is heavy on the CPU, so
// CI's runners (4 vCPUs, and the suite split across several of them in
// .github/workflows/e2e.yml) get two workers, and a machine here half its cores.
// E2E_WORKERS overrides it: a number, or a share of the cores such as "25%".
const envWorkers = process.env.E2E_WORKERS;
const workers = envWorkers ? (envWorkers.endsWith('%') ? envWorkers : Number(envWorkers)) : ci ? 2 : '50%';

module.exports = defineConfig({
  testDir: 'test/e2e',
  timeout: 90000, // slowest test today is ~24 s (failing ones wait out a 20 s expect)
  expect: { timeout: 20000 },
  fullyParallel: false,
  workers,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  // A test that fails and then passes on its retry is a flake, and the retry hides it.
  // The nightly run sets E2E_FAIL_ON_FLAKY so one fails the run (#443); pull requests
  // keep the retry, and the list reporter still marks the test as flaky.
  failOnFlakyTests: process.env.E2E_FAIL_ON_FLAKY === '1',
  globalSetup: require.resolve('./test/e2e/global-setup.js'),
  reporter: ci ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1400, height: 900 },
    acceptDownloads: true,
    // The service worker has its own spec (service-worker.spec.js); elsewhere it
    // would only add a first-load precache of every file to each test
    serviceWorkers: 'block',
    trace: 'on-first-retry',
    actionTimeout: 20000
  },
  // Every spec runs in Chromium. The smoke spec also runs in Firefox and WebKit (#177), for
  // what differs between browsers: WebGL, the WebAssembly engine, workers, IndexedDB and the
  // private file system, downloads and the service worker. `npm run test:e2e` runs Chromium
  // only, so a clone needs just that browser; `npm run test:e2e:browsers` runs the other two.
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        launchOptions: {
          // A Chromium other than Playwright's own, e.g. a preinstalled one
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
          // WebGL (the 2D, 3D and Pixi views) without a GPU
          args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
        }
      }
    },
    {
      name: 'firefox',
      // Firefox's blocklist refuses WebGL with no GPU driver, as on CI's runners ("AllowWebgl2:false");
      // forced, it draws with Mesa's software rasterizer, as Chromium does with SwiftShader
      use: { browserName: 'firefox', launchOptions: { firefoxUserPrefs: { 'webgl.force-enabled': true } } },
      testMatch: 'smoke.spec.js'
    },
    { name: 'webkit', use: { browserName: 'webkit' }, testMatch: 'smoke.spec.js' }
  ],
  webServer: {
    // A fresh clone has no dist/ or sw.js: build them first (#325). With E2E_SITE set, the
    // tests run against the site as it is published, built into _site/ with its scripts
    // minified (#421); the CI job for Firefox and WebKit does this
    command: 'node scripts/ensure-built.js && ' + (site ? 'node scripts/build-site.js && ' : '') + 'node server.js',
    env: site ? { PORT: String(port), SITE_DIR: '_site' } : { PORT: String(port) },
    url: `http://localhost:${port}/index.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 240000 // the first start bundles dist/
  }
});

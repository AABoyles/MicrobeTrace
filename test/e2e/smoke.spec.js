// The smoke tests, which also run in Firefox and WebKit (#177): the rest of the suite runs in
// Chromium only. They cover what differs between browsers rather than the app's logic: the page
// loading, WebGL (the network), every view opening, the WebAssembly distance engine giving the
// golden values, stashes in IndexedDB and the private file system, a saved session opening again,
// and the service worker. Each test has its own page, so one failing doesn't skip the others.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, loadNetwork, launchView, closeView, viewsReady, waitForModal, confirmReplace } = require('./helpers');

// Every view, and the element it draws (as in views.spec.js, without the counts)
const VIEWS = {
  network: 'canvas',
  table: '.mt-table tbody tr',
  heatmap: '.heatmap-svg .cells',
  graph: '.graph-svg .bar',
  sankey_diagram: '.sankey-nodes rect',
  crosstab: '#crosstab-field-x option',
  aggregation: '.mt-table tbody tr',
  phylogenetic_tree: 'svg circle',
  geo_map: 'canvas.map-canvas',
  bubbles: 'svg circle',
  gantt: 'svg',
  waterfall: '.waterfall-clusters .list-group-item',
  cluster_growth: '.mt-table tbody tr',
  sequences: '.sequences-panel canvas',
  conflicts: '.view-message:not([hidden])'
};

test('the page loads, with no unsupported-browser message and no errors', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await expect(page.locator('#unsupported-browser')).toHaveCount(0);
  expect(await page.evaluate(() => typeof WebAssembly === 'object' && typeof Worker === 'function')).toBe(true);
  expect(errors).toEqual([]);
});

test('the fixture network loads, and the network draws it with WebGL', async ({ page }) => {
  const errors = watchErrors(page);
  await loadNetwork(page);
  const stats = await page.evaluate(() => ['numberOfNodes', 'numberOfVisibleLinks', 'numberOfSingletonNodes', 'numberOfDisjointComponents'].map(id => document.getElementById(id).textContent));
  expect(stats).toEqual(['310', '299', '85', '63']);
  await viewsReady(page);
  // The graph's canvas has a WebGL context, so the browser gave it one (in software, without a GPU)
  const webgl = await page.evaluate(() => Array.from(document.querySelectorAll('canvas')).some(canvas => {
    const box = canvas.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  }));
  expect(webgl).toBe(true);
  expect(errors).toEqual([]);
});

test('every view opens and draws without errors', async ({ page, browserName }) => {
  test.setTimeout(180000);
  const errors = watchErrors(page);
  await loadNetwork(page);
  for (const [view, selector] of Object.entries(VIEWS)) {
    // Off in WebKit: on CI's GPU-less runners it often can't draw the Sequences alignment
    // (the canvas reads back blank, so the view offers Retry). Turn it back on with the fix:
    // https://github.com/AABoyles/MicrobeTrace/issues/518
    if (view === 'sequences' && browserName === 'webkit') continue;
    await launchView(page, view);
    await viewsReady(page);
    const root = page.locator('.lm_content').filter({ has: page.locator(selector) });
    // (Some draw in a worker, slowly in software rendering, as on CI's runners: the
    // alignment took more than the default 20 s in WebKit there)
    await expect(root.first(), view).toBeVisible({ timeout: 60000 });
    if (view !== 'network') await closeView(page, view);
    expect(errors, view).toEqual([]);
  }
});

test('the WebAssembly engine gives the golden TN93 distances', async ({ page }) => {
  const errors = watchErrors(page);
  const golden = JSON.parse(fs.readFileSync(path.join(__dirname, '../golden/distances.expected.json'), 'utf8'));
  const expected = golden.modes.average.tn93;
  await open(page);
  // A threshold above every distance, so each pair is a link
  await page.evaluate(() => MT.settings.set('link-threshold', 1));
  await page.setInputFiles('#data-files', path.join(__dirname, '../golden/distances.fasta'));
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.click('#launch');
  await page.waitForFunction(n => session.data.links.length === n, golden.pairs.length, { timeout: 60000 });
  const got = await page.evaluate(() => Object.fromEntries(session.data.links.map(l => [[l.source, l.target].sort().join(' '), l.tn93])));
  golden.pairs.forEach(([a, b], k) => {
    const value = got[[a, b].sort().join(' ')];
    expect(typeof value, `${a}-${b}`).toBe('number');
    // The page keeps distances as 32-bit floats (src/distance-store.js), so to about 7 digits
    expect(Math.abs(value - expected[k]), `${a}-${b}: ${value} vs ${expected[k]}`).toBeLessThanOrEqual(1e-6 * expected[k] + 1e-12);
  });
  expect(errors).toEqual([]);
});

test('a stash is kept in the browser and recalled', async ({ page }) => {
  const errors = watchErrors(page);
  await loadNetwork(page);
  const before = await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, seq: session.data.nodes.find(d => d.seq).seq }));
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#StashDataTab');
  await waitForModal(page, '#session-stash-modal');
  await page.fill('#stash-name', 'smoke');
  await page.click('#stash-data');
  await expect(page.locator('#session-stash-modal')).toBeHidden();
  await expect(page.locator('body')).toContainText('Stashed');

  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#NewTab');
  await waitForModal(page, '#exit-modal');
  await page.click('#exit-button');
  await page.waitForFunction(() => session.data.nodes.length === 0);

  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#RecallDataTab');
  await waitForModal(page, '#session-recall-modal');
  await page.locator('#session-recall-modal tbody tr', { hasText: 'smoke' }).click();
  await page.click('#recall-load-stash');
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('numberOfNodes').textContent !== '', null, { timeout: 60000 });
  const after = await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, seq: session.data.nodes.find(d => d.seq).seq }));
  expect(after).toEqual(before);
  expect(errors).toEqual([]);
});

test('a saved session downloads, and opens again', async ({ page }) => {
  const errors = watchErrors(page);
  await loadNetwork(page);
  const before = await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, clusters: session.data.clusters.length }));
  await page.keyboard.press('Control+s');
  await waitForModal(page, '#session-save-modal');
  const modal = page.locator('#session-save-modal');
  await modal.locator('#save-file-name').fill('smoke');
  await modal.locator('#save-file-compress').check();
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('#save-data').click()]);
  const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mt-smoke-')), download.suggestedFilename());
  await download.saveAs(copy);
  await page.setInputFiles('#OpenTab', copy);
  await confirmReplace(page);
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('numberOfNodes').textContent !== '', before.nodes, { timeout: 60000 });
  expect(await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, clusters: session.data.clusters.length }))).toEqual(before);
  expect(errors).toEqual([]);
});

test.describe('with the service worker', () => {
  test.use({ serviceWorkers: 'allow' });

  test('the service worker installs, takes control and caches the page', async ({ page }) => {
    await page.goto('/index.html');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    const cached = await page.evaluate(async () => {
      const keys = (await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()))).flat();
      return keys.map(r => new URL(r.url).pathname);
    });
    expect(cached).toContain('/index.html');
  });
});

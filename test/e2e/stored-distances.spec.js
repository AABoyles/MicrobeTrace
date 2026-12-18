// Every pairwise distance kept on disk (#468): with Keep Links: Within Link Threshold, every
// distance is written to the browser's private file storage after the network is shown, so
// raising the threshold past the one the links were kept at shows the new links (the same ones
// keeping every pair gives) with no stored-range warning; loading the same sequences again
// reads the links from there; and a saved session opened again finds them too.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open } = require('./helpers');

const seqs = path.join(__dirname, 'fixtures', 'seqs.fasta');

async function launch(page, storage) {
  await page.evaluate(storage => MT.settings.set('link-storage', storage), storage);
  await page.setInputFiles('#data-files', [seqs]);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
}
// The links with a TN93 distance at or under `threshold`
const within = (page, threshold) => page.evaluate(threshold => {
  let n = 0;
  session.data.graph.forEachValue('tn93', v => { if (v <= threshold) n++; });
  return n;
}, threshold);
const storedUpTo = page => page.evaluate(() => (MT.settings.get('link-stored-thresholds') || {}).tn93);

// What the first test leaves on disk and in `saved`, made again on a page of its own so the
// tests after it pass when run alone (#177).
async function seed(context) {
  const p = await context.newPage();
  await open(p);
  await p.evaluate(async () => (await import('/src/opfs-store.js')).deleteAppDirectory());
  await launch(p, 'threshold');
  await expect.poll(() => p.evaluate(() => MT.storedLinksAvailable('tn93')), { timeout: 60000 }).toBe(true);
  const json = await p.evaluate(() => MT.sessionJSON());
  await p.close();
  return json;
}

// One context, so its pages share the browser's storage, as a user's tabs do
let context, page, expected, saved;
test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  // What keeping every pair gives
  page = await context.newPage();
  await open(page);
  await launch(page, 'all');
  expected = { low: await within(page, 0.015), high: await within(page, 0.03) };
  await page.close();
  expect(expected.high).toBeGreaterThan(expected.low);
});
test.afterAll(() => context.close());
test.beforeEach(async () => { page = await context.newPage(); });
test.afterEach(() => page.close());

test('raising the threshold shows the links stored on disk, with no warning', async () => {
  const errors = watchErrors(page);
  await open(page);
  // Starts from nothing stored, whatever an earlier run left
  await page.evaluate(async () => (await import('/src/opfs-store.js')).deleteAppDirectory());
  await launch(page, 'threshold');
  expect(await within(page, 1)).toBe(expected.low);
  expect(await storedUpTo(page)).toBe(0.015);
  // Written in the background, once the network is shown
  await expect.poll(() => page.evaluate(() => MT.storedLinksAvailable('tn93')), { timeout: 60000 }).toBe(true);
  const note = page.locator('#link-threshold-note');
  await expect(note).toContainText('Every distance is stored in this browser');
  const files = await page.evaluate(async () => {
    const store = await (await import('/src/opfs-store.js')).openStore('distances');
    return (await store.list()).map(f => f.name);
  });
  expect(files.some(f => /^sha256-[0-9a-f]{64}\.tn93\.json$/.test(f))).toBe(true);
  expect(files.some(f => /^sha256-[0-9a-f]{64}\.tn93\.0-\d+\.f32$/.test(f))).toBe(true);

  saved = await page.evaluate(() => MT.sessionJSON());
  expect(JSON.parse(saved).distanceCache.name).toMatch(/^sha256-[0-9a-f]{64}$/);

  await page.evaluate(() => MT.settings.set('link-threshold', 0.03));
  await expect.poll(() => storedUpTo(page)).toBe(0.03);
  expect(await within(page, 1)).toBe(expected.high);
  await expect.poll(() => page.evaluate(() => MT.getVisibleLinks().length)).toBe(expected.high);
  await expect(note).not.toHaveClass(/text-danger/);
  await expect(page.locator('.toast', { hasText: 'no new links appear' })).toHaveCount(0);
  // Lowering it hides them, as before
  await page.evaluate(() => MT.settings.set('link-threshold', 0.015));
  await expect.poll(() => page.evaluate(() => MT.getVisibleLinks().length)).toBe(expected.low);

  expect(errors).toEqual([]);
});

test('loading the same sequences again reads the links from disk', async () => {
  await seed(context);
  const errors = watchErrors(page);
  await open(page);
  await page.evaluate(() => {
    // Any distance computed would go through compute-links.js
    const Original = Worker;
    window.computed = 0;
    window.Worker = class extends Original {
      constructor(url, options) { super(url, options); if (/compute-links/.test(String(url))) window.computed++; }
    };
  });
  await launch(page, 'threshold');
  expect(await page.evaluate(() => window.computed)).toBe(0);
  expect(await page.evaluate(() => MT.storedLinksAvailable('tn93'))).toBe(true);
  expect(await within(page, 1)).toBe(expected.low);
  await page.evaluate(() => MT.settings.set('link-threshold', 0.03));
  await expect.poll(() => within(page, 1)).toBe(expected.high);
  expect(errors).toEqual([]);
});

test('a session opened again finds its stored distances, and goes on without them once they are gone', async () => {
  saved = await seed(context);
  const errors = watchErrors(page);
  await open(page);
  // As saved at 0.015, before the threshold was raised
  const session = JSON.parse(saved);
  expect(session.style.widgets['link-stored-thresholds'].tn93).toBe(0.015);
  expect(await page.evaluate(s => MT.applySession(s), session)).toBe(true);
  await page.waitForFunction(() => session.data.clusters.length > 0);
  await page.evaluate(() => MT.settings.set('link-threshold', 0.03));
  await expect.poll(() => storedUpTo(page)).toBe(0.03);
  expect(await within(page, 1)).toBe(expected.high);

  // Once the browser has cleared them, a higher threshold warns as before #468
  await page.evaluate(async () => (await import('/src/opfs-store.js')).deleteAppDirectory());
  expect(await page.evaluate(s => MT.applySession(s), session)).toBe(true);
  await page.waitForFunction(() => session.data.clusters.length > 0);
  await page.evaluate(() => MT.settings.set('link-threshold', 0.03));
  await expect(page.locator('#link-threshold-note')).toHaveClass(/text-danger/);
  expect(await storedUpTo(page)).toBe(0.015);
  expect(await within(page, 1)).toBe(expected.low);
  expect(errors).toEqual([]);
});

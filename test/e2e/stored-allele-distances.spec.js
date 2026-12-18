// Allele-profile distances (#305) kept on disk as the sequences' are (#468): with Keep Links:
// Within Link Threshold, every distance between the profiles is written to the browser's
// private file storage after the network is shown, so raising the threshold past the one the
// links were kept at shows the new links (the same ones keeping every pair gives) with no
// stored-range warning; loading the same profiles again reads the links from there, computing
// none; and a saved session opened again finds them too.
const { test, expect } = require('@playwright/test');
const path = require('path');
const { watchErrors, open } = require('./helpers');

const profiles = path.join(__dirname, 'fixtures', 'listeria_cgmlst.tsv');

async function launch(page, storage) {
  await page.setInputFiles('#data-files', [profiles]);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
  // (Choosing the profile table chose the allele metric and its default threshold)
  await expect.poll(() => page.evaluate(() => MT.settings.get('default-distance-metric'))).toBe('alleles');
  await page.evaluate(storage => {
    MT.settings.set('link-storage', storage);
    MT.settings.set('link-threshold', 2);
  }, storage);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
}
// The links with an allele distance at or under `threshold`
const within = (page, threshold) => page.evaluate(threshold => {
  let n = 0;
  session.data.graph.forEachValue('alleles', v => { if (v <= threshold) n++; });
  return n;
}, threshold);
const storedUpTo = page => page.evaluate(() => (MT.settings.get('link-stored-thresholds') || {}).alleles);

// One context, so its pages share the browser's storage, as a user's tabs do
let context, page, expected, saved;
test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  // What keeping every pair gives
  page = await context.newPage();
  await open(page);
  await launch(page, 'all');
  expected = { low: await within(page, 2), high: await within(page, 6) };
  await page.close();
  expect(expected.high).toBeGreaterThan(expected.low);
});
test.afterAll(() => context.close());
// What the first test leaves for the others: the distances on disk and the
// saved session. A test that needs them primes them in a page of its own if
// no earlier test has, so it passes alone (#177).
async function primeDisk() {
  if (saved) return;
  const primer = await context.newPage();
  await open(primer);
  await primer.evaluate(async () => (await import('/src/opfs-store.js')).deleteAppDirectory());
  await launch(primer, 'threshold');
  await expect.poll(() => primer.evaluate(() => MT.storedLinksAvailable('alleles')), { timeout: 60000 }).toBe(true);
  saved = await primer.evaluate(() => MT.sessionJSON());
  await primer.close();
}
test.beforeEach(async () => { page = await context.newPage(); });
test.afterEach(() => page.close());

test('raising the threshold shows the allele links stored on disk, with no warning', async () => {
  const errors = watchErrors(page);
  await open(page);
  // Starts from nothing stored, whatever an earlier run left
  await page.evaluate(async () => (await import('/src/opfs-store.js')).deleteAppDirectory());
  await launch(page, 'threshold');
  expect(await within(page, Infinity)).toBe(expected.low);
  expect(await storedUpTo(page)).toBe(2);
  // Written in the background, once the network is shown
  await expect.poll(() => page.evaluate(() => MT.storedLinksAvailable('alleles')), { timeout: 60000 }).toBe(true);
  const note = page.locator('#link-threshold-note');
  await expect(note).toContainText('Every distance is stored in this browser');
  const files = await page.evaluate(async () => {
    const store = await (await import('/src/opfs-store.js')).openStore('distances');
    return (await store.list()).map(f => f.name);
  });
  expect(files.some(f => /^sha256-[0-9a-f]{64}\.alleles\.json$/.test(f))).toBe(true);
  // Allele differences are counts, so they are kept as 16-bit integers (#501)
  expect(files.some(f => /^sha256-[0-9a-f]{64}\.alleles\.0-8\.u16$/.test(f))).toBe(true);
  expect(files.some(f => f.endsWith('.f32'))).toBe(false);

  saved = await page.evaluate(() => MT.sessionJSON());
  const reference = JSON.parse(saved).distanceCache;
  expect(reference).toMatchObject({ kind: 'profiles', missing: 'pairwise', minShared: 1, metrics: ['alleles'] });
  expect(reference.ids).toHaveLength(8);

  await page.evaluate(() => MT.settings.set('link-threshold', 6));
  await expect.poll(() => storedUpTo(page)).toBe(6);
  expect(await within(page, Infinity)).toBe(expected.high);
  await expect.poll(() => page.evaluate(() => MT.getVisibleLinks().length)).toBe(expected.high);
  await expect(note).not.toHaveClass(/text-danger/);
  await expect(page.locator('.toast', { hasText: 'no new links appear' })).toHaveCount(0);
  // The links read from disk are allele links, as those computed at load
  expect(await page.evaluate(() => MT.getVisibleLinks().every(l => l.origin.includes('Allele Distance')))).toBe(true);
  expect(errors).toEqual([]);
});

test('loading the same profiles again reads the allele links from disk', async () => {
  await primeDisk();
  const errors = watchErrors(page);
  await open(page);
  await page.evaluate(() => {
    // Any allele distance computed would go through compute-allele-links.js
    const Original = Worker;
    window.computed = 0;
    window.Worker = class extends Original {
      constructor(url, options) { super(url, options); if (/compute-allele-links/.test(String(url))) window.computed++; }
    };
  });
  await launch(page, 'threshold');
  expect(await page.evaluate(() => window.computed)).toBe(0);
  expect(await page.evaluate(() => MT.storedLinksAvailable('alleles'))).toBe(true);
  expect(await within(page, Infinity)).toBe(expected.low);
  await page.evaluate(() => MT.settings.set('link-threshold', 6));
  await expect.poll(() => within(page, Infinity)).toBe(expected.high);
  expect(errors).toEqual([]);
});

test('a session opened again finds its stored allele distances', async () => {
  await primeDisk();
  const errors = watchErrors(page);
  await open(page);
  const session = JSON.parse(saved);
  expect(session.style.widgets['link-stored-thresholds'].alleles).toBe(2);
  expect(await page.evaluate(s => MT.applySession(s), session)).toBe(true);
  await page.waitForFunction(() => session.data.clusters.length > 0);
  await page.evaluate(() => MT.settings.set('link-threshold', 6));
  await expect.poll(() => storedUpTo(page)).toBe(6);
  expect(await within(page, Infinity)).toBe(expected.high);
  // Another set of IDs naming those files is not given their distances
  const other = JSON.parse(saved);
  other.distanceCache.ids = [...other.distanceCache.ids].reverse();
  expect(await page.evaluate(s => MT.applySession(s), other)).toBe(true);
  await page.waitForFunction(() => session.data.clusters.length > 0);
  await page.evaluate(() => MT.settings.set('link-threshold', 6));
  await expect(page.locator('#link-threshold-note')).toHaveClass(/text-danger/);
  expect(await storedUpTo(page)).toBe(2);
  expect(await within(page, Infinity)).toBe(expected.low);
  expect(errors).toEqual([]);
});

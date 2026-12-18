// A session of thousands of sequences saves, stashes and reopens (#414). Saved
// sessions used to hold a link object for every computed pair: 410 MB at 2,000
// sequences, and longer than a browser's longest string at about 3,000, so Save
// and autostash failed. Computed distances are now kept as one compact triangle
// per metric, and the session reopens with the same links at the same threshold,
// and the rest still there when the threshold is raised.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { confirmReplace, watchErrors, open, waitForModal } = require('./helpers');

// Generates n sequences, launches, and waits for the network
async function generate(page, n) {
  await page.evaluate(count => {
    document.querySelector('.generate-number').value = count;
    document.querySelector('.generate-sequences').click();
  }, n);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 2); // (the FASTA and the node list, #549)
  await page.click('#launch');
  await page.waitForFunction(count => session.data.nodes.length >= count && session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', n, { timeout: 600000 });
}

// What should be the same after reopening: the links, the visible ones, and the
// visible ones at a higher threshold
const state = page => page.evaluate(() => {
  const g = session.data.graph, threshold = MT.settings.get('link-threshold');
  let raised = 0;
  g.forEachValue(MT.settings.get('link-sort-variable'), v => { if (v <= Math.fround(threshold * 2)) raised++; });
  return { nodes: session.data.nodes.length, links: g.edgeCount, visible: g.visibleCount, threshold, raised };
});

test('a session of computed distances saves from the dialog compactly and reopens the same', async ({ page }) => {
  test.setTimeout(180000);
  const errors = watchErrors(page);
  await open(page);
  await generate(page, 300);
  const before = await state(page);
  expect(before.links).toBe(300 * 299 / 2);
  expect(before.visible).toBeGreaterThan(0);
  expect(before.raised).toBeGreaterThan(before.visible);

  await page.keyboard.press('Control+s');
  await waitForModal(page, '#session-save-modal');
  const modal = page.locator('#session-save-modal');
  await modal.locator('#save-file-name').fill('large');
  await modal.locator('#save-file-compress').uncheck();
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('#save-data').click()]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mt-large-session-')), 'large.microbetrace');
  fs.copyFileSync(await download.path(), file);
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  // The computed pairs are a triangle, not link objects
  expect(saved.formatVersion).toBe(2);
  expect(saved.data.links).toHaveLength(0);
  expect(saved.data.distances.ids).toHaveLength(300);

  await page.setInputFiles('#open-tab', file);
  await confirmReplace(page);
  await page.waitForFunction(() => session.data.graph.edgeCount > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  await expect.poll(() => state(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test('a session of 5,000 sequences saves, stashes and reopens', { tag: '@slow' }, async ({ page }) => {
  test.setTimeout(900000);
  const errors = watchErrors(page);
  await open(page);
  await page.evaluate(async () => (await import('/src/db.js')).db.setItem('stash-auto', 'true'));
  await generate(page, 5000);
  await page.waitForFunction(() => temp.autostash, null, { timeout: 60000 });
  const before = await state(page);
  expect(before.links).toBe(5000 * 4999 / 2);

  // Autostash's minute copy writes it (it failed with "Invalid string length")
  const stashed = await page.evaluate(async () => {
    await temp.autostash.tick();
    return { key: temp.autostash.key, warned: temp.autostash.warned };
  });
  expect(stashed.key).toMatch(/^stash-\d+-autostash$/);
  expect(stashed.warned).toBe(false);

  // Saving makes the text; reopening it gives the same network
  const size = await page.evaluate(async () => {
    window.savedText = await MT.sessionText('microbetrace');
    return window.savedText.length;
  });
  // About 5.3 characters a pair (67 million for the 12.5 million pairs; the rest is
  // the sequences, in the nodes and in the files), not about 200 a pair as before
  expect(size).toBeLessThan(150e6);
  await page.evaluate(() => { MT.applySession(JSON.parse(window.savedText)); window.savedText = null; });
  await page.waitForFunction(n => session.data.graph.edgeCount === n && document.getElementById('number-of-nodes').textContent !== '', before.links, { timeout: 300000 });
  await expect.poll(() => state(page), { timeout: 60000 }).toEqual(before);
  expect(errors).toEqual([]);
});

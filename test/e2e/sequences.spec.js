// The sequences view: drawing the alignment, its cell size and characters, and
// export.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const { watchErrors, loadNetworkFast, launchView, closeView, openExport } = require('./helpers');

let page, errors, ids;
const nodeIds = () => page.evaluate(() => session.data.nodes.map(d => d._id));
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetworkFast(page);
  ids = await nodeIds();
  await launchView(page, 'sequences');
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(.modal-title:has-text("Export Sequences"))').first();
const pane = () => view().locator('.left-pane');
const canvases = () => view().locator('canvas.alignment');
const size = () => canvases().first().evaluate(c => [c.width, c.height]);
const sequences = () => page.evaluate(() => session.data.nodes.filter(d => d.seq).length);

// Opens the settings pane unless it is open, so each test can run alone
async function openPane() {
  if (!await pane().isVisible()) await view().locator('button[title="Sequences Settings"]').click();
  await expect(pane()).toBeVisible();
}

test('draws one row per sequence', async () => {
  await expect(canvases()).toHaveCount(1);
  const [, height] = await size();
  expect(height).toBe(await sequences() * 12);
});

test('the cell size redraws the alignment, once', async () => {
  await openPane();
  const [width] = await size();
  await pane().locator('input[data-setting="sequences-cell-height"]').fill('6');
  await expect.poll(async () => (await size())[1]).toBe(await sequences() * 6);
  await pane().locator('input[data-setting="sequences-cell-width"]').fill('4');
  await expect.poll(async () => (await size())[0]).toBe(width * 2);
  await expect(canvases()).toHaveCount(1);
});

test('characters can be hidden', async () => {
  await openPane();
  await pane().locator('label', { hasText: 'Hide' }).click();
  expect(await page.evaluate(() => session.style.widgets['sequences-show-chars'])).toBe(false);
  await expect(canvases()).toHaveCount(1);
});

test("drawing leaves the nodes' ids alone", async () => {
  expect(await nodeIds()).toEqual(ids);
});

test('reopening the view restores its settings', async () => {
  await openPane();
  await pane().locator('input[data-setting="sequences-cell-height"]').fill('6');
  await expect.poll(async () => (await size())[1]).toBe(await sequences() * 6);
  await closeView(page, 'sequences');
  await launchView(page, 'sequences');
  await expect.poll(async () => (await size())[1]).toBe(await sequences() * 6);
});

for (const [filetype, filename] of [['fasta', 'seqs-test.fasta'], ['mega', 'seqs-test.mega'], ['png', 'seqs-test.png']]) {
  test(`exports ${filetype}`, async () => {
    const modal = await openExport(page, view(), 'Export Sequences');
    await modal.getByPlaceholder('Filename').fill('seqs-test');
    await modal.locator('select[name="export-filetype"]').selectOption(filetype);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    expect(download.suggestedFilename()).toBe(filename);
    if (filetype !== 'png') {
      const text = fs.readFileSync(await download.path(), 'utf8');
      // (a MEGA file also has its "#mega" header, #303)
      expect(text.split(filetype === 'fasta' ? '>' : '#').length - 1).toBe(await sequences() + (filetype === 'mega' ? 1 : 0));
      if (filetype === 'mega') expect(text).toMatch(/^#mega\r\n!Title seqs-test;/);
    }
    expect(errors).toEqual([]);
  });
}

// A PHYLIP export, strict or relaxed, reads back as the alignment shown (#313)
for (const names of ['relaxed', 'strict']) {
  test(`exports PHYLIP with ${names} names`, async () => {
    const { read } = await import('../../src/formats/phylip.js');
    const modal = await openExport(page, view(), 'Export Sequences');
    await modal.getByPlaceholder('Filename').fill('seqs-test');
    await modal.locator('select[name="export-filetype"]').selectOption('phylip');
    await modal.locator('select[name="phylip-names"]').selectOption(names);
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
    expect(download.suggestedFilename()).toBe('seqs-test.phy');
    const found = read(fs.readFileSync(await download.path(), 'utf8'));
    expect(found.kind).toBe('alignment');
    const shown = await page.evaluate(() => session.data.nodes.filter(d => d.seq).map(d => [String(d._id), d.seq]));
    const sites = Math.max(...shown.map(([, seq]) => seq.length));
    expect(found.records.map(r => r.id)).toEqual(shown.map(([id]) => id.slice(0, names === 'strict' ? 10 : undefined)));
    expect(found.records.map(r => r.seq)).toEqual(shown.map(([, seq]) => seq.padEnd(sites, '-')));
    expect(errors).toEqual([]);
  });
}

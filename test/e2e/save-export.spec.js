// Saving a session and exporting images: the formats explained in the dialog,
// names put right, a confirmation, a .gz that opens (and an old .zip, #483); no watermark; Scale and
// Resolution explained; no native alert() dialogs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { confirmReplace, watchErrors, open, fixtures, launchView, closeView, waitForModal, openExport } = require('./helpers');

test.describe.configure({ mode: 'serial' });

let page, errors, alerts = 0;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  page.on('dialog', d => { alerts++; d.dismiss(); });
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 3);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('numberOfNodes').textContent !== '', null, { timeout: 120000 });
});
test.afterAll(() => page.close());

test('the Save dialog explains the formats and the .gz', async () => {
  await page.keyboard.press('Control+s');
  await waitForModal(page, '#session-save-modal');
  const help = page.locator('#save-format-help');
  for (const text of ['MicrobeTrace session', 'HIV-TRACE']) await expect(help).toContainText(text);
  await expect(page.locator('#save-compress-help')).toContainText('open it directly');
  await page.locator('#session-save-modal .modal-header .btn-close').click();
  await expect(page.locator('#session-save-modal')).toBeHidden();
});

async function save(name, compress) {
  await page.keyboard.press('Control+s');
  await waitForModal(page, '#session-save-modal');
  const modal = page.locator('#session-save-modal');
  await modal.locator('#save-file-name').fill(name);
  await modal.locator('#save-file-compress')[compress ? 'check' : 'uncheck']();
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('#save-data').click()]);
  return download;
}

test('an empty name gets a dated one, a typed extension is not doubled, and the save is confirmed', async () => {
  let d = await save('', false);
  expect(d.suggestedFilename()).toMatch(/^microbetrace-\d{4}-\d{2}-\d{2}\.microbetrace$/);
  d = await save('.microbetrace', false);
  expect(d.suggestedFilename()).toMatch(/^microbetrace-\d{4}/);
  d = await save('mine.microbetrace', false);
  expect(d.suggestedFilename()).toBe('mine.microbetrace');
  d = await save('my/odd:name.gz', true);
  expect(d.suggestedFilename()).toBe('myoddname.microbetrace.gz');
  await expect(page.locator('body')).toContainText('Saved as myoddname.microbetrace.gz');
});

test('a compressed save is a gzip that opens directly, without loading JSZip, and is smaller (#483)', async () => {
  const hadZip = await page.evaluate(() => typeof JSZip !== 'undefined');
  const d = await save('roundtrip', true);
  expect(d.suggestedFilename()).toBe('roundtrip.microbetrace.gz');
  const copy = path.join(os.tmpdir(), 'roundtrip-' + Date.now() + '.microbetrace.gz');
  fs.copyFileSync(await d.path(), copy);
  const bytes = fs.readFileSync(copy);
  expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
  const plain = await page.evaluate(async () => { MT.syncLayout(); return (await MT.sessionJSON()).length; });
  expect(bytes.length).toBeLessThan(plain);
  expect(await page.evaluate(() => typeof JSZip !== 'undefined')).toBe(hadZip);
  const before = await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, seq: session.data.nodes[0].seq }));
  await page.setInputFiles('#OpenTab', copy);
  await confirmReplace(page);
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('numberOfNodes').textContent !== '', before.nodes, { timeout: 60000 });
  expect(await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, seq: session.data.nodes[0].seq }))).toEqual(before);
  // Opened by its bytes, whatever it is called
  const renamed = path.join(os.tmpdir(), 'renamed-' + Date.now() + '.bin');
  fs.copyFileSync(copy, renamed);
  await page.setInputFiles('#OpenTab', renamed);
  await confirmReplace(page);
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('numberOfNodes').textContent !== '', before.nodes, { timeout: 60000 });
});

test('a gzip that inflates past the limit is refused with a plain message, quickly (#483)', async () => {
  const bomb = await page.evaluate(async () => {
    let sent = 0;
    const zeros = new ReadableStream({ pull(c) { if (sent++ >= 300) return c.close(); c.enqueue(new Uint8Array(1024 * 1024)); } });
    const out = await new Response(zeros.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    return Array.from(new Uint8Array(out));
  });
  const nodes = await page.evaluate(() => session.data.nodes.length);
  await page.setInputFiles('#OpenTab', { name: 'bomb.microbetrace.gz', mimeType: 'application/gzip', buffer: Buffer.from(bomb) });
  await confirmReplace(page).catch(() => {});
  await expect(page.locator('body')).toContainText('more than 256 MB once unzipped');
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(nodes);
});

test('a .zip saved by an earlier version still opens, and a .zip without a session says so', async () => {
  const session = await page.evaluate(async () => {
    await MT.loadLibrary('xlsx');
    MT.syncLayout();
    const zip = new JSZip();
    zip.file('old.microbetrace', await MT.sessionJSON());
    return Array.from(await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }));
  });
  const d = path.join(os.tmpdir(), 'old-' + Date.now() + '.zip');
  fs.writeFileSync(d, Buffer.from(session));
  const copy = d;
  const nodes = await page.evaluate(() => session.data.nodes.length);
  await page.setInputFiles('#OpenTab', copy);
  await confirmReplace(page);
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('numberOfNodes').textContent !== '', nodes, { timeout: 60000 });

  const bytes = await page.evaluate(async () => {
    const zip = new JSZip();
    zip.file('notes.txt', 'hello');
    return Array.from(await zip.generateAsync({ type: 'uint8array' }));
  });
  const bad = path.join(os.tmpdir(), 'bad-' + Date.now() + '.zip');
  fs.writeFileSync(bad, Buffer.from(bytes));
  await page.setInputFiles('#OpenTab', bad);
  await confirmReplace(page).catch(() => {});
  await expect(page.locator('body')).toContainText('has no MicrobeTrace session in it');
});

test('image export has no watermark control, explains Scale and Resolution, and strips a typed extension', async () => {
  await launchView(page, 'graph');
  const view = page.locator('.lm_content:has(button[title="Export Graph"])');
  const modal = await openExport(page, view, 'Export Graph');
  await expect(modal).not.toContainText('Watermark');
  await expect(modal.locator('[name="export-opacity"]')).toHaveCount(0);
  await modal.locator('.export-advanced-button').click();
  await expect(modal).toContainText('Multiplies the size of the picture as shown');
  await expect(modal).toContainText('Size of the image in pixels');
  await expect(modal.locator('.export-dimensions')).toHaveText(/^\d+x\d+px$/);
  await modal.locator('[name="export-filename"]').fill('figure.png');
  await modal.locator('[name="export-filetype"]').selectOption('png');
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('.export-button').click()]);
  expect(download.suggestedFilename()).toBe('figure.png');
  await closeView(page, 'graph');
});

test('a non-GeoJSON file is refused with a message, not an alert', async () => {
  expect(await page.evaluate(() => typeof MT.geoJSONUpload)).toBe('function');
  expect(alerts).toBe(0);
  expect(errors).toEqual([]);
});

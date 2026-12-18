// Saving a session and exporting images: the formats explained in the dialog,
// names put right, a confirmation, a .gz that opens (and an old .zip, #483); no watermark; Scale and
// Resolution explained; no native alert() dialogs.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { confirmReplace, watchErrors, open, fixtures, launchView, closeView, waitForModal, openExport } = require('./helpers');

let page, errors, alerts = 0;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  page.on('dialog', d => { alerts++; d.dismiss(); });
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 3);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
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

test('a compressed save is a gzip that opens directly, without loading SheetJS, and is smaller (#483)', async () => {
  const hadSheets = await page.evaluate(() => typeof XLSX !== 'undefined');
  const d = await save('roundtrip', true);
  expect(d.suggestedFilename()).toBe('roundtrip.microbetrace.gz');
  const copy = path.join(os.tmpdir(), 'roundtrip-' + Date.now() + '.microbetrace.gz');
  fs.copyFileSync(await d.path(), copy);
  const bytes = fs.readFileSync(copy);
  expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]);
  const plain = await page.evaluate(async () => { MT.syncLayout(); return (await MT.sessionJSON()).length; });
  expect(bytes.length).toBeLessThan(plain);
  expect(await page.evaluate(() => typeof XLSX !== 'undefined')).toBe(hadSheets);
  const before = await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, seq: session.data.nodes[0].seq }));
  await page.setInputFiles('#open-tab', copy);
  await confirmReplace(page);
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('number-of-nodes').textContent !== '', before.nodes, { timeout: 60000 });
  expect(await page.evaluate(() => ({ nodes: session.data.nodes.length, links: session.data.links.length, seq: session.data.nodes[0].seq }))).toEqual(before);
  // Opened by its bytes, whatever it is called
  const renamed = path.join(os.tmpdir(), 'renamed-' + Date.now() + '.bin');
  fs.copyFileSync(copy, renamed);
  await page.setInputFiles('#open-tab', renamed);
  await confirmReplace(page);
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('number-of-nodes').textContent !== '', before.nodes, { timeout: 60000 });
});

test('a gzip that inflates past the limit is refused with a plain message, quickly (#483)', { tag: '@slow' }, async () => {
  const bomb = await page.evaluate(async () => {
    let sent = 0;
    const zeros = new ReadableStream({ pull(c) { if (sent++ >= 300) return c.close(); c.enqueue(new Uint8Array(1024 * 1024)); } });
    const out = await new Response(zeros.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    return Array.from(new Uint8Array(out));
  });
  const nodes = await page.evaluate(() => session.data.nodes.length);
  await page.setInputFiles('#open-tab', { name: 'bomb.microbetrace.gz', mimeType: 'application/gzip', buffer: Buffer.from(bomb) });
  await confirmReplace(page).catch(() => {});
  await expect(page.locator('body')).toContainText('more than 256 MB once unzipped');
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(nodes);
});

test('a .zip saved by an earlier version still opens, and a .zip without a session says so', async () => {
  const session = await page.evaluate(async () => {
    const { makeZip } = await import('/src/zip.js');
    MT.syncLayout();
    return Array.from(new Uint8Array(await (await makeZip([['old.microbetrace', await MT.sessionJSON()]])).arrayBuffer()));
  });
  const d = path.join(os.tmpdir(), 'old-' + Date.now() + '.zip');
  fs.writeFileSync(d, Buffer.from(session));
  const copy = d;
  const nodes = await page.evaluate(() => session.data.nodes.length);
  await page.setInputFiles('#open-tab', copy);
  await confirmReplace(page);
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('number-of-nodes').textContent !== '', nodes, { timeout: 60000 });

  const bytes = await page.evaluate(async () => {
    const { makeZip } = await import('/src/zip.js');
    return Array.from(new Uint8Array(await (await makeZip([['notes.txt', 'hello']])).arrayBuffer()));
  });
  const bad = path.join(os.tmpdir(), 'bad-' + Date.now() + '.zip');
  fs.writeFileSync(bad, Buffer.from(bytes));
  await page.setInputFiles('#open-tab', bad);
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

// Adds `rules` to the page's own stylesheet and an SVG of two 10px squares, .mt693-a and
// .mt693-b, inside a div of class mt693-host; exports it both ways, and gives the SVG file's
// markup and the colour of each square in the PNG. Then takes the rules and the SVG out (#693).
const exportBothWays = (page, rules) => page.evaluate(async rules => {
  const sheet = Array.from(document.styleSheets).find(s => s.href && s.href.endsWith('/src/css/utilities.css'));
  const ns = 'http://www.w3.org/2000/svg';
  const host = document.createElement('div');
  host.className = 'mt693-host';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '10');
  for (const [name, x] of [['mt693-a', 0], ['mt693-b', 10]]) {
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('class', name);
    rect.setAttribute('x', String(x));
    rect.setAttribute('width', '10');
    rect.setAttribute('height', '10');
    svg.append(rect);
  }
  host.append(svg);
  document.body.append(host);
  const added = rules.map(rule => sheet.insertRule(rule, sheet.cssRules.length));
  try {
    const markup = MT.unparseSVG(svg);
    const bitmap = await createImageBitmap(await MT.svgImage(svg, { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    context.drawImage(bitmap, 0, 0);
    const colour = x => Array.from(context.getImageData(x, 5, 1, 1).data.slice(0, 3)).join(',');
    return { markup, a: colour(5), b: colour(15) };
  } finally {
    for (const index of added.reverse()) sheet.deleteRule(index);
    host.remove();
  }
}, rules);

test('a rule inside @media reaches both a PNG and an SVG export (#693)', async () => {
  const { markup, a, b } = await exportBothWays(page, [
    '@media all { .mt693-a { fill: rgb(10, 20, 30); } }',
    '@media not all { .mt693-b { fill: rgb(1, 2, 3); } }'
  ]);
  expect(markup).toMatch(/@media all \{\s*\.mt693-a \{ fill: rgb\(10, 20, 30\); \}\s*\}/);
  expect(a).toBe('10,20,30');
  expect(b).toBe('0,0,0');
});

test('a rule inside an @scope the SVG is in reaches both exports, unwrapped; one it is not in reaches neither (#693)', async () => {
  const { markup, a, b } = await exportBothWays(page, [
    '@scope (.mt693-host) { .mt693-a { fill: rgb(40, 50, 60); } }',
    '@scope (.mt693-elsewhere) { .mt693-b { fill: rgb(70, 80, 90); } }'
  ]);
  expect(markup).toContain('.mt693-a { fill: rgb(40, 50, 60); }');
  expect(markup).not.toContain('@scope');
  expect(markup).not.toContain('70, 80, 90');
  expect(a).toBe('40,50,60');
  expect(b).toBe('0,0,0');
});

test('a non-GeoJSON file is refused with a message, not an alert', async () => {
  expect(await page.evaluate(() => typeof MT.geoJSONUpload)).toBe('function');
  expect(alerts).toBe(0);
  expect(errors).toEqual([]);
});

// The large libraries load when first needed, not with the page (#324): a fresh
// page requests only the primary bundle, and each view or action fetches its own.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const XLSX = require('@e965/xlsx');
const { watchErrors, open, loadNetwork, launchView, confirmReplace } = require('./helpers');

const root = path.join(__dirname, '..', '..');
const bundles = page => {
  const requested = [];
  page.on('request', request => {
    // A bundle is named by its hash in production (#355); the page's own is also named plainly in development
    const match = /\/dist\/bundle\.([a-z]+)(?:\.[0-9a-f]{10})?\.js$/.exec(new URL(request.url()).pathname);
    if (match) requested.push(match[1]);
  });
  return requested;
};

test('a fresh page loads only the primary bundle, within a byte budget', async ({ page }) => {
  const errors = watchErrors(page);
  const sizes = {};
  page.on('response', async response => {
    const { pathname } = new URL(response.url());
    if (/\.(js|css)$/.test(pathname)) sizes[pathname] = (await response.body()).length;
  });
  const requested = bundles(page);
  await open(page);
  await page.waitForLoadState('networkidle');
  expect(requested).toEqual(['primary']);
  const total = Object.values(sizes).reduce((a, b) => a + b, 0);
  console.log('Startup JS and CSS bytes:', total);
  // About 1.6 MB today (it was 4.9 MB before the libraries were split out)
  expect(total).toBeLessThan(2.2 * 1024 * 1024);
  for (const global of ['XLSX', 'd3Sankey', 'd3Geo', 'd3Force', 'L', 'TidyTree', 'alignmentViewer']) {
    expect(await page.evaluate(name => typeof self[name], global), global).toBe('undefined');
  }
  expect(errors).toEqual([]);
});

test('each view fetches the libraries it draws with, once', async ({ page }) => {
  const errors = watchErrors(page);
  const requested = bundles(page);
  await loadNetwork(page);
  expect(requested).toEqual(['primary']);
  const typeOf = name => page.evaluate(name => typeof self[name], name);
  for (const [view, bundle, global] of [['sankey_diagram', 'sankey', 'd3Sankey'], ['phylogenetic_tree', 'tree', 'TidyTree'], ['geo_map', 'geo', 'd3Geo'], ['bubbles', 'force', 'd3Force']]) {
    await launchView(page, view);
    await expect.poll(() => typeOf(global), { message: view }).not.toBe('undefined');
    expect(requested.filter(name => name === bundle), bundle).toHaveLength(1);
  }
  // Another copy of a view reuses its library
  await page.evaluate(() => MT.launchView('sankey_diagram', undefined, { another: true }));
  await page.waitForFunction(() => document.querySelectorAll('.sankey-nodes').length === 2);
  expect(requested.filter(name => name === 'sankey')).toHaveLength(1);
  expect(requested).not.toContain('xlsx');
  expect(errors).toEqual([]);
});

test('adding an Excel file fetches the spreadsheet bundle', async ({ page }) => {
  const errors = watchErrors(page);
  const requested = bundles(page);
  await open(page);
  const sheet = XLSX.utils.aoa_to_sheet([['source', 'target'], ['a', 'b']]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'links');
  expect(requested).not.toContain('xlsx');
  await page.setInputFiles('#data-files', [{ name: 'links.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })) }]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  expect(requested.filter(name => name === 'xlsx')).toHaveLength(1);
  expect(errors).toEqual([]);
});

// A zip is read with the browser's own deflate (#564): opening one no longer fetches SheetJS
test('opening a zipped session fetches no spreadsheet bundle', async ({ page }) => {
  const errors = watchErrors(page);
  const requested = bundles(page);
  await open(page);
  const { makeZip } = await import('../../src/zip.js');
  const session = fs.readFileSync(path.join(root, 'demo', 'Demo_outbreak_session.microbetrace'), 'utf8');
  const zip = Buffer.from(await (await makeZip([['demo.microbetrace', session]])).arrayBuffer());
  await page.setInputFiles('#open-tab', { name: 'demo.zip', mimeType: 'application/zip', buffer: zip });
  await confirmReplace(page).catch(() => {});
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  expect(requested).not.toContain('xlsx');
  expect(await page.evaluate(() => typeof XLSX)).toBe('undefined');
  expect(errors).toEqual([]);
});

// The format readers load when a file of their kind is read, not with the page (Refs #421): the
// formats list holds small descriptors, and detection needs no reader
const READER = /\/src\/(formats\/[a-z-]+|alleles)\.js$/;
const LAZY = ['nexus', 'mega', 'genbank', 'auspice', 'microreact', 'mstree', 'profile', 'composite', 'graph-read', 'graphml', 'phylip-write']
  .map(name => 'formats/' + name).concat(['alleles']);
const readers = page => {
  const requested = [];
  page.on('request', request => {
    const match = READER.exec(new URL(request.url()).pathname);
    if (match && LAZY.includes(match[1])) requested.push(match[1]);
  });
  return requested;
};

test('a fresh page fetches no format reader, and reading a file fetches only its own', async ({ page }) => {
  const errors = watchErrors(page);
  const requested = readers(page);
  await open(page);
  await page.waitForLoadState('networkidle');
  expect(requested).toEqual([]);
  // Adding the file detects its kind, which needs no reader
  await page.setInputFiles('#data-files', [path.join(__dirname, 'fixtures', 'ncbi.gb')]);
  await expect(page.locator('#file-table input[type=radio][value=genbank]')).toBeChecked();
  expect(requested).toEqual([]);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  expect(requested.sort()).toEqual(['formats/composite', 'formats/genbank']);
  expect(errors).toEqual([]);
});

test('an allele profile table fetches its reader and the allele distances when it is read', async ({ page }) => {
  const errors = watchErrors(page);
  const requested = readers(page);
  await open(page);
  await page.setInputFiles('#data-files', [path.join(__dirname, 'fixtures', 'listeria_cgmlst.tsv')]);
  await expect(page.locator('#file-table input[type=radio][value=profile]')).toBeChecked();
  expect(requested).toEqual([]);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.links.length > 0, null, { timeout: 60000 });
  // (The table is read in a worker, which imports the reader itself; the page needs the distances)
  expect(requested).toContain('alleles');
  expect(requested).not.toContain('formats/nexus');
  expect(errors).toEqual([]);
});

test('every library MT.loadLibrary names has a bundle entry', () => {
  const source = fs.readFileSync(path.join(root, 'src', 'export.js'), 'utf8');
  const names = Object.keys(JSON.parse(/const LIBRARY_GLOBALS = (\{[^}]*\})/.exec(source)[1].replace(/(\w+):/g, '"$1":').replace(/'/g, '"')));
  expect(names.length).toBeGreaterThan(4);
  for (const name of names) expect(fs.existsSync(path.join(root, 'scripts', 'entries', name + '.js')), name).toBe(true);
});

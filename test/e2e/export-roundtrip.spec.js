// Exports that go back in (#180): the node table, the link table, the sequences as FASTA and the
// distance matrix as CSV, each exported from its view as a user would, then loaded into a fresh
// page and compared with what was exported. A wrong column, a mis-escaped field or a lost
// value would show here, where checking that a file was made would not. The tests share the
// exporting page but not serially: one failing reloads it, and the others still run.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, open, launchView, viewsReady } = require('./helpers');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-roundtrip-'));
// The fixture nodes file's own fields, which go out and come back as they were loaded
const NODE_FIELDS = ['date', 'lat', 'lon', 'state', 'group'];

let page, errors, original;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await loadNetwork(page);
  original = await page.evaluate(fields => ({
    nodes: Object.fromEntries(session.data.nodes.map(d => [d._id, Object.fromEntries(fields.map(f => [f, d[f]]))])),
    seqs: Object.fromEntries(session.data.nodes.filter(d => typeof d.seq === 'string' && d.seq).map(d => [d._id, d.seq])),
    links: MT.getVisibleLinks().map(l => ({ source: l.source, target: l.target, distance: l.distance, tn93: l.tn93, contact: l.contact }))
  }), NODE_FIELDS);
});
test.afterAll(() => page.close());

// Exports from an open view with its own exporter (the one its Export button runs), and gives the
// saved file's path
async function exportFrom(view, filetype, filename) {
  await launchView(page, view);
  await viewsReady(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(([view, filetype, filename]) => {
      const item = layout.contentItems.find(i => i.componentType === view);
      return MT.exporterOf(item.container.element).run({ filetype, filename });
    }, [view, filetype, filename])
  ]);
  const file = path.join(dir, download.suggestedFilename());
  await download.saveAs(file);
  return file;
}

// A fresh page with the files loaded through the Files view
async function reload(browser, files) {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  await fresh.setInputFiles('#data-files', files);
  await expect(fresh.locator('#file-table .file-table-row')).toHaveCount(files.length);
  await fresh.click('#launch');
  await fresh.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  return { fresh, freshErrors };
}

test('the node and link tables, exported as CSV, load back with the same values', async ({ browser }) => {
  const nodesFile = await exportFrom('table', 'csv', 'roundtrip-nodes');
  // (The dataset is chosen in the Table view's settings pane)
  const table = page.locator('.lm_content:has(.table-grid)');
  await table.locator('.settings-toggle').click();
  await table.locator('.left-pane label', { has: page.locator('input[name="table-dataset"][value="links"]') }).click();
  await table.locator('.settings-toggle').click();
  const linksFile = await exportFrom('table', 'csv', 'roundtrip-links');
  expect(errors).toEqual([]);

  const { fresh, freshErrors } = await reload(browser, [nodesFile, linksFile]);
  const back = await fresh.evaluate(fields => ({
    nodes: Object.fromEntries(session.data.nodes.map(d => [d._id, Object.fromEntries(fields.map(f => [f, d[f]]))])),
    links: MT.getVisibleLinks().map(l => ({ source: l.source, target: l.target, distance: l.distance, tn93: l.tn93, contact: l.contact }))
  }), NODE_FIELDS);
  // Every node the table listed, with its fields as they were
  for (const [id, values] of Object.entries(original.nodes)) {
    expect(back.nodes[id], id).toBeDefined();
    for (const field of NODE_FIELDS) {
      expect(String(back.nodes[id][field] ?? ''), `${id} ${field}`).toBe(String(values[field] ?? ''));
    }
  }
  // Every link shown, with its distance and its other field
  const key = l => [l.source, l.target].sort().join(' ');
  const backLinks = new Map(back.links.map(l => [key(l), l]));
  for (const link of original.links) {
    const again = backLinks.get(key(link));
    expect(again, key(link)).toBeDefined();
    // (A computed link has no distance from the file, and a file's link no computed TN93)
    for (const field of ['distance', 'tn93']) {
      if (typeof link[field] === 'number') expect(again[field], `${key(link)} ${field}`).toBeCloseTo(link[field], 6);
      else expect(again[field] ?? null, `${key(link)} ${field}`).toBe(link[field] ?? null);
    }
    expect(String(again.contact ?? ''), key(link)).toBe(String(link.contact ?? ''));
  }
  expect(back.links.length).toBe(original.links.length);
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

test('the sequences, exported as FASTA, load back the same', async ({ browser }) => {
  const file = await exportFrom('sequences', 'fasta', 'roundtrip-sequences');
  expect(errors).toEqual([]);
  const { fresh, freshErrors } = await reload(browser, [file]);
  const back = await fresh.evaluate(() => Object.fromEntries(session.data.nodes.filter(d => typeof d.seq === 'string' && d.seq).map(d => [d._id, d.seq])));
  expect(Object.keys(back).sort()).toEqual(Object.keys(original.seqs).sort());
  for (const [id, seq] of Object.entries(original.seqs)) expect(back[id], id).toBe(seq);
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

test('the distance matrix, exported as CSV, loads back with the same distances', async ({ browser }) => {
  // The matrix as the heatmap has it: every pair, by ID, under the metric the network sorts by
  const matrixOf = p => p.evaluate(async () => {
    const labels = MT.getDMLabels();
    const dm = await MT.getDM(Infinity);
    const n = labels.length, out = {};
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const v = dm[i * n + j];
      out[[labels[i], labels[j]].sort().join(' ')] = Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v;
    }
    return out;
  });
  await launchView(page, 'heatmap');
  // (Its matrix is computed in a worker after the view opens)
  await expect(page.locator('.heatmap-svg .cells')).toHaveCount(1, { timeout: 60000 });
  const file = await exportFrom('heatmap', 'csv', 'roundtrip-matrix');
  const before = await matrixOf(page);
  expect(errors).toEqual([]);
  const { fresh, freshErrors } = await reload(browser, [file]);
  const after = await matrixOf(fresh);
  expect(Object.keys(after).length).toBe(Object.keys(before).length);
  // (Some 48,000 pairs: compared in a loop and checked once, as an expect each took 40 s)
  const differ = Object.entries(before).filter(([pair, value]) => typeof value === 'string' ? after[pair] !== value :
    // (Kept as 32-bit floats, so to about 7 digits)
    !(Math.abs(after[pair] - value) <= 1e-6 * Math.abs(value) + 1e-12)).map(([pair, value]) => `${pair}: ${after[pair]} vs ${value}`);
  expect(differ).toEqual([]);
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

// A GML file names its nodes by label, and keeps its own ids (0, 1, 2) as an `id` field. The
// Table writes both `_id` and `id`, and loaded back the IDs are `_id`'s, not the GML ids (#634).
test('a GML network\'s node table, exported as CSV, loads back with the same IDs', async ({ browser }) => {
  const gml = await browser.newPage();
  const gmlErrors = watchErrors(gml);
  await open(gml);
  await gml.setInputFiles('#data-files', path.join(__dirname, 'fixtures', 'outbreak.gml'));
  await expect(gml.locator('#file-table .file-table-row')).toHaveCount(1);
  await gml.click('#launch');
  await gml.waitForFunction(() => session.data.nodes.length === 3 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  const before = await gml.evaluate(() => Object.fromEntries(session.data.nodes.map(d => [d._id, { id: d.id, county: d.county }])));
  expect(Object.keys(before).sort()).toEqual(['P1', 'P2', 'P3']);
  await launchView(gml, 'table');
  await viewsReady(gml);
  const [download] = await Promise.all([
    gml.waitForEvent('download'),
    gml.evaluate(() => {
      const item = layout.contentItems.find(i => i.componentType === 'table');
      // Every field, so both _id and the GML's own id are written
      const columns = item.container.element.querySelector('[name="export-columns"]');
      columns.value = 'all';
      return MT.exporterOf(item.container.element).run({ filetype: 'csv', filename: 'roundtrip-gml-nodes' });
    })
  ]);
  const file = path.join(dir, download.suggestedFilename());
  await download.saveAs(file);
  const header = fs.readFileSync(file, 'utf8').split(/\r?\n/)[0].split(',');
  expect(header).toEqual(expect.arrayContaining(['_id', 'id']));
  expect(gmlErrors).toEqual([]);
  await gml.close();

  const { fresh, freshErrors } = await reload(browser, [file]);
  const after = await fresh.evaluate(() => Object.fromEntries(session.data.nodes.map(d => [d._id, { id: d.id, county: d.county }])));
  expect(Object.keys(after).sort()).toEqual(['P1', 'P2', 'P3']);
  for (const [id, values] of Object.entries(before)) {
    expect(String(after[id].id), id).toBe(String(values.id));
    expect(after[id].county ?? null, id).toBe(values.county ?? null);
  }
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

// Nexus files (#316, #315): recognised by their #NEXUS line and loaded as their tree, alignment
// and distances, with BEAST's tip values as node fields; and the Nexus exports of the
// Phylogenetic Tree, Sequences and Heatmap views, read back as the same tree, alignment and
// distances.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, launchView, openExport } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(() => page.close());

const fixture = name => path.join(__dirname, 'fixtures', name);
const rows = () => page.locator('#file-table .file-table-row');

async function launch(name, nodes) {
  await page.setInputFiles('#data-files', [fixture(name)]);
  await expect(rows()).toHaveCount(1);
  await expect(page.locator('#file-table .file-detected')).toContainText('from its contents');
  await expect(page.locator('#file-table input[type=radio][value=nexus]')).toBeChecked();
  await expect(page.locator('#file-table label:has(> input[value=nexus])')).toHaveText('Nexus');
  await page.click('#launch');
  await page.waitForFunction(n => session.data.nodes.length === n, nodes, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
}

async function save(view, title, filetype) {
  const modal = await openExport(page, view, title);
  await modal.getByPlaceholder('Filename').fill('nexus-test');
  await modal.locator('select[name="export-filetype"]').selectOption(filetype);
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('button', { hasText: 'Export' }).click()]);
  await expect(modal).toBeHidden();
  return [download.suggestedFilename(), fs.readFileSync(await download.path(), 'utf8')];
}

test('a BEAST-shaped file loads its first tree, with the tip values as fields, and says it skipped the rest', async () => {
  await launch('beast.trees.nex', 4);
  const nodes = await page.evaluate(() => session.data.nodes.map(d => ({ id: d._id, rate: d.rate })));
  expect(nodes.map(n => n.id).sort()).toEqual(['A_2019', 'B_2020', 'C [ward 3]', 'D\'s case']);
  expect(nodes.find(n => n.id === 'A_2019').rate).toBe(1.2);
  await expect(page.locator('.toast', { hasText: 'only the first, "STATE_0", was read' }).first()).toBeAttached();
  expect(await page.evaluate(() => session.data.links.length)).toBe(6);
  expect(errors).toEqual([]);
});

test('the Phylogenetic Tree view draws the file\'s tree and exports it as Nexus that reads back the same', async () => {
  await launch('beast.trees.nex', 4);
  await launchView(page, 'phylogenetic_tree');
  const view = page.locator('.lm_content:has(button[title="Export Phylogenetic Tree"])').first();
  await expect(view.locator('svg text', { hasText: 'C [ward 3]' }).first()).toBeAttached({ timeout: 30000 });
  const [name, text] = await save(view, 'Export Phylogenetic Tree', 'nexus');
  expect(name).toBe('nexus-test.nex');
  expect(text).toContain("'C [ward 3]'");
  expect(text).toContain("'D''s case'");
  const { parse } = await import('../../src/formats/nexus.js');
  const back = parse(text);
  expect(back.warnings).toEqual([]);
  // The tree's tips, read back, are the nodes, and its distances the links'
  const ids = await page.evaluate(tree => patristic.parseNewick(tree).toMatrix().ids, back.tree);
  expect(ids.sort()).toEqual(['A_2019', 'B_2020', 'C [ward 3]', 'D\'s case']);
  expect(errors).toEqual([]);
});

test('a PAUP*-shaped file loads its interleaved alignment and its distances; Sequences and Heatmap export them as Nexus', async () => {
  await launch('paup.nex', 4);
  const seqs = await page.evaluate(() => Object.fromEntries(session.data.nodes.map(d => [d._id, d.seq])));
  expect(seqs['P1']).toBe('ACGTACGTACGT');
  expect(seqs['P\'3']).toBe('A-GTRYATACGT');
  await expect(page.locator('.toast', { hasText: 'ASSUMPTIONS' }).first()).toBeAttached();
  const { parse } = await import('../../src/formats/nexus.js');

  await launchView(page, 'sequences');
  const sequences = page.locator('.lm_content:has(.modal-title:has-text("Export Sequences"))').first();
  const [name, text] = await save(sequences, 'Export Sequences', 'nexus');
  expect(name).toBe('nexus-test.nex');
  const shown = await page.evaluate(() => session.data.nodes.map(d => [d._id, d.seq]));
  const back = parse(text);
  expect(back.sequences.map(s => [s.id, s.seq]).sort()).toEqual(shown.map(([id, seq]) => [id, seq.replace(/\?/g, 'N')]).sort());

  await launchView(page, 'heatmap');
  const heatmap = page.locator('.lm_content:has(button[title="Export Heatmap"])').first();
  const [, csv] = await save(heatmap, 'Export Heatmap', 'csv');
  const [matrixName, matrix] = await save(heatmap, 'Export Heatmap', 'nexus');
  expect(matrixName).toBe('nexus-test.nex');
  const cells = text => text.trim().split(/\r?\n/).slice(1).map(line => line.split(',').slice(1).map(v => v === '' ? null : Number(v)));
  expect(cells(parse(matrix).matrix)).toEqual(cells(csv));
  expect(errors).toEqual([]);
});

test('a tree with no branch lengths is left out, with a warning, and the sequences load', async () => {
  await launch('cladogram.nex', 3);
  await expect(page.locator('.toast', { hasText: 'has no branch lengths' }).first()).toBeAttached();
  expect(errors).toEqual([]);
});

test('a broken Nexus file says what is wrong', async () => {
  await page.setInputFiles('#data-files', [{ name: 'broken.nex', mimeType: 'text/plain', buffer: Buffer.from('#NEXUS\nbegin trees; tree t = ((a:1,b:1); end;\n') }]);
  await expect(page.locator('#file-table input[type=radio][value=nexus]')).toBeChecked();
  await page.click('#launch');
  await expect(page.locator('.toast', { hasText: 'broken.nex' }).first()).toBeVisible({ timeout: 20000 });
  await expect(page.locator('#launch')).toBeEnabled({ timeout: 20000 });
});

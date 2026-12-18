// The files view: adding files and choosing how each is read, the loading
// settings, generating sequences, the sequence controls (alignment and audit)
// and launching.
const { test, expect } = require('@playwright/test');
const { fixtures, watchErrors, open, waitForModal, closeView, launchView } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(#file-table)').first();
const pane = () => view().locator('.left-pane');
const rows = () => page.locator('#file-table .file-table-row');
const row = name => rows().filter({ hasText: name });
const fields = name => row(name).locator('select');
const get = key => page.evaluate(key => session.style.widgets[key], key);

// Each test sets up what it needs, so it passes alone (#177): the fixture
// files, the settings pane and the sequence dialog are opened only if an
// earlier test hasn't already.
const ensureFiles = async () => {
  if (await rows().count() === 0) await page.setInputFiles('#data-files', fixtures);
  await expect(rows()).toHaveCount(3);
};
const ensureSettings = async () => {
  // The pane stays "visible" to Playwright while slid out of sight, so the
  // button's active class says whether it is open
  const button = view().locator('button[title="Files Settings"]');
  if (!await button.evaluate(b => b.classList.contains('active'))) await button.click();
  await expect(pane()).toBeVisible();
};
const ensureSequenceDialog = async () => {
  if (!await page.locator('#sequence-controls-modal').isVisible()) {
    await view().locator('button', { hasText: 'Sequence Settings' }).click();
    await waitForModal(page, '#sequence-controls-modal');
  }
};

test('lists added files, reading each as its kind', async () => {
  await page.setInputFiles('#data-files', fixtures);
  await expect(rows()).toHaveCount(3);
  await expect(row('links.csv').locator('label:has(> input:checked)')).toHaveText('Link');
  await expect(row('nodes.csv').locator('label:has(> input:checked)')).toHaveText('Node');
  await expect(row('seqs.fasta').locator('label:has(> input:checked)')).toHaveText('FASTA');
  // The fields named for what they hold are chosen
  expect(await fields('links.csv').evaluateAll(s => s.map(s => s.value))).toEqual(['source', 'target', 'distance']);
  expect(await fields('nodes.csv').nth(0).inputValue()).toBe('id');
  await expect(fields('seqs.fasta').first()).toBeHidden();
  await expect(page.locator('#launch')).toBeEnabled();
});

test("changing a file's kind changes its fields", async () => {
  await ensureFiles();
  await row('links.csv').locator('label', { hasText: 'Node' }).click();
  await expect(row('links.csv').locator('label', { hasText: 'Sequence' })).toBeVisible();
  await expect(fields('links.csv').nth(2)).toBeHidden();
  expect(await page.evaluate(() => session.files.find(f => f.name === 'links.csv').format)).toBe('node');
  await row('links.csv').locator('label', { hasText: 'Matrix' }).click();
  await expect(fields('links.csv').first()).toBeHidden();
  await row('links.csv').locator('label', { hasText: 'Link' }).click();
  await expect(fields('links.csv').nth(2)).toBeVisible();
  expect(await page.evaluate(() => { const f = session.files.find(f => f.name === 'links.csv'); return [f.format, f.field1, f.field2, f.field3]; }))
    .toEqual(['link', 'source', 'target', 'distance']);
});

test('the distance metric sets the link threshold', async () => {
  await ensureFiles();
  await ensureSettings();
  await view().locator('button[title="Files Settings"]').click();
  await expect(pane()).toBeVisible();
  const metric = pane().locator('select[data-setting="default-distance-metric"]');
  await metric.selectOption('snps');
  await expect.poll(() => get('link-threshold')).toBe(await page.evaluate(() => MT.distanceMetrics.snps.threshold));
  await expect(pane().locator('input[data-setting="link-threshold"]')).toHaveAttribute('step', '1');
  // GapMM works with any metric
  await expect(pane().locator('option[value="GAPMM"]')).toBeEnabled();
  await metric.selectOption('tn93');
  await expect.poll(() => get('link-threshold')).toBe(0.015);
});

test('the HIV-TRACE ambiguity strategy has a threshold', async () => {
  await ensureSettings();
  const threshold = pane().locator('input[data-setting="ambiguity-threshold"]');
  await expect(threshold).toBeHidden();
  await pane().locator('select[data-setting="ambiguity-resolution-strategy"]').selectOption('HIVTRACE-G');
  await expect(threshold).toBeVisible();
  await pane().locator('select[data-setting="ambiguity-resolution-strategy"]').selectOption('AVERAGE');
  await expect(threshold).toBeHidden();
});

test('the view to launch is a setting', async () => {
  await ensureSettings();
  await pane().locator('select[data-setting="default-view"]').selectOption('table');
  expect(await get('default-view')).toBe('table');
  await pane().locator('select[data-setting="default-view"]').selectOption('network');
});

test('sequences can be generated', async () => {
  await ensureFiles();
  await ensureSettings();
  await pane().locator('.nav-link', { hasText: 'Experimental' }).click();
  await pane().locator('input.generate-number').fill('10');
  await pane().locator('button', { hasText: 'Sequences' }).click();
  // The sequences as FASTA, and their genealogy as a node list (#549)
  await expect(rows()).toHaveCount(5);
  await expect(row('generatedSequences.fasta').locator('label:has(> input:checked)')).toHaveText('FASTA');
  await expect(row('generatedNodes.csv').locator('label:has(> input:checked)')).toHaveText('Node');
  await pane().locator('.nav-link', { hasText: 'Files' }).click();
  await view().locator('button[title="Files Settings"]').click();
  await expect(pane()).toBeHidden();
  // ...and removed
  await row('generatedNodes.csv').locator('a[title="Remove this file"]').click();
  await row('generatedSequences.fasta').locator('a[title="Remove this file"]').click();
  await expect(rows()).toHaveCount(3);
  expect(await page.evaluate(() => session.files.map(f => f.name).sort())).toEqual(['links.csv', 'nodes.csv', 'seqs.fasta']);
});

test('the sequence controls preview the sequences, and align them with Smith-Waterman', async () => {
  await ensureFiles();
  await ensureSequenceDialog();
  const modal = page.locator('#sequence-controls-modal');
  await expect(modal.locator('.alignment-preview canvas')).toHaveCount(1, { timeout: 30000 });
  // The preview scrolls inside the dialog rather than spilling out of it
  const [preview, dialog] = await Promise.all([modal.locator('.alignment-preview'), modal.locator('.modal-content')].map(l => l.boundingBox()));
  expect(preview.x + preview.width).toBeLessThanOrEqual(dialog.x + dialog.width);
  expect(await modal.locator('.alignment-preview').evaluate(el => getComputedStyle(el).overflowX)).toBe('auto');
  await expect(modal.locator('.align-config-row').first()).toBeHidden();
  await modal.locator('label', { hasText: 'Smith-Waterman' }).click();
  await expect(modal.locator('.align-config-row').first()).toBeVisible();
  expect(await get('align-sw')).toBe(true);
  // The band starts at 100, balancing speed and accuracy
  await expect(modal.getByLabel('Band Width')).toHaveValue('100');
  // Consensus is the default, so there is no reference file to choose
  expect(await get('reference-source-consensus')).toBe(true);
  await expect(modal.locator('.reference-file-row')).toBeHidden();
  await modal.locator('label', { hasText: 'First Sequence' }).click();
  await expect(modal.locator('.reference-file-row')).toBeHidden();
  expect(await get('reference-source-first')).toBe(true);
  await modal.locator('label', { hasText: 'Load From FASTA' }).click();
  await expect(modal.locator('.reference-file-row')).toBeVisible();
  expect(await get('reference-source-file')).toBe(true);
  await modal.locator('label', { hasText: /^\s*None\s*$/ }).click();
  await expect(modal.locator('.align-config-row').first()).toBeHidden();
  expect(await get('align-sw')).toBe(false);
});

test('the audit flags odd sequences, which can be excluded', async () => {
  await ensureFiles();
  await ensureSequenceDialog();
  const modal = page.locator('#sequence-controls-modal');
  await modal.locator('.nav-link', { hasText: 'Audit' }).click();
  await page.setInputFiles('#data-files', { name: 'odd.fasta', mimeType: 'text/plain', buffer: Buffer.from('>empty\n\n>gaps\n-----\n>rna\nACGUACGU\n') });
  await expect(rows()).toHaveCount(4);
  await modal.locator('button', { hasText: 'Run' }).click();
  const flagged = modal.locator('.audited-sequences .alert');
  await expect(flagged.filter({ hasText: 'gaps appears to be all gaps' })).toHaveCount(1);
  await expect(flagged.filter({ hasText: 'rna appears to be RNA' })).toHaveCount(1);
  await flagged.filter({ hasText: 'rna appears to be RNA' }).locator('button').click();
  expect(await page.evaluate(() => session.data.nodeExclusions)).toContain('rna');
  await expect(flagged.filter({ hasText: 'rna appears to be RNA' }).locator('button')).toHaveText('Include');
  await flagged.filter({ hasText: 'rna appears to be RNA' }).locator('button').click();
  expect(await page.evaluate(() => session.data.nodeExclusions)).not.toContain('rna');
  await modal.locator('button', { hasText: 'Close' }).click();
  await expect(modal).toBeHidden();
  await row('odd.fasta').locator('a[title="Remove this file"]').click();
  await expect(rows()).toHaveCount(3);
});

test('launching builds the network', async () => {
  await ensureFiles();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(310);
  expect(errors).toEqual([]);
});

// Made-up data to go with the generated sequences (#513): a second node file, its cases keyed
// by the sequences' ids, which the map, the timeline and the other views can use
test('generated sequences can come with made-up demographics, places and dates', async ({ browser }) => {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  const filesView = fresh.locator('.lm_content:has(#file-table)').first();
  await filesView.locator('button[title="Files Settings"]').click();
  const settings = filesView.locator('.left-pane');
  await settings.locator('.nav-link', { hasText: 'Experimental' }).click();
  for (const name of ['Demographics', 'Places', 'Dates']) {
    const box = settings.getByLabel(name, { exact: true });
    await expect(box).not.toBeChecked();
    await box.check();
  }
  expect(await fresh.evaluate(() => ['demographics', 'places', 'dates'].map(k => session.style.widgets['generate-' + k]))).toEqual([true, true, true]);
  await settings.locator('input.generate-number').fill('40');
  await settings.locator('button', { hasText: 'Sequences' }).click();
  const fileRows = fresh.locator('#file-table .file-table-row');
  await expect(fileRows).toHaveCount(2);
  await expect(fileRows.filter({ hasText: 'generatedNodes.csv' }).locator('label:has(> input:checked)')).toHaveText('Node');
  await fresh.click('#launch');
  await fresh.waitForFunction(() => session.data.nodes.length === 40 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  const nodes = await fresh.evaluate(() => session.data.nodes.map(d => ({ id: d._id, seq: !!d.seq, state: d.State, lat: d.latitude, sex: d['Sex at Birth'], exposure: d.exposureDate })));
  // Every case has its sequence and its made-up data, joined by id
  for (const d of nodes) {
    expect(d.seq, d.id).toBe(true);
    expect(typeof d.state, d.id).toBe('string');
    expect(Number(d.lat), d.id).toBeGreaterThan(24);
    expect(['Male', 'Female'], d.id).toContain(d.sex);
    expect(d.exposure, d.id).toBeTruthy();
  }
  // The map finds the coordinates and states by their names
  const found = await fresh.evaluate(() => MT.detectLocationFields());
  expect(found).toMatchObject({ lat: 'latitude', lon: 'longitude', state: 'State' });
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

// #681: each mount of the view used to add another Cancel handler to the page's loading dialog,
// so one Cancel repeated the work and the toast. Reopening the view must leave one.
test('reopening Files twice, then cancelling a load, says so once', async ({ page }) => {
  const errors = watchErrors(page);
  // Workers that never reply, so the load is still waiting when Cancel is pressed
  await page.addInitScript(() => {
    window.Worker = class { postMessage() {} terminate() {} };
  });
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(3);
  for (let i = 0; i < 2; i++) {
    await closeView(page, 'files');
    await launchView(page, 'files');
  }
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(3);
  await page.click('#launch');
  await expect(page.locator('#loading-information-modal')).toHaveClass(/show/);
  await page.click('#loading-cancel');
  await expect(page.locator('#loading-information-modal')).not.toHaveClass(/show/);
  await expect(page.locator('.toast', { hasText: 'Loading was cancelled' })).toHaveCount(1);
  expect(errors).toEqual([]);
});

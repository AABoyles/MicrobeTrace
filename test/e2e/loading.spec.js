/* global stalled, RealWorker -- set on window by the specs' page.evaluate calls */
// The loading dialog (#265, #190): real progress, a Cancel that stops the work,
// and a live region for the progress text; and what a file is read as, decided
// from its contents (#267).
const path = require('path');
const { test, expect } = require('@playwright/test');
const { fixtures, watchErrors, open } = require('./helpers');

const fixture = name => path.join(__dirname, 'fixtures', name);
const file = (name, text) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
const upload = name => ({ name, mimeType: 'text/plain', buffer: require('fs').readFileSync(fixture(name)) });

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
});
test.afterEach(() => page.close());

const rows = () => page.locator('#file-table .file-table-row');
const row = name => rows().filter({ hasText: name });
const active = name => row(name).locator('label:has(> input:checked)');

test('Cancel terminates the workers and returns to the files, still listed', async () => {
  // Workers that never reply, so the load is waiting on one
  await page.addInitScript(() => {
    window.stalled = { started: 0, terminated: 0 };
    window.Worker = class {
      constructor() { window.stalled.started++; }
      postMessage() {}
      terminate() { window.stalled.terminated++; }
    };
  });
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await expect(rows()).toHaveCount(3);
  await page.click('#launch');
  await expect(page.locator('#loading-information-modal')).toHaveClass(/show/);
  await expect(page.locator('#loading-progress-text')).toContainText('Parsing');
  const started = await page.evaluate(() => stalled.started);
  expect(started).toBeGreaterThan(0);
  await page.click('#loading-cancel');
  await expect(page.locator('#loading-information-modal')).not.toHaveClass(/show/);
  expect(await page.evaluate(() => stalled.terminated)).toBeGreaterThan(0);
  await expect(rows()).toHaveCount(3);
  await expect(page.locator('#launch')).toBeEnabled();
  await expect(page.locator('.toast', { hasText: 'cancelled' }).first()).toBeVisible();
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(0);
  expect(await page.evaluate(() => session.files.length)).toBe(3);
  await expect(page.locator('#file-table')).toBeVisible();
  expect(errors).toEqual([]);
});

test('after a cancel, Launch loads the files', async () => {
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await expect(rows()).toHaveCount(3);
  // Stall the workers for the first launch only
  await page.evaluate(() => {
    window.RealWorker = Worker;
    window.Worker = class { postMessage() {} terminate() {} };
  });
  await page.click('#launch');
  await expect(page.locator('#loading-information-modal')).toHaveClass(/show/);
  await page.click('#loading-cancel');
  await expect(page.locator('#loading-information-modal')).not.toHaveClass(/show/);
  await expect(page.locator('#launch')).toBeEnabled();
  await page.evaluate(() => { window.Worker = RealWorker; });
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && session.data.clusters.length > 0, null, { timeout: 60000 });
});

test('the progress text names the steps, with a percentage for the distances, in a live region', async () => {
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await expect(rows()).toHaveCount(3);
  await page.evaluate(() => {
    window.seen = [];
    new MutationObserver(() => seen.push(document.getElementById('loading-progress-text').textContent))
      .observe(document.getElementById('loading-progress-text'), { childList: true, characterData: true, subtree: true });
  });
  await page.click('#launch');
  await expect(page.locator('#loading-progress-text')).toHaveAttribute('role', 'status');
  await expect(page.locator('#loading-progress-text')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('#loading-information-modal .dna')).toHaveAttribute('aria-hidden', 'true');
  await page.waitForFunction(() => session.data.clusters.length > 0, null, { timeout: 60000 });
  const seen = await page.evaluate(() => seen);
  expect(seen.some(t => /^Parsing/.test(t))).toBe(true);
  expect(seen.some(t => /^Computing distances \(\d+%\)/.test(t))).toBe(true);
  await expect(page.locator('#loading-information-modal')).toHaveAttribute('aria-busy', 'false');
});

test('there is no Close that leaves the work running, and no joke toast', async () => {
  await open(page);
  await expect(page.locator('#loading-information-modal .modal-footer button:not([hidden])')).toHaveText(['Cancel']);
  expect(await page.evaluate(() => document.body.innerHTML.includes('reverse the DNA'))).toBe(false);
});

test('a distance matrix named dm.csv is read as a matrix, and loads', async () => {
  await open(page);
  await page.setInputFiles('#data-files', fixture('dm.csv'));
  await expect(active('dm.csv')).toHaveText('Matrix');
  await expect(row('dm.csv').locator('.file-detected')).toContainText('distance matrix');
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 4 && session.data.graph.m === 6, null, { timeout: 60000 });
});

test('a tab-separated matrix and a triangular matrix are matrices', async () => {
  await open(page);
  await page.setInputFiles('#data-files', [fixture('dm.tsv'), fixture('tri.csv')]);
  await expect(active('dm.tsv')).toHaveText('Matrix');
  await expect(active('tri.csv')).toHaveText('Matrix');
  await expect(row('dm.tsv').locator('.file-detected')).toContainText('tab-separated');
});

test('a tab-separated link list has its columns, and loads', async () => {
  await open(page);
  await page.setInputFiles('#data-files', fixture('links.tsv'));
  await expect(active('links.tsv')).toHaveText('Link');
  expect(await row('links.tsv').locator('select').evaluateAll(s => s.map(s => s.value))).toEqual(['source', 'target', 'distance']);
  await expect(page.locator('#launch')).toBeEnabled();
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 4 && session.data.graph.m === 3, null, { timeout: 60000 });
});

test('a file is read from its contents: FASTA, Newick, nodes, links', async () => {
  await open(page);
  await page.setInputFiles('#data-files', [
    file('sequences.txt', '>a\nACGT\n>b\nACGA\n'),
    upload('tree.txt'),
    upload('patients.csv'),
    file('pairs.dat', 'source,target\nA,B\nB,C\n')
  ]);
  await expect(rows()).toHaveCount(4);
  await expect(active('sequences.txt')).toHaveText('FASTA');
  await expect(active('tree.txt')).toHaveText('Newick');
  await expect(active('patients.csv')).toHaveText('Node');
  await expect(active('pairs.dat')).toHaveText('Link');
  // ...and the choice is still the user's
  await row('patients.csv').locator('label', { hasText: 'Link' }).click();
  await expect(active('patients.csv')).toHaveText('Link');
});

test('binary, empty and one-column files each say what is wrong (#430)', async () => {
  await open(page);
  const problem = name => row(name).locator('.file-problem');
  await page.setInputFiles('#data-files', {
    name: 'picture.csv', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0xff, 0xfe, 0, 1, 2, 3])
  });
  await expect(problem('picture.csv')).toHaveText('This isn\u2019t a text file.');
  await page.setInputFiles('#data-files', file('empty.csv', ''));
  await expect(problem('empty.csv')).toHaveText('The file is empty.');
  await page.setInputFiles('#data-files', file('one.csv', 'id\na\nb\nc\n'));
  await row('one.csv').locator('label', { hasText: 'Link' }).click();
  await expect(problem('one.csv')).toHaveText('This file has one column; a link list needs at least two.');
});

// A file's row: the columns it suggests, what keeps it from loading, and its
// Resave and Remove buttons, pinned down before the row was split into
// helpers (#434)
test('a file row names what it lacks, resaves the file and removes it', async () => {
  await open(page);
  const problem = name => row(name).locator('.file-problem');
  const selects = name => row(name).locator('select');
  await page.setInputFiles('#data-files', file('pairs.csv', 'a,b,c\n1,2,0.1\n3,4,0.2\n'));
  await expect(active('pairs.csv')).toHaveText('Link');
  // No column is named for what it holds, so Source and Target are taken in
  // order, and a link's distance stays None
  expect(await selects('pairs.csv').evaluateAll(s => s.map(s => s.value))).toEqual(['a', 'b', 'None']);
  await expect(problem('pairs.csv')).toBeHidden();
  await selects('pairs.csv').nth(1).selectOption('a');
  await expect(problem('pairs.csv')).toHaveText('Source and Target need to be different columns.');
  await selects('pairs.csv').nth(1).selectOption('None');
  await expect(problem('pairs.csv')).toHaveText('Choose the Source and Target columns.');
  await row('pairs.csv').locator('label', { hasText: 'Node' }).click();
  // Changing the kind matches the columns again, and a node's Sequence stays None
  expect(await selects('pairs.csv').evaluateAll(s => s.slice(0, 2).map(s => s.value))).toEqual(['a', 'None']);
  await expect(row('pairs.csv').locator('.file-field label').first()).toHaveText('ID');
  await selects('pairs.csv').first().selectOption('None');
  await expect(problem('pairs.csv')).toHaveText('Choose the ID column.');
  const [download] = await Promise.all([page.waitForEvent('download'), row('pairs.csv').locator('a[title="Resave this file"]').click()]);
  expect(download.suggestedFilename()).toBe('pairs.csv');
  await row('pairs.csv').locator('a[title="Remove this file"]').click();
  await expect(rows()).toHaveCount(0);
  expect(await page.evaluate(() => session.files.length)).toBe(0);
  await expect(page.locator('.drop-zone-group')).toBeVisible();
});

test('prose, which has no columns to split, is called a one-column file', async () => {
  await open(page);
  await page.setInputFiles('#data-files', file('notes.txt', 'just some words\nand some more\n'));
  await expect(row('notes.txt').locator('.file-problem')).toContainText('This file has one column; a link list needs at least two');
});

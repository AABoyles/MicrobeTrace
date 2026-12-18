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

test('a node list\'s columns named like the app\'s own fields are kept renamed, and a selected column selects nothing (#581)', async () => {
  await open(page);
  await page.setInputFiles('#data-files', fixture('own-names-nodes.csv'));
  await expect(active('own-names-nodes.csv')).toHaveText('Node');
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 4 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  const state = await page.evaluate(() => ({
    selected: session.data.nodes.filter(d => d.selected).length,
    clusters: session.data.nodes.map(d => d['cluster (file)']),
    own: session.data.nodes.map(d => typeof d.cluster),
    fields: session.data.nodeFields,
    ids: session.data.nodes.map(d => d._id),
    log: session.messages.join('\n')
  }));
  expect(state.selected).toBe(0);
  expect(state.clusters).toEqual(['ClusterAlpha', 'ClusterAlpha', 'ClusterBeta', 'ClusterBeta']);
  expect(state.own).toEqual(['number', 'number', 'number', 'number']);
  // The file has _id and id: _id is chosen as the IDs (#634), and id is a field; seq is the sequences
  expect(state.ids).toEqual(['x1', 'x2', 'x3', 'x4']);
  expect(state.fields).toEqual(expect.arrayContaining(['id', 'cluster (file)', 'selected (file)', 'visible (file)', 'degree (file)', 'origin (file)', 'State']));
  expect(state.log).toContain('own-names-nodes.csv: 8 columns were renamed, because MicrobeTrace uses their names for its own fields: index is now index (file)');
  await expect(page.locator('.toast', { hasText: 'columns were renamed' }).first()).toBeVisible();
  await expect(page.locator('#number-of-selected-nodes')).toHaveText('0');
  expect(errors).toEqual([]);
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

// A file that isn't text has no columns: its first line is not offered as a column name (#605)
test('a binary file offers no column named for its first line (#605)', async () => {
  await open(page);
  await page.setInputFiles('#data-files', file('notes.csv', 'Hello This Is Not Data\n\u0000\u0001\u0002\u0003 junk\n'));
  await expect(row('notes.csv').locator('.file-problem')).toHaveText('This isn\u2019t a text file.');
  expect(await row('notes.csv').locator('.file-field select').evaluateAll(s => s.map(s => [...s.options].map(o => o.text)))).toEqual([['None'], ['None'], ['None']]);
  expect(await row('notes.csv').textContent()).not.toContain('Hello This Is Not Data');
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

// The helix's base pairs (#514): each a base and its complement, staying at their places along
// the helix while their ends follow the turning strands, with new bases each time it opens, and
// standing still with reduced motion
test('the helix turns: its base pairs stay in place, their ends move, and their bases are complements', async ({ browser }) => {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  const loading = fresh.locator('#loading-information-modal');
  const show = () => fresh.evaluate(async () => { const { dialog } = await import('/src/dialogs.js'); dialog(document.getElementById('loading-information-modal')).show(); });
  const hide = () => fresh.evaluate(async () => { const { dialog } = await import('/src/dialogs.js'); dialog(document.getElementById('loading-information-modal')).hide(); });
  const pairs = () => fresh.evaluate(() => {
    const lines = Array.from(document.querySelectorAll('#loading-information-modal .dna-bases line'));
    const out = [];
    for (let i = 0; i < lines.length; i += 2) {
      const [a, b] = [lines[i], lines[i + 1]];
      // (Each half is a line from 0 to 1, moved and stretched by its transform: matrix(1, 0, 0, length, 0, top))
      const top = line => new DOMMatrix(getComputedStyle(line).transform).f;
      out.push({ x: +a.getAttribute('x1'), x2: +b.getAttribute('x1'), top: top(a), bases: [a, b].map(l => l.getAttribute('class').slice(-1).toUpperCase()).join('') });
    }
    return out;
  });
  await show();
  await expect(loading).toBeVisible();
  const first = await pairs();
  expect(first).toHaveLength(30);
  for (const p of first) {
    expect(p.x2).toBe(p.x);
    expect(['AT', 'TA', 'CG', 'GC']).toContain(p.bases);
  }
  // A moment later the same pairs are at the same places, with their ends moved
  await expect.poll(async () => (await pairs()).filter((p, i) => Math.abs(p.top - first[i].top) > 1).length).toBeGreaterThan(10);
  const later = await pairs();
  expect(later.map(p => [p.x, p.bases])).toEqual(first.map(p => [p.x, p.bases]));
  // Opened again, it has new bases (30 pairs alike by chance is one in 4^30)
  await hide();
  await expect(loading).toBeHidden();
  await show();
  await expect(loading).toBeVisible();
  expect((await pairs()).map(p => p.bases)).not.toEqual(first.map(p => p.bases));
  await hide();
  // With reduced motion it stands still
  await fresh.emulateMedia({ reducedMotion: 'reduce' });
  await show();
  await expect(loading).toBeVisible();
  const still = await pairs();
  // Checks that the bars do NOT move over a fixed time, so the wait is the point
  await fresh.waitForTimeout(300);
  expect((await pairs()).map(p => p.top)).toEqual(still.map(p => p.top));
  await hide();
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

// The pairs turn with the strands even while the page is too busy to draw a frame (#527): they
// move by animations timed to the strands', not by script each frame, which froze while
// distances were computed as the strands turned on
test('the helix’s base pairs keep turning with the strands when the page draws no frames', async ({ browser }) => {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  await fresh.evaluate(async () => { const { dialog } = await import('/src/dialogs.js'); dialog(document.getElementById('loading-information-modal')).show(); });
  await expect(fresh.locator('#loading-information-modal')).toBeVisible();
  // Each pair's ends against where the strands are now, from the strands' own animation
  const offStrands = () => fresh.evaluate(async () => {
    const { strandHeights } = await import('/src/dna.js');
    const svg = document.querySelector('#loading-information-modal svg.dna');
    const turn = svg.querySelector('.dna-helix').getAnimations()[0];
    const duration = Number(turn.effect.getComputedTiming().duration);
    const phase = (Number(turn.currentTime) % duration) / duration;
    const lines = [...svg.querySelectorAll('.dna-bases line')];
    let worst = 0;
    for (let i = 0; i < lines.length; i += 2) {
      const m = new DOMMatrix(getComputedStyle(lines[i]).transform);
      const [top] = strandHeights(+lines[i].getAttribute('x1'), phase);
      worst = Math.max(worst, Math.abs(m.f - top));
    }
    return { worst, top: new DOMMatrix(getComputedStyle(lines[0]).transform).f };
  });
  await expect.poll(async () => (await offStrands()).worst).toBeLessThan(0.5);
  // No more frames for script: the pairs still move, and stay on the strands
  await fresh.evaluate(() => { self.requestAnimationFrame = () => 0; });
  const before = (await offStrands()).top;
  await expect.poll(async () => Math.abs((await offStrands()).top - before)).toBeGreaterThan(1);
  expect((await offStrands()).worst).toBeLessThan(0.5);
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

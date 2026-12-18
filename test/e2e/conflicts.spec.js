// The Conflicts view: where files disagree about nodes, each file's value and
// the one used; using another file's value for one node, or another file's
// values for a field; the notice after launching; the views following the
// choice; and sessions keeping it.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, launchView, confirmReplace, tableIn } = require('./helpers');

const links = path.join(__dirname, 'fixtures', 'links.csv');
const csv = (name, header, rows) => ({ name, mimeType: 'text/csv', buffer: Buffer.from([header, ...rows].map(r => r.join(',')).join('\n')) });
const ids = n => Array.from({ length: n }, (_, i) => 'S' + i);
const day = i => '2020-01-' + String(i % 28 + 1).padStart(2, '0');
// The case list (on top) and the lab's list, which disagree on S0-S9's state
// and S0-S3's date
const cases = csv('nodes-cases.csv', ['id', 'state', 'date'], ids(50).map((id, i) => [id, 'Texas', day(i)]));
const lab = csv('nodes-lab.csv', ['id', 'state', 'date', 'lab'], ids(100).map((id, i) => [id, i < 10 ? 'Ohio' : 'Texas', i < 4 ? '2020-02-01' : day(i), 'Lab ' + (i % 3)]));

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
  for (const [i, file] of [links, cases, lab].entries()) {
    await page.setInputFiles('#data-files', [file]);
    await expect(page.locator('#file-table .file-table-row')).toHaveCount(i + 1);
  }
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
});
test.afterAll(() => page.close());

const view = () => page.locator('.lm_content:has(.conflicts-view)');
const row = id => view().locator('.conflicts-grid tbody tr', { has: page.locator('td[data-field="id"]', { hasText: new RegExp('^' + id + '\\b') }) });
const used = id => row(id).locator('.conflict-value.used').textContent().then(t => t.trim());
// Opens the view if it isn't open (the notice's click is one way, but only one test takes it)
// so each test can run alone; launching an open view leaves it be
async function openConflicts() {
  await launchView(page, 'conflicts');
  await expect(view()).toBeVisible();
  await expect(view().locator('.conflicts-grid tbody tr').first()).toBeVisible();
}
const state = id => page.evaluate(id => session.data.nodes.find(d => d._id === id).state, id);

test('after launching, a notice says how many values differ, and opens the view', async () => {
  const notice = page.locator('.mt-toast-container .toast', { hasText: 'differ between files' });
  await expect(notice).toBeVisible({ timeout: 20000 });
  await expect(notice).toContainText('14 node values differ between files');
  await notice.click();
  await expect(view()).toBeVisible();
});

test('the view lists the fields files disagree on, and each file\'s values', async () => {
  await openConflicts();
  expect(await view().locator('.conflicts-field option').allTextContents()).toEqual(['State (10 nodes)', 'Date (4 nodes)']);
  await expect(view().locator('.conflicts-grid tbody tr')).toHaveCount(10);
  // In order of their IDs, the top file's value used
  expect(await view().locator('td[data-field="id"]').allTextContents()).toEqual(ids(10).map(id => id));
  await expect.poll(() => used('S0')).toBe('Texas');
  expect(await view().locator('.conflicts-grid th').allTextContents()).toEqual(['Node', 'nodes-cases.csv', 'nodes-lab.csv']);
  await expect(view().locator('.conflicts-rule')).toHaveValue('');
  expect(await view().locator('.conflicts-rule option').allTextContents()).toEqual(["The top file's (nodes-cases.csv)", "nodes-lab.csv's"]);
});

test('the table is set in the color legends’ type, in a frame', async () => {
  await openConflicts();
  // (Polled: a table may be drawn again as its view opens)
  const table = view().locator('.conflicts-grid > .mt-table');
  await expect(table.locator('tbody td').first()).toBeVisible();
  await expect.poll(async () => table.evaluate(el => {
    const cell = getComputedStyle(el.querySelector('tbody td')), head = getComputedStyle(el.querySelector('thead th'));
    return [cell.fontSize, cell.fontWeight, head.fontSize, head.fontWeight, getComputedStyle(el).borderTopWidth];
  })).toEqual(['13px', '400', '11.5px', '500', '1px']);
  // (The picks are still buttons in the cells)
  await expect(view().locator('.conflicts-grid button.conflict-value').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('clicking another file\'s value uses it for that node, and the views follow', async () => {
  await openConflicts();
  await page.evaluate(() => MT.settings.set('node-color-variable', 'state'));
  // The color table's count of Ohio, if it has a row for it
  const ohio = () => page.evaluate(() => {
    const row = Array.from(document.querySelectorAll('#node-color-table tbody tr')).find(tr => tr.cells[1] && tr.cells[1].textContent.trim() === 'Ohio');
    return row ? row.cells[2].textContent : null;
  });
  await expect.poll(ohio).toBe(null); // no node uses Ohio yet
  await row('S1').locator('.conflict-value', { hasText: 'Ohio' }).click();
  await expect.poll(() => state('S1')).toBe('Ohio');
  await expect.poll(() => used('S1')).toBe('Ohio');
  await expect(row('S1').locator('.conflict-picked')).toBeVisible();
  expect(await page.evaluate(() => MT.provenance('S1', 'state').map(p => [p.source, p.used]))).toEqual([['nodes-cases.csv', false], ['nodes-lab.csv', true]]);
  // The color table counts it
  await expect.poll(ohio).toBe('1');
});

test('a field can use another file\'s values, and picks can be cleared', async () => {
  await openConflicts();
  await view().locator('.conflicts-rule').selectOption('nodes-lab.csv');
  await expect.poll(() => page.evaluate(() => ['S0', 'S5', 'S9', 'S20'].map(id => session.data.nodes.find(d => d._id === id).state))).toEqual(['Ohio', 'Ohio', 'Ohio', 'Texas']);
  await expect.poll(() => used('S0')).toBe('Ohio');
  // A node's pick wins over the field's choice: pick the top file's for S2
  await row('S2').locator('.conflict-value', { hasText: 'Texas' }).click();
  await expect.poll(() => state('S2')).toBe('Texas');
  // Clearing picks leaves the field's choice
  await view().locator('.conflicts-clear').click();
  await expect.poll(() => state('S2')).toBe('Ohio');
  await expect(view().locator('.conflict-picked')).toHaveCount(0);
  await expect(view().locator('.conflicts-clear')).toBeDisabled();
  // The other field keeps the top file's
  await view().locator('.conflicts-field').selectOption('date');
  await expect(view().locator('.conflicts-grid tbody tr')).toHaveCount(4);
  await expect.poll(() => used('S0')).toBe('2020-01-01');
});

test('the table view shows the values chosen', async () => {
  // The lab's values for the state, as the test before leaves them
  await page.evaluate(() => MT.session.preferSource('state', 'nodes-lab.csv'));
  await launchView(page, 'table');
  const table = page.locator('.lm_content:has(.table-grid)');
  await expect(table.locator('.mt-table tbody tr').first()).toBeVisible();
  const shown = async () => {
    const row = (await tableIn(table.locator('.mt-table'))).rows.find(d => d._id === 'S3');
    return row && row.state;
  };
  // (The table's columns may not show state, but its rows are the nodes)
  await expect.poll(shown).toBe('Ohio');
  await page.evaluate(() => MT.session.preferSource('state', null));
  await expect.poll(shown).toBe('Texas');
  await page.evaluate(() => MT.session.preferSource('state', 'nodes-lab.csv'));
});

test('a saved session keeps the choices', async () => {
  await page.evaluate(() => MT.session.preferSource('state', 'nodes-lab.csv'));
  await page.evaluate(() => MT.session.pickSource('S4', 'state', 'nodes-cases.csv'));
  const json = await page.evaluate(() => JSON.stringify(session));
  const saved = JSON.parse(json).data.nodeSources;
  expect(saved.rules).toEqual({ state: 'nodes-lab.csv' });
  expect(saved.picks).toEqual([['S4', 'state', 'nodes-cases.csv']]);
  await page.setInputFiles('#open-tab', { name: 'choices.microbetrace', mimeType: 'application/json', buffer: Buffer.from(json) });
  await confirmReplace(page);
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  expect(await page.evaluate(() => ['S0', 'S4'].map(id => session.data.nodes.find(d => d._id === id).state))).toEqual(['Ohio', 'Texas']);
  expect(await page.evaluate(() => [session.data.sources.rules.get('state'), session.data.sources.picked('S4', 'state')])).toEqual(['nodes-lab.csv', 'nodes-cases.csv']);
  // The reopened session's view shows them
  await launchView(page, 'conflicts');
  await expect(view().locator('.conflicts-rule')).toHaveValue('nodes-lab.csv');
  await expect(row('S4').locator('.conflict-picked')).toBeVisible();
  // Opening a session doesn't repeat the notice
  expect(errors).toEqual([]);
});

// The View menu's Conflicts button: available when files disagree about a node, and otherwise
// marked unavailable, saying why, and opening nothing
const NONE = 'No conflicts in the loaded files: no node has a value that two files disagree about.';
const conflictsButton = p => p.locator('.viewbutton[data-href="conflicts"]');

test('the Conflicts button is available while files disagree', async () => {
  await expect.poll(() => page.evaluate(() => MT.nodeConflicts().size)).toBeGreaterThan(0);
  await expect(conflictsButton(page)).not.toHaveAttribute('aria-disabled');
  await expect(conflictsButton(page)).not.toHaveAttribute('title');
});

test('without disagreements, or sources, the view says so', async () => {
  await page.evaluate(() => {
    const old = JSON.parse(JSON.stringify(session));
    delete old.data.nodeSources;
    MT.applySession(old);
  });
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  await launchView(page, 'conflicts');
  await expect(view().locator('.view-message')).toContainText("isn't known");
  await expect(view().locator('.conflicts-view')).toBeHidden();
  expect(errors).toEqual([]);
});

test('with files that agree, or none, the Conflicts button is unavailable and says so', async ({ browser }) => {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  const button = conflictsButton(fresh);
  // No data
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveAttribute('title', NONE);
  await expect(button).toHaveClass(/\bunavailable\b/);
  // The reason shows in the menu too, not only in the hover text (#605)
  await fresh.locator('.view-menu').evaluate(menu => menu.previousElementSibling.click());
  await expect(button.locator('.unavailable-reason')).toBeVisible();
  await expect(button.locator('.unavailable-reason')).toHaveText('No conflicts in the loaded files');
  // Two files that agree about every node they share
  const agree = csv('nodes-agree.csv', ['id', 'state'], ids(50).map(id => [id, 'Texas']));
  for (const [i, file] of [links, cases, agree].entries()) {
    await fresh.setInputFiles('#data-files', [file]);
    await expect(fresh.locator('#file-table .file-table-row')).toHaveCount(i + 1);
  }
  await fresh.click('#launch');
  await fresh.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  await expect.poll(() => fresh.evaluate(() => session.data.sources.list.length)).toBeGreaterThan(1);
  await expect(button).toHaveAttribute('title', NONE);
  await expect(button.locator('.unavailable-reason')).toHaveJSProperty('hidden', false);
  // Clicked, it opens nothing
  await fresh.locator('.view-menu').evaluate(menu => menu.previousElementSibling.click());
  // (Playwright won't click a button marked disabled, so the click is sent)
  await button.dispatchEvent('click');
  expect(await fresh.evaluate(() => layout.contentItems.some(i => i.componentType === 'conflicts'))).toBe(false);
  // A node they come to disagree about makes it available
  await fresh.evaluate(() => {
    const s = session.data.sources.list.find(source => source.name === 'nodes-agree.csv');
    s.columns.get('state')[s.rowOf.get('S0')] = 'Ohio';
    MT.events.emit('session-data-change', ['nodes']);
  });
  await expect(button).not.toHaveAttribute('aria-disabled');
  await expect(button).not.toHaveAttribute('title');
  await expect(button.locator('.unavailable-reason')).toHaveJSProperty('hidden', true);
  // and hidden is hidden: no display utility overrides it (#694)
  expect(await button.locator('.unavailable-reason').evaluate(el => getComputedStyle(el).display)).toBe('none');
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

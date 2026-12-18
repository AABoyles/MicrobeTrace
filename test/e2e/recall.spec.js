// The Recall dialog: the stashes, newest first, by name and when they were
// stashed; choosing one by clicking anywhere on its row; recalling one by
// double-clicking it; deleting one, and undoing that; a stash that can't be
// read; and nothing stashed.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, waitForModal } = require('./helpers');

const links = path.join(__dirname, 'fixtures', 'links.csv');
let page, errors, nodes;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
  await page.setInputFiles('#data-files', [links]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  nodes = await page.evaluate(() => session.data.nodes.length);
});
test.afterAll(() => page.close());

const dialog = () => page.locator('#session-recall-modal');
const rows = () => dialog().locator('tbody tr');
const row = name => rows().filter({ has: page.locator('td[data-field="name"]', { hasText: name }) });
const names = () => dialog().locator('td[data-field="name"]').allInnerTexts();
const buttons = () => dialog().locator('#recall-load-stash, #recall-delete-stash');

async function openRecall() {
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#recall-data-tab');
  await waitForModal(page, '#session-recall-modal');
}
async function closeRecall() {
  if (!await dialog().isVisible()) return;
  await dialog().locator('.modal-header .btn-close').click();
  await expect(dialog()).toBeHidden();
}
// Stashes of this session as stashing keeps them ([name, hours ago, contents])
const stash = entries => page.evaluate(async entries => {
  const { db } = await import('/src/db.js'); 
  return Promise.all(entries.map(([name, hoursAgo, json]) =>
    db.setItem('stash-' + Math.round(Date.now() - hoursAgo * 3600000) + '-' + name, json || JSON.stringify(session))));
}, entries);
const stashKeys = () => page.evaluate(async () => (await import('/src/db.js')).db.keys().then(keys => keys.filter(k => /^stash-\d/.test(k))));

// The three stashes most tests start from
async function stashThree() {
  await page.evaluate(async () => (await import('/src/db.js')).db.setItem('stash-auto', '0'));
  await stash([['Outbreak A, first look', 72], ['', 1], ['cluster <b>7</b>', 0]]);
}

// Each test starts with the dialog closed and nothing stashed, and stashes what it needs,
// so that none depends on what an earlier one left in the browser.
test.beforeEach(async () => {
  await closeRecall();
  await page.evaluate(async () => {
    const { db } = await import('/src/db.js');
    for (const k of await db.keys()) if (/^stash-\d/.test(k)) await db.removeItem(k);
  });
});

test('the stashes are listed newest first, by name and when they were stashed', async () => {
  // (The autostash setting is kept alongside them)
  await stashThree();
  await openRecall();
  expect(await names()).toEqual(['cluster <b>7</b>', 'Untitled', 'Outbreak A, first look']);
  // When, as this browser writes dates and times
  const expected = await page.evaluate(async () => (await import('/src/db.js')).db.keys().then(keys => keys.filter(k => /^stash-\d/.test(k))
    .map(k => +k.split('-')[1]).sort((a, b) => b - a)
    .map(t => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }))));
  expect(await dialog().locator('td[data-field="time"]').allInnerTexts()).toEqual(expected);
  // Nothing is chosen yet
  for (const button of await buttons().all()) await expect(button).toBeDisabled();
  expect(errors).toEqual([]);
});

test('the list is set in the color legends’ type, in a frame', async () => {
  await stashThree();
  await openRecall();
  // (Polled: a table may be drawn again as its view opens)
  const table = dialog().locator('#recall-stashes-available > .mt-table');
  await expect(table.locator('tbody td').first()).toBeVisible();
  await expect.poll(async () => table.evaluate(el => {
    const cell = getComputedStyle(el.querySelector('tbody td')), head = getComputedStyle(el.querySelector('thead th'));
    return [cell.fontSize, cell.fontWeight, head.fontSize, head.fontWeight, getComputedStyle(el).borderTopWidth];
  })).toEqual(['13px', '400', '11.5px', '500', '1px']);
  expect(errors).toEqual([]);
});

test('a stash is chosen by clicking anywhere on its row', async () => {
  await stashThree();
  await openRecall();
  // Its middle
  await rows().nth(2).click();
  await expect(rows().nth(2)).toHaveAttribute('aria-selected', 'true');
  for (const button of await buttons().all()) await expect(button).toBeEnabled();
  // Where its columns meet
  const cell = await rows().nth(1).locator('td[data-field="time"]').boundingBox();
  await page.mouse.click(cell.x - 1, cell.y + cell.height / 2);
  await expect(rows().nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(rows().nth(2)).toHaveAttribute('aria-selected', 'false');
});

test('deleting a stash can be undone', async () => {
  await stashThree();
  await openRecall();
  const before = await stashKeys();
  await row('Outbreak A').click();
  await dialog().locator('#recall-delete-stash').click();
  await expect(rows()).toHaveCount(2);
  expect(await names()).not.toContain('Outbreak A, first look');
  expect((await stashKeys()).length).toBe(2);
  for (const button of await buttons().all()) await expect(button).toBeDisabled();
  const notice = page.locator('.mt-toast-container .toast', { hasText: 'Deleted' });
  await expect(notice).toBeVisible({ timeout: 20000 });
  await expect(notice).toContainText('Deleted "Outbreak A, first look". Click here to undo.');
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect(rows()).toHaveCount(3);
  expect((await stashKeys()).sort()).toEqual(before.sort());
});

test('double-clicking a stash recalls it', async () => {
  await stashThree();
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#new-tab');
  await waitForModal(page, '#exit-modal');
  await page.click('#exit-button');
  await page.waitForFunction(() => session.data.nodes.length === 0);
  await openRecall();
  // The one restored, too
  await row('Outbreak A').dblclick();
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('number-of-nodes').textContent === '' + n, nodes, { timeout: 60000 });
  await expect(dialog()).toBeHidden();
  expect(errors).toEqual([]);
});

test("a stash that can't be read says so", async () => {
  await stash([['broken', 2, '{not a session']]);
  await openRecall();
  await row('broken').click();
  await dialog().locator('#recall-load-stash').click();
  await expect(page.locator('.mt-toast-container .toast', { hasText: 'broken' })).toHaveText('"broken" couldn\'t be recalled.');
  await expect(dialog()).toBeVisible();
  // (It's logged, for whoever looks)
  expect(errors).toEqual([expect.stringMatching(/JSON/)]);
  errors.length = 0;
});

test('with nothing stashed, the dialog says so', async () => {
  await openRecall();
  await expect(rows()).toHaveCount(0);
  await expect(dialog().locator('.mt-table-placeholder')).toHaveText('Nothing is stashed in this browser yet. Stash a session from the File menu.');
  for (const button of await buttons().all()) await expect(button).toBeDisabled();
  await closeRecall();
  expect(errors).toEqual([]);
});

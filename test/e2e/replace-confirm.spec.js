// Replacing the session (File > Open, Recall, dropping a session file) asks
// first when data is loaded, and not when nothing is: Cancel (or Escape) keeps
// the session, Replace replaces it, Stash Current First keeps a copy too.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, waitForModal, frames } = require('./helpers');

const links = path.join(__dirname, 'fixtures', 'links.csv');
let page, errors, nodes, saved;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
  await page.setInputFiles('#data-files', [links]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  nodes = await page.evaluate(() => session.data.nodes.length);
  saved = await page.evaluate(() => { MT.syncLayout(); return JSON.stringify(session); });
});
test.afterAll(() => page.close());

const dialog = () => page.locator('#replace-modal');
const startTime = () => page.evaluate(() => session.meta.startTime);
// Marks the live session, so that replacing it can be told from keeping it
const mark = () => page.evaluate(() => { session.meta.startTime = 1; });
const replaced = () => page.waitForFunction(() => session.meta.startTime !== 1 && session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
const file = { name: 'again.microbetrace', mimeType: 'application/json', get buffer() { return Buffer.from(saved); } };
const stashes = () => page.evaluate(async () => { const { db } = await import('/src/db.js'); return db.keys().then(keys => keys.filter(k => /^stash-\d/.test(k) && k.includes('Before replacing'))); });

const chooseOpen = () => page.setInputFiles('#open-tab', file);
// A stash to recall, kept once so every test that recalls finds it
const ensureStash = () => page.evaluate(async () => {
  const { db } = await import('/src/db.js'); 
  return db.keys().then(keys => keys.some(k => k.endsWith('-replace-test')) ||
    db.setItem('stash-' + Date.now() + '-replace-test', JSON.stringify(session)));
});
async function chooseRecall() {
  await ensureStash();
  // (Cancelling the question brings the Recall dialog back: it may be open already)
  if (!(await page.locator('#session-recall-modal.show').count())) {
    await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
    await page.click('#recall-data-tab');
  }
  await waitForModal(page, '#session-recall-modal');
  await page.locator('#recall-stashes-available tbody tr', { hasText: 'replace-test' }).dblclick();
}
const drop = () => page.evaluate(async json => {
  if (!document.querySelector('.file-panel')) MT.launchView('files');
  const panel = await new Promise(resolve => { const t = setInterval(() => { const p = document.querySelector('.file-panel'); if (p) { clearInterval(t); resolve(p); } }, 50); });
  const data = new DataTransfer();
  data.items.add(new File([json], 'dropped.microbetrace', { type: 'application/json' }));
  panel.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
}, saved);

const flows = { Open: chooseOpen, Recall: chooseRecall, 'dropping a file': drop };

for (const [name, choose] of Object.entries(flows)) {
  test(`${name} asks before replacing a session with data, and Cancel keeps it`, async () => {
    await mark();
    await choose();
    await waitForModal(page, '#replace-modal');
    await expect(dialog()).toHaveAttribute('aria-labelledby', 'replace-modal-label');
    await expect(dialog().locator('.modal-title')).toHaveText('Replace the current session?');
    await expect(dialog().locator('.modal-body')).toContainText('Unsaved changes will be lost.');
    await dialog().getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog()).toBeHidden();
    // Cancel must leave the session alone: wait a moment to see it isn't replaced
    await frames(page, 30);
    expect(await startTime()).toBe(1);
    expect(await page.evaluate(() => session.data.nodes.length)).toBe(nodes);
  });

  test(`${name}: Escape cancels, and Replace replaces`, async () => {
    await mark();
    await choose();
    await waitForModal(page, '#replace-modal');
    // Focus is in the dialog, and Escape closes it
    expect(await page.evaluate(() => document.getElementById('replace-modal').contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog()).toBeHidden();
    // As Cancel above: the session must not be replaced after the dialog closes
    await frames(page, 30);
    expect(await startTime()).toBe(1);
    await choose();
    await waitForModal(page, '#replace-modal');
    await dialog().locator('#replace-button').click();
    await replaced();
    expect(await page.evaluate(() => session.data.nodes.length)).toBe(nodes);
    expect(errors).toEqual([]);
  });
}

test('Cancel in Recall brings the Recall dialog back', async () => {
  await mark();
  await ensureStash();
  await page.locator('#recall-stashes-available').waitFor({ state: 'attached' });
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#recall-data-tab');
  await waitForModal(page, '#session-recall-modal');
  await page.locator('#recall-stashes-available tbody tr', { hasText: 'replace-test' }).first().dblclick();
  await waitForModal(page, '#replace-modal');
  await dialog().getByRole('button', { name: 'Cancel' }).click();
  await waitForModal(page, '#session-recall-modal');
  await page.locator('#session-recall-modal .modal-header .btn-close').click();
  await expect(page.locator('#session-recall-modal')).toBeHidden();
  expect(await startTime()).toBe(1);
});

test('Stash Current First keeps a copy of the session, then replaces it', async () => {
  await mark();
  await chooseOpen();
  await waitForModal(page, '#replace-modal');
  await dialog().locator('#replace-stash-first').click();
  await replaced();
  expect((await stashes()).length).toBe(1);
});

test('with nothing loaded, there is nothing to lose, so there is no question', async ({ browser }) => {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  await fresh.setInputFiles('#open-tab', file);
  await fresh.waitForFunction(n => session.data.nodes.length === n && document.getElementById('number-of-nodes').textContent === '' + n, nodes, { timeout: 60000 });
  await expect(fresh.locator('#replace-modal')).toBeHidden();
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

// Launch's loading dialog stays a moment after the network appears. A dialog opened then once
// lost the focus to it, and then to the page when it closed, with Tab no longer kept in the
// dialog (#516). It must keep the focus once the loading dialog has gone
test('a dialog opened right after Launch keeps the focus, and keeps Tab in it', async ({ browser }) => {
  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  await fresh.setInputFiles('#data-files', [links]);
  await expect(fresh.locator('#file-table .file-table-row')).toHaveCount(1);
  await fresh.click('#launch');
  await fresh.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  // (Still open, with nothing left to do)
  await expect(fresh.locator('#loading-information-modal')).toHaveClass(/\bshow\b/);
  await fresh.setInputFiles('#open-tab', file);
  await waitForModal(fresh, '#replace-modal');
  // (It closes on its own, with the replace dialog open)
  await expect(fresh.locator('#loading-information-modal')).toBeHidden();
  const focused = () => fresh.evaluate(() => {
    const el = document.activeElement;
    return document.getElementById('replace-modal').contains(el) ? 'dialog' : el === document.body ? 'none' : el.tagName + '#' + el.id;
  });
  expect(await focused()).toBe('dialog');
  // Tab never reaches the page behind it. (Past the last button it leaves the page for the
  // browser's own controls, as in any dialog, and the next Tab brings it back)
  for (let i = 0; i < 6; i++) {
    await fresh.keyboard.press('Tab');
    expect(['dialog', 'none'], `after ${i + 1} Tabs`).toContain(await focused());
  }
  await fresh.keyboard.press('Tab');
  expect(await focused()).toBe('dialog');
  await fresh.keyboard.press('Escape');
  await expect(fresh.locator('#replace-modal')).toBeHidden();
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

// A second tab keeps its open Recall list current when stashes change elsewhere (#494).
const { test, expect } = require('@playwright/test');
const { open, waitForModal } = require('./helpers');

test('a stash made or deleted in one tab shows up or goes in the Recall list of another', async ({ context }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await open(a);
  await open(b);
  await b.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await b.click('#RecallDataTab');
  await waitForModal(b, '#session-recall-modal');
  const names = () => b.locator('#session-recall-modal .tabulator-cell[tabulator-field="name"]').allInnerTexts();
  await expect.poll(names).toEqual([]);

  const key = 'stash-' + Date.now() + '-From the other tab';
  await a.evaluate(async key => (await import('/src/db.js')).db.setItem(key, JSON.stringify(session)), key);
  await expect.poll(names).toEqual(['From the other tab']);

  await a.evaluate(async key => (await import('/src/db.js')).db.removeItem(key), key);
  await expect.poll(names).toEqual([]);

  // Anything but the message we send is ignored
  await a.evaluate(() => { const c = new BroadcastChannel('microbetrace:stashes'); c.postMessage({ evil: '<img>' }); c.close(); });
  await expect.poll(names).toEqual([]);

  // A stash chosen here stays chosen when another tab changes the list; if it is the one
  // deleted, nothing is chosen and the buttons are off
  const keep = 'stash-' + (Date.now() + 1) + '-Keep';
  const other = 'stash-' + (Date.now() + 2) + '-Other';
  const write = (k) => a.evaluate(async k => (await import('/src/db.js')).db.setItem(k, JSON.stringify(session)), k);
  await write(keep);
  await expect.poll(names).toEqual(['Keep']);
  await b.locator('#session-recall-modal .tabulator-row', { hasText: 'Keep' }).click();
  await expect(b.locator('#recall-load-stash')).toBeEnabled();
  await write(other);
  await expect.poll(async () => (await names()).length).toBe(2);
  await expect(b.locator('#session-recall-modal .tabulator-row.tabulator-selected')).toHaveText(/Keep/);
  await expect(b.locator('#recall-delete-stash')).toBeEnabled();
  await a.evaluate(async k => (await import('/src/db.js')).db.removeItem(k), keep);
  await expect.poll(names).toEqual(['Other']);
  await expect(b.locator('#session-recall-modal .tabulator-selected')).toHaveCount(0);
  await expect(b.locator('#recall-load-stash')).toBeDisabled();
  await expect(b.locator('#recall-delete-stash')).toBeDisabled();
});

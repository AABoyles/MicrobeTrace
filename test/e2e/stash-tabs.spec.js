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
});

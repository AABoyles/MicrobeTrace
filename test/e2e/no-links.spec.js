// A launch whose links are all above the link threshold says so (#424), and a Newick tree
// without branch lengths is refused with a pointer to the tree view (#408).
const path = require('path');
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { watchErrors, open } = require('./helpers');

let page;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  watchErrors(page);
  await open(page);
});
test.afterEach(() => page.close());

const upload = name => ({ name, mimeType: 'text/plain', buffer: fs.readFileSync(path.join(__dirname, 'fixtures', name)) });
const note = () => page.locator('.network-no-links:visible');

async function launch(file) {
  await page.setInputFiles('#data-files', file);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && session.data.clusters.length > 0, null, { timeout: 60000 });
}

test('a matrix whose distances are all above the threshold says why there are no links', async () => {
  await launch(upload('dm.csv'));
  await expect(note()).toContainText('No link is within 0.015; the smallest distance is 1. Raise the link threshold.');
  await expect(note().locator('.network-no-links-tree')).toBeHidden();
  await page.evaluate(() => MT.settings.set('link-threshold', 1));
  await expect(page.locator('.network-no-links')).toBeHidden();
});

test('a Newick tree on its own offers the Phylogenetic Tree view', async () => {
  await launch(upload('tree.txt'));
  await expect(note()).toContainText('the smallest distance is 0.3.');
  await note().getByRole('button', { name: 'Open the Phylogenetic Tree view' }).click();
  await expect(page.locator('.lm_tab', { hasText: /phylogenetic/i }).first()).toBeVisible();
});

test('a Newick tree with no branch lengths is refused, and the dialog goes', async () => {
  await page.setInputFiles('#data-files', { name: 'bare.nwk', mimeType: 'text/plain', buffer: Buffer.from('(A,B,(C,D));') });
  await page.click('#launch');
  await expect(page.locator('.toast', { hasText: 'This tree has no branch lengths, so it gives no distances' }).first()).toBeVisible({ timeout: 20000 });
  await page.waitForFunction(() => !document.getElementById('loading-information-modal').classList.contains('show'), null, { timeout: 20000 });
});

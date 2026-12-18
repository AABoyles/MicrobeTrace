// The Files view's data check before Launch (#582, #624): where the files disagree about which
// nodes exist, and what looks wrong in them, each as a count with examples that opens to the
// full list. It never stops a launch.
const { test, expect } = require('@playwright/test');
const { watchErrors, open } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(async () => { expect(errors).toEqual([]); await page.close(); });

const csv = (name, text) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
const items = () => page.locator('.data-check .data-check-item');

test('files that disagree about which nodes exist are said before Launch, with the full list', async () => {
  await page.setInputFiles('#data-files', [
    csv('nodes.csv', 'id,age\nA,30\nB,40\nlonely,50\n'),
    csv('links.csv', 'source,target,distance\nA,B,0.1\nA,X1,0.2\nX2,X3,0.3\nX4,B,0.1\n')
  ]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(2);
  const only = items().filter({ hasText: 'only in the links' });
  await expect(only).toContainText('4 node IDs are only in the links (from links.csv)');
  await expect(only).toContainText('for example "X1", "X2", "X3"');
  // The full list opens from the finding, with every ID and its file
  await only.locator('summary').click();
  await expect(only.locator('.data-check-all li')).toHaveText(['X1 (in links.csv)', 'X2 (in links.csv)', 'X3 (in links.csv)', 'X4 (in links.csv)']);
  await expect(items().filter({ hasText: 'no link' })).toContainText('1 node has no link (from nodes.csv)');
  // It never stops the launch
  await expect(page.locator('#launch')).toBeEnabled();
  await expect(page.locator('.data-check-status')).toContainText('None stops the launch');
});

test('dates, repeated and near-identical IDs, odd column values and sequences are checked', async () => {
  await page.setInputFiles('#data-files', [
    csv('cases.csv', 'id,date,age\nA,2020-01-02,30\nA,2020-01-03,41\nb,unknown,52\nB,2099-05-01,18\nC,2020-02-02,unknown\nD,2020-02-03,33\nE,2020-02-04,29\n'),
    { name: 'seqs.fasta', mimeType: 'text/plain', buffer: Buffer.from('>A\nACGTACGTACGT\n>B\nACGTACGTACGA\n>C\nACGTACGTACGG\n>D\nNNNNNNNNNNAC\n>E\nACG\n') }
  ]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(2);
  await expect(items().filter({ hasText: 'given more than once' })).toContainText('cases.csv: 1 ID is given more than once');
  await expect(items().filter({ hasText: 'only by case or spaces' })).toContainText('"b" and "B"');
  await expect(items().filter({ hasText: 'not a date' })).toContainText('cases.csv, column "date": 1 value is not a date');
  await expect(items().filter({ hasText: 'in the future' })).toContainText('"2099-05-01"');
  await expect(items().filter({ hasText: 'not a number' })).toContainText('column "age": 1 value is not a number');
  await expect(items().filter({ hasText: 'shorter or longer' })).toContainText('"E" (3)');
  await expect(items().filter({ hasText: 'mostly ambiguous' })).toContainText('"D"');
  await expect(page.locator('#launch')).toBeEnabled();
});

test('files that agree say so, and the check is hidden while a file is not ready', async () => {
  await page.setInputFiles('#data-files', [
    csv('nodes.csv', 'id,age\nA,30\nB,40\n'),
    csv('links.csv', 'source,target,distance\nA,B,0.1\n')
  ]);
  await expect(page.locator('.data-check-status')).toHaveText('Nothing looks wrong in the files.');
  await expect(items()).toHaveCount(0);
  // A file with no ID column chosen can't launch, and isn't checked
  await page.locator('.file-table-row').filter({ hasText: 'nodes.csv' }).locator('.file-field select').first().selectOption('None');
  await expect(page.locator('#launch')).toBeDisabled();
  await expect(page.locator('.data-check')).toBeHidden();
});

test('loaded values are shown as text', async () => {
  const hostile = '<img src=x onerror=window.__hit=1>';
  await page.setInputFiles('#data-files', [
    csv('nodes.csv', `id\n"${hostile}"\nA\n`),
    csv('links.csv', 'source,target,distance\nA,B,0.1\n')
  ]);
  await expect(items().filter({ hasText: 'no link' })).toContainText(hostile);
  expect(await page.evaluate(() => window.__hit)).toBeUndefined();
});

test('the scripting API returns the findings', async () => {
  await page.setInputFiles('#data-files', [
    csv('nodes.csv', 'id\nA\nB\n'),
    csv('links.csv', 'source,target,distance\nA,Z,0.1\n')
  ]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(2);
  const findings = await page.evaluate(() => MT.filesView.dataCheck());
  expect(findings.map(f => f.key)).toEqual(['only-in-links', 'no-link']);
  expect(findings[0].all).toEqual(['Z (in links.csv)']);
});

test('place values the map cannot place are found as the map finds places', async () => {
  await page.setInputFiles('#data-files', [
    csv('nodes.csv', 'id,country\nA,France\nB,Atlantis\nC,Atlantis\nD,Kenya\n'),
    csv('links.csv', 'source,target,distance\nA,B,0.1\nC,D,0.1\n')
  ]);
  // The places wait for a click, so listing files doesn't fetch the map's library and data
  const check = page.locator('.data-check-places');
  await expect(check).toBeVisible();
  expect(await page.evaluate(() => typeof self.d3Geo)).toBe('undefined');
  await check.click();
  const places = items().filter({ hasText: 'the map can\'t place' });
  await expect(places).toContainText('2 nodes have a "country" the map can\'t place (1 different value): for example "Atlantis"');
});

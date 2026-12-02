// Choosing which tree of a file to read (#316, #310): a file row's Tree menu for a Nexus file of
// several trees (a BEAST posterior), a number for a long list, the choice kept with the session,
// and the WebMCP update_pending_file reaching it.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, launchView } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(() => page.close());

const rows = () => page.locator('#file-table .file-table-row');
const beast = path.join(__dirname, 'fixtures', 'beast.trees.nex');

async function axe() {
  await page.route('**/__axe.js', route => route.fulfill({ path: require.resolve('axe-core/axe.min.js'), contentType: 'text/javascript' }));
  await page.addScriptTag({ url: '/__axe.js' });
  return page.evaluate(async () => {
    const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
    const { violations } = await window.axe.run('#file-table', { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`));
  });
}

test('a file of three trees has a Tree menu; the second is read, and the choice is saved with the session', async () => {
  await page.setInputFiles('#data-files', [beast]);
  await expect(rows()).toHaveCount(1);
  const select = rows().first().locator('.file-tree-select');
  await expect(select).toBeVisible();
  await expect(page.getByLabel('Tree', { exact: true })).toHaveCount(1);
  await expect(select.locator('option')).toHaveText(['1. STATE_0', '2. STATE_1000', '3. STATE_2000']);
  await expect(select).toHaveValue('0');
  // Three trees are all in the menu, so there is no number to type
  await expect(rows().first().locator('.file-tree-number')).toHaveCount(0);

  await select.selectOption('1');
  await expect(rows().first().locator('.file-tree-select')).toHaveValue('1');
  await expect(rows().first().locator('.file-tree-select')).toBeFocused();
  await expect(rows()).toHaveCount(1);
  expect(await axe()).toEqual([]);

  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 4 && session.data.links.length === 6, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
  await expect(page.locator('.toast', { hasText: 'only tree 2, "STATE_1000", was read' }).first()).toBeAttached();
  // The second tree's branches are all 0.5: two pairs 1 apart and the four pairs across, 2 apart
  const distances = await page.evaluate(() => session.data.links.map(l => Math.round(l[MT.settings.get('default-distance-metric')] * 100) / 100).sort((a, b) => a - b));
  expect(distances).toEqual([1, 1, 2, 2, 2, 2]);

  const saved = await page.evaluate(async () => {
    const { encodeFiles, decodeFiles } = await import('/src/file-bytes.js');
    return decodeFiles(JSON.parse(JSON.stringify(encodeFiles(session.files))))[0].tree;
  });
  expect(saved).toBe(1);
  await launchView(page, 'files');
  await expect(rows().first().locator('.file-tree-select')).toHaveValue('1');
  expect(errors).toEqual([]);
});

test('a posterior of many trees lists the first and last few, with a number for the rest', async () => {
  const trees = Array.from({ length: 30 }, (_, i) => `tree STATE_${i} = ((1:0.${i % 9 + 1},2:0.5):0.5,3:1);`);
  const text = ['#NEXUS', 'begin trees;', 'translate 1 a, 2 b, 3 c;'].concat(trees, ['end;']).join('\n');
  await page.setInputFiles('#data-files', [{ name: 'post.trees', mimeType: 'text/plain', buffer: Buffer.from(text) }]);
  await expect(rows()).toHaveCount(1);
  const select = rows().first().locator('.file-tree-select');
  await expect(select.locator('option')).toHaveCount(10);
  await expect(select.locator('option').nth(5)).toHaveText('26. STATE_25');
  const number = page.getByLabel('or tree number (1 to 30)');
  await expect(number).toBeVisible();
  await number.fill('12');
  await number.press('Tab');
  // A tree in the middle joins the menu, and is the one chosen
  await expect(rows().first().locator('.file-tree-select')).toHaveValue('11');
  await expect(rows().first().locator('.file-tree-select option')).toHaveCount(11);
  expect(await page.evaluate(() => MT.filesView.list()[0].tree)).toBe(12);
  expect(await axe()).toEqual([]);
  expect(errors).toEqual([]);
});

test('update_pending_file chooses a tree by its number, and list_pending_files shows them', async () => {
  await page.setInputFiles('#data-files', [beast]);
  await expect(rows()).toHaveCount(1);
  const listed = await page.evaluate(() => MT.filesView.list()[0]);
  expect(listed.treeCount).toBe(3);
  expect(listed.tree).toBe(1);
  expect(listed.trees.map(t => t.name)).toEqual(['STATE_0', 'STATE_1000', 'STATE_2000']);
  const updated = await page.evaluate(() => MT.filesView.update(MT.filesView.list()[0].name, { tree: 3 }));
  expect(updated.tree).toBe(3);
  await expect(rows().first().locator('.file-tree-select')).toHaveValue('2');
  const message = await page.evaluate(() => { try { MT.filesView.update(MT.filesView.list()[0].name, { tree: 9 }); return ''; } catch (e) { return e.message; } });
  expect(message).toContain('has 3 trees');
  expect(errors).toEqual([]);
});

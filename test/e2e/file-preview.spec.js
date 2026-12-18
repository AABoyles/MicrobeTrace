// A file's row in the Files view (#292, #307): a preview of its first rows, a menu of an Excel
// workbook's sheets (hidden and empty ones skipped and named), and the chosen sheet kept with the
// session. And composite formats, one file holding several kinds of data (#308, #309, #310,
// #316): their parts merge as files of those kinds, and the top file's values still win.
const XLSX = require('@e965/xlsx');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, launchView, loadAxe } = require('./helpers');

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterEach(() => page.close());

// What axe finds in the file rows, as "rule: element" lines (as a11y.spec.js runs it)
async function axe() {
  await loadAxe(page);
  return page.evaluate(async () => {
    const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
    const { violations } = await window.axe.run('#file-table', { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')}`));
  });
}

const file = (name, contents) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(contents) });
const rows = () => page.locator('#file-table .file-table-row');
const row = name => rows().filter({ hasText: name });

// A workbook: a cover page, a hidden sheet, an empty one, then a distance matrix
function workbook() {
  const book = XLSX.utils.book_new();
  const sheets = [
    ['Cover', [['Outbreak report'], ['Prepared for the county']]],
    ['Secret', [['id', 'name'], ['A', 'Ann']]],
    ['Blank', []],
    ['Distances', [[null, 'A', 'B', 'C'], ['A', 0, 0.01, 0.05], ['B', 0.01, 0, 0.02], ['C', 0.05, 0.02, 0]]]
  ];
  for (const [name, data] of sheets) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(data), name);
  book.Workbook = { Sheets: sheets.map(([name]) => ({ name, Hidden: name === 'Secret' ? 1 : 0 })) };
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
}

test('a file\'s first rows can be previewed, as text', async () => {
  await page.setInputFiles('#data-files', [file('links.csv', 'source,target,distance\nA,<img src=x onerror=alert(1)>,0.1\nB,C,0.2\n')]);
  const preview = row('links.csv').locator('.file-preview');
  await expect(preview.locator('table')).toHaveCount(0); // (filled when opened)
  await preview.locator('summary').click();
  const table = preview.locator('table');
  await expect(table.locator('th')).toHaveText(['source', 'target', 'distance']);
  await expect(table.locator('tr')).toHaveCount(3);
  await expect(table.locator('td').nth(1)).toHaveText('<img src=x onerror=alert(1)>');
  await expect(preview.locator('img')).toHaveCount(0);
  await expect(preview.locator('.file-preview-body')).toHaveAttribute('aria-label', 'The first rows of links.csv');
  // A FASTA file's first lines
  await page.setInputFiles('#data-files', [file('seqs.fasta', '>a one\nACGT\n>b\nACGA\n')]);
  await row('seqs.fasta').locator('.file-preview summary').click();
  await expect(row('seqs.fasta').locator('.file-preview pre')).toHaveText('>a one\nACGT\n>b\nACGA');
  expect(errors).toEqual([]);
});

test('a preview scrolls under its header, sorts by a column and filters its rows (#552)', async () => {
  // 150 rows of 30 columns: more than the box holds either way
  const header = ['id', 'age', ...Array.from({ length: 28 }, (_, i) => 'field' + i)];
  const lines = Array.from({ length: 150 }, (_, i) => [`n${i}`, String((i * 37) % 101), ...Array.from({ length: 28 }, (_, c) => `v${c}-${i}`)].join(','));
  await page.setInputFiles('#data-files', [file('wide.csv', header.join(',') + '\n' + lines.join('\n') + '\n')]);
  const preview = row('wide.csv').locator('.file-preview');
  await preview.locator('summary').click();
  const body = preview.locator('.file-preview-body');
  // The first hundred rows, every column, striped, in a box that scrolls both ways
  await expect(body.locator('tbody tr')).toHaveCount(100);
  await expect(body.locator('thead th')).toHaveCount(30);
  await expect(preview.locator('.file-preview-count')).toHaveText('The first 100 rows.');
  expect(await body.evaluate(b => b.querySelector('table').classList.contains('table-striped'))).toBe(true);
  const sizes = await body.evaluate(b => ({ wide: b.scrollWidth > b.clientWidth, tall: b.scrollHeight > b.clientHeight, within: b.getBoundingClientRect().right <= b.closest('.file-table-row').getBoundingClientRect().right }));
  expect(sizes).toEqual({ wide: true, tall: true, within: true });
  // Scrolled down, the header stays in view
  await body.evaluate(b => { b.scrollTop = b.scrollHeight; });
  const stuck = await body.evaluate(b => Math.abs(b.querySelector('thead th').getBoundingClientRect().top - b.getBoundingClientRect().top) < 2);
  expect(stuck).toBe(true);
  // A heading sorts by its column, as numbers, and says so; again, the other way. The keyboard works too.
  const age = body.locator('thead th').nth(1);
  await age.getByRole('button', { name: 'age' }).click();
  await expect(age).toHaveAttribute('aria-sort', 'ascending');
  const ages = () => body.locator('tbody tr td:nth-child(2)').allTextContents();
  let shown = (await ages()).map(Number);
  expect(shown).toEqual(shown.slice().sort((a, b) => a - b));
  await age.getByRole('button').focus();
  await page.keyboard.press('Enter');
  await expect(age).toHaveAttribute('aria-sort', 'descending');
  shown = (await ages()).map(Number);
  expect(shown).toEqual(shown.slice().sort((a, b) => b - a));
  // Filtered, by any column or one
  await preview.getByLabel('Show rows containing').fill('v3-7');
  await expect(body.locator('tbody tr')).toHaveCount(11); // (v3-7, v3-70 to v3-79)
  await expect(preview.locator('.file-preview-count')).toHaveText('11 of 100 rows match.');
  await preview.getByLabel('in', { exact: true }).selectOption('id');
  await expect(body.locator('tbody tr')).toHaveCount(0);
  await preview.getByLabel('Show rows containing').fill('n9');
  await expect(body.locator('tbody tr')).toHaveCount(11);
  expect(await axe()).toEqual([]);
  expect(errors).toEqual([]);
});

test('a workbook\'s sheet is chosen from a menu, read from, and kept with the session', async () => {
  await page.setInputFiles('#data-files', [file('report.xlsx', workbook())]);
  const r = row('report.xlsx');
  const select = r.locator('.file-sheet-select');
  // The cover page is the first shown sheet with something in it; hidden and empty ones are skipped
  await expect(select).toBeVisible();
  await expect(select.locator('option')).toHaveText(['Cover', 'Distances']);
  await expect(select).toHaveValue('Cover');
  await expect(r.locator('.file-sheet-note')).toHaveText('Reading the sheet “Cover”. Skipped 1 hidden (“Secret”) and 1 empty (“Blank”) sheets.');
  await expect(page.getByLabel('Sheet')).toHaveCount(1);

  await select.selectOption('Distances');
  // The row is read again from the new sheet: a matrix, with the menu still focused
  await expect(row('report.xlsx').locator('input[value="matrix"]')).toBeChecked();
  await expect(row('report.xlsx').locator('.file-sheet-select')).toBeFocused();
  await expect(rows()).toHaveCount(1);
  await row('report.xlsx').locator('.file-preview summary').click();
  await expect(row('report.xlsx').locator('.file-preview th')).toHaveText(['A', 'B', 'C']);
  expect(await page.evaluate(() => MT.filesView.list()[0].sheet)).toBe('Distances');
  // The menu, the note and the open preview are named and labelled
  expect(await axe()).toEqual([]);

  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 3 && session.data.clusters.length > 0, null, { timeout: 60000 });
  expect(await page.evaluate(() => session.data.graph.m)).toBe(3);
  // Saved and opened again, the file still reads that sheet
  const saved = await page.evaluate(async () => {
    const { encodeFiles, decodeFiles } = await import('/src/file-bytes.js');
    return decodeFiles(JSON.parse(JSON.stringify(encodeFiles(session.files))))[0].sheet;
  });
  expect(saved).toBe('Distances');
  await launchView(page, 'files');
  await expect(row('report.xlsx').locator('.file-sheet-select')).toHaveValue('Distances');
  await expect(row('report.xlsx').locator('input[value="matrix"]')).toBeChecked();
  expect(errors).toEqual([]);
});

test('a composite file\'s parts merge as files of their kinds, and the top file wins', async () => {
  // A format for this test only, never in the app's menu: a "#MIX" file holding a tree,
  // nodes with values and a sequence
  await page.evaluate(async () => {
    const { formats } = await import('/src/formats/index.js');
    formats.unshift({
      name: 'test-mix', label: 'a test mix', button: 'Mix', extensions: ['mix'],
      carries: ['newick', 'node', 'fasta'],
      matchName: extension => extension === 'mix',
      detect: text => text.startsWith('#MIX'),
      parse: async text => ({
        tree: text.split('\n')[1],
        nodes: [{ _id: 'A', county: 'Mix county' }, { _id: 'B', county: 'Bee county' }],
        sequences: [{ id: 'A', seq: 'ACGTACGTAC' }, { id: 'B', seq: 'ACGTACGTAA' }],
        warnings: ['a test warning']
      })
    });
  });
  await page.setInputFiles('#data-files', [file('top-nodes.csv', 'id,county\nA,Top county\n')]);
  await page.setInputFiles('#data-files', [file('data.mix', '#MIX\n(A:0.01,B:0.02);\n')]);
  await expect(rows()).toHaveCount(2);
  const mix = row('data.mix');
  await expect(mix.locator('input[value="test-mix"]')).toBeChecked();
  await expect(mix.locator('label:has(input[value="test-mix"])')).toHaveText('Mix');
  await expect(mix.locator('.file-detected')).toContainText('Read as a test mix from its contents');
  // No columns to choose
  await expect(mix.locator('.file-field').first()).toBeHidden();
  await expect(page.locator('#launch')).toBeEnabled();

  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 2 && session.data.clusters.length > 0, null, { timeout: 60000 });
  const result = await page.evaluate(() => ({
    county: Object.fromEntries(session.data.nodes.map(n => [n._id, n.county])),
    seqs: session.data.nodes.every(n => /^[ACGT-]+$/.test(n.seq)),
    tree: !!temp.tree,
    messages: session.messages.join('\n')
  }));
  // The node file above it gives A's county; the mix fills in B's
  expect(result.county).toEqual({ A: 'Top county', B: 'Bee county' });
  expect(result.seqs).toBe(true);
  expect(result.tree).toBe(true);
  expect(result.messages).toContain('Parsing data.mix as a test mix...');
  expect(result.messages).toContain('data.mix: a test warning');
  expect(errors).toEqual([]);
});

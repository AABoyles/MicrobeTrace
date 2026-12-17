// The Generate button's sequences: they evolve from one another and record their
// true genealogy (#472), and are made in a worker, so tens of thousands of them leave
// the page responsive (#473).
const { test, expect } = require('@playwright/test');
const { watchErrors, open, frames } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
});
test.afterAll(() => page.close());

test('50,000 sequences generate without blocking the page (#473)', async () => {
  test.setTimeout(120000);
  await page.evaluate(() => {
    self.longTasks = [];
    new PerformanceObserver(list => list.getEntries().forEach(e => self.longTasks.push(Math.round(e.duration)))).observe({ type: 'longtask' });
    // What the button says as it goes
    const button = document.querySelector('.generate-sequences');
    self.buttonTexts = [];
    new MutationObserver(() => self.buttonTexts.push(button.textContent)).observe(button, { childList: true, characterData: true, subtree: true });
    document.querySelector('.generate-number').value = 50000;
    button.click();
  });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(2, { timeout: 60000 });
  await expect(page.locator('.generate-sequences')).toHaveText('Sequences');
  await expect(page.locator('.generate-sequences')).toBeEnabled();
  // Let any task still running finish and be reported
  await frames(page, 2);
  const { longTasks, buttonTexts, file } = await page.evaluate(() => ({
    longTasks: self.longTasks,
    buttonTexts: self.buttonTexts,
    // (The small node list may be added before the large FASTA file)
    file: (f => ({ name: f.name, head: f.contents.slice(0, 5), records: (f.contents.split('\n').length - 1) / 2 }))(session.files.find(f => f.name.endsWith('.fasta')))
  }));
  // Made on the page, they held it for 1.3 seconds at once on a laptop (about 3.6 s on a CI
  // runner, which is some 2.8 times slower). In the worker, what was left was adding the
  // 105 MB file on the page: about 160 ms on a laptop and 420 to 480 ms on CI, mostly Papa
  // Parse splitting the whole text to read its first rows. Read in slices, with its kind found
  // in a worker (#482), no task takes 50 ms on a laptop (so under 150 ms on CI); 300 ms leaves
  // CI room, and reading the file on the page as before fails here, as does generating there.
  expect(Math.max(0, ...longTasks), 'the longest main-thread task, ms: ' + longTasks.join(', ')).toBeLessThan(300);
  expect(buttonTexts).toContain('Generating (50%)');
  expect(file).toEqual({ name: 'generatedSequences.fasta', head: '>gen-', records: 50000 });
  expect(await page.evaluate(() => session.files.find(f => f.name === 'generatedNodes.csv').contents.split('\n')[0])).toBe('id,parent,generation');
  await page.locator('#file-table .file-table-row a[title="Remove this file"]').first().click();
  await page.locator('#file-table .file-table-row a[title="Remove this file"]').first().click();
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('generated sequences name their true parent and generation (#472)', async () => {
  await page.evaluate(() => { document.querySelector('.generate-number').value = 40; document.querySelector('.generate-sequences').click(); });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(2);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 40 && document.getElementById('numberOfNodes').textContent !== '', null, { timeout: 60000 });
  const nodes = await page.evaluate(() => session.data.nodes.map(d => ({ id: d._id, parent: d.parent, generation: Number(d.generation), seq: d.seq })));
  const byId = new Map(nodes.map(d => [d.id, d]));
  const roots = nodes.filter(d => !d.parent);
  expect(roots).toHaveLength(1);
  expect(roots[0].generation).toBe(0);
  for (const d of nodes) {
    if (d === roots[0]) continue;
    const parent = byId.get(d.parent);
    expect(parent, d.id + "'s parent").toBeTruthy();
    expect(d.generation).toBe(parent.generation + 1);
    expect(d.seq).not.toBe(parent.seq);
  }
  expect(errors).toEqual([]);
});

// The generated files look like what a person loads (#549): the sequences as FASTA, the rest
// about each case (its genealogy and made-up data) as a node list, joined by ID. The data check
// (#582) then finds the two files agree about which nodes exist.
test('generated sequences come as FASTA with a node list, which the data check accepts (#549)', async ({ browser }) => {
  const fresh = await browser.newPage(), freshErrors = watchErrors(fresh);
  await open(fresh);
  await fresh.evaluate(() => {
    ['demographics', 'places', 'dates'].forEach(k => MT.settings.set('generate-' + k, true));
    document.querySelector('.generate-number').value = 200;
    document.querySelector('.generate-sequences').click();
  });
  const rows = fresh.locator('#file-table .file-table-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'generatedSequences.fasta' }).locator('label:has(> input:checked)')).toHaveText('FASTA');
  await expect(rows.filter({ hasText: 'generatedNodes.csv' }).locator('label:has(> input:checked)')).toHaveText('Node');
  const findings = await fresh.evaluate(() => MT.filesView.dataCheck());
  // (Made-up dates follow the genealogy from 2015, so a deep one can pass today, #656)
  expect(findings.map(f => f.key).filter(key => !key.startsWith('future-dates:'))).toEqual([]);
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

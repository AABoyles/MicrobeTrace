// Loading the injection files in test/security/ runs no script and puts no
// injected element in the page (#218): values are stored as loaded, so every
// place that shows them has to show them as text. Each file is loaded, then
// the views that show IDs, names and values are opened and every field is
// tried as the color variable (which fills the color tables and legends).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { watchErrors, open, launchView, viewsReady, frames } = require('./helpers');

const security = name => path.join(__dirname, '../security', name);
const files = [
  'fastaIDInjection.fasta', 'fastaSequenceInjection.fasta',
  'linksFieldnameInjection.csv', 'linksValueInjection.csv',
  'nodesFieldnameInjection.csv', 'nodesPaletteInjection.csv', 'nodesValueInjection.csv',
  'sessionInjection.microbetrace', 'sessionViewInjection.microbetrace', 'hivtraceInjection.json', 'graphmlInjection.graphml', 'profileInjection.tsv'
];
// Refused before anything is read, so nothing loads from them: tested on their own below (#596)
const refused = ['bombWorkbook.xlsx'];

// A file added to test/security/ must be loaded by the loop below (#173)
test('every file in test/security/ is loaded by this spec', () => {
  const present = fs.readdirSync(path.join(__dirname, '../security')).filter(name => !/^(README\.md|pwn\.js)$/.test(name));
  expect(present.sort()).toEqual([...files, ...refused].sort());
});

// A workbook that declares 1 GB unzipped is refused with the message a .zip gets, and runs nothing (#596)
test('a workbook that declares a huge unzipped size is refused, and runs no script', async ({ browser }) => {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  const dialogs = [], requests = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); dialog.dismiss(); });
  page.on('request', request => { if (/\/x$|pwn\.js/.test(request.url())) requests.push(request.url()); });
  await open(page);
  await page.setInputFiles('#data-files', security('bombWorkbook.xlsx'));
  const body = page.locator('.toast-body', { hasText: 'bombWorkbook.xlsx" was not opened' });
  await expect(body).toBeVisible({ timeout: 30000 });
  await expect(body).toContainText('1024 MB unzipped');
  expect(await page.locator('#file-table .file-table-row').count()).toBe(0);
  expect(dialogs).toEqual([]);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  await page.close();
});

for (const name of files) {
  test(`loading ${name} runs no script and adds no element`, async ({ browser }) => {
    const page = await browser.newPage();
    const errors = watchErrors(page);
    const dialogs = [], requests = [];
    page.on('dialog', dialog => { dialogs.push(dialog.message()); dialog.dismiss(); });
    page.on('request', request => { if (/\/x$|pwn\.js/.test(request.url())) requests.push(request.url()); });
    await open(page);
    // What the payloads do (pwn.js and the onerror handlers) is raise an error toast
    await page.evaluate(() => {
      window.pwned = [];
      for (const kind of ['error', 'warning', 'info', 'success']) {
        const toast = MT.toast[kind];
        MT.toast[kind] = (message, ...rest) => { if (/pwned/.test(message)) window.pwned.push(message); return toast(message, ...rest); };
      }
    });
    // (HIV-TRACE output is read as such by its extension)
    const hivtrace = name.endsWith('.json');
    const file = hivtrace ? { name: 'trace.hivtrace', mimeType: 'application/json', buffer: fs.readFileSync(security(name)) } : security(name);
    await page.setInputFiles('#data-files', file);
    if (!hivtrace && !name.endsWith('.microbetrace')) {
      await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
      await page.click('#launch');
    }
    await page.waitForFunction(() => session.data.nodes.length > 0 || session.data.graph.m > 0, null, { timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show') && !layout.contentItems.some(i => i.componentType === 'files'), null, { timeout: 60000 });

    for (const view of ['table', 'aggregation', 'network']) {
      await launchView(page, view);
    }
    await page.evaluate(() => {
      // Every column in the table
      document.querySelectorAll('.table-columns input:not(:checked)').forEach(box => /** @type {HTMLInputElement} */ (box).click());
      session.data.nodeFields.forEach(field => MT.settings.set('node-color-variable', field));
      session.data.linkFields.forEach(field => MT.settings.set('link-color-variable', field));
    });
    // A payload's effects would show up soon after the views draw: wait for the
    // draws, then a moment for the effects (a failed image's error event, say)
    await viewsReady(page);
    await frames(page, 15);

    // Neither the markup nor its effects: no dialog, request, element or toast
    // (The payloads' text may well be shown: as text. The date-column warning
    // builds its own bold field names and line breaks, #495)
    const found = await page.evaluate(() => ({
      elements: document.querySelectorAll('script[src*="pwn"], img[src="x"], [onerror]').length,
      toastMarkup: document.querySelectorAll('.toast-body :not(strong, br)').length,
      pwned: window.pwned
    }));
    expect(found).toEqual({ elements: 0, toastMarkup: 0, pwned: [] });
    expect(dialogs).toEqual([]);
    expect(requests).toEqual([]);
    expect(errors).toEqual([]);
    await page.close();
  });
}

test('IDs and values are stored as loaded, not as HTML entities', async ({ browser }) => {
  const page = await browser.newPage();
  await open(page);
  const csv = 'id,note\nA/B<1>,"x & y <b>"\n';
  await page.setInputFiles('#data-files', { name: 'nodes.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length === 1, null, { timeout: 60000 });
  expect(await page.evaluate(() => [session.data.nodes[0]._id, session.data.nodes[0].note])).toEqual(['A/B<1>', 'x & y <b>']);
  await page.close();
});

// Toasts show field names, file names and error messages, so they are text (#398)
test('a toast shows a field name coloured by as text', async ({ browser }) => {
  const page = await browser.newPage();
  await open(page);
  await page.setInputFiles('#data-files', security('nodesPaletteInjection.csv'));
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.evaluate(() => {
    const field = session.data.nodeFields.find(f => f.startsWith('shade'));
    MT.settings.set('node-color-variable', field);
  });
  const body = page.locator('.toast-body', { hasText: 'lighter and darker shades' });
  await expect(body).toBeVisible();
  expect(await body.textContent()).toContain('<img src=x onerror=');
  expect(await body.locator('*').count()).toBe(0);
  await page.close();
});

test('a toast shows a file name with markup as text', async ({ browser }) => {
  const page = await browser.newPage();
  const requests = [];
  page.on('request', request => { if (/\/x$/.test(request.url())) requests.push(request.url()); });
  await open(page);
  await page.setInputFiles('#OpenTab', { name: '<img src=x onerror=alert(1)>.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  const body = page.locator('.toast-body', { hasText: 'could not be opened: it is not a zip file' });
  await expect(body).toBeVisible({ timeout: 30000 });
  expect(await body.textContent()).toContain('<img src=x onerror=alert(1)>.zip');
  expect(await body.locator('*').count()).toBe(0);
  expect(requests).toEqual([]);
  await page.close();
});

// The date-column warning names each field in bold, built as an element whose
// text is the field name, not as markup (#495)
test('the date-column warning shows a field name with markup as text', async ({ browser }) => {
  const page = await browser.newPage();
  const requests = [];
  page.on('request', request => { if (/\/x$/.test(request.url())) requests.push(request.url()); });
  await open(page);
  const field = '<img src=x onerror=alert(1)>';
  await page.evaluate(field => {
    const items = [{ [field]: '03/04/2020' }, { [field]: '05/06/2020' }, { [field]: 'unknown' }];
    MT.reportDateColumns(items, [field]);
  }, field);
  const body = page.locator('.toast-body', { hasText: 'could not be read' });
  await expect(body).toBeVisible();
  expect(await body.locator('strong').allTextContents()).toEqual([field]);
  expect(await body.locator(':not(strong, br)').count()).toBe(0);
  expect(requests).toEqual([]);
  await page.close();
});

// A session whose layout names panes that aren't views (a path to a module, a property
// name, markup) opens the views it does name, and warns about each pane it drops. None of
// those names is fetched or imported, so no view for them is cached (#597)
test('a session pane that is not a view is dropped with a warning, and the rest open', async ({ browser }) => {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  const warnings = [];
  page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
  await open(page);
  await page.setInputFiles('#data-files', security('sessionViewInjection.microbetrace'));
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show') && !layout.contentItems.some(i => i.componentType === 'files'), null, { timeout: 60000 });
  expect(await page.evaluate(() => layout.contentItems.map(item => item.componentType).sort())).toEqual(['network', 'table']);
  for (const name of ['../src/settings', '../components/files', 'constructor', '__proto__', 'toString']) {
    expect(warnings.some(text => text.includes('Dropped the pane ' + JSON.stringify(name)))).toBe(true);
  }
  expect(await page.evaluate(() => ['../src/settings', '../components/files', 'constructor', '__proto__', 'toString'].filter(name => temp.componentCache.has(name) || Object.hasOwn(MT.views, name)))).toEqual([]);
  expect(await page.evaluate(() => document.querySelectorAll('img[src="x"]').length)).toBe(0);
  expect(errors).toEqual([]);
  await page.close();
});

// Opening a view by a name that isn't one (the default view a session sets, say) fetches
// and imports nothing, and warns (#597)
test('opening a name that is not a view fetches nothing', async ({ browser }) => {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  const warnings = [], requests = [];
  page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
  await open(page);
  const viewsOpen = () => page.evaluate(() => layout.contentItems.map(item => item.componentType).sort());
  const before = await viewsOpen();
  page.on('request', request => { if (/\/components\/|\/src\/settings\.js/.test(request.url())) requests.push(request.url()); });
  await page.evaluate(() => {
    for (const name of ['../src/settings', 'constructor', '__proto__']) MT.launchView(name);
  });
  // Nothing should be fetched, so this checks that no request comes in a fixed
  // time: a view's module would be requested within it (a fixed wait is the point)
  await page.waitForTimeout(500);
  expect(requests).toEqual([]);
  expect(await viewsOpen()).toEqual(before);
  for (const name of ['../src/settings', 'constructor', '__proto__']) {
    expect(warnings.some(text => text.includes('Not a view: ' + JSON.stringify(name)))).toBe(true);
  }
  expect(errors).toEqual([]);
  await page.close();
});

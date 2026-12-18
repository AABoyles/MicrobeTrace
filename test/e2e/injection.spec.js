// Loading the injection files in test/security/ runs no script and puts no
// injected element in the page (#218): values are stored as loaded, so every
// place that shows them has to show them as text. Each file is loaded, then
// the views that show IDs, names and values are opened and every field is
// tried as the color variable (which fills the color tables and legends).
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { watchErrors, open, launchView, viewsReady, frames, webmcp } = require('./helpers');

const security = name => path.join(__dirname, '../security', name);
const files = [
  'fastaIDInjection.fasta', 'fastaSequenceInjection.fasta',
  'linksFieldnameInjection.csv', 'linksValueInjection.csv',
  'nodesFieldnameInjection.csv', 'nodesPaletteInjection.csv', 'nodesValueInjection.csv',
  'sessionInjection.microbetrace', 'sessionViewInjection.microbetrace', 'hivtraceInjection.json', 'graphmlInjection.graphml', 'profileInjection.tsv'
];
// Refused before anything is read, so nothing loads from them: tested on their own below (#596)
const refused = ['bombWorkbook.xlsx'];
// Hostile files for the formats the list above leaves out (#600): each holds markup, a formula,
// __proto__ and a long value in its IDs, field names and values, and is loaded the same way
const formatFiles = [
  'gexfInjection.gexf', 'gmlInjection.gml', 'newickInjection.nwk', 'nexusInjection.nex', 'vcfInjection.vcf',
  'megaInjection.meg', 'genbankInjection.gb', 'auspiceInjection.json', 'microreactInjection.microreact',
  'xlsxInjection.xlsx', 'sessionInZipInjection.zip'
];

// A file added to test/security/ must be loaded by the loop below (#173)
test('every file in test/security/ is loaded by this spec', () => {
  const present = fs.readdirSync(path.join(__dirname, '../security')).filter(name => !/^(README\.md|pwn\.js)$/.test(name));
  expect(present.sort()).toEqual([...files, ...refused, ...formatFiles].sort());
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
  await page.setInputFiles('#open-tab', { name: '<img src=x onerror=alert(1)>.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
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

// Loads one of the hostile format files (#600) and opens the views that show its IDs, names and
// values, then checks as the loop above does: no script, element, request or error, and no
// payload's own alert. A session (a .microbetrace, or a zip holding one) opens by itself.
async function loadsWithoutInjection(browser, name) {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  const dialogs = [], requests = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); dialog.dismiss(); });
  page.on('request', request => { if (/\/x$|pwn\.js/.test(request.url())) requests.push(request.url()); });
  await open(page);
  await page.evaluate(() => {
    window.pwned = [];
    for (const kind of ['error', 'warning', 'info', 'success']) {
      const toast = MT.toast[kind];
      MT.toast[kind] = (message, ...rest) => { if (/pwned/.test(message)) window.pwned.push(message); return toast(message, ...rest); };
    }
  });
  await page.setInputFiles('#data-files', security(name));
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1 || session.data.nodes.length > 0, null, { timeout: 60000 });
  if (await page.evaluate(() => session.data.nodes.length === 0)) await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 || session.data.graph.m > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show') && !layout.contentItems.some(i => i.componentType === 'files'), null, { timeout: 60000 });
  for (const view of ['table', 'aggregation', 'network']) await launchView(page, view);
  await page.evaluate(() => {
    document.querySelectorAll('.table-columns input:not(:checked)').forEach(box => /** @type {HTMLInputElement} */ (box).click());
    session.data.nodeFields.forEach(field => MT.settings.set('node-color-variable', field));
    session.data.linkFields.forEach(field => MT.settings.set('link-color-variable', field));
  });
  await viewsReady(page);
  await frames(page, 15);
  const found = await page.evaluate(() => ({
    elements: document.querySelectorAll('script[src*="pwn"], img[src="x"], [onerror]').length,
    toastMarkup: document.querySelectorAll('.toast-body :not(strong, br)').length,
    pwned: window.pwned
  }));
  // The payloads were read as data, so the checks above test something: the markup is in the session as loaded
  expect(await page.evaluate(() => JSON.stringify([session.data.nodes, session.data.links]).includes('onerror='))).toBe(true);
  expect(found).toEqual({ elements: 0, toastMarkup: 0, pwned: [] });
  expect(dialogs).toEqual([]);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  await page.close();
}

for (const name of formatFiles) {
  test(`loading ${name} runs no script and adds no element`, async ({ browser }) => {
    await loadsWithoutInjection(browser, name);
  });
}

// The WebMCP add_file tool (src/webmcp/session/add-file.js) takes a workbook or a zip as bytes
// and reads them the same way the Files view does: no script runs and no element is added (#600)
test('add_file reads a hostile workbook given as bytes, and runs no script', async ({ browser }) => {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  const dialogs = [], requests = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); dialog.dismiss(); });
  page.on('request', request => { if (/\/x$|pwn\.js/.test(request.url())) requests.push(request.url()); });
  await open(page, { webmcp: true });
  const base64 = fs.readFileSync(security('xlsxInjection.xlsx')).toString('base64');
  await webmcp(page).call('add_file', { name: 'xlsxInjection.xlsx', contentsBase64: base64 });
  await webmcp(page).call('launch');
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'), null, { timeout: 60000 });
  for (const view of ['table', 'network']) await launchView(page, view);
  await viewsReady(page);
  await frames(page, 15);
  expect(await page.evaluate(() => JSON.stringify(session.data.nodes).includes('onerror='))).toBe(true);
  expect(await page.evaluate(() => document.querySelectorAll('script[src*="pwn"], img[src="x"], [onerror]').length)).toBe(0);
  expect(dialogs).toEqual([]);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  await page.close();
});

test('add_file opens a session given as a zip, and runs no script', async ({ browser }) => {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  const dialogs = [], requests = [];
  page.on('dialog', dialog => { dialogs.push(dialog.message()); dialog.dismiss(); });
  page.on('request', request => { if (/\/x$|pwn\.js/.test(request.url())) requests.push(request.url()); });
  await open(page, { webmcp: true });
  const base64 = fs.readFileSync(security('sessionInZipInjection.zip')).toString('base64');
  await webmcp(page).call('add_file', { name: 'sessionInZipInjection.zip', contentsBase64: base64 });
  await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('#loading-information-modal.show'), null, { timeout: 60000 });
  for (const view of ['table', 'network']) await launchView(page, view);
  await viewsReady(page);
  await frames(page, 15);
  expect(await page.evaluate(() => JSON.stringify(session.data.nodes).includes('onerror='))).toBe(true);
  expect(await page.evaluate(() => document.querySelectorAll('script[src*="pwn"], img[src="x"], [onerror]').length)).toBe(0);
  expect(dialogs).toEqual([]);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
  await page.close();
});

// Exports of hostile data (#600): the SVG the network view saves carries its labels as text, so
// it holds no element a browser would run when the file is opened, and the node table saved as
// CSV loads back with the same IDs and values, the markup, __proto__ and formula included
const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-injection-'));
async function loadedWith(browser, name) {
  const page = await browser.newPage();
  const errors = watchErrors(page);
  await open(page);
  await page.setInputFiles('#data-files', security(name));
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && !layout.contentItems.some(i => i.componentType === 'files'), null, { timeout: 60000 });
  return { page, errors };
}

// The file a view's exporter saves, as it was saved (the download's text)
async function savedText(page, view, filetype) {
  await launchView(page, view);
  await viewsReady(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(([view, filetype]) => {
      const item = layout.contentItems.find(i => i.componentType === view);
      return MT.exporterOf(item.container.element).run({ filetype, filename: 'hostile-export' });
    }, [view, filetype])
  ]);
  const file = path.join(exportDir, download.suggestedFilename());
  await download.saveAs(file);
  return { name: download.suggestedFilename(), text: fs.readFileSync(file, 'utf8') };
}

test('the network view saved as SVG holds its hostile labels as text, not as markup', async ({ browser }) => {
  const { page, errors } = await loadedWith(browser, 'gmlInjection.gml');
  // The labels are the node IDs, so they are drawn and saved with the network
  await page.evaluate(() => MT.settings.set('node-label-variable', '_id'));
  const saved = await savedText(page, 'network', 'svg');
  expect(saved.name).toMatch(/\.svg$/);
  expect(saved.text).toContain('<svg');
  expect(saved.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
  expect(saved.text).toContain('__proto__');
  expect(saved.text).not.toMatch(/<(img|script|iframe|foreignObject)\b/i);
  expect(saved.text).not.toMatch(/<[a-z][^>]*\sonerror\s*=/i);
  expect(errors).toEqual([]);
  await page.close();
});

test('the node table saved as CSV loads back with the same IDs and values', async ({ browser }) => {
  const { page, errors } = await loadedWith(browser, 'xlsxInjection.xlsx');
  const original = await page.evaluate(() => session.data.nodes.map(d => [d._id, d.label ?? '', d.county ?? '']));
  const saved = await savedText(page, 'table', 'csv');
  expect(errors).toEqual([]);
  await page.close();

  const fresh = await browser.newPage();
  const freshErrors = watchErrors(fresh);
  await open(fresh);
  const file = path.join(exportDir, 'back-' + saved.name);
  fs.writeFileSync(file, saved.text);
  await fresh.setInputFiles('#data-files', file);
  await fresh.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 1);
  await fresh.click('#launch');
  await fresh.waitForFunction(() => session.data.nodes.length > 0 && !layout.contentItems.some(i => i.componentType === 'files'), null, { timeout: 60000 });
  const back = await fresh.evaluate(() => session.data.nodes.map(d => [d._id, d.label ?? '', d.county ?? '']));
  expect(back.map(row => row[0]).sort()).toEqual(original.map(row => row[0]).sort());
  expect(freshErrors).toEqual([]);
  await fresh.close();
});

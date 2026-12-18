// Saving in place and opening files from the desktop (#493). Playwright can't drive the
// browser's own file pickers, so the File System Access API is stubbed in the page with
// in-memory file handles: what a picker was asked, and what was written to each handle, are
// recorded. The fallback (Firefox, Safari) is tested with the API removed: saves download, and
// File > Open uses the file input.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { test, expect } = require('@playwright/test');
const { watchErrors, loadNetwork, confirmReplace, waitForModal, fixtures } = require('./helpers');

// In-memory FileSystemFileHandles, and pickers that return them
const stubPickers = () => {
  self.fileAccess = { saves: [], opens: 0, handles: [], cancelNext: false, permission: 'granted' };
  self.fakeHandle = (name, bytes = new Uint8Array(0)) => {
    const handle = {
      kind: 'file', name, bytes, writes: 0, asked: 0,
      async queryPermission() { return self.fileAccess.permission; },
      async requestPermission() { handle.asked++; self.fileAccess.permission = 'granted'; return 'granted'; },
      async getFile() { return new File([handle.bytes], handle.name); },
      async createWritable() {
        const parts = [];
        return {
          async write(data) { parts.push(data); },
          async close() { handle.bytes = new Uint8Array(await new Blob(parts).arrayBuffer()); handle.writes++; },
          async abort() {}
        };
      }
    };
    self.fileAccess.handles.push(handle);
    return handle;
  };
  const cancel = () => Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' });
  self.showSaveFilePicker = async options => {
    self.fileAccess.saves.push(options);
    if (self.fileAccess.cancelNext) { self.fileAccess.cancelNext = false; throw cancel(); }
    return self.fakeHandle(options.suggestedName);
  };
  self.showOpenFilePicker = async () => {
    self.fileAccess.opens++;
    return [self.fileAccess.toOpen];
  };
  // The installed app's launch queue, which the page hands its consumer
  Object.defineProperty(self, 'launchQueue', { configurable: true, value: { setConsumer(fn) { self.launchConsumer = fn; } } });
};

// A handle's text (unzipped when it is a gzip)
const handleText = (page, index) => page.evaluate(i => Array.from(self.fileAccess.handles[i].bytes), index).then(bytes => {
  const buffer = Buffer.from(bytes);
  return (buffer[0] === 0x1f && buffer[1] === 0x8b ? zlib.gunzipSync(buffer) : buffer).toString('utf8');
});

const saveDialog = async (page, name, compress) => {
  await page.keyboard.press('Control+Shift+s');
  await waitForModal(page, '#session-save-modal');
  await page.locator('#save-file-name').fill(name);
  await page.locator('#save-file-compress')[compress ? 'check' : 'uncheck']();
  await page.locator('#save-data').click();
};

const fileMenu = page => page.locator('.nav-item.dropdown', { has: page.locator('#save-data-tab') });

test.describe('where the browser can save in place', () => {
  let page, errors, sessionText, downloads = 0;
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.addInitScript(stubPickers);
    errors = watchErrors(page);
    page.on('download', () => downloads++);
    await loadNetwork(page, { filePickers: true });
    // The loaded session as a file would hold it, for the tests that open one
    sessionText = await page.evaluate(async () => { MT.syncLayout(); return MT.sessionJSON(); });
  });
  test.afterAll(() => page.close());

  test('the Save dialog asks where to save, and File > Save then writes that file again', async () => {
    await expect(page.locator('#save-as-tab')).toBeAttached();
    expect(await page.locator('#save-as-tab').evaluate(el => el.hidden)).toBe(false);
    await saveDialog(page, 'mine', false);
    await expect(page.locator('body')).toContainText('Saved as mine.microbetrace');
    expect(await page.evaluate(() => self.fileAccess.saves.map(o => o.suggestedName))).toEqual(['mine.microbetrace']);
    const first = JSON.parse(await handleText(page, 0));
    expect(first.data.nodes.length).toBe(await page.evaluate(() => session.data.nodes.length));

    // Change something, then File > Save: no dialog, no picker, the same file written again
    await page.evaluate(() => MT.settings.set('node-radius', 37));
    await fileMenu(page).locator('.dropdown-toggle').click();
    await expect(page.locator('#save-data-tab')).toHaveText(/^Save\s/);
    await page.locator('#save-data-tab').click();
    await expect(page.locator('body')).toContainText('Saved to mine.microbetrace');
    await expect(page.locator('#session-save-modal')).toBeHidden();
    expect(await page.evaluate(() => [self.fileAccess.saves.length, self.fileAccess.handles[0].writes])).toEqual([1, 2]);
    expect(JSON.parse(await handleText(page, 0)).style.widgets['node-radius']).toBe(37);
    // And with Ctrl+S
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => self.fileAccess.handles[0].writes === 3);
    expect(downloads).toBe(0);
    expect(errors).toEqual([]);
  });

  test('Save As picks a new file, and a compressed one is saved again compressed (#483)', async () => {
    // (Whatever was saved before is kept: how often each file was written must not change)
    const writesBefore = await page.evaluate(() => self.fileAccess.handles.map(h => h.writes));
    await saveDialog(page, 'packed', true);
    await expect(page.locator('body')).toContainText('Saved as packed.microbetrace.gz');
    expect(await page.evaluate(() => self.fileAccess.saves.at(-1))).toEqual({
      suggestedName: 'packed.microbetrace.gz', id: 'microbetrace-session',
      types: [{ description: 'Compressed MicrobeTrace session', accept: { 'application/gzip': ['.gz'] } }]
    });
    const packed = writesBefore.length;
    expect(await page.evaluate(i => self.fileAccess.handles[i].bytes.slice(0, 2).join(), packed)).toBe('31,139');
    await page.keyboard.press('Control+s');
    await page.waitForFunction(i => self.fileAccess.handles[i].writes === 2, packed);
    expect(await page.evaluate(i => self.fileAccess.handles[i].bytes.slice(0, 2).join(), packed)).toBe('31,139');
    JSON.parse(await handleText(page, packed));
    // The first file is no longer the one saved to
    expect(await page.evaluate(n => self.fileAccess.handles.slice(0, n).map(h => h.writes), packed)).toEqual(writesBefore);
    expect(downloads).toBe(0);
  });

  test('closing the picker saves nothing and says nothing', async () => {
    await page.evaluate(() => { self.fileAccess.cancelNext = true; });
    const before = await page.evaluate(() => self.fileAccess.handles.length);
    await saveDialog(page, 'never', false);
    await page.waitForFunction(() => self.fileAccess.saves.at(-1).suggestedName === 'never.microbetrace');
    // Checks that no file is written after the picker closes, so a fixed wait is the point
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => self.fileAccess.handles.length)).toBe(before);
    await expect(page.locator('body')).not.toContainText("couldn't be saved");
    expect(downloads).toBe(0);
  });

  test('File > Open opens a session through the picker, and File > Save writes back to it', async () => {
    const text = await page.evaluate(async () => { MT.syncLayout(); return MT.sessionJSON(); });
    await page.evaluate(text => {
      self.fileAccess.toOpen = self.fakeHandle('opened.microbetrace', new TextEncoder().encode(text));
      self.fileAccess.permission = 'prompt'; // (a file that was opened is written only once allowed)
    }, text);
    await fileMenu(page).locator('.dropdown-toggle').click();
    await page.locator('#open-button').click();
    await confirmReplace(page);
    await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
    expect(await page.evaluate(() => self.fileAccess.opens)).toBe(1);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => self.fileAccess.toOpen.writes === 1);
    expect(await page.evaluate(() => self.fileAccess.toOpen.asked)).toBe(1);
    await expect(page.locator('body')).toContainText('Saved to opened.microbetrace');
    expect(JSON.parse(await handleText(page, await page.evaluate(() => self.fileAccess.handles.indexOf(self.fileAccess.toOpen)))).data.nodes.length).toBeGreaterThan(0);
    // A new session has no file: File > Save opens the dialog again
    await page.evaluate(() => MT.reset());
    await page.keyboard.press('Control+s');
    await waitForModal(page, '#session-save-modal');
    await page.locator('#session-save-modal .modal-header .btn-close').click();
    expect(errors).toEqual([]);
  });

  test('files opened from the desktop: a session opens, and data files go to the Files view', async () => {
    // Nothing is loaded, as after a new session
    await page.evaluate(() => MT.reset());
    const fasta = fs.readFileSync(fixtures[0]);
    await page.evaluate(bytes => self.launchConsumer({ files: [self.fakeHandle('seqs.fasta', new Uint8Array(bytes))] }), Array.from(fasta));
    await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
    await expect(page.locator('#file-table .file-table-row label:has(> input:checked)')).toHaveText('FASTA');

    const text = sessionText;
    await page.evaluate(bytes => self.launchConsumer({ files: [self.fakeHandle('desk.microbetrace', new Uint8Array(bytes))] }), Array.from(Buffer.from(text)));
    // (Nothing is loaded, so nothing is asked: the listed file goes with the session it replaces)
    await page.waitForFunction(() => session.data.nodes.length > 0, null, { timeout: 60000 });
    await page.evaluate(() => { self.fileAccess.permission = 'granted'; });
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => self.fileAccess.handles.at(-1).writes === 1);
    await expect(page.locator('body')).toContainText('Saved to desk.microbetrace');
    expect(errors).toEqual([]);
  });
});

test.describe('where it can\'t (Firefox, Safari)', () => {
  let page, errors;
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    // (open, which loadNetwork calls, removes the API, as it does for every spec)
    errors = watchErrors(page);
    await loadNetwork(page);
  });
  test.afterAll(() => page.close());

  test('File > Save opens the dialog and downloads, every time, and there is no Save As', async () => {
    expect(await page.locator('#save-as-tab').evaluate(el => el.hidden)).toBe(true);
    for (const name of ['first', 'second']) {
      await page.keyboard.press('Control+s');
      await waitForModal(page, '#session-save-modal');
      await page.locator('#save-file-name').fill(name);
      await page.locator('#save-file-compress').uncheck();
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-data').click()]);
      expect(download.suggestedFilename()).toBe(name + '.microbetrace');
      expect(JSON.parse(fs.readFileSync(await download.path(), 'utf8')).data.nodes.length).toBeGreaterThan(0);
      await expect(page.locator('#session-save-modal')).toBeHidden();
    }
    expect(errors).toEqual([]);
  });

  test('File > Open uses the file input', async () => {
    await page.locator('.nav-item.dropdown', { has: page.locator('#open-button') }).locator('.dropdown-toggle').click();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#open-button').click()]);
    expect(chooser.isMultiple()).toBe(false);
  });
});

test('the installed app can be chosen to open sessions and data files', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.json'), 'utf8'));
  const accepted = manifest.file_handlers.flatMap(h => Object.values(h.accept).flat());
  for (const ext of ['.microbetrace', '.gz', '.fasta', '.csv', '.nwk', '.xlsx']) expect(accepted).toContain(ext);
  expect(manifest.file_handlers.every(h => h.action === './')).toBe(true);
});

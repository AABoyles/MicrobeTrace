// File > Share Without Identifiers (#458): the dialog says plainly that this is not anonymisation,
// and makes a session (and lists) with pseudonyms for IDs, plus a key file saved separately.
const fs = require('fs');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, fixtures, waitForModal } = require('./helpers');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 3);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
});
test.afterAll(() => page.close());

async function openDialog() {
  await page.click('.nav-link:has-text("File")');
  await page.click('#share-data-tab');
  await waitForModal(page, '#share-modal');
  return page.locator('#share-modal');
}

// The downloads a click starts, once there are n of them
async function downloadsAfter(n, click) {
  const got = [];
  const listener = d => got.push(d);
  page.on('download', listener);
  await click();
  await expect.poll(() => got.length).toBe(n);
  page.off('download', listener);
  return got;
}

test('the dialog says it is not anonymisation, and lists the columns to keep, blur or leave out', async () => {
  const modal = await openDialog();
  await expect(modal.locator('#share-warning')).toContainText('This is not anonymisation');
  await expect(modal.locator('#share-warning')).toContainText('small populations');
  expect(await modal.locator('.share-field').count()).toBeGreaterThan(0);
  await modal.locator('.modal-header .btn-close').click();
  await expect(modal).toBeHidden();
});

test('it makes a session with pseudonyms and a separate key, and leaves the open session alone', async () => {
  const ids = await page.evaluate(() => session.data.nodes.map(n => n._id));
  const modal = await openDialog();
  await modal.locator('#share-file-name').fill('shared');
  const first = modal.locator('.share-field').first();
  const field = await first.getAttribute('data-field');
  await first.selectOption('drop');
  const downloads = await downloadsAfter(2, () => modal.locator('#share-data').click());
  const byName = Object.fromEntries(downloads.map(d => [d.suggestedFilename(), d]));
  expect(Object.keys(byName).sort()).toEqual(['shared-key.csv', 'shared.microbetrace']);
  const text = fs.readFileSync(await byName['shared.microbetrace'].path(), 'utf8');
  const keyText = fs.readFileSync(await byName['shared-key.csv'].path(), 'utf8');
  const saved = JSON.parse(text);
  expect(saved.files).toEqual([]);
  expect(saved.data.nodes.length).toBe(ids.length);
  expect(saved.data.nodes.every(n => !(field in n))).toBe(true);
  expect(saved.data.nodes.every(n => /^P-/.test(n._id))).toBe(true);
  for (const id of ids.slice(0, 20)) expect(text).not.toContain('"' + id + '"');
  expect(keyText).toContain('original_id,pseudonym');
  expect(keyText.trim().split('\n').length).toBe(ids.length + 1);
  expect(await page.evaluate(() => session.data.nodes[0]._id)).toBe(ids[0]);
  await expect(page.locator('body')).toContainText('Keep the key file apart');
});

// #598: no original ID appears anywhere in the shared file, and the reference sequence and the
// timeline's position (both held by the session) are left out, which the dialog names
test('the shared session has no original ID anywhere, and leaves out the reference sequence and the timeline', async () => {
  const ids = await page.evaluate(() => session.data.nodes.map(n => n._id));
  const before = await page.evaluate(() => ({ reference: session.data.reference, state: { ...session.state } }));
  await page.evaluate(() => {
    MT.session.setReference('ACGTACGTREFSEQ');
    session.state.timeTarget = '2020-03-14';
  });
  try {
    const modal = await openDialog();
    await expect(modal.locator('#share-left-out')).toContainText('The reference sequence is left out');
    await modal.locator('#share-file-name').fill('unidentified');
    const downloads = await downloadsAfter(2, () => modal.locator('#share-data').click());
    const byName = Object.fromEntries(downloads.map(d => [d.suggestedFilename(), d]));
    const text = fs.readFileSync(await byName['unidentified.microbetrace'].path(), 'utf8');
    for (const id of ids) expect(text, 'the file holds the ID ' + id).not.toContain('"' + id + '"');
    expect(text).not.toContain('ACGTACGTREFSEQ');
    expect(text).not.toContain('componentState');
    expect(text).not.toContain('timeTarget');
    const saved = JSON.parse(text);
    expect(saved.data.reference).toBe('');
    expect(saved.state).toBeUndefined();
    expect(saved.meta).toBeUndefined();
  } finally {
    await page.evaluate(([reference, state]) => {
      MT.session.setReference(reference);
      Object.assign(session.state, state);
    }, [before.reference, before.state]);
  }
});

test('several files go in one .zip, with the key beside it', async () => {
  const modal = await openDialog();
  await modal.locator('#share-nodes').check();
  const downloads = await downloadsAfter(2, () => modal.locator('#share-data').click());
  const names = downloads.map(d => d.suggestedFilename()).sort();
  expect(names[0]).toMatch(/-key\.csv$/);
  expect(names[1]).toMatch(/\.zip$/);
  // The zip is made with the browser's own deflate (#564), and holds the session and the nodes
  const zip = downloads.find(d => d.suggestedFilename().endsWith('.zip'));
  const { readZip } = await import('../../src/zip.js');
  const { entries } = await readZip(fs.readFileSync(await zip.path()));
  expect(entries.map(e => e.name.replace(/^.*?(\.microbetrace|-nodes\.csv)$/, '$1')).sort()).toEqual(['-nodes.csv', '.microbetrace']);
  expect(JSON.parse(await entries.find(e => e.name.endsWith('.microbetrace')).text()).data.nodes.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

// #683: the suggested name is there the first time the dialog opens, not only from the second
test('the file name is suggested the first time the dialog opens', async ({ browser }) => {
  const fresh = await browser.newPage();
  const errors = watchErrors(fresh);
  await open(fresh);
  await fresh.click('.nav-link:has-text("File")');
  await fresh.click('#share-data-tab');
  await waitForModal(fresh, '#share-modal');
  const today = await fresh.evaluate(() => MT.today());
  await expect(fresh.locator('#share-file-name')).toHaveValue(`microbetrace-${today}`);
  expect(errors).toEqual([]);
  await fresh.close();
});

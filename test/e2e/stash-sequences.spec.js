// Stashes keep a dataset's sequences once, apart, in the browser's private file system
// (OPFS), and refer to them (#469): stashing and recalling a sequence dataset, two stashes
// sharing one copy, deleting a stash removing its sequences only when no other stash uses
// them, autostash and recovery, a stash whose sequences are gone, and Delete everything.
const path = require('path');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, waitForModal } = require('./helpers');

const seqs = path.join(__dirname, 'fixtures', 'seqs.fasta');

// The files in MicrobeTrace's stash-sequences directory, by name
const blobs = page => page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  try {
    const dir = await (await root.getDirectoryHandle('microbetrace')).getDirectoryHandle('stash-sequences');
    const names = [];
    for await (const name of dir.keys()) names.push(name);
    return names.sort();
  } catch { return []; }
});
const stashTexts = page => page.evaluate(async () => {
  const { db } = await import('/src/db.js');
  const { stashTextOf } = await import('/src/stashes.js');
  const out = {};
  for (const key of await db.keys()) if (/^stash-\d/.test(key)) out[key.replace(/^stash-\d+-/, '')] = await stashTextOf(await db.getItem(key));
  return out;
});
const sequences = page => page.evaluate(() => session.data.nodes.map(d => d._id + ':' + d.seq).sort().join('\n'));

async function loadSequences(page) {
  await open(page);
  await page.setInputFiles('#data-files', [seqs]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
}
async function stash(page, name) {
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#stash-data-tab');
  await waitForModal(page, '#session-stash-modal');
  await page.fill('#stash-name', name);
  await page.click('#stash-data');
  await expect(page.locator('#session-stash-modal')).toBeHidden();
  await expect.poll(async () => Object.keys(await stashTexts(page))).toContain(name);
}
async function newSession(page) {
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#new-tab');
  await waitForModal(page, '#exit-modal');
  await page.click('#exit-button');
  await page.waitForFunction(() => session.data.nodes.length === 0);
}
const recallDialog = page => page.locator('#session-recall-modal');
const recallRow = (page, name) => recallDialog(page).locator('tbody tr', { hasText: name });
async function openRecall(page) {
  await page.locator('nav .dropdown-toggle', { hasText: 'File' }).click();
  await page.click('#recall-data-tab');
  await waitForModal(page, '#session-recall-modal');
}

test('stashes share one copy of the sequences, and recall them', async ({ page }) => {
  const errors = watchErrors(page);
  await loadSequences(page);
  const before = await sequences(page);
  await stash(page, 'first');
  await stash(page, 'second');
  const files = await blobs(page);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatch(/^sha256-[0-9a-f]{64}$/);
  // Each stash holds the rest of the session and a reference, not the sequences
  const texts = await stashTexts(page);
  const inline = await page.evaluate(async () => (await MT.sessionJSON()).length);
  // (Not the first, which is the reference, kept with the session)
  const aSequence = await page.evaluate(() => session.data.nodes.find(d => d.seq !== session.data.reference && d.seq !== session.data.consensus).seq);
  for (const text of Object.values(texts)) {
    expect(text.startsWith('{"stored":{"sequences":"' + files[0] + '"}')).toBe(true);
    expect(text).not.toContain(aSequence);
    // (The sequences and the FASTA file's text: well over half of this session)
    expect(text.length).toBeLessThan(inline / 2);
  }
  await newSession(page);
  await openRecall(page);
  await recallRow(page, 'first').click();
  await page.click('#recall-load-stash');
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  expect(await sequences(page)).toBe(before);
  // A file saved from it still holds its sequences
  const saved = await page.evaluate(() => MT.sessionText('microbetrace'));
  expect(saved.startsWith('{"stored"')).toBe(false);
  expect(JSON.parse(saved).data.nodes.filter(d => typeof d.seq === 'string').length).toBe(300);
  expect(errors).toEqual([]);
});

test('deleting a stash removes its sequences only when no other stash uses them', async ({ page }) => {
  const errors = watchErrors(page);
  await loadSequences(page);
  await stash(page, 'keep');
  await stash(page, 'drop');
  const [file] = await blobs(page);
  await openRecall(page);
  await recallRow(page, 'drop').click();
  await page.click('#recall-delete-stash');
  const notice = page.locator('.mt-toast-container .toast', { hasText: 'Deleted "drop"' });
  await expect(notice).toBeVisible();
  await notice.locator('.toast-close').click();
  await expect(notice).toBeHidden();
  // The other stash still uses them: this checks that they are NOT removed,
  // so a fixed wait is the point
  await page.waitForTimeout(500);
  expect(await blobs(page)).toEqual([file]);
  await recallRow(page, 'keep').click();
  await page.click('#recall-delete-stash');
  const second = page.locator('.mt-toast-container .toast', { hasText: 'Deleted "keep"' });
  await expect(second).toBeVisible();
  // While it can be undone, they are kept; once it can't, they go. This checks
  // that they are NOT removed yet, so a fixed wait is the point.
  await page.waitForTimeout(500);
  expect(await blobs(page)).toEqual([file]);
  await second.locator('.toast-close').click();
  await expect.poll(() => blobs(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('autostash keeps the sequences apart, and recovery brings them back', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.evaluate(async () => (await import('/src/db.js')).db.setItem('stash-auto', 'true'));
  await loadSequences(page);
  await page.waitForFunction(() => temp.autostash, null, { timeout: 60000 });
  const before = await sequences(page);
  await page.evaluate(() => temp.autostash.tick());
  const files = await blobs(page);
  expect(files).toHaveLength(1);
  const texts = await stashTexts(page);
  expect(texts.autostash.startsWith('{"stored":{"sequences":"' + files[0] + '"}')).toBe(true);
  await page.reload();
  await page.waitForSelector('#data-files', { state: 'attached' });
  await waitForModal(page, '#recover-modal');
  await page.click('#recover-restore');
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  expect(await sequences(page)).toBe(before);
  await expect.poll(async () => Object.keys(await stashTexts(page))).toEqual(['Recovered session']);
  expect(await blobs(page)).toEqual(files);
  expect(errors).toEqual([]);
});

test('a stash whose sequences are gone is kept, and says why it cannot be recalled', async ({ page }) => {
  const errors = watchErrors(page);
  await loadSequences(page);
  await stash(page, 'evicted');
  await newSession(page);
  // As clearing site data or the browser's eviction would
  await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('microbetrace', { recursive: true }));
  await openRecall(page);
  await recallRow(page, 'evicted').click();
  await page.click('#recall-load-stash');
  await expect(page.locator('.mt-toast-container .toast', { hasText: 'evicted' })).toContainText('no longer stored in this browser');
  expect(Object.keys(await stashTexts(page))).toEqual(['evicted']);
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(0);
  // (It's logged, for whoever looks)
  expect(errors).toEqual([expect.stringMatching(/no longer stored/)]);
});

test('Delete everything removes the stashed sequences', async ({ page }) => {
  await loadSequences(page);
  await stash(page, 'private');
  expect(await blobs(page)).toHaveLength(1);
  await page.click('button.nav-link:text-is("Help")');
  await page.click('#about-tab');
  await waitForModal(page, '#about-modal');
  await page.click('#delete-everything');
  await waitForModal(page, '#delete-everything-modal');
  await Promise.all([page.waitForNavigation(), page.click('#delete-everything-confirm')]);
  await page.waitForSelector('#data-files', { state: 'attached' });
  expect(await page.evaluate(async () => {
    const names = [];
    for await (const name of (await navigator.storage.getDirectory()).keys()) names.push(name);
    return names;
  })).toEqual([]);
});

test('a stash is stored as gzip when that helps, and a stash from before is still recalled (#483)', async ({ page }) => {
  const errors = watchErrors(page);
  await loadSequences(page);
  const before = await sequences(page);
  await stash(page, 'packed');
  const kinds = await page.evaluate(async () => {
    const { db } = await import('/src/db.js');
    const raw = await db.getItem((await db.keys()).find(k => /^stash-\d+-packed$/.test(k)));
    return { type: typeof raw, bytes: raw && raw.gzip && raw.gzip.length, gzip: raw && [raw.gzip[0], raw.gzip[1]] };
  });
  expect(kinds.type).toBe('object');
  expect(kinds.gzip).toEqual([0x1f, 0x8b]);
  const text = (await stashTexts(page)).packed;
  expect(kinds.bytes).toBeLessThan(text.length);
  // A stash written by an earlier version is a plain string, with its sequences inside
  await page.evaluate(async () => {
    const { db } = await import('/src/db.js');
    await db.setItem('stash-1-legacy', await MT.sessionJSON());
  });
  await newSession(page);
  await openRecall(page);
  await recallRow(page, 'legacy').click();
  await page.click('#recall-load-stash');
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
  expect(await sequences(page)).toBe(before);
  expect(errors).toEqual([]);
});

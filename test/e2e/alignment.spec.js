// Turning on alignment in the Files view changes the distances: the links are
// computed from the aligned sequences, which the nodes keep as their sequences
// (#462). Before, the aligned ones sat beside the loaded ones, unused.
const { test, expect } = require('@playwright/test');
const { watchErrors, open, waitForModal } = require('./helpers');

const reference = 'ACGTTGCAAGCTTGCAGGCATCCGATTACGGATC';
// A deletion (b), an insertion (c) and a point change (d): compared position by
// position, b and c differ from a at nearly every site after the indel
const loaded = {
  a: reference,
  b: reference.slice(0, 10) + reference.slice(13),
  c: reference.slice(0, 20) + 'TT' + reference.slice(20),
  d: reference.slice(0, 5) + 'T' + reference.slice(6)
};
const fasta = Object.entries(loaded).map(([id, seq]) => `>${id}\n${seq}\n`).join('');

// Loads the FASTA, aligned to its first sequence or not, and returns each node's
// sequence and the SNP distances from a to b, c and d
async function launch(page, align) {
  await open(page);
  await page.evaluate(() => MT.settings.set('default-distance-metric', 'snps'));
  await page.setInputFiles('#data-files', { name: 'indels.fasta', mimeType: 'text/plain', buffer: Buffer.from(fasta) });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  if (align) {
    await page.locator('.sequence-controls-button').click();
    await waitForModal(page, '#sequence-controls-modal');
    const modal = page.locator('#sequence-controls-modal');
    await modal.locator('label', { hasText: 'Smith-Waterman' }).click();
    await modal.locator('label', { hasText: 'First Sequence' }).click();
    // The preview aligns the sequences and draws them, unasked (#550)
    await expect(modal.locator('.alignment-preview canvas')).toHaveCount(1, { timeout: 30000 });
    await modal.locator('button', { hasText: 'Close' }).click();
    await expect(modal).toBeHidden();
  }
  await page.click('#launch');
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'), null, { timeout: 60000 });
  return page.evaluate(() => {
    const ids = ['a', 'b', 'c', 'd'];
    // Pairs in order: (a,b) (a,c) (a,d) ...
    const { tri } = MT.getCondensedDM('snps', ids);
    const seqs = Object.fromEntries(ids.map(id => [id, session.data.nodes.find(d => d._id === id).seq]));
    return { seqs, fromA: Array.from(tri).slice(0, 3), aligned: session.data.nodes.some(d => '_seq' in d) };
  });
}

test('turning on alignment computes the distances from the aligned sequences (#462)', async ({ browser }) => {
  const plain = await browser.newPage();
  const plainErrors = watchErrors(plain);
  const off = await launch(plain, false);
  await plain.close();
  // Unaligned, the sequences are kept as loaded and the indels shift every later site
  expect(off.seqs).toEqual(loaded);
  expect(off.fromA[0]).toBeGreaterThan(5);
  expect(off.fromA[1]).toBeGreaterThan(5);
  expect(off.fromA[2]).toBe(1);
  expect(plainErrors).toEqual([]);

  const page = await browser.newPage();
  const errors = watchErrors(page);
  const on = await launch(page, true);
  // Aligned, every sequence is on the reference's coordinates, and that is what
  // the Sequences view and FASTA export read
  expect(on.seqs.b).toBe(reference.slice(0, 10) + '---' + reference.slice(13));
  expect(on.seqs.c).toBe(reference);
  expect(Object.values(on.seqs).every(s => s.length === reference.length)).toBe(true);
  expect(on.aligned).toBe(false);
  // The deletion's gaps are not differences and the insertion is outside the reference
  expect(on.fromA).toEqual([0, 0, 1]);
  expect(errors).toEqual([]);
  await page.close();
});

// A session saved before #462 kept the aligned sequences as _seq and the distances computed
// from the sequences as loaded. Opened, it shows the aligned sequences, so its distances are
// computed again from them; a link file's link keeps its own values.
test('an older session with aligned sequences has its distances computed again (#462)', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const aligned = { a: reference, b: reference.slice(0, 10) + '---' + reference.slice(13), c: reference, d: loaded.d };
  const result = await page.evaluate(async ({ loaded, aligned }) => {
    const ids = ['a', 'b', 'c', 'd'];
    const stale = [['a', 'b', 25], ['a', 'c', 22], ['a', 'd', 1], ['b', 'c', 24], ['b', 'd', 26], ['c', 'd', 23]];
    const saved = {
      data: {
        nodes: ids.map(id => ({ _id: id, seq: loaded[id], _seq: aligned[id], origin: ['indels.fasta'] })),
        links: stale.map(([source, target, snps]) => ({ source, target, snps, origin: ['Genetic Distance'] }))
          .concat([{ source: 'a', target: 'b', contact: 'household', origin: ['contacts.csv'] }]),
        nodeFields: ['_id', 'seq', 'origin'],
        linkFields: ['source', 'target', 'snps', 'contact', 'origin']
      },
      style: { widgets: { 'default-distance-metric': 'snps', 'link-sort-variable': 'snps', 'link-threshold': 30 } }
    };
    const loadedEvent = new Promise(resolve => { const stop = MT.events.on('session-loaded', () => { stop(); resolve(); }); });
    if (!MT.applySession(saved)) return null;
    await loadedEvent;
    const g = session.data.graph;
    const e = g.edgeBetween(g.node('a'), g.node('b'));
    return {
      seqs: Object.fromEntries(ids.map(id => [id, session.data.nodes.find(d => d._id === id).seq])),
      fromA: Array.from(MT.getCondensedDM('snps', ids).tri).slice(0, 3),
      contact: e === undefined || e < 0 ? null : g.getValue(e, 'contact'),
      logged: session.analysisLog.some(entry => /computed again/.test(entry.text))
    };
  }, { loaded, aligned });
  expect(result).not.toBeNull();
  expect(result.seqs).toEqual(aligned);
  // Not the saved 25 and 22, computed from the unaligned sequences
  expect(result.fromA).toEqual([0, 0, 1]);
  expect(result.contact).toBe('household');
  expect(result.logged).toBe(true);
  expect(errors).toEqual([]);
});

// Turning alignment on emptied the preview, and nothing drew it again until the empty box was
// clicked, so it looked as though no preview was made (#550). It now draws the aligned sequences,
// and draws them again for a new reference.
test('the alignment preview draws when alignment is turned on and the reference changes (#550)', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.setInputFiles('#data-files', { name: 'indels.fasta', mimeType: 'text/plain', buffer: Buffer.from(fasta) });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.locator('.sequence-controls-button').click();
  await waitForModal(page, '#sequence-controls-modal');
  const modal = page.locator('#sequence-controls-modal');
  const canvas = modal.locator('.alignment-preview canvas');
  const width = () => canvas.evaluate(c => /** @type {HTMLCanvasElement} */ (c).width);
  // Unaligned, the widest sequence (c, with its insertion) sets the width
  await expect(canvas).toHaveCount(1, { timeout: 30000 });
  expect(await width()).toBe(loaded.c.length);
  // Aligned to the first sequence, every sequence is on its coordinates
  await modal.locator('label', { hasText: 'Smith-Waterman' }).click();
  await modal.locator('label', { hasText: 'First Sequence' }).click();
  await expect.poll(async () => await canvas.count() && await width(), { timeout: 30000 }).toBe(reference.length);
  // A reference from a file, shorter than the sequences, is drawn with too
  await modal.locator('label', { hasText: 'Load From FASTA' }).click();
  const short = reference.slice(0, 20);
  await modal.locator('.reference-file').setInputFiles({ name: 'ref.fasta', mimeType: 'text/plain', buffer: Buffer.from(`>ref\n${short}\n`) });
  await expect.poll(async () => await canvas.count() && await width(), { timeout: 30000 }).toBe(short.length);
  // Turned off again, the sequences are drawn as loaded
  await modal.locator('label:has(input[data-setting="align-sw"][value="false"])').click();
  await expect.poll(async () => await canvas.count() && await width(), { timeout: 30000 }).toBe(loaded.c.length);
  expect(errors).toEqual([]);
});

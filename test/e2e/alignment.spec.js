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
    // Clicked, the preview aligns the sequences and draws them
    await modal.locator('.alignment-preview').click();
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

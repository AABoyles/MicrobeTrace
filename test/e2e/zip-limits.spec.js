// A zip that declares a huge unzipped size is refused with a plain message (#404)
const { test, expect } = require('@playwright/test');
const JSZip = require('jszip');
const { open, watchErrors } = require('./helpers');

// A real zip holding a session file, patched to claim it is 1 GB once unzipped
async function bomb() {
  const zip = new JSZip();
  zip.file('big.microbetrace', '{}', { compression: 'STORE' });
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i + 28 < bytes.length; i++) {
    if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 1024 * 1024 * 1024, true);
    if (view.getUint32(i, true) === 0x04034b50) view.setUint32(i + 22, 1024 * 1024 * 1024, true);
  }
  return Buffer.from(bytes);
}

test('opening a zip that declares a huge size is refused before it is read', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.setInputFiles('#OpenTab', { name: 'bomb.zip', mimeType: 'application/zip', buffer: await bomb() });
  const toast = page.locator('.toast-body', { hasText: 'bomb.zip' });
  await expect(toast).toContainText('was not opened');
  await expect(toast).toContainText('1024 MB');
  expect(errors).toEqual([]);
});

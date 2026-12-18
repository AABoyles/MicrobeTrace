// Saves a session from a running copy of MicrobeTrace, for the corpus in this directory (#180):
// loads input/ (40 sequences, their nodes and the links among them) through the Files view, as a
// user would, and saves it with File > Save, uncompressed. Run it against the release being added:
//
//   git worktree add /tmp/mt-release vX.Y.Z && cd /tmp/mt-release && npm ci && npm run bundle && npm run cache
//   PORT=5099 node server.js &
//   node test/e2e/fixtures/sessions/save-session.js http://localhost:5099/index.html /tmp/vX.Y.Z.microbetrace
//   gzip -9 -n -c /tmp/vX.Y.Z.microbetrace > test/e2e/fixtures/sessions/vX.Y.Z.microbetrace.gz
//
// It prints the statistics the release showed, for old-sessions.spec.js.
const path = require('path');
const { chromium } = require('@playwright/test');
const { untilStill } = require('../../helpers');

const [url, out] = process.argv.slice(2);
if (!url || !out) {
  console.error('Usage: node save-session.js URL OUTPUT');
  process.exit(1);
}
const input = ['seqs.fasta', 'links.csv', 'nodes.csv'].map(f => path.join(__dirname, 'input', f));

(async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block', viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', e => console.error('Page error:', e.message));
  // Saves download, rather than wait on a file picker
  await page.addInitScript(() => { delete self.showSaveFilePicker; delete self.showOpenFilePicker; });
  await page.goto(url);
  await page.waitForSelector('#data-files', { state: 'attached' });
  const accept = page.locator('#accept-agreement');
  await accept.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await accept.isVisible()) await accept.click();
  await page.setInputFiles('#data-files', input);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 3);
  await page.click('#launch');
  await page.waitForFunction(() => self.session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  // The statistics are read once they stop changing as the layout settles
  const stats = await untilStill(page, () => page.evaluate(() => ['number-of-nodes', 'number-of-visible-links', 'number-of-singleton-nodes', 'number-of-disjoint-components'].map(id => document.getElementById(id).textContent)));
  console.log('Nodes, visible links, singletons, components:', JSON.stringify(stats));
  await page.keyboard.press('Control+s');
  await page.waitForSelector('#session-save-modal.show');
  await page.fill('#save-file-name', 'session');
  const compress = page.locator('#save-file-compress');
  if (await compress.count()) await compress.uncheck();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-data')]);
  await download.saveAs(out);
  console.log('Saved', out);
  await browser.close();
})();

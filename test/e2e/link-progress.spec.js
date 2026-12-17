// A link run reports its progress as its workers go, rather than when each finishes, and Cancel
// stops it: no links are added, the settings are as they were, and no worker is left running (#621).
const { test, expect } = require('@playwright/test');
const { watchErrors, open } = require('./helpers');

// Related sequences (a base with a tenth of its sites changed), seeded so every run is the same.
// 8,000 sequences make 32 million pairs, which the links keep sparse (link-storage 'threshold',
// set in each test) so the run takes a couple of seconds: each worker reports once per two million
// pairs, so the bar moves between its start and its end (#621).
const COUNT = 8000, LENGTH = 200;
const fasta = (() => {
  let s = 12345;
  const rand = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const base = Array.from({ length: LENGTH }, () => 'ACGT'[Math.floor(rand() * 4)]);
  return Array.from({ length: COUNT }, (_, i) =>
    `>s${i}\n` + base.map(c => rand() < 0.1 ? 'ACGT'[Math.floor(rand() * 4)] : c).join('')).join('\n') + '\n';
})();
const upload = { name: 'related.fasta', mimeType: 'text/plain', buffer: Buffer.from(fasta) };

// Counts the workers that are running (MT.runWorker terminates each one when it settles) and the
// progress reports they send, from before the page loads
async function countWorkers(page) {
  await page.addInitScript(() => {
    const RealWorker = window.Worker;
    window.liveWorkers = 0;
    window.progressReports = 0;
    window.Worker = class extends RealWorker {
      constructor(...args) {
        super(...args);
        window.liveWorkers++;
        this.gone = false;
        // A progress report is a reply with only `progress` in it (MT.runWorker, workers/AGENTS.md)
        this.addEventListener('message', event => {
          const data = event.data;
          if (data && typeof data === 'object' && Object.keys(data).length === 1 && 'progress' in data) window.progressReports++;
        });
      }
      terminate() { if (!this.gone) { this.gone = true; window.liveWorkers--; } super.terminate(); }
    };
  });
}

let page, errors;
test.beforeEach(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
});
test.afterEach(() => page.close());

test('a link run shows its progress moving before it finishes', async () => {
  await countWorkers(page);
  await open(page);
  await page.setInputFiles('#data-files', [upload]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.evaluate(() => {
    window.seen = [];
    new MutationObserver(() => seen.push(document.getElementById('loading-progress-text').textContent))
      .observe(document.getElementById('loading-progress-text'), { childList: true, characterData: true, subtree: true });
  });
  await page.evaluate(() => MT.settings.set('link-storage', 'threshold'));
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0, null, { timeout: 180000 });
  const seen = await page.evaluate(() => seen);
  // The workers sent progress before they finished: not only the one reply each, at the end
  expect(await page.evaluate(() => window.progressReports)).toBeGreaterThan(0);
  const percents = seen.map(t => /^Computing distances \((\d+)%\)/.exec(t)).filter(Boolean).map(m => +m[1]);
  // Between the start and the end, the bar was somewhere in the middle, not only at 0% and 100%
  expect(percents.some(p => p > 0 && p < 100)).toBe(true);
  expect(errors).toEqual([]);
});

test('Cancel in the middle of a link run adds no links, leaves the settings and no worker running', async () => {
  await countWorkers(page);
  await open(page);
  await page.setInputFiles('#data-files', [upload]);
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  await page.evaluate(() => MT.settings.set('link-storage', 'threshold'));
  const before = await page.evaluate(() => JSON.stringify(MT.settings.get('link-stored-thresholds')));
  await page.click('#launch');
  // Cancel once the bar is partway, which is only possible if it moved before the run finished
  await page.waitForFunction(() => {
    const m = /^Computing distances \((\d+)%\)/.exec(document.getElementById('loading-progress-text').textContent);
    return m && +m[1] > 0 && +m[1] < 100;
  }, null, { timeout: 180000 });
  await page.click('#loading-cancel');
  await expect(page.locator('#loading-information-modal')).not.toHaveClass(/show/);
  await expect(page.locator('.toast', { hasText: 'cancelled' }).first()).toBeVisible();
  // Nothing was added: the load's data is dropped, and no link came from the run
  expect(await page.evaluate(() => session.data.graph.edgeCount)).toBe(0);
  expect(await page.evaluate(() => session.data.nodes.length)).toBe(0);
  expect(await page.evaluate(() => JSON.stringify(MT.settings.get('link-stored-thresholds')))).toBe(before);
  // The workers are all terminated, and the files are still listed
  await page.waitForFunction(() => window.liveWorkers === 0, null, { timeout: 10000 });
  await expect(page.locator('#file-table .file-table-row')).toHaveCount(1);
  expect(errors).toEqual([]);
});

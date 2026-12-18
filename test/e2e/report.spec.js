// The analysis report (#453): File > Save as "Analysis report" downloads one self-contained
// page with the data files and their SHA-256 hashes, the parameters, the versions, the counts,
// figures of the views on screen and the analysis log, with every loaded value escaped and no
// script. The log is saved with the session and comes back when it is opened.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, fixtures, waitForModal, confirmReplace, loadNetwork, webmcp } = require('./helpers');

// A file whose name is markup, as a hostile file could be called
const HOSTILE = '<img src=x onerror=alert(1)>.csv';
const HOSTILE_CONTENTS = 'id,note\nS0,"<script>alert(2)</script>"\n';

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  errors = watchErrors(page);
  await open(page);
  await page.setInputFiles('#data-files', fixtures);
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 3);
  await page.setInputFiles('#data-files', { name: HOSTILE, mimeType: 'text/csv', buffer: Buffer.from(HOSTILE_CONTENTS) });
  await page.waitForFunction(() => document.querySelectorAll('#file-table .file-table-row').length >= 4);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.clusters.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 120000 });
  await page.waitForFunction(() => !layout.contentItems.some(i => i.componentType === 'files'));
});
test.afterAll(() => page.close());

async function saveAs(format, name) {
  await page.keyboard.press('Control+s');
  await waitForModal(page, '#session-save-modal');
  const modal = page.locator('#session-save-modal');
  await modal.locator('#save-file-format').selectOption(format);
  await modal.locator('#save-file-name').fill(name);
  if (format === 'microbetrace') await modal.locator('#save-file-compress').uncheck();
  const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('#save-data').click()]);
  return download;
}

const changeParameters = () => page.evaluate(() => {
  MT.settings.set('link-threshold', 0.02);
  MT.settings.set('link-threshold', 0.025);
  MT.settings.set('link-prune', 'mst');
  MT.settings.set('map-field-lat', 'lat');
  MT.settings.set('map-field-lon', 'lon');
});
// The tests that read the report or the log need the changes of the first test: make them if it hasn't
async function ensureParameters() {
  if (!await page.evaluate(() => session.analysisLog.some(e => e.text === 'Link threshold set to 0.025'))) await changeParameters();
}

test('changes to the parameters are logged once there is a network', async () => {
  await changeParameters();
  const log = await page.evaluate(() => session.analysisLog.map(e => e.kind + ': ' + e.text));
  expect(log[0]).toMatch(/^load: Launched 4 files: .*seqs\.fasta \(fasta\)/);
  expect(log[0]).toContain('Distance metric: TN93');
  // (The threshold set twice in a row is one entry: where it stopped)
  expect(log.slice(1)).toEqual(['setting: Link threshold set to 0.025', 'setting: Pruning set to Minimum spanning tree']);
});

test('the Save dialog offers the report, which is never zipped', async () => {
  await page.keyboard.press('Control+s');
  await waitForModal(page, '#session-save-modal');
  await expect(page.locator('#save-format-help')).toContainText('Analysis report');
  await page.locator('#save-file-format').selectOption('report');
  await expect(page.locator('#save-compress-row')).toBeHidden();
  await page.locator('#save-file-format').selectOption('microbetrace');
  await expect(page.locator('#save-compress-row')).toBeVisible();
  await page.locator('#session-save-modal .modal-header .btn-close').click();
  await expect(page.locator('#session-save-modal')).toBeHidden();
});

test('the report lists the files with their hashes, the parameters, versions, counts, figures and log', async ({ browser }) => {
  await ensureParameters();
  const download = await saveAs('report', 'my-report.html');
  expect(download.suggestedFilename()).toBe('my-report.html');
  await expect(page.locator('body')).toContainText('Saved the report as my-report.html');
  const html = fs.readFileSync(await download.path(), 'utf8');

  for (const file of fixtures) {
    const bytes = fs.readFileSync(file);
    expect(html).toContain(path.basename(file));
    expect(html).toContain(crypto.createHash('sha256').update(bytes).digest('hex'));
    expect(html).toContain(bytes.length.toLocaleString('en-US') + ' bytes');
  }
  const bx = JSON.parse(fs.readFileSync(path.join(__dirname, '../../node_modules/bx-distance-models/package.json'), 'utf8')).version;
  expect(html).toContain('<td>' + bx + '</td>');
  const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')).version;
  expect(html).toContain('MicrobeTrace ' + app);
  for (const text of ['Distance metric', 'TN93', 'Ambiguity strategy', 'Alignment', 'Link threshold', '0.025', 'Pruning', 'Minimum cluster size', 'Timeline',
    'Minimum spanning tree', 'Visible nodes', 'Visible links', 'Clusters (2 or more nodes)', 'Singletons', 'Unplaced on the map', 'Undated', 'Link threshold set to 0.025']) {
    expect(html).toContain(text);
  }
  const counts = await page.evaluate(() => MT.networkCounts());
  expect(html).toContain('<th scope="row">Visible links</th><td>' + counts.links.toLocaleString('en-US') + '</td>');
  expect(html).toMatch(/<th scope="row">Unplaced on the map<\/th><td>\d+ nodes? of [\d,]+ visible nodes<\/td>/);
  // The network on screen is a figure, an SVG as a data: image
  const figure = /<img src="data:image\/svg\+xml;base64,([^"]+)" alt="Figure 1: the Network view">/.exec(html);
  expect(figure).not.toBeNull();
  expect(Buffer.from(figure[1], 'base64').toString('utf8')).toMatch(/^<svg[\s\S]*<\/svg>$/);

  // Safe: no script, the hostile name and value are text, and nothing is fetched
  expect(html).not.toMatch(/<script/i);
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;.csv');
  expect(html).toContain('Content-Security-Policy');
  expect(Array.from(html.matchAll(/\s(?:src|href)="([^"]*)"/g), m => m[1]).every(url => url.startsWith('data:'))).toBe(true);

  // Opened in a browser, it draws its figure and runs nothing
  const reader = await browser.newPage();
  const dialogs = [];
  reader.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); });
  await reader.setContent(html);
  await expect(reader.locator('h1')).toHaveText('MicrobeTrace analysis report');
  await expect.poll(() => reader.locator('figure img').first().evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  // (In the files' table, as its text)
  await expect(reader.locator('td', { hasText: HOSTILE }).first()).toHaveText(HOSTILE);
  await expect(reader.locator('img')).toHaveCount(await reader.locator('figure img').count());
  expect(dialogs).toEqual([]);
  await reader.close();
});

test('the log is saved with the session and comes back when it is opened', async () => {
  await ensureParameters();
  const download = await saveAs('microbetrace', 'logged');
  const saved = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  expect(saved.analysisLog.map(e => e.text)).toContain('Link threshold set to 0.025');
  const copy = path.join(os.tmpdir(), 'logged-' + Date.now() + '.microbetrace');
  // A hostile entry in a saved log stays text
  saved.analysisLog.push({ at: new Date().toISOString(), kind: '<b>', text: '<script>alert(3)</script>' }, 'not an entry');
  fs.writeFileSync(copy, JSON.stringify(saved));
  await page.setInputFiles('#open-tab', copy);
  await confirmReplace(page);
  await page.waitForFunction(() => session.analysisLog.some(e => e.kind === 'open'), null, { timeout: 60000 });
  const log = await page.evaluate(() => session.analysisLog);
  expect(log.map(e => e.text)).toContain('Link threshold set to 0.025');
  expect(log.find(e => e.text === '<script>alert(3)</script>').kind).toBe('note');
  expect(log.some(e => typeof e !== 'object')).toBe(false);
  expect(log[log.length - 1].text).toMatch(/^Opened a saved session/);
  expect(errors).toEqual([]);
});

test('get_analysis_report gives the same facts to an agent', async ({ browser }) => {
  const agentPage = await browser.newPage();
  await loadNetwork(agentPage, { webmcp: true });
  const result = await webmcp(agentPage).call('get_analysis_report', {});
  // (In the order the files were read in)
  expect(result.files.map(f => f.name).sort()).toEqual(fixtures.map(f => path.basename(f)).sort());
  for (const file of fixtures) {
    expect(result.files.find(f => f.name === path.basename(file)).sha256).toBe(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
  }
  expect(result.log[0].kind).toBe('load');
  expect(result.parameters.map(p => p[0])).toContain('Link threshold');
  expect(result.html).toBeUndefined();
  await agentPage.close();
});

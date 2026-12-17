// Large files added in the Files view (#482): the page reads their text a slice at a time,
// tells what they are in a worker, and sends the parse workers the File itself, so adding one
// leaves the page responsive; what is kept and saved with the session is still the whole text.
const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { watchErrors, open } = require('./helpers');
const { frames } = require('./helpers');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-large-files-'));
let seed = 7;
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const bases = 'ACGT';

// 600,000 links among 5,000 nodes, about 14 MB, with a non-ASCII ID at the end so that the
// text is checked to be decoded whole
const LINKS = 600000;
const linkText = 'source,target,distance\n' +
  Array.from({ length: LINKS - 1 }, () => `n${Math.floor(random() * 5000)},n${Math.floor(random() * 5000)},${(random() * 0.05).toFixed(4)}`).join('\n') +
  '\nnœud-é,n1,0.01\n';
const linkFile = path.join(dir, 'big-links.csv');
fs.writeFileSync(linkFile, linkText);

// 200 sequences of 25,000 bases, about 5 MB: more than is detected on the page
const SEQS = 200;
const baseSeq = Array.from({ length: 25000 }, () => bases[Math.floor(random() * 4)]);
const fastaFile = path.join(dir, 'big.txt'); // (its name says nothing: its contents decide)
fs.writeFileSync(fastaFile, Array.from({ length: SEQS }, (_, i) => {
  const s = baseSeq.slice();
  for (let k = 0; k < 40; k++) s[Math.floor(random() * s.length)] = bases[Math.floor(random() * 4)];
  return `>s${i}\n${s.join('')}\n`;
}).join(''));

const sha = text => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

let page, errors;
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  // Which workers are started, and whether each was sent a File (or a Blob) or text
  await page.addInitScript(() => {
    self.workerMessages = [];
    const Base = self.Worker;
    self.Worker = class extends Base {
      constructor(url, options) { super(url, options); this.scriptName = String(url).split('/').pop(); }
      postMessage(message, transfer) {
        const sent = message instanceof Blob ? message : message && (message.text instanceof Blob ? message.text : message.file instanceof Blob ? message.file : null);
        self.workerMessages.push({ worker: this.scriptName, file: !!sent });
        return super.postMessage(message, transfer);
      }
    };
  });
  errors = watchErrors(page);
  await open(page);
});
test.afterAll(() => page.close());

const watchLongTasks = () => page.evaluate(() => {
  self.longTasks = [];
  self.workerMessages = [];
  new PerformanceObserver(list => list.getEntries().forEach(e => self.longTasks.push(Math.round(e.duration)))).observe({ type: 'longtask' });
});
const longest = async () => {
  // (a task still running is reported once it ends: two frames let the observer's entries arrive)
  await frames(page, 2);
  const tasks = await page.evaluate(() => self.longTasks);
  return { most: Math.max(0, ...tasks), tasks };
};
const pageSha = () => page.evaluate(async () => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(session.files[0].contents));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
});

test('a 14 MB link list is added without holding the page, and parsed from its File', async () => {
  test.setTimeout(120000);
  await watchLongTasks();
  await page.setInputFiles('#data-files', linkFile);
  const row = page.locator('#file-table .file-table-row');
  await expect(row).toHaveCount(1);
  // Its header was read for the columns, and its kind found in a worker from the File
  await expect(row.locator('label:has(> input:checked)')).toHaveText('Link');
  await expect(row.locator('select').first()).toHaveValue('source');
  // Read on the page, and split whole by Papa Parse to read its first rows, it held the page
  // for some 390 ms at once on a laptop (about 1.1 s on a CI runner, 2.8 times slower); now
  // no task of the add takes 50 ms on a laptop. 250 ms leaves CI room and fails the old way.
  const { most, tasks } = await longest();
  expect(most, 'the longest main-thread task, ms: ' + tasks.join(', ')).toBeLessThan(250);
  expect(await page.evaluate(() => self.workerMessages)).toEqual([{ worker: 'detect-format.js', file: true }]);
  // The text is kept whole, as read (and saved with the session)
  expect(await pageSha()).toBe(sha(linkText));
  expect(await page.evaluate(async () => JSON.parse(await MT.sessionJSON()).files[0].contents.length)).toBe(linkText.length);
  // Its preview shows its first rows
  await row.locator('.file-preview summary').click();
  await expect(row.locator('.file-preview th')).toHaveText(['source', 'target', 'distance']);

  await page.evaluate(() => { self.workerMessages = []; });
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('numberOfNodes').textContent !== '', null, { timeout: 90000 });
  expect(await page.evaluate(() => self.workerMessages.filter(m => m.worker === 'parse-links.js'))).toEqual([{ worker: 'parse-links.js', file: true }]);
  expect(await page.evaluate(() => session.data.nodes.some(d => d._id === 'nœud-é'))).toBe(true);
  expect(errors).toEqual([]);
});

test('a 5 MB FASTA file is found to be one in a worker and its sequences parsed from its File', async () => {
  test.setTimeout(120000);
  await page.goto('/index.html');
  await page.waitForFunction(() => self.MT && document.querySelector('#file-table'));
  await watchLongTasks();
  await page.setInputFiles('#data-files', fastaFile);
  const row = page.locator('#file-table .file-table-row');
  await expect(row).toHaveCount(1);
  await expect(row.locator('label:has(> input:checked)')).toHaveText('FASTA');
  const { most, tasks } = await longest();
  expect(most, 'the longest main-thread task, ms: ' + tasks.join(', ')).toBeLessThan(250);
  expect(await page.evaluate(() => self.workerMessages)).toEqual([{ worker: 'detect-format.js', file: true }]);
  await page.evaluate(() => { self.workerMessages = []; });
  await page.click('#launch');
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('numberOfNodes').textContent !== '', SEQS, { timeout: 90000 });
  expect(await page.evaluate(() => self.workerMessages.filter(m => m.worker === 'parse-fasta.js'))).toEqual([{ worker: 'parse-fasta.js', file: true }]);
  expect(await page.evaluate(() => session.data.nodes[0].seq.length)).toBe(25000);
  expect(errors).toEqual([]);
});

test('a small file is told apart on the page, and its parser still gets the File', async () => {
  await page.goto('/index.html');
  await page.waitForFunction(() => self.MT && document.querySelector('#file-table'));
  await watchLongTasks();
  await page.setInputFiles('#data-files', path.join(__dirname, 'fixtures', 'seqs.fasta'));
  await expect(page.locator('#file-table .file-table-row label:has(> input:checked)')).toHaveText('FASTA');
  expect(await page.evaluate(() => self.workerMessages)).toEqual([]);
  await page.click('#launch');
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('numberOfNodes').textContent !== '', null, { timeout: 60000 });
  expect(await page.evaluate(() => self.workerMessages.filter(m => m.worker === 'parse-fasta.js'))).toEqual([{ worker: 'parse-fasta.js', file: true }]);
  expect(errors).toEqual([]);
});

// Once launched, a large file's text is let go: the page keeps its File, and a save reads the
// text back from it, so the saved session holds the file whole as before (#502)
test('a large file\'s text is let go after a launch, and read from its File to save and relaunch', async () => {
  test.setTimeout(180000);
  await page.goto('/index.html');
  await page.waitForFunction(() => self.MT && document.querySelector('#file-table'));
  await page.setInputFiles('#data-files', fastaFile);
  await expect(page.locator('#file-table .file-table-row label:has(> input:checked)')).toHaveText('FASTA');
  await page.click('#launch');
  await page.waitForFunction(n => session.data.nodes.length === n && document.getElementById('numberOfNodes').textContent !== '', SEQS, { timeout: 90000 });
  await page.waitForFunction(() => session.files[0].contents === undefined);
  const text = fs.readFileSync(fastaFile, 'utf8');

  // Saved with the Save dialog: the text is there, and the page still does not keep it
  await page.keyboard.press('Control+s');
  await expect(page.locator('#session-save-modal')).toBeVisible();
  await page.locator('#save-file-name').fill('lazy');
  await page.locator('#save-file-compress').uncheck();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-data').click()]);
  const savedPath = path.join(dir, 'lazy.microbetrace');
  fs.copyFileSync(await download.path(), savedPath);
  const saved = JSON.parse(fs.readFileSync(savedPath, 'utf8'));
  expect(sha(saved.files[0].contents)).toBe(sha(text));
  expect(await page.evaluate(() => session.files[0].contents)).toBeUndefined();

  // The Files view again: its row is drawn from the start kept, and launching reads the text back
  await page.evaluate(() => MT.launchView('files'));
  const row = page.locator('#file-table .file-table-row');
  await expect(row.locator('label:has(> input:checked)')).toHaveText('FASTA');
  await page.evaluate(() => { self.workerMessages = []; });
  await page.click('#launch');
  await page.waitForFunction(() => self.workerMessages.some(m => m.worker === 'parse-fasta.js'), null, { timeout: 90000 });
  await page.waitForFunction(n => session.data.nodes.length === n && session.files[0].contents === undefined, SEQS, { timeout: 90000 });
  expect(await page.evaluate(() => self.workerMessages.filter(m => m.worker === 'parse-fasta.js'))).toEqual([{ worker: 'parse-fasta.js', file: true }]);

  // The saved file opens as any session does, with its text inline
  await page.goto('/index.html');
  await page.waitForFunction(() => self.MT && document.querySelector('#file-table'));
  await page.setInputFiles('#OpenTab', savedPath);
  await page.waitForFunction(n => session.data.nodes.length === n, SEQS, { timeout: 90000 });
  expect(await pageSha()).toBe(sha(text));
  expect(errors).toEqual([]);
});

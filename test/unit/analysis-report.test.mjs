// The analysis report and its log (#453): the page escapes every loaded value and holds no
// script, the log keeps only well-formed entries, and files are hashed as sha256sum would.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport, escapeHTML, fileFacts, sha256, base64, REPORT_CSP } from '../../src/report.js';
import { addEntry, cleanLog, describeSetting, parameterList, MAX_ENTRIES } from '../../src/analysis-log.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const security = path.join(root, 'test/security');
// Every line of every hostile fixture, as the values a session could hold
const hostile = fs.readdirSync(security).filter(name => !/\.(md|js)$/.test(name))
  .flatMap(name => fs.readFileSync(path.join(security, name), 'utf8').split(/\r?\n/))
  .filter(line => /[<>"'&]/.test(line)).slice(0, 200);

// The tags a report may have, and no others
const ALLOWED = new Set(['html', 'head', 'meta', 'title', 'style', 'body', 'main', 'h1', 'h2', 'p', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'code', 'figure', 'img', 'figcaption', 'pre']);

const facts = values => ({
  createdAt: '2026-12-01T00:00:00.000Z',
  app: { version: values[0], commit: values[1] },
  engine: { name: 'bx-distance-models', version: values[2] },
  files: values.map((v, i) => ({ name: v, kind: v, size: i, sha256: v, modified: v })),
  parameters: values.map(v => [v, v]),
  counts: values.map(v => [v, v]),
  figures: values.slice(0, 5).map(v => ({ title: v, svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><text>' + v + '</text></svg>' })),
  skippedViews: values.slice(0, 5),
  log: values.map(v => ({ at: '2026-12-01T00:00:00.000Z', kind: 'note', text: v })),
  loadingLog: values
});

test('the hostile fixtures give the test something to escape', () => {
  assert.ok(hostile.some(line => line.includes('<script')), 'a fixture line holds a script tag');
});

test('the report escapes every loaded value and has no script (#453)', () => {
  const html = buildReport(facts(hostile));
  assert.ok(!/<script/i.test(html), 'no script tag');
  // (In tags: the text " onload=" in an escaped value is only text)
  const openTags = html.match(/<[a-zA-Z][^>]*>/g);
  assert.ok(openTags.every(tag => !/\son\w+\s*=/i.test(tag)), 'no event handler attribute');
  const tags = new Set(Array.from(html.matchAll(/<([a-zA-Z][\w-]*)/g), m => m[1].toLowerCase()));
  for (const tag of tags) assert.ok(ALLOWED.has(tag), 'unexpected tag <' + tag + '>');
  // Every hostile value is shown as its text
  for (const line of hostile.slice(0, 20)) assert.ok(html.includes(escapeHTML(line)), 'shows ' + line);
  // The only URLs the page loads are its data: images
  const srcs = Array.from(html.matchAll(/\s(?:src|href)="([^"]*)"/g), m => m[1]);
  assert.ok(srcs.length > 0 && srcs.every(src => src.startsWith('data:image/svg+xml;base64,')), 'only data: images');
});

test('the report has a policy that refuses scripts and fetches', () => {
  const html = buildReport({});
  assert.ok(html.includes('http-equiv="Content-Security-Policy" content="' + escapeHTML(REPORT_CSP) + '"'));
  assert.match(REPORT_CSP, /default-src 'none'/);
  assert.doesNotMatch(REPORT_CSP, /script-src/);
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /The log is empty/);
  assert.match(html, /No data files/);
});

test('a figure is its SVG as a base64 data: image, which decodes to the SVG', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>café ≤ 0.015</text></svg>';
  const html = buildReport({ figures: [{ title: 'Network', svg }] });
  const src = /<img src="data:image\/svg\+xml;base64,([^"]+)"/.exec(html)[1];
  assert.equal(Buffer.from(src, 'base64').toString('utf8'), svg);
  assert.equal(base64(svg), Buffer.from(svg, 'utf8').toString('base64'));
  assert.match(html, /alt="Figure 1: the Network view"/);
});

test('files are measured and hashed as their bytes', async () => {
  assert.equal(await sha256(new TextEncoder().encode('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const text = await fileFacts({ name: 'a&amp;b.csv', rawName: 'a&b.csv', format: 'node', contents: 'id\n1\n', lastModified: 0 });
  assert.deepEqual(text, { name: 'a&b.csv', kind: 'node', size: 5, sha256: await sha256(new TextEncoder().encode('id\n1\n')), modified: '' });
  const bytes = await fileFacts({ name: 'b.xlsx', contents: new Uint8Array([1, 2, 3]).buffer, lastModified: 1e12 });
  assert.equal(bytes.size, 3);
  assert.equal(bytes.modified, new Date(1e12).toISOString());
  // A spreadsheet from a saved session has lost its bytes
  const lost = await fileFacts({ name: 'c.xlsx', contents: {} });
  assert.equal(lost.size, null);
  assert.equal(lost.sha256, null);
});

test('a setting changed again soon is one entry; others are new ones', () => {
  const log = [];
  const t = Date.parse('2026-12-01T00:00:00Z');
  addEntry(log, { kind: 'setting', text: describeSetting('link-threshold', 0.01), key: 'link-threshold' }, new Date(t));
  addEntry(log, { kind: 'setting', text: describeSetting('link-threshold', 0.02), key: 'link-threshold' }, new Date(t + 1000));
  assert.equal(log.length, 1);
  assert.equal(log[0].text, 'Link threshold set to 0.02');
  addEntry(log, { kind: 'setting', text: describeSetting('link-prune', 'mst'), key: 'link-prune' }, new Date(t + 2000));
  addEntry(log, { kind: 'setting', text: describeSetting('link-threshold', 0.03), key: 'link-threshold' }, new Date(t + 3000));
  assert.deepEqual(log.map(e => e.text), ['Link threshold set to 0.02', 'Pruning set to Minimum spanning tree', 'Link threshold set to 0.03']);
  addEntry(log, { kind: 'setting', text: 'x', key: 'link-threshold' }, new Date(t + 60000));
  assert.equal(log.length, 4, 'a minute later is a new entry');
  assert.equal(addEntry(log, { kind: 'bogus', text: 'y' }).kind, 'note');
});

test('a saved log is cleaned: malformed entries go, text is text, and it is capped', () => {
  assert.deepEqual(cleanLog(undefined), []);
  assert.deepEqual(cleanLog({ 0: 'x' }), []);
  const cleaned = cleanLog([
    null, 'text', [1], { at: 'not a date', text: 'x' }, { at: '2026-01-01', text: null },
    { at: '2026-01-01T00:00:00Z', kind: '<b>', text: '<script>alert(1)</script>', key: 7, extra: { a: 1 } },
    { at: '2026-01-02T00:00:00Z', kind: 'load', text: 42, key: 'k' },
    { at: '2026-01-03T00:00:00Z', text: 'x'.repeat(5000) }
  ]);
  assert.equal(cleaned.length, 3);
  assert.deepEqual(cleaned[0], { at: '2026-01-01T00:00:00.000Z', kind: 'note', text: '<script>alert(1)</script>' });
  assert.deepEqual(cleaned[1], { at: '2026-01-02T00:00:00.000Z', kind: 'load', text: '42', key: 'k' });
  assert.ok(cleaned[2].text.length <= 1000);
  const many = Array.from({ length: MAX_ENTRIES + 10 }, (_, i) => ({ at: new Date(i * 1000).toISOString(), text: String(i) }));
  const capped = cleanLog(many);
  assert.equal(capped.length, MAX_ENTRIES);
  assert.equal(capped[capped.length - 1].text, String(MAX_ENTRIES + 9), 'the latest are kept');
});

test('the parameters are listed in words', () => {
  const list = Object.fromEntries(parameterList({
    'default-distance-metric': 'tn93', 'distance-metrics-also': ['snps'], 'ambiguity-resolution-strategy': 'HIVTRACE-G',
    'ambiguity-threshold': 0.015, 'align-sw': 'true', 'reference-source-consensus': true, 'link-sort-variable': 'tn93',
    'link-threshold': 0.015, 'link-prune': 'nn', 'filtering-epsilon': -8, 'cluster-minimum-size': 2
  }, { nodeExclusions: ['a', 'b'] }, m => m.toUpperCase()));
  assert.equal(list['Distance metric'], 'TN93');
  assert.equal(list['Other metrics computed'], 'SNPS');
  assert.equal(list['Ambiguity strategy'], 'HIV-TRACE -g (threshold 0.015)');
  assert.equal(list.Alignment, 'Smith-Waterman; reference: Consensus of the sequences');
  assert.equal(list.Pruning, 'Nearest neighbor (tie tolerance 10^-8)');
  assert.equal(list['Minimum cluster size'], '2');
  assert.equal(list['Excluded sequences'], '2 sequences');
  assert.equal(Object.fromEntries(parameterList({ 'align-sw': false }, {}))['Alignment'], 'None');
});

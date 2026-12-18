// Sessions saved by earlier releases still open (#180). Each file in fixtures/sessions was saved
// by the release it is named for, not built by a test, so it holds whatever that release wrote:
// a session format 0 from the 2019 app, format 1 from v0.8.0 and format 2 from after #414. Each
// must open without errors with every node and value it holds, show the network it showed then,
// open every view, and save and open again in today's format. See fixtures/sessions/README.md
// for how to add the session of a new release.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { test, expect } = require('@playwright/test');
const { watchErrors, open, launchView, closeView, viewsReady, waitForModal, confirmReplace } = require('./helpers');

const dir = path.join(__dirname, 'fixtures', 'sessions');
// The statistics each shows: nodes, visible links, singletons and components. The two saved from
// fixtures/sessions/input showed these when they were saved, in v0.8.0 and after; the 2019 one
// holds 5 clusters of its 86 nodes
const SESSIONS = {
  '2019-06-demo-outbreak.microbetrace.gz': { format: 0, stats: ['86', '313', '10', '5'] },
  'v0.8.0.microbetrace.gz': { format: 1, stats: ['50', '19', '21', '13'] },
  'format-2.microbetrace.gz': { format: 2, stats: ['50', '19', '21', '13'] }
};
const VIEWS = ['table', 'heatmap', 'graph', 'sankey_diagram', 'aggregation', 'phylogenetic_tree', 'geo_map', 'bubbles', 'gantt', 'waterfall', 'cluster_growth', 'sequences', 'conflicts'];

const stats = page => page.evaluate(() => ['number-of-nodes', 'number-of-visible-links', 'number-of-singleton-nodes', 'number-of-disjoint-components'].map(id => document.getElementById(id).textContent));
// A node's values as text, so that a date read back as a Date compares with the text it was saved as.
// IDs are read trimmed today, and the 2019 session has one with a space after it
const valuesOf = (nodes, fields) => Object.fromEntries(nodes.map(d => [String(d._id ?? d.id).trim(), fields.map(f => {
  const v = d[f];
  return v === undefined || v === null || v === '' ? '' : String(v instanceof Date ? v.toISOString() : v);
})]));

// (Over a session already open, it asks first)
async function openSession(page, file, replacing) {
  await page.setInputFiles('#open-tab', file);
  if (replacing) await confirmReplace(page);
  await page.waitForFunction(() => session.data.nodes.length > 0 && document.getElementById('number-of-nodes').textContent !== '', null, { timeout: 60000 });
}

for (const [name, { format, stats: shown }] of Object.entries(SESSIONS)) {
  test(`${name} (format ${format}) opens with all it holds, and saves again`, async ({ page }) => {
    test.setTimeout(180000);
    const saved = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, name))).toString('utf8'));
    expect(saved.formatVersion ?? 0).toBe(format);
    // The 2019 app keyed nodes by id, today's by _id
    const fields = saved.data.nodeFields.filter(f => !['index', '_id', 'id', 'seq', 'sequence', 'origin', 'selected', 'visible', 'cluster', 'degree', '_diff', '_ambiguity'].includes(f));
    const want = valuesOf(saved.data.nodes, fields);

    const errors = watchErrors(page);
    await open(page);
    await openSession(page, path.join(dir, name));
    expect(await stats(page)).toEqual(shown);
    const got = await page.evaluate(fields => session.data.nodes.map(d => Object.fromEntries([['_id', d._id], ...fields.map(f => [f, d[f] instanceof Date ? d[f].toISOString() : d[f]])])), fields);
    const have = valuesOf(got, fields);
    expect(Object.keys(have).sort()).toEqual(Object.keys(want).sort());
    for (const [id, values] of Object.entries(want)) {
      // (A date saved as text may come back as a Date: compare the day it names)
      values.forEach((value, i) => {
        const back = have[id][i];
        if (back !== value && /^\d{4}-\d\d-\d\dT/.test(back)) expect(back.slice(0, 10), `${id} ${fields[i]}`).toBe(new Date(value).toISOString().slice(0, 10));
        else expect(back, `${id} ${fields[i]}`).toBe(value);
      });
    }
    expect(errors).toEqual([]);

    for (const view of VIEWS) {
      await launchView(page, view);
      await viewsReady(page);
      await closeView(page, view);
      expect(errors, view).toEqual([]);
    }

    // Saved today, it is today's format, and opens to the same network
    await page.keyboard.press('Control+s');
    await waitForModal(page, '#session-save-modal');
    const modal = page.locator('#session-save-modal');
    await modal.locator('#save-file-name').fill('again');
    await modal.locator('#save-file-compress').uncheck();
    const [download] = await Promise.all([page.waitForEvent('download'), modal.locator('#save-data').click()]);
    const again = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mt-old-session-')), 'again.microbetrace');
    await download.saveAs(again);
    expect(JSON.parse(fs.readFileSync(again, 'utf8')).formatVersion).toBe(2);
    await openSession(page, again, true);
    expect(await stats(page)).toEqual(shown);
    expect(errors).toEqual([]);
  });
}

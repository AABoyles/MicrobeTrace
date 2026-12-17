// @ts-check
// The value handling of the threshold sweep panel, with no page (#616): the nearest swept row to a
// click, the chart's accessible name, and the notes under the table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearestRow, chartLabel, sweepNotes } from '../../src/threshold-sweep-panel.js';

const rows = [0, 0.5, 1, 1.5].map(threshold => ({ threshold, links: 0, clusters: 1, largest_cluster: 2, singletons: 3 }));
const fmt = v => String(v);

test('nearestRow: the nearest threshold, the earlier one at a tie, the ends beyond the range', () => {
  assert.equal(nearestRow(rows, 0.6).threshold, 0.5);
  assert.equal(nearestRow(rows, 0.75).threshold, 0.5, 'a tie goes to the first');
  assert.equal(nearestRow(rows, -9).threshold, 0);
  assert.equal(nearestRow(rows, 9).threshold, 1.5);
  assert.equal(nearestRow(rows, Infinity).threshold, 0, 'Infinity is no nearer to any: the first');
  assert.equal(nearestRow(rows, NaN).threshold, 0);
  assert.equal(nearestRow([{ threshold: 4 }], 100).threshold, 4);
  assert.equal(nearestRow([], 1), undefined);
});

test('chartLabel names where the curves start and end', () => {
  const end = { threshold: 2, links: 9, clusters: 4, largest_cluster: 30, singletons: 0 };
  assert.equal(chartLabel([rows[0], end], fmt),
    'Threshold sweep chart: from 0 to 2, clusters go from 1 to 4, the largest cluster from 2 to 30 nodes, and singletons from 3 to 0.');
  assert.match(chartLabel([rows[0]], fmt), /from 0 to 0,/, 'one row starts and ends at itself');
});

test('sweepNotes: nodes and field, pruning, unmeasured links and a stored limit', () => {
  const base = { nodes: 5, field: 'tn93' };
  assert.equal(sweepNotes(base, fmt), '5 nodes, filtered on tn93.');
  assert.equal(sweepNotes({ ...base, pruned: 'mst' }, fmt), '5 nodes, filtered on tn93, pruned (MST).');
  assert.equal(sweepNotes({ ...base, pruned: 'nn' }, fmt), '5 nodes, filtered on tn93, pruned (nearest neighbor).');
  assert.match(sweepNotes({ ...base, unmeasured: 1 }, fmt), / 1 link has no distance/);
  assert.match(sweepNotes({ ...base, unmeasured: 2 }, fmt), / 2 links have no distance/);
  assert.doesNotMatch(sweepNotes({ ...base, unmeasured: 0 }, fmt), /distance/);
  assert.match(sweepNotes({ ...base, storedUpTo: 0 }, fmt), /links up to 0 were kept/, '0 is a limit');
  assert.doesNotMatch(sweepNotes({ ...base, storedUpTo: null }, fmt), /kept/);
  assert.equal(sweepNotes({ nodes: 1, field: '<b>x</b>' }, fmt), '1 nodes, filtered on <b>x</b>.', 'shown as text by the caller');
});

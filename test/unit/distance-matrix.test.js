// Unit tests for MT.getDM in src/links-clusters.js (#248): the flat matrix, its cache
// and its size limit. Run with: npm test
const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('../golden/harness.js');

function load(n) {
  const app = loadApp({ 'link-sort-variable': 'tn93' });
  const ids = Array.from({ length: n }, (_, i) => 'n' + i);
  app.session.data.nodes = ids.map((id, index) => ({ _id: id, index }));
  const tri = new Float32Array(n * (n - 1) / 2).fill(NaN);
  let k = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, k++) if ((i + j) % 3) tri[k] = i + j;
  app.session.data.graph.setDistances(ids, tri, 'tn93', 'Genetic Distance');
  return app;
}

test('getDM is a flat, symmetric Float64Array with NaN for missing pairs', async () => {
  const { MT } = load(6);
  const dm = await MT.getDM();
  assert.strictEqual(Object.prototype.toString.call(dm), "[object Float64Array]");
  assert.strictEqual(dm.length, 36);
  for (let i = 0; i < 6; i++) {
    assert.strictEqual(dm[i * 6 + i], 0);
    for (let j = 0; j < 6; j++) {
      assert.ok(Object.is(dm[i * 6 + j], dm[j * 6 + i]));
      if (i !== j) assert.ok((i + j) % 3 ? dm[i * 6 + j] === i + j : isNaN(dm[i * 6 + j]));
    }
  }
});

test('getDM is not computed again until the graph, metric or nodes change', async () => {
  const { MT, session } = load(5);
  const a = await MT.getDM();
  assert.strictEqual(await MT.getDM(), a);
  session.data.graph.version++;
  const b = await MT.getDM();
  assert.notStrictEqual(b, a);
  assert.strictEqual(await MT.getDM(), b);
  session.style.widgets['link-sort-variable'] = 'snps';
  assert.notStrictEqual(await MT.getDM(), b);
});

test('getDM refuses more nodes than its limit, saying so', async () => {
  const { MT } = load(5);
  await assert.rejects(MT.getDM(4), /too large.*limit is 4 nodes/);
  assert.ok(await MT.getDM(5));
});

// Counts the distance matrices computed (each is a run of workers/expand-dm.js), by
// wrapping MT.runWorker, which MT.getDM calls at run time
function countDMRuns(MT) {
  const runWorker = MT.runWorker;
  const counter = { runs: 0 };
  MT.runWorker = (script, ...rest) => {
    if (script === 'workers/expand-dm.js') counter.runs++;
    return runWorker(script, ...rest);
  };
  return counter;
}

test('a matrix held by a view is kept until the view releases it (#619)', async () => {
  const { MT } = load(5);
  const counter = countDMRuns(MT);
  const view = {};
  const first = await MT.getDM(undefined, { holder: view });
  assert.strictEqual(await MT.getDM(undefined, { holder: view }), first);
  assert.strictEqual(counter.runs, 1);
  MT.releaseDM(view);
  assert.notStrictEqual(await MT.getDM(), first);
  assert.strictEqual(counter.runs, 2);
});

test('the matrix is kept while any holder is left, and let go with the last (#619)', async () => {
  const { MT } = load(5);
  const counter = countDMRuns(MT);
  const heatmap = {}, tree = {};
  await MT.getDM(undefined, { holder: heatmap });
  await MT.getDM(undefined, { holder: tree });
  MT.releaseDM(tree);
  await MT.getDM();
  assert.strictEqual(counter.runs, 1, 'the heatmap still holds it');
  MT.releaseDM(heatmap);
  await MT.getDM();
  assert.strictEqual(counter.runs, 2);
  // Releasing a view that holds nothing does not let go of the matrix
  MT.releaseDM({});
  await MT.getDM();
  assert.strictEqual(counter.runs, 2);
});

test('a matrix whose holder closed while it was computed is not kept (#619)', async () => {
  const { MT } = load(5);
  const counter = countDMRuns(MT);
  const view = {};
  const pending = MT.getDM(undefined, { holder: view });
  MT.releaseDM(view);
  await pending;
  await MT.getDM();
  assert.strictEqual(counter.runs, 2);
});

test('the data being replaced lets go of the matrix (#619)', async () => {
  const { MT } = load(5);
  const counter = countDMRuns(MT);
  await MT.getDM();
  MT.events.emit('session-data-change', ['reset']);
  await MT.getDM();
  assert.strictEqual(counter.runs, 2);
});

test('computeTree keeps no matrix of its own once the tree is built (#619)', async t => {
  const { MT, ctx } = load(4);
  // (MT.computeTree reads patristic bare, as in links-clusters.test.mjs)
  globalThis.patristic = require('../../vendor/patristic.mjs');
  t.after(() => { delete globalThis.patristic; });
  ctx.TidyTree = {};
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ tree: { js: 'bundle.tree.js', css: null } }) });
  t.after(() => { globalThis.fetch = realFetch; });
  MT.toast = { warning: () => {}, error: () => {} };
  const counter = countDMRuns(MT);
  await MT.computeTree();
  assert.strictEqual(counter.runs, 1);
  await MT.getDM();
  assert.strictEqual(counter.runs, 2, 'the matrix the tree used was let go');
});

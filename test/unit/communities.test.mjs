// @ts-check
// Communities inside clusters (#586): the Leiden method on small networks whose communities are
// known, its modularity checked by hand, its determinism, the weights from distances (NaN and
// Infinity included), the names within clusters and their stability, the worker, and the run that
// writes the node field.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  leiden, modularity, random, closenessWeight, weightScale, letters, communityLabels, weightedNetwork
} from '../../src/communities.js';
import { handle } from '../../workers/communities.js';
import { findCommunities, communityInput } from '../../src/communities-run.js';
import { communitiesSummary } from '../../src/communities-panel.js';

// Links as [source, target] pairs
const ends = pairs => [pairs.map(p => p[0]), pairs.map(p => p[1])];

// Two triangles 0-1-2 and 3-4-5 joined by the link 2-3
const bridged = [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [2, 3]];

// k cliques of size s in a ring, each joined to the next by one link
function ringOfCliques(k, s) {
  const pairs = [];
  for (let c = 0; c < k; c++) {
    for (let i = 0; i < s; i++) for (let j = i + 1; j < s; j++) pairs.push([c * s + i, c * s + j]);
    pairs.push([c * s, ((c + 1) % k) * s + 1]);
  }
  return pairs;
}

// The same community for the same nodes, whatever the numbers
const samePartition = (a, b) => {
  const ab = new Map(), ba = new Map();
  for (let i = 0; i < a.length; i++) {
    if ((ab.has(a[i]) && ab.get(a[i]) !== b[i]) || (ba.has(b[i]) && ba.get(b[i]) !== a[i])) return false;
    ab.set(a[i], b[i]);
    ba.set(b[i], a[i]);
  }
  return true;
};

test('modularity of two bridged triangles, worked by hand', () => {
  const [s, t] = ends(bridged);
  // m = 7; each triangle has 3 links inside and strength 7: 2 (3/7 - (7/14)^2) = 6/7 - 1/2
  assert.ok(Math.abs(modularity(6, s, t, null, [0, 0, 0, 1, 1, 1]) - (6 / 7 - 0.5)) < 1e-12);
  // One community: 1 - 1 = 0
  assert.ok(Math.abs(modularity(6, s, t, null, [5, 5, 5, 5, 5, 5])) < 1e-12);
  // Singletons: -(sum of (k/14)^2) = -(2*4 + 4*9... ) by strengths 2,2,3,3,2,2
  const k = [2, 2, 3, 3, 2, 2];
  assert.ok(Math.abs(modularity(6, s, t, null, [0, 1, 2, 3, 4, 5]) + k.reduce((q, x) => q + (x / 14) ** 2, 0)) < 1e-12);
  // At resolution 2 the penalty doubles
  assert.ok(Math.abs(modularity(6, s, t, null, [0, 0, 0, 1, 1, 1], 2) - (6 / 7 - 1)) < 1e-12);
  // With no links it is 0
  assert.equal(modularity(3, [], [], null, [0, 1, 2]), 0);
});

test('leiden splits two bridged triangles at the bridge', () => {
  const [s, t] = ends(bridged);
  const r = leiden(6, s, t, null);
  assert.equal(r.count, 2);
  assert.ok(samePartition(r.community, [0, 0, 0, 1, 1, 1]));
  assert.ok(Math.abs(r.modularity - (6 / 7 - 0.5)) < 1e-12);
  assert.equal(r.quality, r.modularity, 'at resolution 1 they are the same');
});

test('leiden finds each clique of a ring of cliques', () => {
  const pairs = ringOfCliques(10, 5);
  const [s, t] = ends(pairs);
  const r = leiden(50, s, t, null);
  assert.equal(r.count, 10);
  assert.ok(samePartition(r.community, Array.from({ length: 50 }, (_, i) => Math.floor(i / 5))));
  assert.ok(Math.abs(r.modularity - modularity(50, s, t, null, r.community)) < 1e-12);
});

test('leiden recovers a planted partition, at least as well as the planted one scores', () => {
  const rnd = random(7), n = 600, groups = 12, size = n / groups;
  const s = [], t = [];
  for (let i = 0; i < n; i++) {
    for (let x = 0; x < 6; x++) {
      const j = rnd() < 0.9 ? Math.floor(i / size) * size + Math.floor(rnd() * size) : Math.floor(rnd() * n);
      if (j !== i) { s.push(i); t.push(j); }
    }
  }
  const planted = Array.from({ length: n }, (_, i) => Math.floor(i / size));
  const r = leiden(n, s, t, null);
  assert.ok(r.modularity >= modularity(n, s, t, null, planted) - 1e-9);
  assert.equal(r.count, groups);
  // Each community is connected (Leiden's guarantee, and the final split's)
  const G = weightedNetwork(n, s, t, null);
  for (let c = 0; c < r.count; c++) {
    const members = [];
    for (let i = 0; i < n; i++) if (r.community[i] === c) members.push(i);
    const seen = new Set([members[0]]), stack = [members[0]];
    while (stack.length) {
      const v = /** @type {number} */ (stack.pop());
      for (let p = G.off[v]; p < G.off[v + 1]; p++) {
        const u = G.adj[p];
        if (r.community[u] === c && !seen.has(u)) { seen.add(u); stack.push(u); }
      }
    }
    assert.equal(seen.size, members.length, `community ${c} is connected`);
  }
});

test('leiden is deterministic for a seed, and a node with no links is alone', () => {
  const pairs = ringOfCliques(6, 4);
  const [s, t] = ends(pairs);
  const a = leiden(25, s, t, null, { seed: 3 }), b = leiden(25, s, t, null, { seed: 3 });
  assert.deepEqual(Array.from(a.community), Array.from(b.community));
  assert.equal(a.modularity, b.modularity);
  const alone = a.community[24];
  assert.equal(Array.from(a.community).filter(c => c === alone).length, 1);
  // No links at all: every node alone, modularity 0
  const none = leiden(3, [], [], null);
  assert.deepEqual(Array.from(none.community), [0, 1, 2]);
  assert.equal(none.modularity, 0);
});

test('the resolution sets the size: 0 joins each component, a high one splits the cliques', () => {
  const [s, t] = ends(ringOfCliques(4, 4));
  assert.equal(leiden(16, s, t, null, { resolution: 0 }).count, 1);
  assert.equal(leiden(16, s, t, null, { resolution: 1 }).count, 4);
  assert.ok(leiden(16, s, t, null, { resolution: 20 }).count > 4);
});

test('weights decide: a light bridge splits, links with no weight are left out', () => {
  // A square 0-1-2-3-0 whose sides 0-1 and 2-3 are strong
  const s = [0, 1, 2, 3], t = [1, 2, 3, 0];
  const r = leiden(4, s, t, [1, 0.05, 1, 0.05]);
  assert.ok(samePartition(r.community, [0, 0, 1, 1]));
  const flipped = leiden(4, s, t, [0.05, 1, 0.05, 1]);
  assert.ok(samePartition(flipped.community, [0, 1, 1, 0]));
  // NaN, Infinity, 0 and negative weights are no tie
  const odd = leiden(4, s, t, [NaN, Infinity, 0, -1]);
  assert.deepEqual(Array.from(odd.community), [0, 1, 2, 3]);
});

test('closenessWeight: 1 at 0, 0.5 at the threshold, NaN as the threshold, Infinity no tie', () => {
  assert.equal(closenessWeight(0, 0.015), 1);
  assert.equal(closenessWeight(0.015, 0.015), 0.5);
  assert.ok(Math.abs(closenessWeight(0.005, 0.015) - 0.75) < 1e-12);
  assert.ok(closenessWeight(0.001, 0.015) > closenessWeight(0.01, 0.015), 'closer is stronger');
  assert.equal(closenessWeight(NaN, 0.015), 0.5);
  assert.equal(closenessWeight(null, 0.015), 0.5);
  assert.equal(closenessWeight(Infinity, 0.015), 0);
  assert.equal(closenessWeight(-0.1, 0.015), 1);
  // Corrected distances can exceed 1
  assert.ok(Math.abs(closenessWeight(1.5, 0.5) - 0.25) < 1e-12);
  assert.equal(weightScale(0.015, [1, 2]), 0.015);
  assert.equal(weightScale(Infinity, [0.2, NaN, Infinity, 0.7, null]), 0.7, 'an infinite threshold: the largest finite distance');
  assert.equal(weightScale(NaN, [NaN]), 1);
});

test('letters number communities a, b, ... z, aa, ab', () => {
  assert.deepEqual([0, 1, 25, 26, 27, 51, 52, 701, 702].map(letters), ['a', 'b', 'z', 'aa', 'ab', 'az', 'ba', 'zz', 'aaa']);
});

test('communityLabels: within clusters, largest first, and kept from the last run', () => {
  // Cluster 3 has communities 7 (3 nodes) and 9 (2); cluster 5 has 4 (1); node 6 has none
  const community = [9, 7, 7, 9, 7, 4, -1];
  const cluster = [3, 3, 3, 3, 3, 5, 5];
  assert.deepEqual(communityLabels(community, cluster, null), ['3b', '3a', '3a', '3b', '3a', '5a', null]);
  // The next run numbers them differently, and the larger is now 9: the names stay with the nodes
  const before = ['3b', '3a', '3a', '3b', '3a', '5a', null];
  assert.deepEqual(communityLabels([1, 0, 0, 1, 0, 2, -1], cluster, before), before);
  assert.deepEqual(communityLabels([0, 1, 1, 0, 0, 2, -1], cluster, before), ['3b', '3a', '3a', '3b', '3b', '5a', null],
    'a node that moves takes the name of the community it joined, which most of its nodes had');
  // A new community takes the first free letter; a name from another cluster is not reused
  assert.deepEqual(communityLabels([0, 1, 1, 2, 1, 3, 3], cluster, ['3b', '3a', '3a', '3b', '3a', '5a', '3c']),
    ['3b', '3a', '3a', '3c', '3a', '5a', '5a']);
  // Old names that aren't ours (other clusters' digits, text) are ignored
  assert.deepEqual(communityLabels([0, 0], [1, 1], ['12a', 'x']), ['1a', '1a']);
});

test('the worker answers with the communities and the modularity', async () => {
  const [s, t] = ends(bridged);
  let reply;
  await handle({ n: 6, src: Int32Array.from(s), tgt: Int32Array.from(t), weight: null, resolution: 1, seed: 1 }, r => { reply = r; });
  assert.equal(reply.count, 2);
  assert.ok(reply.community instanceof Int32Array);
  assert.ok(Math.abs(reply.modularity - (6 / 7 - 0.5)) < 1e-12);
});

// A graph store as findCommunities reads it: links with tn93 distances, all visible
function fakeSession(pairs, distances, ids) {
  const g = {
    nodeCount: ids.length, index: new Map(ids.map((id, i) => [id, i])),
    visible: Uint32Array.from(pairs.keys()), visibleCount: pairs.length,
    source: e => pairs[e][0], target: e => pairs[e][1],
    forEachEdge: fn => pairs.forEach((p, e) => fn(e)),
    getValue: e => distances[e]
  };
  const nodes = ids.map(id => ({ _id: id, cluster: 0, visible: true }));
  return { data: { nodes, graph: g } };
}

function fakeMT(settings) {
  const written = {};
  return {
    written,
    settings: { get: key => settings[key] },
    runWorker: async (script, message) => {
      assert.equal(script, 'workers/communities.js');
      let reply;
      await handle(message, r => { reply = r; });
      return reply;
    },
    session: { setNodeValues: (field, _valueOf) => { written.field = field; } }
  };
}

test('findCommunities weighs links by closeness, leaves hidden nodes out and writes the field', async () => {
  // Two triangles joined by two links: by links alone that is one community at resolution 1
  // weighed close, the bridge (far) splits them
  const pairs = [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3], [2, 3], [1, 4]];
  const distances = [0, 0.001, 0.002, 0, 0.001, NaN, 0.015, Infinity];
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const session = fakeSession(pairs, distances, ids);
  session.data.nodes[6].visible = false;
  const settings = { 'link-sort-variable': 'tn93', 'link-threshold': '0.015', 'community-resolution': 1, 'community-weights': 'closeness' };
  const MT = fakeMT(settings);
  const input = communityInput(MT, session, { resolution: 1, weights: 'closeness' });
  assert.equal(input.scale, 0.015);
  const close = d => 1 / (1 + d / 0.015);
  const sorted = a => Array.from(a).sort((x, y) => x - y);
  assert.deepEqual(sorted(input.message.weight || []), sorted([1, close(0.001), close(0.002), 1, close(0.001), 0.5, 0.5, 0]),
    'NaN weighs as the threshold, Infinity 0');
  // Values are applied to the nodes through MT.session
  MT.session.setNodeValues = (field, valueOf) => { MT.written.field = field; session.data.nodes.forEach(d => { d[field] = valueOf(d); }); };
  const result = await findCommunities(MT, session);
  assert.equal(MT.written.field, 'community');
  assert.deepEqual(session.data.nodes.map(d => d.community), ['0a', '0a', '0a', '0b', '0b', '0b', null]);
  assert.equal(result.communities, 2);
  assert.equal(result.clusters, 1);
  assert.equal(result.nodes, 6);
  assert.equal(result.links, 8);
  assert.ok(result.modularity > 0.3);
  assert.equal(communitiesSummary(result), `2 communities in 1 cluster (resolution 1). Modularity ${result.modularity}.`);
  // Unweighted, too
  const flat = await findCommunities(MT, session, { weights: 'none' });
  assert.equal(flat.distanceField, null);
  await assert.rejects(findCommunities(MT, session, { resolution: -1 }), /0 or more/);
});

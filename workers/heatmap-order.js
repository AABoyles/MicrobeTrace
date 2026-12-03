// @ts-check
import { serve } from './serve.js';

// Row orders for the heatmap (#375). Each function takes the n by n distance matrix as a flat
// array and returns the order to draw the nodes in, as an array of their positions in the matrix.
// A distance can be NaN (no comparable sites or no link) or Infinity (saturated), so every
// function here puts such pairs as far apart as it can, and none of them throws on one.

// The distance used where there is none: further than every measured pair
function standIn(matrix) {
  let high = 0;
  for (let i = 0; i < matrix.length; i++) {
    const v = matrix[i];
    if (v === v && v !== Infinity && v > high) high = v;
  }
  return high > 0 ? high * 2 : 1;
}

// Clusters one after another, the largest first (ties by cluster number), and within each the
// node with the least total distance to the rest (its medoid) first, then the others by their
// distance to it, nearest first, with those that have none last. clusters[i] is node i's cluster.
export function clusterOrder(matrix, n, clusters) {
  const members = new Map();
  for (let i = 0; i < n; i++) {
    const key = clusters[i] == null ? '' : clusters[i];
    if (!members.has(key)) members.set(key, []);
    members.get(key).push(i);
  }
  const far = standIn(matrix);
  const d = (i, j) => { const v = matrix[i * n + j]; return v === v && v !== Infinity ? v : far; };
  const groups = [...members.entries()].sort((a, b) => b[1].length - a[1].length ||
    (typeof a[0] === 'number' && typeof b[0] === 'number' ? a[0] - b[0] : String(a[0]).localeCompare(String(b[0]))));
  const order = [];
  for (const [, list] of groups) {
    if (list.length < 3) { order.push(...list); continue; }
    let medoid = list[0], best = Infinity;
    for (const i of list) {
      let total = 0;
      for (const j of list) total += d(i, j);
      if (total < best) { best = total; medoid = i; }
    }
    // (An unmeasured distance sorts after every measured one; ties keep the loaded order)
    const key = v => v === v && v !== Infinity ? v : Infinity;
    const rest = list.filter(i => i !== medoid).map(i => [i, key(matrix[medoid * n + i])]);
    rest.sort((a, b) => a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] - b[0]);
    order.push(medoid, ...rest.map(pair => pair[0]));
  }
  return order;
}

// The leaves of a tree, left to right, as positions in labels. A tree is { id, children }
// (the shape of patristic's branches). Labels the tree doesn't have follow, in loaded order, and
// leaves that aren't labels are left out.
export function treeOrder(tree, labels) {
  const position = new Map(labels.map((label, i) => [String(label), i]));
  const seen = new Set(), order = [];
  // (Walked with a stack, so a deep tree doesn't overflow the call stack, #369)
  const stack = [tree];
  while (stack.length) {
    const branch = stack.pop();
    if (!branch) continue;
    const children = branch.children;
    if (children && children.length) {
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    } else {
      const i = position.get(String(branch.id));
      if (i !== undefined && !seen.has(i)) { seen.add(i); order.push(i); }
    }
  }
  for (let i = 0; i < labels.length; i++) if (!seen.has(i)) order.push(i);
  return order;
}

// Nodes that are close in the matrix next to each other: the leaf order of an average-linkage
// (UPGMA) tree. It joins the nearest-neighbour chain's reciprocal pairs, which gives the same
// tree as always joining the closest pair, in O(n^2) time: fast enough for the heatmap's
// largest matrix. Unmeasured distances stand in at more than the longest measured one, so those
// nodes end up apart. Of the two halves of each join, the one holding the earlier loaded node
// is first, which keeps the result near the loaded order where the data has no preference.
// With inPlace, the matrix is used as scratch and left spoilt.
export function similarityOrder(matrix, n, inPlace = false) {
  if (n < 3) return Array.from({ length: n }, (v, i) => i);
  const far = standIn(matrix);
  const d = inPlace ? matrix : Float64Array.from(matrix);
  for (let i = 0; i < d.length; i++) if (!(d[i] === d[i] && d[i] !== Infinity)) d[i] = far;
  const size = new Float64Array(n).fill(1), active = new Uint8Array(n).fill(1);
  // What each slot of the matrix holds: a leaf (0 to n-1) or a join (n and up)
  const holds = Int32Array.from({ length: n }, (v, i) => i);
  const left = new Int32Array(n - 1), right = new Int32Array(n - 1), first = new Int32Array(2 * n - 1);
  for (let i = 0; i < n; i++) first[i] = i;
  const chain = [];
  let joins = 0, remaining = n;
  while (remaining > 1) {
    if (!chain.length) chain.push(active.indexOf(1));
    for (;;) {
      const a = chain[chain.length - 1], before = chain.length > 1 ? chain[chain.length - 2] : -1;
      let best = before >= 0 ? d[a * n + before] : Infinity, nearest = before;
      for (let j = 0; j < n; j++) {
        if (j !== a && active[j] && d[a * n + j] < best) { best = d[a * n + j]; nearest = j; }
      }
      if (nearest === before) break;
      chain.push(nearest);
    }
    const a = chain.pop(), b = chain.pop();
    const sa = size[a], sb = size[b];
    for (let k = 0; k < n; k++) {
      if (!active[k] || k === a || k === b) continue;
      const v = (sa * d[a * n + k] + sb * d[b * n + k]) / (sa + sb);
      d[b * n + k] = d[k * n + b] = v;
    }
    const id = n + joins;
    const [x, y] = first[holds[a]] <= first[holds[b]] ? [holds[a], holds[b]] : [holds[b], holds[a]];
    left[joins] = x;
    right[joins] = y;
    first[id] = Math.min(first[x], first[y]);
    holds[b] = id;
    size[b] = sa + sb;
    active[a] = 0;
    joins++;
    remaining--;
  }
  const order = [], stack = [n + joins - 1];
  while (stack.length) {
    const id = stack.pop();
    if (id < n) order.push(id);
    else stack.push(right[id - n], left[id - n]);
  }
  return order;
}

// message: { matrix, n }, which the worker may spoil
export function handle(message, post) {
  const order = Int32Array.from(similarityOrder(message.matrix, message.n, true));
  post({ order }, [order.buffer]);
}

serve(handle);

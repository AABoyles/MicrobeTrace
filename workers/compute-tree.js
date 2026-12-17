// @ts-check
import { parseMatrix } from '../vendor/patristic.mjs';
import { fromBranch, transfer } from './flat-tree.js';
import { debugTime, serve } from './serve.js';

// Takes the n by n distance matrix as a flat Float64Array (NaN where there's no
// distance) and the labels of its rows, and gives the neighbor-joining tree as
// flat-tree.js's arrays, which any depth of tree survives being posted as (#369).
//
// Neighbor joining needs a finite distance for every pair, and patristic fails, or
// silently joins the wrong pairs, on an infinite one (saturated) or a missing one (no
// sites to compare) (#368). Such a pair is taken to be twice the largest finite
// distance apart: further than any measured pair, as saturation means, without
// swamping the rest of the tree. The result says how many pairs that was, so the
// page can warn. With no finite distance at all there is nothing to build from,
// and it says so, as { error }.
export function buildTree(flat, labels) {
 const n = labels.length;
 // patristic throws on zero taxa, so say so here instead, as a view with no nodes can ask
 // for a tree (#606)
 if (n === 0) return { error: 'There are no sequences, so there is no tree to build.' };
 let infinite = 0, missing = 0, largest = -Infinity, example = null;
 for (let i = 1; i < n; i++) {
  for (let j = 0; j < i; j++) {
   const v = flat[i * n + j];
   if (v !== v) missing++;
   else if (v === Infinity || v === -Infinity) infinite++;
   else { if (v > largest) largest = v; continue; }
   if (!example) example = [labels[j], labels[i]];
  }
 }
 if (n > 1 && largest === -Infinity) {
  return { error: n === 2 ?
   'The two sequences have no finite distance between them, so there is no tree to build.' :
   'No two sequences have a finite distance between them, so there is no tree to build.' };
 }
 // (1 when every finite distance is 0 or less, so the stand-in still sets the pair apart)
 const standIn = largest > 0 ? 2 * largest : 1;
 const matrix = new Array(n);
 for (let i = 0; i < n; i++) {
  const row = matrix[i] = new Array(n);
  for (let j = 0; j < n; j++) {
   const v = flat[i * n + j];
   row[j] = i === j ? 0 : Number.isFinite(v) ? v : standIn;
  }
 }
 const RNJ = parseMatrix(matrix, labels);
 const replaced = infinite + missing ? { infinite, missing, example, standIn } : null;
 return { tree: fromBranch(RNJ), replaced };
}

export function handle(data, post) {
 let start = Date.now();
 const result = buildTree(data.matrix, data.labels);
 if (result.error) return post({ error: result.error });
 debugTime('Tree Compute', start);
 start = Date.now();
 post({ tree: result.tree, replaced: result.replaced, start }, transfer(result.tree));
}

serve(handle);

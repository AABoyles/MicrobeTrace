// Timings show only when debugging is on: runWorker names the worker "debug" then (see MT.debugging in src/common.js)
const debugTime = (label, start) => { if (globalThis.name === 'debug') console.log(label + ' time: ', (Date.now() - start).toLocaleString(), 'ms'); };
importScripts('../vendor/patristic.min.js', 'flat-tree.js');

// Takes the n by n distance matrix as a flat Float64Array (NaN where there's no
// distance) and the labels of its rows, and replies with the neighbor-joining
// tree as MTFlatTree's arrays (flat-tree.js), which any depth of tree survives (#369).
//
// Neighbor joining needs a finite distance for every pair, and patristic fails, or
// silently joins the wrong pairs, on an infinite one (saturated) or a missing one (no
// sites to compare) (#368). Such a pair is taken to be twice the largest finite
// distance apart: further than any measured pair, as saturation means, without
// swamping the rest of the tree. The reply says how many pairs that was, so the
// page can warn. With no finite distance at all there is nothing to build from,
// and the worker says so.
onmessage = function(e){
 let start = Date.now();
 const n = e.data.labels.length, flat = e.data.matrix, labels = e.data.labels;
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
  postMessage({ error: n === 2 ?
   'The two sequences have no finite distance between them, so there is no tree to build.' :
   'No two sequences have a finite distance between them, so there is no tree to build.' });
  close();
  return;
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
 const RNJ = patristic.parseMatrix(matrix, labels);
 debugTime('Tree Compute', start);
 const tree = MTFlatTree.fromBranch(RNJ);
 start = Date.now();
 const replaced = infinite + missing ? { infinite, missing, example, standIn } : null;
 postMessage({ tree, replaced, start }, MTFlatTree.transfer(tree));
 close();
};

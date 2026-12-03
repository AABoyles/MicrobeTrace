// @ts-check
import { serve } from './serve.js';

// Takes the condensed upper triangle of the distances (NaN where there's no
// link, in MTGraph.pairIndex order) and the number of nodes, and returns the
// full n by n matrix as a flat Float64Array: 0 on the diagonal, NaN where
// there's no distance. A saturated distance stays Infinity, which the tree and
// the heatmap treat differently from a missing one (#368). Reports its progress
// by rows (through onProgress), as it builds them.
export function expandMatrix(n, tri, onProgress) {
 const dm = new Float64Array(n * n).fill(NaN);
 const every = Math.max(1, Math.floor(n / 100));
 let k = 0;
 for (let i = 0; i < n; i++) {
  dm[i * n + i] = 0;
  for (let j = i + 1; j < n; j++, k++) {
   const v = tri[k];
   if (v === v) dm[i * n + j] = dm[j * n + i] = v;
  }
  if (onProgress && i % every === 0) onProgress(i / n);
 }
 return dm;
}

export function handle(data, post) {
 const start = Date.now();
 const dm = expandMatrix(data.n, data.tri, progress => post({progress}));
 post({dm: dm, start: start}, [dm.buffer]);
}

serve(handle);

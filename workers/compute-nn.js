// @ts-check
import { debugTime, serve } from './serve.js';

// Flags each node's nearest neighbors: its shortest link, and any other within
// a fraction epsilon of it (the same tie rule as workers/compute-mst.js). Takes the condensed distance matrix (NaN where there's no link) of n
// nodes and returns the flagged links as pairs of node positions.
export function nearestNeighbourPairs(n, tri, epsilonExponent) {
 const epsilon = Math.pow(10, epsilonExponent);
 const value = (i, j) => i < j ? tri[i * n - i * (i + 1) / 2 + j - i - 1] : tri[j * n - j * (j + 1) / 2 + i - j - 1];
 let pairs = [];
 for(let i = 0; i < n; i++){
  let minDist = Number.MAX_VALUE;
  for(let j = 0; j < n; j++){
   if(j === i) continue;
   const v = value(i, j);
   if(v < minDist) minDist = v;
  }
  for(let h = 0; h < n; h++){
   if(h === i) continue;
   const v = value(i, h);
   if(v === v && v <= minDist * (1 + epsilon)) pairs.push(i, h);
  }
 }
 return Uint32Array.from(pairs);
}

export function handle(data, post) {
 const start = Date.now();
 const output = nearestNeighbourPairs(data.n, data.matrix, data.epsilon);
 debugTime('NN Compute', start);
 post({pairs: output.buffer, start: Date.now()}, [output.buffer]);
}

serve(handle);

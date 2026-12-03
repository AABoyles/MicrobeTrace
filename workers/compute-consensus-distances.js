// @ts-check
import { debugTime, serve } from './serve.js';

// Each sequence's number of differences from the consensus: a site counts when
// the sequence's character differs from the consensus's, so a gap where the
// consensus is also a gap is not a difference, and every extra or missing
// site counts (#232). Counts are Uint32, which doesn't wrap.
export function consensusDistances(consensus, subset){
 const consensusLength = consensus.length;
 const output = new Uint32Array(subset.length);
 for (let i = 0; i < subset.length; i++) {
  const s1 = subset[i]["seq"].toUpperCase();
  let j = Math.min(s1.length, consensusLength);
  let sum = Math.abs(s1.length - consensusLength);
  while (--j >= 0) sum += s1[j] !== consensus[j] ? 1 : 0;
  output[i] = sum;
 }
 return output;
}

export function handle(data, post) {
 let start = Date.now();
 const output = consensusDistances(data.consensus, data.subset);
 debugTime('Consensus Difference Compute', start);
 start = Date.now();
 post({ dists: output.buffer, start }, [output.buffer]);
}

serve(handle);

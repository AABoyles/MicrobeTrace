// @ts-check
import { debugTime, serve } from './serve.js';

// The share of each sequence (a string) that is not A, C, G or T, in either
// case: N, the other IUPAC codes, U and gaps all count (#170).
const BASE = new Uint8Array(128);
for (const c of 'ACGTacgt') BASE[c.charCodeAt(0)] = 1;

export function ambiguityCounts(seqs) {
 const n = seqs.length;
 let output = new Float32Array(n);
 for (let i = 0; i < n; i++) {
  const sequence = seqs[i];
  const sequenceLength = sequence.length;
  let count = 0;
  for (let j = 0; j < sequenceLength; j++){
   count += Number(!BASE[sequence.charCodeAt(j)]);
  }
  output[i] = count/sequenceLength;
 }
 return output;
}

export function handle(seqs, post) {
 const start = Date.now();
 const output = ambiguityCounts(seqs);
 debugTime('Ambiguity Count', start);
 post({ counts: output.buffer, start: Date.now() }, [output.buffer]);
}

serve(handle);

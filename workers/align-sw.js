// @ts-check
import { align, cigar2gaps } from '../vendor/bioseq.mjs';
import { debugTime, serve } from './serve.js';

// Aligns each node's sequence to the reference (a global alignment) and sets its
// _score, _padding, _cigar and _seq (the aligned sequence), in place.
export function alignNodes(subset, reference, { match, gap, band }) {
 let n = subset.length;
 for (let i = 0; i < n; i++) {
  let node = subset[i];
  // A global alignment never returns null (only a local one with no positive score does)
  let rst = align(reference, node.seq, {
   mode: "global",
   matrix: match,
   gap: gap,
   // null compares every pair of positions (see MTAlignerScoring in src/aligner.js)
   band: band
  });
  let fmt = cigar2gaps(reference, node.seq, rst.refStart, rst.CIGAR, true);
  node._score = rst.score;
  node._padding = rst.refStart;
  node._cigar = rst.CIGAR;
  node._seq = fmt[1];
 }
 return subset;
}

export function handle(data, post) {
 let start = Date.now();
 alignNodes(data.nodes, data.reference, { match: data.match, gap: data.gap, band: data.band });
 debugTime('Alignment', start);
 start = Date.now();
 post({ nodes: data.nodes, start: start });
}

serve(handle);

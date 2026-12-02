import { debugTime, serve } from './serve.js';
import { alleleDistances } from '../src/alleles.js';

// Computes the distances between allele profiles (#305) for rows [rowStart, rowEnd) of the
// upper triangle, as compute-links.js does for sequences: MT.computePairwise splits the rows
// across several of these workers and merges their results in the same shapes. Takes
// { profile (src/alleles.js encodeProfiles), metrics, missing, minShared, thresholds,
// rowStart, rowEnd } and gives { results, start }: a result a metric, every pair's distance
// ({ distances }) or, with thresholds, the pairs within them ({ source, target, distance }).
export function handle(data, post) {
  const start = Date.now();
  const results = alleleDistances(data.profile, data);
  debugTime('Allele Distances (rows ' + data.rowStart + '-' + data.rowEnd + ')', start);
  const buffers = results.flatMap(r => Object.values(r).map(v => v.buffer));
  post({ results, start: Date.now() }, buffers);
}

serve(handle);

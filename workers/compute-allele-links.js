// @ts-check
import { debugTime, serve } from './serve.js';
import { alleleDistances } from '../src/alleles.js';
import { openStore } from '../src/opfs-store.js';
import { SUBDIRECTORY, writeRows } from '../src/distance-store.js';

// Computes the distances between allele profiles (#305) for rows [rowStart, rowEnd) of the
// upper triangle, as compute-links.js does for sequences: MT.computePairwise splits the rows
// across several of these workers and merges their results in the same shapes. Takes
// { profile (src/alleles.js encodeProfiles), metrics, missing, minShared, thresholds,
// rowStart, rowEnd } and gives { results, start }: a result a metric, every pair's distance
// ({ distances }) or, with thresholds, the pairs within them ({ source, target, distance }).
// With `store` and `files` (one per metric), it writes every distance of its rows to those
// files instead, as compute-links.js does for sequences (#468), and gives { stored, ... }.

// Writes every distance of rows [rowStart, rowEnd), for each metric, to data.files in
// `directory` (src/distance-store.js writeRows), as alleleDistances gives them
export function storeAlleleDistances(data, directory) {
  const { profile, metrics, missing, minShared, rowStart, rowEnd, files } = data;
  // (A count of differing loci can't pass the number of loci, which decides if it fits 16 bits, #501)
  return writeRows(directory, files, { n: profile.n, rowStart, rowEnd, counts: data.counts, limit: profile.loci },
    (a, b) => alleleDistances(profile, { rowStart: a, rowEnd: b, metrics, missing, minShared }).map(r => r.distances));
}

export async function handle(data, post) {
  const start = Date.now();
  if (data.store) {
    let directory;
    try { directory = (await openStore(SUBDIRECTORY)).directory; } catch (error) {
      return post({ stored: false, reason: 'unsupported', message: (error && error.message) || String(error) });
    }
    const result = await storeAlleleDistances(data, directory);
    debugTime('Allele Distances Store (rows ' + data.rowStart + '-' + data.rowEnd + ')', start);
    return post(result);
  }
  const results = alleleDistances(data.profile, data);
  debugTime('Allele Distances (rows ' + data.rowStart + '-' + data.rowEnd + ')', start);
  const buffers = results.flatMap(r => Object.values(r).map(v => v.buffer));
  post({ results, start: Date.now() }, buffers);
}

serve(handle);

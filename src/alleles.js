// @ts-check
// Allele profiles (cgMLST and wgMLST) and the distances between them (#305). A profile is an
// isolate's allele call at each locus: a number (chewBBACA, BioNumerics, EnteroBase, PubMLST), a
// hash (chewBBACA's and EnteroBase's hashed alleles), or a code saying no allele was called.
// Calls are opaque text, so numbers and hashes are read alike. The distance between two
// isolates is the number of loci at which their calls differ. Nothing here reads or writes the
// session or the page: the format (src/formats/profile.js), the worker
// (workers/compute-allele-links.js) and the tests all import it.

// The calls that mean no allele was called, in upper case: blank and 0 (most tools), - and ?
// (BioNumerics, SeqSphere, EnteroBase), N and NA (PubMLST and R), and chewBBACA's classes for
// a locus it could not call (LNF: locus not found, ASM/ALM: too short/long, NIPH/NIPHEM:
// several hits, PLOT3/PLOT5/LOTSC: at a contig's end, PAMA: paralogous match).
export const MISSING_CALLS = new Set(['', '0', '-', '?', 'N', 'NA', 'N/A', 'NAN', 'NULL', 'NONE', 'MISSING',
  'LNF', 'ASM', 'ALM', 'NIPH', 'NIPHEM', 'PLOT', 'PLOT3', 'PLOT5', 'LOTSC', 'PAMA', 'EXC']);

// An allele call as compared: '' when it is missing. chewBBACA marks a newly inferred allele
// INF-12 (version 2) or *12 (version 3); it is allele 12. Leading zeros don't make another
// allele (007 is 7).
export function alleleCall(value) {
  if (value == null) return '';
  let call = String(value).trim();
  if (/^INF-/i.test(call)) call = call.slice(4);
  else if (call[0] === '*') call = call.slice(1);
  if (/^\d+$/.test(call)) call = call.replace(/^0+(?=\d)/, '');
  return MISSING_CALLS.has(call.toUpperCase()) ? '' : call;
}

// Whether a cell looks like an allele call: a missing code, a whole number (possibly with
// chewBBACA's INF- or *, or EnteroBase's minus sign for a partial allele) or a hash of at least
// eight hexadecimal digits. Used to tell loci from the metadata columns beside them.
export function isAlleleLike(value) {
  if (value == null) return true;
  const cell = String(value).trim();
  if (MISSING_CALLS.has(cell.toUpperCase())) return true;
  return /^(INF-|\*)?-?\d+$/i.test(cell) || /^[0-9a-f]{8,}$/i.test(cell);
}

// Whether a cell is one of the missing codes spelled out in letters (LNF, PLOT3, -) or an
// inferred allele, which a node list would not hold: a sign the table is a profile
export const isProfileMarker = value => {
  const cell = value == null ? '' : String(value).trim().toUpperCase();
  return (cell !== '' && cell !== '0' && MISSING_CALLS.has(cell) && cell !== 'NA') || /^INF-\d+$/.test(cell) || /^\*\d+$/.test(cell);
};

// Profiles as small whole numbers, for the distance to compare quickly. `rows` are
// [{ id, calls }], calls a list over the same `locusCount` loci (a short list is missing the
// rest). Each locus's calls are numbered 1, 2, ... in the order met, and a missing call is 0,
// so one comparison of numbers stands for one comparison of texts. The numbers are packed
// into 32-bit words, 4 to a word when no locus has more than 255 alleles (the usual case), 2
// up to 65,535, and 1 above that, so that loci that agree are compared several at a time.
// Returns { n, loci, lane (bytes a call), stride (words a row), words, called (loci called in
// each row), missing (each row's missing loci, in order) and missingStart (row i's are
// missing[missingStart[i] .. missingStart[i + 1]]) }: plain typed arrays, sent to workers.
export function encodeProfiles(rows, locusCount) {
  const n = rows.length, L = Math.max(0, locusCount | 0);
  const codes = new Uint32Array(n * L);
  const numbers = Array.from({ length: L }, () => new Map());
  let most = 0, missingCount = 0;
  for (let i = 0; i < n; i++) {
    const calls = rows[i].calls || [];
    for (let k = 0; k < L; k++) {
      const call = alleleCall(calls[k]);
      if (call === '') { missingCount++; continue; }
      const seen = numbers[k];
      let code = seen.get(call);
      if (code === undefined) {
        code = seen.size + 1;
        seen.set(call, code);
        if (code > most) most = code;
      }
      codes[i * L + k] = code;
    }
  }
  const lane = most <= 0xff ? 1 : most <= 0xffff ? 2 : 4;
  const perWord = 4 / lane, stride = Math.ceil(L / perWord);
  const words = new Uint32Array(n * stride);
  const called = new Uint32Array(n);
  const missing = new Uint32Array(missingCount), missingStart = new Uint32Array(n + 1);
  let m = 0;
  for (let i = 0; i < n; i++) {
    missingStart[i] = m;
    for (let k = 0; k < L; k++) {
      const code = codes[i * L + k];
      if (!code) { missing[m++] = k; continue; }
      called[i]++;
      const w = i * stride + Math.floor(k / perWord);
      words[w] = (words[w] | (code << ((k % perWord) * lane * 8))) >>> 0;
    }
  }
  missingStart[n] = m;
  return { n, loci: L, lane, stride, words, called, missing, missingStart };
}

// The metrics computed from profiles: the number of loci that differ, and that number over the
// loci compared (MT.distanceMetrics in src/links-clusters.js names them)
export const PROFILE_METRICS = ['alleles', 'allele_fraction'];

// The loci at which two packed profiles (rows starting at words a0 and b0) differ, stopping
// once past `allowed`. Words that agree are skipped whole. In a word that doesn't, the lanes
// that differ (and, pairwise, are called in both) are found together, as the top bit of each
// lane, and counted without a loop: a lane x is nonzero when ((x & low) + low) | x has its top
// bit set, and multiplying the top bits shifted down by a one in each lane sums them into the
// top byte. Each lane width has its own loop, with its constants written out, for speed (#305).
function differences(words, a0, b0, stride, lane, absolute, allowed) {
  let diff = 0;
  if (lane === 1) {
    for (let w = 0; w < stride; w++) {
      const a = words[a0 + w], b = words[b0 + w];
      if (a === b) continue;
      const x = a ^ b;
      let d = (((x & 0x7f7f7f7f) + 0x7f7f7f7f) | x) & 0x80808080;
      if (!absolute) d &= (((a & 0x7f7f7f7f) + 0x7f7f7f7f) | a) & (((b & 0x7f7f7f7f) + 0x7f7f7f7f) | b);
      diff += Math.imul(d >>> 7, 0x01010101) >>> 24;
      if (diff > allowed) return diff;
    }
  } else if (lane === 2) {
    for (let w = 0; w < stride; w++) {
      const a = words[a0 + w], b = words[b0 + w];
      if (a === b) continue;
      const x = a ^ b;
      let d = (((x & 0x7fff7fff) + 0x7fff7fff) | x) & 0x80008000;
      if (!absolute) d &= (((a & 0x7fff7fff) + 0x7fff7fff) | a) & (((b & 0x7fff7fff) + 0x7fff7fff) | b);
      diff += Math.imul(d >>> 15, 0x01000100) >>> 24;
      if (diff > allowed) return diff;
    }
  } else {
    for (let w = 0; w < stride; w++) {
      const a = words[a0 + w], b = words[b0 + w];
      if (a !== b && (absolute || (a && b)) && ++diff > allowed) return diff;
    }
  }
  return diff;
}

// How many of two sorted lists' numbers both have
function common(list, a0, a1, b0, b1) {
  let both = 0;
  while (a0 < a1 && b0 < b1) {
    const a = list[a0], b = list[b0];
    if (a === b) { both++; a0++; b0++; } else if (a < b) a0++; else b0++;
  }
  return both;
}

// The distances between the profiles of rows [rowStart, rowEnd) and the rows after them: pairs
// (i, j), i < j, row by row, as workers/compute-links.js gives them for sequences, so the
// results are merged the same way. options:
//   metrics     of PROFILE_METRICS, each computed in one pass
//   missing     'pairwise' (the default): a locus missing from either profile is not compared.
//               'absolute': a locus called in one and missing from the other counts as a
//               difference; one missing from both is not compared.
//   minShared   pairs comparing fewer loci than this (at least one) have no distance (NaN), as
//               sequences with no site to compare have none
//   thresholds  one a metric, or none: with them only the pairs at or under a metric's
//               threshold are returned for it, as { source, target, distance }; without, every
//               pair's distance, as { distances } (Float32, as the graph keeps them)
// A pair is given up as soon as it differs at more loci than any threshold allows.
export function alleleDistances(profile, { rowStart = 0, rowEnd = profile.n, metrics = ['alleles'], missing = 'pairwise', minShared = 1, thresholds = null } = {}) {
  const { n, loci: L, lane, stride, missingStart } = profile;
  // Read as signed, so every word is a small integer to the engine rather than a double
  const words = new Int32Array(profile.words.buffer, profile.words.byteOffset, profile.words.length);
  const missingList = profile.missing;
  const absolute = missing === 'absolute';
  const least = Math.max(1, Number(minShared) || 0);
  const fraction = metrics.map(m => m === 'allele_fraction');
  const limits = thresholds ? thresholds.map(t => parseFloat(t)) : null;
  const end = Math.min(rowEnd, n);
  let pairs = 0;
  for (let i = rowStart; i < end; i++) pairs += n - 1 - i;
  const dense = limits ? null : metrics.map(() => new Float32Array(pairs));
  const sparse = limits ? metrics.map(() => ({ source: [], target: [], distance: [] })) : null;
  let p = 0;
  for (let i = rowStart; i < end; i++) {
    const ai = i * stride, mi = missingStart[i + 1] - missingStart[i];
    for (let j = i + 1; j < n; j++, p++) {
      const mj = missingStart[j + 1] - missingStart[j];
      const both = mi && mj ? common(missingList, missingStart[i], missingStart[i + 1], missingStart[j], missingStart[j + 1]) : 0;
      const shared = absolute ? L - both : L - mi - mj + both;
      if (shared < least) {
        if (dense) for (let m = 0; m < metrics.length; m++) dense[m][p] = NaN;
        continue;
      }
      // The most differences any metric's threshold lets through
      let allowed = Infinity;
      if (limits) {
        allowed = -1;
        for (let m = 0; m < metrics.length; m++) {
          const limit = fraction[m] ? limits[m] * shared : limits[m];
          if (limit > allowed) allowed = limit;
        }
        if (!(allowed >= 0)) continue;
      }
      const diff = differences(words, ai, j * stride, stride, lane, absolute, allowed);
      if (diff > allowed) continue;
      for (let m = 0; m < metrics.length; m++) {
        const value = fraction[m] ? diff / shared : diff;
        if (dense) dense[m][p] = value;
        else if (value <= limits[m]) {
          const s = /** @type {any[]} */ (sparse)[m];
          s.source.push(i); s.target.push(j); s.distance.push(value);
        }
      }
    }
  }
  if (dense) return dense.map(distances => ({ distances }));
  return /** @type {any[]} */ (sparse).map(s => ({ source: Uint32Array.from(s.source), target: Uint32Array.from(s.target), distance: Float32Array.from(s.distance) }));
}

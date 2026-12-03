// @ts-check
import { serve, textOf } from './serve.js';

// Reads a VCF file (variant calls, one line per site and one column per sample) into one
// pseudo-sequence per sample over the file's SNP sites (#306). Every kept site adds one
// character to every sample: the reference base where the genotype is 0, the alternate base
// where it is non-zero, an IUPAC code where the calls differ (a heterozygous call), and N
// where the call is missing. The sequence pipeline then compares them as it compares any
// sequences, so the SNPs metric counts the sites at which two samples differ, and the
// ambiguity strategies treat N and the IUPAC codes as they treat them everywhere else.
//
// Decisions, easy to change here:
//  - Only single-base SNPs are kept. A site whose REF or any ALT is longer than one base, or
//    is "*" or a <SYMBOLIC> allele, is skipped as an indel or structural variant, and counted.
//  - A site is kept when FILTER is PASS or "." (no filter was applied). Any other value skips it.
//  - A partly missing call ("0/.") is N, as a wholly missing one is.
//  - The reference is not added as a sample; the sequences cover only the sites that vary
//    from it, so use the SNPs metric (proportional metrics divide by this short length).
//  - Work is bounded: see MAX_SAMPLES and MAX_CELLS.

export const MAX_SAMPLES = 20000;
// Samples x kept sites, one byte each. Past this the pairwise comparison could not finish anyway.
export const MAX_CELLS = 200000000;

const BASES = 'ACGT';
// The IUPAC code of each set of bases, the set as a bit mask of A=1, C=2, G=4, T=8
const IUPAC = ['N', 'A', 'C', 'M', 'G', 'R', 'S', 'V', 'T', 'W', 'Y', 'H', 'K', 'D', 'B', 'N'];
const MASK = { A: 1, C: 2, G: 4, T: 8 };
const N = 78;

// The file as { samples: [{ id, seq }], warnings: [text] }, or throws an Error saying why not
export function parseVcf(text, { maxSamples = MAX_SAMPLES, maxCells = MAX_CELLS } = {}) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  let samples = null;
  let rows = null; // one Uint8Array per sample
  let capacity = 0, sites = 0;
  const skipped = { indel: 0, filtered: 0, invariant: 0, short: 0 };
  let missing = 0, ambiguous = 0, sawGT = false;
  let pos = 0;
  const end = text.length;
  while (pos < end) {
    let next = text.indexOf('\n', pos);
    if (next < 0) next = end;
    let line = text.slice(pos, next);
    pos = next + 1;
    if (line.endsWith('\r')) line = line.slice(0, -1);
    if (!line) continue;
    if (line.startsWith('##')) continue;
    if (line.startsWith('#')) {
      const columns = line.split('\t');
      if (columns.length < 10) throw new Error('its #CHROM header line has no sample columns (a VCF needs genotypes for at least one sample)');
      const names = columns.slice(9);
      if (names.length > maxSamples) throw new Error(`it has ${names.length.toLocaleString()} samples; at most ${maxSamples.toLocaleString()} can be read`);
      const seen = new Map();
      samples = names.map((raw, i) => {
        let id = raw.trim() || `sample${i + 1}`;
        const count = seen.get(id) || 0;
        seen.set(id, count + 1);
        // Two columns with one name would be merged into one node
        if (count) id = `${id}_${count + 1}`;
        return id;
      });
      capacity = 1024;
      rows = samples.map(() => new Uint8Array(capacity));
      continue;
    }
    if (!samples) throw new Error('a site line comes before the #CHROM header line');
    const cols = line.split('\t');
    if (cols.length < 10) { skipped.short++; continue; }
    const ref = cols[3].toUpperCase();
    const filter = cols[6];
    if (filter !== 'PASS' && filter !== '.') { skipped.filtered++; continue; }
    if (cols[4] === '.') { skipped.invariant++; continue; }
    if (ref.length !== 1 || !BASES.includes(ref)) { skipped.indel++; continue; }
    const alts = cols[4].toUpperCase().split(',');
    if (!alts.every(a => a.length === 1 && BASES.includes(a))) { skipped.indel++; continue; }
    const gt = cols[8].split(':').indexOf('GT');
    if (gt < 0) { skipped.short++; continue; }
    sawGT = true;
    if ((sites + 1) * samples.length > maxCells) {
      throw new Error(`it has ${samples.length.toLocaleString()} samples and more than ${Math.floor(maxCells / samples.length).toLocaleString()} SNP sites; at most ${maxCells.toLocaleString()} sample-by-site calls can be read. Filter it to fewer sites or samples first (bcftools view)`);
    }
    if (sites === capacity) {
      capacity *= 2;
      rows = rows.map(r => { const grown = new Uint8Array(capacity); grown.set(r); return grown; });
    }
    const alleles = [ref, ...alts];
    for (let s = 0; s < samples.length; s++) {
      const field = cols[9 + s];
      const call = field === undefined ? '.' : field.split(':')[gt];
      let code = N;
      if (call && call !== '.') {
        let mask = 0, gap = false;
        for (const a of call.split(/[/|]/)) {
          const base = /^\d+$/.test(a) ? alleles[+a] : undefined;
          if (base === undefined) { gap = true; break; }
          mask |= MASK[base];
        }
        if (gap) missing++;
        else {
          code = IUPAC[mask].charCodeAt(0);
          if (mask & (mask - 1)) ambiguous++;
        }
      } else missing++;
      rows[s][sites] = code;
    }
    sites++;
  }
  if (!samples) throw new Error('it has no #CHROM header line');
  if (!sites && !sawGT && skipped.short) throw new Error('its sites have no GT (genotype) field, so there are no calls to compare');
  if (!sites) throw new Error('it has no SNP sites to compare' + describeSkips(skipped));
  const decoder = new TextDecoder();
  const sequences = samples.map((id, s) => ({ id, seq: decoder.decode(rows[s].subarray(0, sites)) }));
  const warnings = [];
  const skips = describeSkips(skipped);
  warnings.push(`read ${samples.length.toLocaleString()} samples at ${sites.toLocaleString()} SNP sites` + (skips ? ' (' + skips.slice(2) + ')' : ''));
  if (missing) warnings.push(`${missing.toLocaleString()} missing genotype calls were read as N`);
  if (ambiguous) warnings.push(`${ambiguous.toLocaleString()} heterozygous or mixed calls were read as ambiguity codes (R, Y, ...)`);
  return { samples: sequences, warnings, sites, skipped };
}

function describeSkips(skipped) {
  const parts = [];
  if (skipped.indel) parts.push(`${skipped.indel.toLocaleString()} indel or other non-SNP sites skipped`);
  if (skipped.filtered) parts.push(`${skipped.filtered.toLocaleString()} sites that did not PASS the filter skipped`);
  if (skipped.invariant) parts.push(`${skipped.invariant.toLocaleString()} sites with no alternate allele skipped`);
  if (skipped.short) parts.push(`${skipped.short.toLocaleString()} sites with no genotypes skipped`);
  return parts.length ? ': ' + parts.join(', ') : '';
}

// Sent the file's text, or the File it was read from (#482)
export async function handle(message, post) {
  post(parseVcf(String(await textOf(message))));
}

serve(handle);

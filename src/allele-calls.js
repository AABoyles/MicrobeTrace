// @ts-check
// Allele calls (#305): which cells are calls and what each call is. Apart from src/alleles.js so
// that recognising an allele profile table (src/formats/profile-file.js) does not load the
// distances with it (Refs #421).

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

// @ts-check
// Reads one distance from text. Shared by src/graph.js (link lists) and
// workers/parse-csv-matrix.js (matrices), so the two read a value the same way (#422).
//
// Returns a number; null for an empty value (no distance); NaN for text that is not a
// distance. "Inf" and "Infinity" (any case, with an optional sign) are read as saturated
// distances, Infinity (#422). A decimal comma is read when the caller says the file's
// delimiter is not a comma ("1,5" is 1.5); "0,015" is always read as 0.015, since it can
// only be a quoted decimal comma. Other comma forms in a comma-delimited file ("1,234")
// could be a thousands separator and are not guessed.
export function parseDistance(v, options) {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  const s = ('' + v).trim();
  if (s === '') return null;
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s)) return Number(s);
  const inf = /^([+-]?)(inf|infinity)$/i.exec(s);
  if (inf) return inf[1] === '-' ? -Infinity : Infinity;
  const comma = /^([+-]?)0?,(\d+)$/.exec(s);
  if (comma) return Number(comma[1] + '0.' + comma[2]);
  if (options && options.decimalComma) {
    const full = /^([+-]?)(\d+),(\d+)$/.exec(s);
    if (full) return Number(full[1] + full[2] + '.' + full[3]);
  }
  return NaN;
}

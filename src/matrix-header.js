// @ts-check
// The header rule for a distance matrix's first row, shared by format detection
// (src/formats/matrix.js) and the matrix worker (workers/parse-csv-matrix.js), so that
// the two read the same file the same way (#594).
import { blankCell, cleanCell } from './formats/shared.js';
import { parseDistance } from './distance-value.js';

// Whether the names in a header's cells after the first match the rows' names, in order:
// the first `count` following rows (or fewer, when there are fewer rows or names) each
// have a name equal to the header cell at their position (#409, #594).
/**
 * @param {unknown[]} header
 * @param {unknown[][]} following
 * @param {number} count
 * @returns {boolean}
 */
export function namesInOrder(header, following, count) {
  const k = Math.min(count, following.length, header.length - 1);
  if (k < 1) return false;
  for (let i = 0; i < k; i++) {
    const name = cleanCell(following[i][0]);
    if (name === '' || name !== cleanCell(header[i + 1])) return false;
  }
  return true;
}

// Whether the first row is a header (IDs across the top), given the rows after it. A row
// with an empty corner is a header. Otherwise it is one when the names in it match the
// rows' names in order, or when most of its non-empty cells after the corner are not
// distances (names such as A, B, C). The majority rule keeps a headerless row with a
// stray "NA" cell a data row. A decimal comma is read when the file's delimiter is not a
// comma (#422).
/**
 * @param {unknown[]} first
 * @param {unknown[][]} following
 * @param {{ decimalComma?: boolean }} [options]
 * @returns {boolean}
 */
export function isMatrixHeader(first, following, options) {
  if (cleanCell(first[0]) === '') return true;
  // (The first two rows are enough to tell a header from a data row)
  if (namesInOrder(first, following, 2)) return true;
  const filled = first.slice(1).filter(c => !blankCell(c));
  const notDistances = filled.filter(c => Number.isNaN(parseDistance(c, { decimalComma: !!(options && options.decimalComma) }))).length;
  return notDistances > 0 && notDistances * 2 > filled.length;
}

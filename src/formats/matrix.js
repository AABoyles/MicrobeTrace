// @ts-check
import { blankCell, cleanCell, countLines, isNumber, sheetText } from './shared.js';
import { sniff } from './phylip.js';

// A distance matrix: a square or triangular table, a row and a column for each node (#337).
// Its cells are read by the matrix worker (workers/parse-csv-matrix.js) and merged by
// MT.parseCSVMatrix (src/loading.js), so this module detects the format and gives the
// worker its text.
export const name = 'matrix';
export const label = 'a distance matrix';
export const extensions = [];

// (A matrix is not told from its name)
export const matchName = () => false;

// A spreadsheet's sheet (the one named, or the first with something in it, #307) as the CSV
// text the worker reads. Throws when it has no sheets.
export const toText = (contents, sheet) => sheetText(contents, { dates: true, sheet });

// A matrix's header names (all of) its rows, in order, below a corner that is empty or holds
// a label (#409); or,
// without a header row, it is a square table of numbers below a column of names.
// `table` gives the sample of the text's rows (see tableSample).
export function detect(text, fileName, table) {
  // A PHYLIP matrix (a count line, then names with distances) is read as one too (#304)
  if (sniff(text) === 'matrix') return true;
  const { rows, usable } = table();
  if (!usable) return false;
  // (Only compared with the header's length, so the lines of a long file aren't all counted (#482))
  const lines = countLines(text, rows[0].length + 1);
  const header = rows[0].slice();
  while (header.length && blankCell(header[header.length - 1])) header.pop();
  const values = rows.slice(1).reduce((all, r) => all.concat(r.slice(1)), []).filter(c => !blankCell(c));
  const mostlyNumbers = values.length > 0 && values.filter(isNumber).length >= 0.9 * values.length;
  const k = Math.min(rows.length - 1, header.length - 1);
  // The corner's label is not asked to be empty: the names matching the rows is what tells
  // a matrix, and a labelled one was read as a node list (#409).
  if (header.length - 1 === lines - 1 && k >= 2 && mostlyNumbers
    && rows.slice(1, k + 1).every((r, i) => cleanCell(r[0]) !== '' && cleanCell(r[0]) === cleanCell(header[i + 1]))) {
    return true;
  }
  return !blankCell(rows[0][0]) && !isNumber(rows[0][0]) && rows[0].length - 1 === lines && lines >= 3
    && rows.every(r => r.length === rows[0].length && !isNumber(r[0])) && mostlyNumbers
    && rows.slice(1).flat().length > 0 && rows[0].slice(1).every(isNumber);
}

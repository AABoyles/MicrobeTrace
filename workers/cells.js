// @ts-check
// How a cell of a node or link list is typed when it is read (#407, #410). The
// link-list worker (parse-links.js) and the page's formats (src/formats/nodes.js
// and links.js) import this, so that a file is typed one way wherever it is read.
//
// Papa Parse's dynamicTyping reads every number-like cell as a number, so the ZIP
// code 02139 became 2139 (and left the map, #410), as did codes such as FIPS 06037
// or a lab's 007. The rule here is Papa's, with one change: text that starts with
// a 0 followed by another digit (02139, 007, -01) is kept as written, since no one
// writes a measurement that way and a code loses its meaning without the zero.
// 0, 0.5 and .5 are still numbers. Years (2020) and yyyymmdd days (20200314) stay
// numbers too: a year is a number people sort and plot, and MTDates.parseDate
// reads both kinds of number as dates (src/dates.js, #407).

// Papa Parse's own patterns (papaparse.js): numbers, and ISO date-times with a zone
const FLOAT = /^\s*-?(\d+\.?|\.\d+|\d+\.\d+)([eE][-+]?\d+)?\s*$/;
const ISO_DATE = /^((\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d\.\d+([+-][0-2]\d:[0-5]\d|Z))|(\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d:[0-5]\d([+-][0-2]\d:[0-5]\d|Z))|(\d{4}-[01]\d-[0-3]\dT[0-2]\d:[0-5]\d([+-][0-2]\d:[0-5]\d|Z)))$/;
const LEADING_ZERO = /^\s*-?0\d/;
const LIMIT = 2 ** 53;

// A cell's text as a value: true or false, a number, a Date, null for an empty
// cell, or the text as it was
export function typeCell(text) {
  if (typeof text !== 'string') return text;
  if (text === 'true' || text === 'TRUE') return true;
  if (text === 'false' || text === 'FALSE') return false;
  if (FLOAT.test(text) && !LEADING_ZERO.test(text)) {
    const number = parseFloat(text);
    if (number > -LIMIT && number < LIMIT) return number;
  }
  if (ISO_DATE.test(text)) return new Date(text);
  return text === '' ? null : text;
}

// A cell MicrobeTrace's own CSV exports escaped (MT.toCSV, #230): a ' put before a leading =, +,
// -, @, tab or carriage return (after any white space, #599), so that a spreadsheet doesn't run it as a formula. Read back it
// is the value it was, so a gapped sequence (-----ACGT) or a code such as -01 that went out in a
// table comes back the same (#180). A cell that really started with ' before one of those loses
// it, which is the price of the round trip.
const ESCAPED = /^'(?:\s*[=+\-@]|[\t\r])/;
export const unescapeCell = text => typeof text === 'string' && ESCAPED.test(text) ? text.slice(1) : text;

// Types a row's cells in place, except those of the columns in `keep` (the ID
// columns, whose 007 and 1E3 are names, #219), which are only unescaped. Returns the row.
export function typeRow(row, keep = []) {
  for (const key of Object.keys(row)) {
    const text = unescapeCell(row[key]);
    // eslint-disable-next-line eqeqeq -- field names arrive from menus and files; a number and its text name the same column
    row[key] = keep.some(field => field == key) ? text : typeCell(text);
  }
  return row;
}

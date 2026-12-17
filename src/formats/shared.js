// @ts-check
// Helpers the format modules share (#337). Nothing here reads or writes the
// session, `temp`, `MT` or the page: a format is a function of its contents.
// Papa and XLSX are the bundles' globals, looked up when called so that Node
// tests can set them first.
import { zipDirectory } from '../zip-directory.js';
import { zipProblem } from '../zip-limits.js';

// An ID as the app keeps it: text, without the spaces around it. This is also
// MT.cleanID (src/common.js), which every loaded ID goes through, so that one ID
// from two files is one node.
export const cleanID = id => id == null ? '' : String(id).trim();

// Counts one node ID of a file. `seen` is the IDs the file has given so far and
// `tally` the file's { blanks, duplicates }: a blank ID is no node, and a repeat is
// counted (the caller merges it into the first node with that ID). Returns the ID,
// or null when it is blank (#219).
export function claimId(value, seen, tally) {
  const id = cleanID(value);
  if (id === '') { tally.blanks++; return null; }
  if (seen.has(id)) tally.duplicates++;
  seen.add(id);
  return id;
}

export const delimiterNames = { ',': 'comma', '\t': 'tab', ';': 'semicolon', '|': 'bar' };
export const blankCell = c => c == null || ('' + c).trim() === '';
export const isNumber = c => !blankCell(c) && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$|^[+-]?0?,\d+$/.test(('' + c).trim());
// A cell as a name: without the spaces and quotes around it
export const cleanCell = c => blankCell(c) ? '' : ('' + c).replace(/^[\s"']+|[\s"']+$/g, '');

// Why a text cannot be read at all, or '' when it can: it is empty, or it is binary (a picture or
// a document renamed .csv), which reads as text with NULs and replacement characters (#430).
// Anything but a string (a spreadsheet's bytes) is left to its own reader.
export function textProblem(contents) {
  if (typeof contents !== 'string') return '';
  if (contents.trim() === '') return 'The file is empty.';
  const sample = contents.slice(0, 4096);
  const odd = (sample.match(/[\u0000-\u0008\u000e-\u001f\ufffd]/g) || []).length;
  return sample.includes('\u0000') || odd > 0.05 * sample.length ? 'This isn\u2019t a text file.' : '';
}

// The start of a text up to the end of its nth line (all of it when it has no more). Papa
// Parse splits the whole of a text into lines even when asked for only its first few rows,
// which held the page for over a second on a 40 MB link list, so what reads a file's first
// rows reads this instead (#482). Rows are fewer than lines only where a quoted cell holds
// a line break, so callers ask for a few times the rows they want.
export function firstLines(text, n) {
  let at = -1;
  for (let i = 0; i < n; i++) {
    const next = text.indexOf('\n', at + 1);
    if (next < 0) return text;
    at = next;
  }
  return text.slice(0, at + 1);
}

// How many lines of a text hold something besides spaces, counting no further than
// `most` + 1: a caller that compares the count with a small number needn't count the
// lines of a huge file (#482). (Lines end at \r\n, \r or \n.)
export function countLines(text, most = Infinity) {
  const ends = /\r\n|\r|\n/g;
  let count = 0, from = 0;
  for (;;) {
    const match = ends.exec(text);
    const end = match ? match.index : text.length;
    if (text.slice(from, end).trim() !== '' && ++count > most) return count;
    if (!match) return count;
    from = ends.lastIndex;
  }
}

// The first rows of a delimited text, and the delimiter they were read with (a comma
// unless the rows say it is a tab, semicolon or bar). `usable` is false for what
// cannot be a table of columns: fewer than two rows, or one column.
export function tableSample(text) {
  const sample = Papa.parse(firstLines(text, 240), { preview: 60, skipEmptyLines: 'greedy', delimitersToGuess: [',', '\t', ';', '|'] });
  const delimiter = sample.meta.delimiter && delimiterNames[sample.meta.delimiter] ? sample.meta.delimiter : ',';
  const rows = sample.data;
  return { delimiter, rows, usable: rows.length >= 2 && rows[0].length >= 2 };
}

// A workbook (.xlsx) is a zip, and SheetJS inflates all of it, so a small workbook that
// declares a huge unzipped size could freeze the page (#596). Its central directory is read
// first, and the same declared-size and total limits as a .zip's apply (#404). Returns the
// reason it is refused, or null. Bytes that are not a zip (an old .xls, say) are left to SheetJS.
// `name` is the file's name, for the message.
export function workbookProblem(contents, name = 'the workbook') {
  const bytes = contents instanceof ArrayBuffer ? new Uint8Array(contents) : ArrayBuffer.isView(contents) ? new Uint8Array(contents.buffer, contents.byteOffset, contents.byteLength) : null;
  if (!bytes || bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) return null;
  let entries;
  try {
    entries = zipDirectory(bytes).filter(entry => !entry.dir);
  } catch (error) {
    // A workbook whose zip cannot be read cannot have its sizes checked, so it is refused too
    return '"' + name + '" could not be opened: ' + (error && error.forUser ? error.message : 'it is not a readable workbook') + '.';
  }
  return zipProblem(name, entries);
}

// SheetJS's read of a workbook's bytes, after workbookProblem has allowed them. Throws an
// error marked forUser when the workbook is refused.
export function readWorkbook(contents, name = 'the workbook') {
  const problem = workbookProblem(contents, name);
  if (problem) throw Object.assign(new Error(problem), { forUser: true });
  return XLSX.read(contents, { type: 'array' });
}

const readBook = workbook => workbook instanceof ArrayBuffer || ArrayBuffer.isView(workbook) ? readWorkbook(workbook) : workbook;

// A workbook's sheets as the Files view offers them (#307): `usable` are the names of the
// sheets that hold something and are not hidden, in the workbook's order; `hidden` and `empty`
// are the names of those skipped. `workbook` is what XLSX.read gave, or the bytes to read.
export function sheetChoices(workbook) {
  const book = readBook(workbook);
  const props = (book.Workbook && book.Workbook.Sheets) || [];
  /** @type {{ usable: string[], hidden: string[], empty: string[] }} */
  const result = { usable: [], hidden: [], empty: [] };
  (book.SheetNames || []).forEach((name, i) => {
    const sheet = book.Sheets[name];
    // (Hidden is 1, and "very hidden" 2: Excel shows neither)
    if (props[i] && props[i].Hidden) result.hidden.push(name);
    else if (!sheet || !sheet['!ref'] || !Object.keys(sheet).some(key => key[0] !== '!')) result.empty.push(name);
    else result.usable.push(name);
  });
  return result;
}

// The sheet of a workbook to read: the one named, when the workbook has it, or else the first
// that is shown and holds something, or else the first (#307). The name comes from a file or a
// saved session, so it is looked up among the sheets' names, never as any other property.
export function pickSheet(workbook, name) {
  const names = workbook.SheetNames || [];
  if (typeof name === 'string' && names.includes(name)) return workbook.Sheets[name];
  const usable = sheetChoices(workbook).usable;
  return workbook.Sheets[usable.length ? usable[0] : names[0]];
}

// A sheet of a spreadsheet (an ArrayBuffer), as the objects of its rows: the one named, or the
// first with something in it (see pickSheet)
export function sheetRows(contents, name) {
  const workbook = readWorkbook(contents);
  const sheet = pickSheet(workbook, name);
  return sheet ? XLSX.utils.sheet_to_json(sheet, { raw: false, dateNF: 'yyyy-mm-dd' }) : [];
}

// A sheet of a spreadsheet (see pickSheet) as CSV text, which the table parsers read as they
// read a CSV file. Throws when the workbook has no sheets. Dates are formatted only
// when asked, as a matrix's are.
export function sheetText(contents, { dates = false, sheet: name = undefined } = {}) {
  const workbook = readWorkbook(contents);
  const sheet = pickSheet(workbook, name);
  if (!sheet) throw new Error('the workbook has no sheets');
  return XLSX.utils.sheet_to_csv(sheet, dates ? { rawNumbers: true, dateNF: 'yyyy-mm-dd' } : { rawNumbers: true });
}

// The first few rows of a file, for the Files view to show before it is loaded (#292): `rows`
// (arrays of cells, as text) when it is a table, or `lines` of text when it is not. Only the
// start of the file is read, and long cells and lines are cut, so a huge file costs no more
// than a small one. options: delimiter, table (whether to read it as a table), sheet (the
// sheet's name, for a spreadsheet's bytes), count (how many rows, 6 by default) and columns (how
// many columns, 12 by default; the Files view asks for more and scrolls them, #552).
export function previewRows(contents, { delimiter = ',', table = true, sheet = undefined, count = 6, columns = 12 } = {}) {
  const cut = (value, n) => { const text = value == null ? '' : String(value); return text.length > n ? text.slice(0, n - 1) + '…' : text; };
  const fit = rows => rows.slice(0, count).map(r => r.slice(0, columns).map(c => cut(c, 40)));
  if (typeof contents !== 'string') {
    const workbook = readBook(contents);
    const chosen = pickSheet(workbook, sheet);
    if (!chosen || !chosen['!ref']) return { rows: [] };
    const range = XLSX.utils.decode_range(chosen['!ref']);
    range.e.r = Math.min(range.e.r, range.s.r + count - 1);
    range.e.c = Math.min(range.e.c, range.s.c + columns - 1);
    return { rows: fit(XLSX.utils.sheet_to_json(chosen, { header: 1, raw: false, range, defval: '', dateNF: 'yyyy-mm-dd' })) };
  }
  // (Enough of the start for a hundred wide rows (#552); Papa stops reading at count rows)
  const start = contents.replace(/^﻿/, '').slice(0, Math.max(20000, count * 4000));
  if (table) return { rows: fit(Papa.parse(start, { delimiter, preview: count, skipEmptyLines: 'greedy' }).data) };
  return { lines: start.split(/\r\n|\r|\n/).filter(l => l.trim() !== '').slice(0, count).map(l => cut(l, 120)) };
}

// Whether a file's extension says it is a spreadsheet
export const isSheet = extension => extension === 'xlsx' || extension === 'xls';

// A module loaded on first use (Refs #421), with a message a person can act on when it can't be:
// offline, a reader never used online isn't in the service worker's cache
export const loadModule = promise => promise.catch(error => {
  console.error(error);
  throw new Error("the part of MicrobeTrace that reads it couldn't be loaded; check your connection and try again");
});

// The names of what MicrobeTrace writes on a node or a link itself: its identity, its
// bookkeeping (index, flags, cluster, degree, where it came from) and the aligner's working
// fields. A loaded column of one of these names was overwritten, or overwrote ours: a `cluster`
// column held our component numbers, and a `selected` column of "no" selected every node
// (#581). Such a column is kept under another name (`ownName`), and the load says so. The
// node and link skeletons' fields (MT.dataSkeleton) are all here; a unit test checks it.
// A link's `directed` is not: a file's `directed` column is how a file says a link has a
// direction, which the readers of graph files give it too.
export const NODE_OWN = new Set(['_id', 'index', 'selected', 'cluster', 'visible', 'degree', 'origin', 'seq', '_seq', '_seqInt', '_padding', '_score', '_cigar']);
export const LINK_OWN = new Set(['source', 'target', 'index', 'visible', 'cluster', 'origin', 'nn', 'unmeasured']);

// Renames loaded columns that would collide with the item's own fields: `cluster` is kept as
// `cluster (file)`, or `cluster (file 2)` when the file has that name too. `own` is the set of
// names to move aside and `keep` the columns that are what they name (the chosen ID column).
// Returns rename(key, row), the name to store a column under, and `renamed`, the
// [from, to] pairs it made, in the order met.
export function columnRenamer(own, keep = []) {
  const names = new Map(), renamed = [];
  const rename = (key, row) => {
    // eslint-disable-next-line eqeqeq -- field names arrive from menus and files; a number and its text name the same column
    if (!own.has(key) || keep.some(k => k == key)) return key;
    let name = names.get(key);
    if (name === undefined) {
      const taken = n => (row && Object.prototype.hasOwnProperty.call(row, n)) || [...names.values()].includes(n);
      name = `${key} (file)`;
      for (let i = 2; taken(name); i++) name = `${key} (file ${i})`;
      names.set(key, name);
      renamed.push([key, name]);
    }
    return name;
  };
  return { rename, renamed };
}

// What the loading log says of the columns that were renamed
export const renamedNote = renamed => renamed.length
  ? `${renamed.length === 1 ? 'A column was' : renamed.length + ' columns were'} renamed, because MicrobeTrace uses ${renamed.length === 1 ? 'its name' : 'their names'} for its own fields: ${renamed.map(([from, to]) => `${from} is now ${to}`).join(', ')}.`
  : '';

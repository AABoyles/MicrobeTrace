// @ts-check
import Papa from '../vendor/papaparse.mjs';
import { debugTime, serve, textOf } from './serve.js';
import { parseDistance } from '../src/distance-value.js';
import { isMatrixHeader } from '../src/matrix-header.js';

// (The distance reader is shared with the link lists, in src/distance-value.js (#422).)

// An ID: trimmed, and stripped of stray quotes
const clean = v => v == null ? "" : ("" + v).replace(/^[\s"']+|[\s"']+$/g, "");

// The first ID named more than once (a blank ID does not count), or null
const firstRepeat = ids => {
 const seen = new Set();
 for (const id of ids) {
  if (id === "") continue;
  if (seen.has(id)) return id;
  seen.add(id);
 }
 return null;
};

// Whether a row is blank: an empty line, or only empty cells
const blank = row => !row || row.every(c => c == null || ("" + c).trim() === "");

// Reads a distance matrix's CSV text into links and node IDs: { data: { links, nodes,
// unparseable, example, asymmetric, asymmetricExample } }, or { error } with the reason the file is not a usable
// matrix. Papa Parse reads a string synchronously, in chunks of chunkSize characters if
// it is given (a test makes it small, as a large file's is, to check the chunks join up).
//
// A pair can be given in both directions, and the two can differ. Each pair becomes one
// link, with the smaller of the two distances (the closer relationship is the one that
// should not be hidden), and asymmetric counts the pairs whose directions differed (#411).
export function parseCsvMatrix(text, chunkSize) {
 let reply = null;
 const resolve = r => { reply = r; };
 const links = [];
 let nodeIDs = null;        // the IDs, in order
 let square = null;         // true: IDs across a header row; false: IDs down the first column only
 let rows = [];             // rows kept until the IDs are known (a matrix without a header row)
 let pending = [];          // the first rows, held until the shape is decided (#594)
 let rowIDs = [];           // the ID of each row, in order
 let unparseable = 0, example = null;
 let failed = false;
 let decimalComma = false;  // the delimiter is not a comma, so "1,5" is 1.5 (#422)
 const index = new Map();   // an ID's number, so a pair has a numeric key
 const placed = new Map();  // a pair's key -> its link's place in links
 let asymmetric = 0, asymmetricExample = null;

 const fail = message => {
  if (failed) return;
  failed = true;
  resolve({ error: message });
 };

 // A data row: against the IDs when the matrix has a header, else kept until the IDs are
 // known from the first column
 const consume = row => {
  if (square) {
   const id = clean(row[0]);
   rowIDs.push(id);
   addRow(id, row);
  } else rows.push(row);
 };

 // The shape is read once, from the first row (#594): an empty corner, a label whose
 // names match the rows, or mostly names rather than distances, mark the header (IDs
 // across the top) of a square or triangular matrix. Otherwise there is no header and
 // the IDs are the first column. The header rule is shared with format detection.
 const decideShape = () => {
  const [first, ...following] = pending;
  pending = [];
  square = isMatrixHeader(first, following, { decimalComma });
  if (square) nodeIDs = first.slice(1).map(clean);
  else rows.push(first);
  for (const row of following) consume(row);
 };

 // One row against the IDs: its ID, and its cells, the first after the ID being
 // the first ID's
 const addRow = (source, row) => {
  if (source === "") return;
  for (let j = 1; j < row.length; j++) {
   const target = nodeIDs[j - 1];
   if (target === undefined || target === "" || source === target) continue;
   const v = parseDistance(row[j], { decimalComma });
   if (v === null) continue;  // an empty cell is no distance, and must not overwrite one
   if (v !== v) {
    unparseable++;
    if (example === null) example = "" + row[j];
    continue;
   }
   // IDs are numbered as they are met; a key of two numbers below 2^26 is exact
   if (!index.has(source)) index.set(source, index.size);
   if (!index.has(target)) index.set(target, index.size);
   const a = index.get(source), b = index.get(target);
   const key = a < b ? a * 67108864 + b : b * 67108864 + a;
   const at = placed.get(key);
   if (at === undefined) {
    placed.set(key, links.length);
    links.push({ source: source, target: target, distance: v });
   } else if (links[at].distance !== v) {
    // (Two NaN-free values: a distance that is Infinity equals itself)
    asymmetric++;
    if (asymmetricExample === null) asymmetricExample = { source: source, target: target, first: links[at].distance, second: v };
    if (v < links[at].distance) links[at].distance = v;
   }
  }
 };

 Papa.parse(text, {
  skipEmptyLines: "greedy",
  chunkSize,
  chunk: function(result) {
   if (failed) return;
   if (result.meta && result.meta.delimiter !== undefined) decimalComma = result.meta.delimiter !== ",";
   for (const row of result.data) {
    if (blank(row)) continue;
    if (square === null) {
     // The shape is read once, from the first row and the two after it (#594)
     pending.push(row);
     if (pending.length === 3) decideShape();
     continue;
    }
    consume(row);
   }
  },
  complete: function() {
   if (failed) return;
   if (square === null) {
    if (!pending.length) return fail("it has no rows");
    decideShape();
   }
   if (!square) {
    // Row i is node i; either triangle, or all of it, may be filled
    nodeIDs = rows.map(r => clean(r[0]));
    rowIDs = nodeIDs;
    rows.forEach((row, i) => addRow(nodeIDs[i], row));
    rows = [];
   }
   // Each ID names one node: once in the header, and once per row. A repeat would give
   // two nodes the same distances, so the file is refused. A header ID with no row means
   // the file was cut off before that row (#172).
   if (square) {
    const repeatedHeader = firstRepeat(nodeIDs);
    if (repeatedHeader !== null) return fail(`it names "${repeatedHeader}" more than once`);
   }
   const repeatedRow = firstRepeat(rowIDs);
   if (repeatedRow !== null) return fail(`it has more than one row for "${repeatedRow}"`);
   if (square) {
    const withRows = new Set(rowIDs);
    const missing = nodeIDs.find(id => id !== "" && !withRows.has(id));
    if (missing !== undefined) return fail(`it has no row for "${missing}", so it may be cut off`);
   }
   const nodes = nodeIDs.filter(id => id !== "");
   if (!nodes.length) return fail("it names no nodes");
   resolve({ data: { links: links, nodes: nodes, unparseable: unparseable, example: example, asymmetric: asymmetric, asymmetricExample: asymmetricExample } });
  },
  error: err => fail((err && err.message) || "it could not be parsed")
 });
 return reply;
}

// Sent the file's text, or the File it was read from (#482)
export async function handle(data, post) {
 let start = Date.now();
 const reply = parseCsvMatrix(await textOf(data));
 if (reply.error) return post(reply);
 debugTime('CSV Matrix Parse', start);
 start = Date.now();
 post({ data: reply.data, start: start });
}

serve(handle);

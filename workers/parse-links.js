// @ts-check
import Papa from '../vendor/papaparse.mjs';
import { serve, textOf } from './serve.js';
import { typeRow } from './cells.js';

// Reads a link list's CSV text into rows, off the main thread (#253).
// Takes { text, delimiter, field1, field2 } and gives { rows, fields } (the rows are
// cloned across, not serialised), or { error }. The two ID columns are kept as text:
// 007 and 1E3 are names (#219); the others are typed as cells.js says (#410).
// Spreadsheets are still read on the main thread (the XLSX library is in a bundle
// the page loads, not something a worker imports).
// Papa Parse reads a string synchronously, so the reply is ready when parse returns.
export function parseLinks({ text, delimiter, field1, field2 }) {
 let reply = null;
 Papa.parse(text, {
  delimiter: delimiter || ",",
  header: true,
  skipEmptyLines: true,
  complete: results => { reply = { rows: results.data.map(row => typeRow(row, [field1, field2])), fields: results.meta.fields || [] }; },
  error: err => { reply = { error: (err && err.message) || "it could not be parsed" }; }
 });
 return reply;
}

// The text may be sent as the File it was read from (#482)
export async function handle(data, post) {
 post(parseLinks({ ...data, text: await textOf(data.text) }));
}

serve(handle);

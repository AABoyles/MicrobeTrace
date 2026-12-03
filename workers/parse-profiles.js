// @ts-check
import Papa from '../vendor/papaparse.mjs';
import { serve, textOf } from './serve.js';
import { readTable } from '../src/formats/profile.js';

// Reads an allele profile table's text off the main thread (#305): a table of 2,000 isolates
// by 3,000 loci is six million cells. Takes { text, delimiter, idColumn } and gives what
// readTable (src/formats/profile.js) gives, or { error }.
export function parseProfiles({ text, delimiter, idColumn }) {
  const table = Papa.parse(String(text).replace(/^﻿/, ''), { delimiter: delimiter || '', skipEmptyLines: 'greedy' });
  if (!table.data.length && table.errors.length) return { error: table.errors[0].message || 'it could not be parsed' };
  return readTable(table.data, { idColumn: idColumn === 'None' ? undefined : idColumn });
}

// The text may be sent as the File it was read from (#482)
export async function handle(data, post) {
  post(parseProfiles({ ...data, text: await textOf(data.text) }));
}

serve(handle);

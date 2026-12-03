// @ts-check
import Papa from '../vendor/papaparse.mjs';
import { serve, textOf } from './serve.js';
import { detectFormat } from '../src/formats/index.js';

// What a large file is, read from the File in a worker (#482), so that the page never reads
// the whole of its text as it is added: detection is what the Files view would do on the page
// (detectFormat, src/formats/index.js), from the same text. Takes { file, name } (the File, or
// its text, and its name as the Files view keeps it) and gives { kind, delimiter }.
// (The formats read Papa Parse as a global, as the page has it.)
/** @type {any} */ (globalThis).Papa = Papa;

export async function handle({ file, name }, post) {
  const { kind, delimiter } = detectFormat(await textOf(file), name);
  post({ kind: kind || null, delimiter });
}

serve(handle);

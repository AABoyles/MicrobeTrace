// @ts-check
// GenBank and EMBL as files to read (#308): what the Files view needs to know before it reads
// one, so that the page fetches the reader (genbank.js) only when a file of this kind is read
// (Refs #421). See genbank.js for the format.
import { loadModule } from './shared.js';

export const name = 'genbank';
export const label = 'GenBank or EMBL';
export const button = 'GenBank/EMBL';
export const extensions = ['gb', 'gbk', 'gbff', 'genbank', 'embl'];
export const carries = ['node', 'fasta'];

export const matchName = extension => extensions.includes(extension);

export const GENBANK_START = /^LOCUS {2,}\S/;
// "ID   X56734; SV 1; linear; ..." (a CSV header "ID,..." or "ID   x" without a ";" is not)
export const EMBL_START = /^ID {2,}[^\s;,]+;/;

const firstLine = text => /^[\s﻿]*([^\r\n]*)/.exec(text.slice(0, 2000))?.[1] || '';

export const detect = (text, fileName = '') => {
  const first = firstLine(text);
  if (GENBANK_START.test(first) || EMBL_START.test(first)) return true;
  return extensions.includes(fileName.split('.').pop().toLowerCase()) && /^(LOCUS|ID)\s/.test(first);
};

export const load = () => loadModule(import('./genbank.js'));
// (The reader takes the options it needs of what the Files view passes)
export const parse = async (contents, options) => (/** @type {any} */ (await load())).parse(contents, options);

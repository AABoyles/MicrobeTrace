import { debugTime, serve } from './serve.js';

const isblank = /^\s*$/;

// A header's ID (its first word) and description (the rest, if any) (#412)
export function headerOf(header) {
 const space = header.search(/\s/);
 if (space < 0) return { id: header };
 return { id: header.slice(0, space), description: header.slice(space).trim() };
}

// Parses FASTA text into [{id, seq}], with a `description` too where the header
// has one. Tolerates a UTF-8 BOM, CRLF line endings, and blank or ';' comment
// lines anywhere (#223); sequence lines before the first header are ignored.
// A header's ID is its first word and the rest is its description, as NCBI and
// GISAID write them (>MN908947.3 Severe acute respiratory syndrome ...), so that
// the ID matches the accession a node or link list names (#412). But where the
// first words would give two sequences one ID that their whole headers keep apart
// (>Sample 1 and >Sample 2), the file names its sequences by whole headers, and
// they are kept whole, with no descriptions, rather than merged into one node.
export function parseFasta(text){
 let seqs = [], currentSeq = null;
 if(text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
 let lines = text.split(/[\r\n]+/g);
 let n = lines.length;
 for(let i = 0; i < n; i++){
  let line = lines[i].trim();  // issue 189, 190
  if(isblank.test(line) || line[0] === ';') continue;
  if(line[0] === '>'){
   if(currentSeq) seqs.push(currentSeq);
   currentSeq = { header: line.slice(1).trim(), seq: '' };
  } else if(currentSeq){
   currentSeq.seq += line.toUpperCase();
  }
 }
 if(currentSeq) seqs.push(currentSeq);
 const split = seqs.map(({ header }) => headerOf(header));
 // Kept whole where first words would name as one two records whose whole headers differ
 const headers = new Map();
 let apart = false;
 split.forEach(({ id }, i) => {
  if (!headers.has(id)) headers.set(id, seqs[i].header);
  else if (headers.get(id) !== seqs[i].header) apart = true;
 });
 return seqs.map(({ header, seq }, i) => apart ? { id: header, seq } : { ...split[i], seq });
}

export function handle(text, post) {
 let start = Date.now();
 let seqs = (!text || text.length === 0) ? [] : parseFasta(text);   // an empty file still answers (#222)
 debugTime('FASTA Parse', start);
 start = Date.now();
 post({ nodes: seqs, start: start });
}

serve(handle);

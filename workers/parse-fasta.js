// @ts-check
import { debugTime, isBlob, serve } from './serve.js';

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
 if(text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
 const reader = fastaReader();
 const lines = text.split(/[\r\n]+/g);
 for(let i = 0; i < lines.length; i++) reader.line(lines[i]);
 return reader.end();
}

// parseFasta of a File or Blob, read as a stream a line at a time (#482), so that the
// file's text is never held whole, only its sequences. A line split between two chunks
// is joined up; a \r\n split between them makes a blank line, skipped as all blank
// lines are. (The decoder drops a byte order mark.)
export async function parseFastaBlob(blob){
 const chunks = blob.stream().pipeThrough(new TextDecoderStream()).getReader();
 const reader = fastaReader();
 let rest = '';
 for(;;){
  const { done, value } = await chunks.read();
  if(done) break;
  const lines = (rest + value).split(/[\r\n]+/g);
  rest = lines.pop();
  for(let i = 0; i < lines.length; i++) reader.line(lines[i]);
 }
 reader.line(rest);
 return reader.end();
}

// What parseFasta does with each line: line(text) for each, then end() for the records
function fastaReader(){
 const seqs = [];
 let currentSeq = null;
 return {
  line(text){
   const line = text.trim();  // issue 189, 190
   if(isblank.test(line) || line[0] === ';') return;
   if(line[0] === '>'){
    if(currentSeq) seqs.push(currentSeq);
    currentSeq = { header: line.slice(1).trim(), seq: '' };
   } else if(currentSeq){
    currentSeq.seq += line.toUpperCase();
   }
  },
  end(){
   if(currentSeq) seqs.push(currentSeq);
   return records(seqs);
  }
 };
}

// [{ header, seq }] as [{ id, seq, description? }], named as parseFasta says
function records(seqs){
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

// Sent the file's text, or the File it was read from (#482)
export async function handle(data, post) {
 let start = Date.now();
 const seqs = isBlob(data) ? await parseFastaBlob(data) :
  (!data || data.length === 0) ? [] : parseFasta(data);   // an empty file still answers (#222)
 debugTime('FASTA Parse', start);
 start = Date.now();
 post({ nodes: seqs, start: start });
}

serve(handle);

import { debugTime, serve } from './serve.js';

const isblank = /^\s*$/;

// Parses FASTA text into [{id, seq}]. Tolerates a UTF-8 BOM, CRLF line endings,
// and blank or ';' comment lines anywhere (#223); sequence lines before the
// first header are ignored.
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
   currentSeq = {
    id: line.slice(1).trim(),
    seq: ''
   };
  } else if(currentSeq){
   currentSeq.seq += line.toUpperCase();
  }
 }
 if(currentSeq) seqs.push(currentSeq);
 return seqs;
}

export function handle(text, post) {
 let start = Date.now();
 let seqs = (!text || text.length === 0) ? [] : parseFasta(text);   // an empty file still answers (#222)
 debugTime('FASTA Parse', start);
 start = Date.now();
 post({ nodes: seqs, start: start });
}

serve(handle);

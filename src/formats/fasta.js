// @ts-check
import { claimId } from './shared.js';
import { sniff } from './phylip.js';

// FASTA: sequences, each under a ">" line (#337).
export const name = 'fasta';
export const label = 'FASTA';
export const extensions = ['fasta', 'fas', 'fa'];

// What the file is called, when its contents do not say: "fas" anywhere in the extension
export const matchName = extension => extension.indexOf('fas') > -1;

// FASTA starts with ">"; a PHYLIP alignment is read as FASTA too (#304), see phylip.js
export const detect = text => text.trimStart().startsWith('>') || sniff(text) === 'alignment';

// The nodes of a FASTA file. `sequences` are its records, [{ id, seq, description }],
// read by the FASTA worker (workers/parse-fasta.js), which this module does not
// duplicate; the rest is plain logic. Returns { nodes, fields, ids, total, blanks,
// duplicates, problem }: `problem` says why the file holds nothing, `ids` is the IDs
// the file gave, and `fields` the node fields it adds (a header's description, #412).
export function parse(contents, { sequences, origin }) {
  const result = { nodes: [], fields: [], ids: new Set(), total: sequences.length, blanks: 0, duplicates: 0 };
  if (!sequences.length) {
    result.problem = 'it holds no sequences (a sequence starts with a ">" line)';
    return result;
  }
  for (const record of sequences) {
    if (!record) continue;
    const id = claimId(record.id, result.ids, result);
    if (id === null) continue;
    const node = { _id: id, seq: record.seq, origin };
    if (record.description) node.description = record.description;
    result.nodes.push(node);
  }
  if (result.nodes.some(node => 'description' in node)) result.fields.push('description');
  return result;
}

// A node's FASTA header, without the ">": its ID, then its description, if it has
// one, so that a file read in and written out keeps its headers (#412). The
// description goes on one line, whatever it holds.
export function header(node) {
  const description = node.description == null ? '' : String(node.description).replace(/\s+/g, ' ').trim();
  return description ? node._id + ' ' + description : String(node._id);
}

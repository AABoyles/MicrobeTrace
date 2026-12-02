// @ts-check
import * as fasta from './fasta.js';
import * as mega from './mega-file.js';
import * as vcf from './vcf.js';
import * as microreact from './microreact-file.js';
import * as genbank from './genbank-file.js';
import * as auspice from './auspice-file.js';
import * as graphml from './graphml-file.js';
import * as gexf from './gexf.js';
import * as gml from './gml.js';
import * as nexus from './nexus-file.js';
import * as newick from './newick.js';
import * as mstree from './mstree-file.js';
import * as matrix from './matrix.js';
import * as profile from './profile-file.js';
import * as nodes from './nodes.js';
import * as links from './links.js';
import { delimiterNames, isSheet, sheetText, tableSample } from './shared.js';

// The file formats MicrobeTrace reads, one module each (#337). To add a format, write
// its module and list it here; the Files view finds it by name and by contents.
//
// A format module exports:
//   name        what the Files view calls the kind ('fasta', 'link', ...)
//   label       its human name in messages ('a link list')
//   extensions  the file extensions it usually has
//   matchName(extension, fileName)  whether the file's name says it is this kind
//   detect(text, fileName, table)   (optional) whether the contents are this kind;
//                                   `table()` gives the sample of the text's rows
//   parse(contents, options)        (optional) the file as plain data, with no reads or
//                                   writes of the session, `temp` or the page
// What is listed here loads with the page, so a large reader is kept apart from its format:
// NAME-file.js holds what is needed before a file is read (the name, label, kinds, matchName and
// a cheap, synchronous detect), and its parse loads the reader, NAME.js, with import() and runs
// it, so that the page fetches a reader only when a file of its kind is read (Refs #421). Such a
// parse returns a promise, and `load()` resolves to the reader itself, which re-exports the
// descriptor. (FASTA, Newick, matrices and node and link lists are small, and load with the page.)
// Detection tries the formats in this order, so a more particular one comes first; the
// last, the link list, is what a file is when no other fits.
//
// A composite format holds more than one kind of data in one file: sequences and their
// metadata (GenBank, EMBL), a tree and its nodes' values (Auspice JSON), trees, alignments and
// distances (Nexus) (#308, #309, #310, #316). Such a module also exports
//   carries     the kinds it can hold, of 'newick', 'matrix', 'link', 'node', 'fasta' and 'profile'.
//               Exporting it is what makes a format composite. The file is loaded among the
//               others at the place of the first of these in the load order (newick, matrix,
//               link, node, fasta, profile).
//   button      (optional) the short name on the file row's kind button ('GenBank'); the
//               label is used when there is none
//   listTrees   (optional) for a format whose files may hold several trees (Nexus, Microreact):
//               listTrees(contents) returns { count, shown: [{ index, name }] } at once and
//               cheaply (a posterior may hold tens of thousands of trees): how many trees the
//               file holds, and the first few and last few by index (from 0) and name. When
//               count is 2 or more, the file's row in the Files view has a Tree menu, and the
//               choice, file.tree (an index from 0, saved with the session), reaches parse as
//               options.tree. Without a choice, or with the first, parse reads the first tree.
//               parse throws when there is no tree of that index, and warns that it read one of
//               several (#316, #310).
// and its parse(contents, { origin, metric, fileName, tree }) returns, or resolves to, an object
// of parts, each optional (but one at least), in the shapes the single-kind readers take:
//   tree        Newick text: read as a Newick file is (its leaves are nodes, the distances
//               along it links, and it is the tree the Phylogenetic Tree view draws)
//   matrix      a distance matrix as CSV text: read as a matrix file is
//   links       [{ source, target, distance?, ...fields }]: read as a link list's rows, the
//               distance stored under the distance metric
//   nodes       [{ _id, seq?, ...fields }]: read as a node list's rows, _id the ID
//   sequences   [{ id, seq, description? }]: read as a FASTA file's records are
//   profiles    { loci: [name], rows: [{ id, calls: [call] }] }: allele profiles, read as an
//               allele profile table's are (src/formats/profile.js, #305): each row a node, and
//               the distances between them computed from the calls (src/alleles.js). A call
//               is text or a number; the missing-call codes are those of src/alleles.js.
//   warnings    [text]: told to the user, as a tree's warnings are
// It throws an Error whose message says what is wrong when the file cannot be read. A field's
// value is text, a number or true/false (a list of those is joined with "; ", anything else is
// dropped), and "__proto__" is never a field; see readParts in composite.js, which checks the
// parts. The Files view merges the parts in the load order, each as a file of its kind, all
// under the one file's name: its place in the file list ranks every value it gives, so where
// files disagree about a node, the top file's values win as usual. A composite file has no
// columns to choose, so its row shows none.
/** @type {{ name: string, matchName?: (extension: string, fileName?: string) => boolean, detect?: (text: string, fileName: string, table: () => any) => boolean }[]} */
export const formats = [fasta, vcf, nexus, mega, genbank, auspice, microreact, graphml, gexf, gml, mstree, newick, matrix, profile, nodes, links];

export const formatByName = name => formats.find(format => format.name === name);

// The order the Files view loads the kinds of file in, and where a file of a format falls in
// it: a composite one at the first kind it carries (see above)
export const LOAD_ORDER = ['newick', 'matrix', 'link', 'node', 'fasta', 'profile'];
export function loadRank(name) {
  const format = /** @type {any} */ (formatByName(name));
  const kinds = format && Array.isArray(format.carries) ? format.carries : [name];
  const ranks = kinds.map(kind => LOAD_ORDER.indexOf(kind)).filter(i => i > -1);
  return ranks.length ? Math.min(...ranks) : LOAD_ORDER.length;
}
export const isComposite = name => { const format = /** @type {any} */ (formatByName(name)); return !!(format && Array.isArray(format.carries)); };

// What a file is, from what it holds rather than what it is called (#267): FASTA starts
// with ">", a Newick tree is parenthesised, a distance matrix is a square or triangular
// table whose header row repeats its first column, a node list has an ID column and no
// Source and Target. Returns { kind, delimiter }: the delimiter of a table (a comma, tab,
// semicolon or bar) and the format's name, or no kind when the contents say none (the
// name of the file then decides, see guessByName). The kind is a guess.
// `contents` is text, or the bytes of a spreadsheet when the extension says so; `sheet` names
// the sheet to read (the first with something in it, when it is not given, #307).
export function detectFormat(contents, fileName = '', { sheet = undefined } = {}) {
  const extension = fileName.split('.').pop().toLowerCase();
  let text = contents;
  if (isSheet(extension)) {
    try {
      text = sheetText(contents, { sheet });
    } catch {
      return { delimiter: ',' };
    }
  }
  if (typeof text !== 'string') return { delimiter: ',' };
  text = text.replace(/^﻿/, '');
  let sample = null;
  const table = () => sample || (sample = tableSample(text));
  for (const format of formats) {
    if (!format.detect || !format.detect(text, fileName, table)) continue;
    // FASTA and trees are not tables, so they have no delimiter of their own
    return { kind: format.name, delimiter: format === fasta || format === mega || format === newick || /** @type {any} */ (format).carries ? ',' : table().delimiter };
  }
  return { delimiter: table().delimiter };
}

// What a file's name says it is, when its contents say nothing: the first format that
// matches its name, or a link list.
export function guessByName(fileName, extension = fileName.split('.').pop().toLowerCase()) {
  return (formats.find(format => format.matchName(extension, fileName)) || links).name;
}

export { delimiterNames };

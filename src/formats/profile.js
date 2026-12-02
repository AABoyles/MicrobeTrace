// @ts-check
import { claimId, cleanID, pickSheet } from './shared.js';
import { alleleCall, isAlleleLike } from '../allele-calls.js';

// An allele profile table (cgMLST or wgMLST, #305): a row for each isolate, an ID column, and a
// column for each locus holding the isolate's allele call there, as chewBBACA
// (results_alleles.tsv), BioNumerics, SeqSphere, EnteroBase and PubMLST export them. The
// distances between isolates are computed from the calls after the load (src/alleles.js); the
// loci are not kept as node fields, so a table of 3,000 loci doesn't swamp the menus.
// What the Files view knows of the format before it reads a file is in profile-file.js, so that
// this module loads only when a file is read (Refs #421)
export { name, label, extensions, matchName, ID_NAMES, detect } from './profile-file.js';
import { METADATA } from './profile-file.js';

// chewBBACA names an isolate by its genome's file; the ID is the name without the extension, so
// that it matches the isolate's ID in a metadata file
const genomeId = id => id.replace(/\.(fasta|fas|fna|fa|ffn|gbk|gb)(\.gz)?$/i, '');

// Columns that would overwrite what a node is (as in a node list), or its prototype
const RESERVED = new Set(['_id', 'origin', 'seq', '__proto__', 'loci_called']);

// Rows sampled to tell loci from metadata columns
const SAMPLE_ROWS = 500;

// A profile table's rows (arrays of cells, the first its header) as profiles and nodes.
// options: idColumn (the ID column's name; the first column when not given or not found),
// loci (the names of the locus columns; by default every other column but those METADATA
// names or whose sampled cells are not mostly allele calls) and origin. Returns
//   loci       the locus columns' names, in order (a repeated name is numbered: "abc (2)")
//   profiles   [{ id, calls }]: an isolate's calls, a cell a locus, as the file gives them
//   nodes      [{ _id, origin, loci_called, ...metadata }]: a node for each row with an ID
//   fields     the metadata columns, then loci_called (the node fields to list)
//   ids, total, blanks, duplicates   as a node list's parse gives them
// Profiles and nodes are in the rows' order, a repeated ID again (for the caller to merge).
export function readTable(table, { idColumn = undefined, loci = undefined, origin = undefined } = {}) {
  const result = { loci: [], profiles: [], nodes: [], fields: [], ids: new Set(), total: 0, blanks: 0, duplicates: 0 };
  if (!Array.isArray(table) || !table.length) return result;
  const header = table[0].map(c => cleanID(c));
  const body = table.slice(1).filter(r => Array.isArray(r) && r.some(c => cleanID(c) !== ''));
  let idAt = idColumn == null ? 0 : header.indexOf(cleanID(idColumn));
  if (idAt < 0) idAt = 0;
  // GrapeTree marks its header's first cell with "#" ("#Strain"); that is not part of the name
  if (idAt === 0 && header[0].startsWith('#')) header[0] = header[0].replace(/^#+\s*/, '');
  const fileIds = /^file$/i.test(header[idAt] || '');
  const chosen = Array.isArray(loci) ? new Set(loci.map(cleanID)) : null;
  const sample = body.slice(0, SAMPLE_ROWS);
  const isLocus = c => {
    // A column whose name starts with "#" is a comment in a GrapeTree profile (#312)
    if (c === idAt || header[c] === '' || header[c].startsWith('#')) return false;
    if (chosen) return chosen.has(header[c]);
    if (METADATA.test(header[c]) || RESERVED.has(header[c])) return false;
    let filled = 0, like = 0;
    for (const row of sample) {
      if (cleanID(row[c]) === '') continue;
      filled++;
      if (isAlleleLike(row[c])) like++;
    }
    return like >= 0.8 * filled;
  };
  const locusAt = [], metaAt = [], named = new Map();
  header.forEach((name, c) => {
    if (c === idAt) return;
    if (isLocus(c)) {
      locusAt.push(c);
      const times = (named.get(name) || 0) + 1;
      named.set(name, times);
      result.loci.push(times > 1 ? `${name} (${times})` : name);
    } else if (name !== '' && !name.startsWith('#') && !RESERVED.has(name) && !metaAt.some(m => header[m] === name)) metaAt.push(c);
  });
  result.fields = metaAt.map(c => header[c]).concat('loci_called');
  for (const row of body) {
    result.total++;
    const raw = cleanID(row[idAt]);
    const id = claimId(fileIds ? genomeId(raw) : raw, result.ids, result);
    if (id === null) continue;
    const calls = locusAt.map(c => row[c] == null ? '' : String(row[c]));
    let count = 0;
    for (const call of calls) if (alleleCall(call) !== '') count++;
    /** @type {Record<string, any>} */
    const node = { _id: id, origin, loci_called: count };
    metaAt.forEach(c => { if (row[c] != null && cleanID(row[c]) !== '') node[header[c]] = row[c]; });
    result.profiles.push({ id, calls });
    result.nodes.push(node);
  }
  return result;
}

// A profile table's text (or a spreadsheet's bytes, with `sheet`) read with readTable.
// options: field1 (the ID column), delimiter, origin, sheet, sheetName, loci.
export function parse(contents, { field1 = undefined, delimiter = undefined, origin = undefined, sheet = false, sheetName = undefined, loci = undefined } = {}) {
  let table;
  if (sheet) {
    const workbook = XLSX.read(contents, { type: 'array' });
    const chosen = pickSheet(workbook, sheetName);
    table = chosen ? XLSX.utils.sheet_to_json(chosen, { header: 1, raw: false, defval: '' }) : [];
  } else {
    table = Papa.parse(String(contents).replace(/^﻿/, ''), { delimiter: delimiter || '', skipEmptyLines: 'greedy' }).data;
  }
  return readTable(table, { idColumn: field1 === 'None' ? undefined : field1, loci, origin });
}

// @ts-check
import { claimId, cleanCell, cleanID, pickSheet } from './shared.js';
import { alleleCall, isAlleleLike, isProfileMarker } from '../alleles.js';

// An allele profile table (cgMLST or wgMLST, #305): a row for each isolate, an ID column, and a
// column for each locus holding the isolate's allele call there, as chewBBACA
// (results_alleles.tsv), BioNumerics, SeqSphere, EnteroBase and PubMLST export them. The
// distances between isolates are computed from the calls after the load (src/alleles.js); the
// loci are not kept as node fields, so a table of 3,000 loci doesn't swamp the menus.
export const name = 'profile';
export const label = 'an allele profile table';
export const extensions = ['tsv', 'csv', 'txt', 'xlsx', 'xls'];

// What the file is called, when its contents do not say
export const matchName = (extension, fileName = '') => /allele|cgmlst|wgmlst|profile/i.test(fileName);

// Columns beside the loci that are about the isolate, not a locus, though they may hold whole
// numbers: a sequence type, a year. Kept as node fields. A maintainer may well add to this.
const METADATA = /^(st|cgst|wgst|hiercc|hc\d+|cc|clonal[ _]?complex|lineage|sublineage|serotype|serovar|species|year|date|country|source|host|outbreak|cluster|name|strain|isolate[ _]?name|comments?|notes?)$/i;

// The ID column's usual names, for the Files view to choose it
export const ID_NAMES = ['FILE', 'File', 'Genome', 'genome', 'ID', 'Id', 'id', 'Isolate', 'isolate', 'Sample', 'sample', 'Key', 'key', 'Strain', 'strain', 'Name', 'name', 'ST'];

// A profile table is detected only when it is plainly one: at least eight locus columns whose
// sampled cells are all (95%) allele calls, and chewBBACA's FILE column, a missing-call code
// spelled out (LNF, PLOT3, -, INF-12), or twenty loci or more. A profile with metadata
// columns, or a short one, is read as a node list until its kind button says otherwise.
export function detect(text, fileName, table) {
  const { rows, usable, delimiter } = table();
  if (!usable) return false;
  const header = rows[0];
  if (header.filter((c, k) => k === 0 || !cleanCell(c).startsWith('#')).length < 9) return phylovizLayout(rows, delimiter, fileName);
  const names = header.map(c => cleanCell(c).toLowerCase());
  if (names.includes('source') && names.includes('target')) return false;
  const body = rows.slice(1).filter(r => r.length === header.length);
  if (!body.length) return false;
  let cells = 0, alleles = 0, called = 0, markers = 0;
  for (const row of body) {
    for (let c = 1; c < row.length; c++) {
      if (names[c].startsWith('#')) continue; // a comment column (#312)
      cells++;
      if (isAlleleLike(row[c])) {
        alleles++;
        if (alleleCall(row[c]) !== '') called++;
      }
      if (isProfileMarker(row[c])) markers++;
    }
  }
  if (alleles < 0.95 * cells || !called) return false;
  // GrapeTree's profile files start their header with "#" (#312)
  return names[0] === 'file' || names[0].startsWith('#') || markers > 0 || header.length - 1 >= 20;
}

// PHYLOViZ's profile file (#311): tab-separated with a header, its first column the key that an
// auxiliary file's first column repeats, and a locus in each other column. Its documentation
// names no missing-call code (online.phyloviz.net/index/inputinfo), so the usual ones apply. A
// classic seven-locus MLST file is too short for the test above, so a shorter table is taken as
// one only when it is tab-separated, its key column is called ST (or its name says PHYLOViZ or
// MLST), it has at least four other columns, none named like metadata, and every cell of them
// is an allele call, with some called. A node list of counts is thus unlikely to be taken for one.
function phylovizLayout(rows, delimiter, fileName) {
  if (delimiter !== '\t') return false;
  const header = rows[0];
  const names = header.map(c => cleanCell(c).toLowerCase());
  const byName = /phyloviz|mlst/i.test(fileName);
  if (!(names[0] === 'st' || byName) || header.length < 5) return false;
  if (names.includes('source') && names.includes('target')) return false;
  if (names.slice(1).some(n => n === '' || METADATA.test(n) || n === 'id' || n === '_id')) return false;
  const body = rows.slice(1).filter(r => r.length === header.length);
  if (body.length < 2) return false;
  let called = 0;
  for (const row of body) {
    for (let c = 1; c < row.length; c++) {
      if (!isAlleleLike(row[c])) return false;
      if (alleleCall(row[c]) !== '') called++;
    }
  }
  return called > 0;
}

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

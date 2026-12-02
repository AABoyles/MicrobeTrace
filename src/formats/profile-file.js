// @ts-check
// An allele profile table as a file to read (#305, #311): what the Files view needs to know before
// it reads one, so that the page fetches the reader (profile.js) only when a file of this kind is
// read (Refs #421). See profile.js for the format.
import { cleanCell, loadModule } from './shared.js';
import { alleleCall, isAlleleLike, isProfileMarker } from '../allele-calls.js';

export const name = 'profile';
export const label = 'an allele profile table';
export const extensions = ['tsv', 'csv', 'txt', 'xlsx', 'xls'];

// What the file is called, when its contents do not say
export const matchName = (extension, fileName = '') => /allele|cgmlst|wgmlst|profile/i.test(fileName);

// Columns beside the loci that are about the isolate, not a locus, though they may hold whole
// numbers: a sequence type, a year. Kept as node fields. A maintainer may well add to this.
export const METADATA = /^(st|cgst|wgst|hiercc|hc\d+|cc|clonal[ _]?complex|lineage|sublineage|serotype|serovar|species|year|date|country|source|host|outbreak|cluster|name|strain|isolate[ _]?name|comments?|notes?)$/i;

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

export const load = () => loadModule(import('./profile.js'));
// (The reader takes the options it needs of what the Files view passes)
export const parse = async (contents, options) => (/** @type {any} */ (await load())).parse(contents, options);

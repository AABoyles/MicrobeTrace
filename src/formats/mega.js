// @ts-check
// MEGA (.meg, .mega, .mas): the native format of the MEGA software (#303). A file starts
// with "#mega", then "!" commands (Title, Format, ...) that end at a ";", then either
// sequences, each under a "#name" line (and perhaps in several blocks, which are joined: the
// interleaved layout), or, with "DataType=Distance", the names and then a triangle of
// distances. Both are what the Files view already loads, so this module turns a file into
// sequences or a square CSV matrix and the FASTA and matrix paths do the rest.
export const name = 'mega';
export const label = 'MEGA';
export const extensions = ['meg', 'mega', 'mas'];

export const matchName = extension => extensions.includes(extension);

// The "#mega" header, in any case, or "#name" lines in a file with a MEGA extension
export const detect = (text, fileName = '') => {
  const start = text.trimStart();
  if (/^#mega(?![^\s;!])/i.test(start)) return true;
  return start.startsWith('#') && extensions.includes(fileName.split('.').pop().toLowerCase());
};

// More names than this are not read as a matrix, which would have their square in cells
const MAX_MATRIX_NAMES = 5000;

// The file as { kind: 'sequences', sequences: [{ id, seq }] } or { kind: 'matrix', csv, ids },
// or { problem } saying why it holds neither. A hostile file costs time in proportion to its size.
export function parse(contents) {
  let text = String(contents).replace(/^﻿/, '');
  text = text.replace(/\[[^\]]*\]/g, ' '); // comments (they do not nest here)
  const format = Object.create(null);
  /** @type {{ id: string, parts: string[] }[]} */
  const entries = [];
  const byName = new Map();
  let current = null;
  let command = null; // a "!" command runs to its ";", over lines
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (command !== null) {
      command += ' ' + line;
      if (line.includes(';')) { readCommand(command, format); command = null; }
      continue;
    }
    if (line === '') continue;
    if (line[0] === '!') {
      if (line.includes(';')) readCommand(line, format); else command = line;
      continue;
    }
    if (line[0] === '#') {
      const id = line.slice(1).trim();
      if (/^mega(\s|;|$)/i.test(id) && !entries.length) { current = null; continue; }
      if (id === '') { current = null; continue; }
      // (An interleaved file repeats the names, block after block)
      current = byName.get(id) || null;
      if (!current) {
        current = { id, parts: [] };
        byName.set(id, current);
        entries.push(current);
      }
      continue;
    }
    if (current) current.parts.push(line);
  }
  if (!entries.length) return { problem: 'it holds no sequences (a sequence starts with a "#" line)' };
  const distance = /^distance/i.test(format.datatype || '');
  return distance ? matrix(entries, format) : sequences(entries, format);
}

// The commands of one "!" line, "!Format DataType=Distance DataFormat=LowerLeft;": the
// Format's settings, by lower-case name. Other commands (Title, Description) say nothing we use.
function readCommand(text, format) {
  const body = text.replace(/^!\s*/, '').replace(/;.*$/, '');
  if (!/^format\b/i.test(body)) return;
  for (const [, key, value] of body.matchAll(/(\w+)\s*=\s*(\S+)/g)) format[key.toLowerCase()] = value;
}

function sequences(entries, format) {
  const out = [];
  // "." stands for the first sequence's character (MatchChar), unless the file says another
  const match = format.matchchar || format.identical || '.';
  let first = null;
  for (const entry of entries) {
    let seq = entry.parts.join('').replace(/\s+/g, '').toUpperCase();
    if (first === null) first = seq;
    else if (seq.includes(match)) {
      let fixed = '';
      for (let i = 0; i < seq.length; i++) fixed += seq[i] === match ? (first[i] || match) : seq[i];
      seq = fixed;
    }
    out.push({ id: entry.id, seq });
  }
  return { kind: 'sequences', sequences: out };
}

// The numbers of a triangle, row by row, as a square CSV. Lower or upper, with or without
// the diagonal: the count of numbers says which of the last.
function matrix(entries, format) {
  const n = entries.length;
  if (n < 2) return { problem: 'its distance matrix names fewer than two sequences' };
  if (n > MAX_MATRIX_NAMES) return { problem: `its distance matrix names more than ${MAX_MATRIX_NAMES.toLocaleString()} sequences` };
  const values = entries.flatMap(entry => entry.parts).join(' ').split(/[\s,]+/).filter(Boolean);
  const upper = /^upper/i.test(format.dataformat || '');
  const withDiagonal = values.length === n * (n + 1) / 2;
  if (!withDiagonal && values.length !== n * (n - 1) / 2) {
    return { problem: `its distance matrix names ${n} sequences, so it needs ${n * (n - 1) / 2} distances (or ${n * (n + 1) / 2} with the diagonal), and it has ${values.length}` };
  }
  const cells = Array.from({ length: n }, () => new Array(n).fill(''));
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (upper) {
      for (let j = withDiagonal ? i : i + 1; j < n; j++) cells[i][j] = cells[j][i] = values[k++];
    } else {
      for (let j = 0; j < (withDiagonal ? i + 1 : i); j++) cells[i][j] = cells[j][i] = values[k++];
    }
    if (!withDiagonal) cells[i][i] = '0';
  }
  const quote = s => '"' + s.replace(/"/g, '""') + '"';
  // MEGA marks a missing distance with "?", which is no number and so is left empty
  const cell = v => (v === '?' ? '' : v);
  const csv = [',' + entries.map(e => quote(e.id)).join(',')]
    .concat(cells.map((row, i) => quote(entries[i].id) + ',' + row.map(cell).join(',')))
    .join('\n');
  return { kind: 'matrix', csv, ids: entries.map(e => e.id) };
}

// FASTA text for sequences read from MEGA, which the FASTA path then reads
export const toFasta = sequences => sequences.map(s => '>' + s.id + '\n' + s.seq).join('\n') + '\n';

// A MEGA file: the header, a title and the sequences, one line each. Names have no spaces.
export function write(records, title = 'MicrobeTrace') {
  const safe = String(title).replace(/[;\s]+/g, ' ').trim() || 'MicrobeTrace';
  return ['#mega', '!Title ' + safe + ';', '!Format DataType=Nucleotide;', '']
    .concat(records.flatMap(r => ['#' + String(r.id).replace(/\s+/g, '_'), r.seq]))
    .join('\r\n');
}

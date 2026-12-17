// @ts-check
// The check of the loaded data that the Files view shows before Launch (#582, #624): where the
// files disagree about which nodes exist, and what in them looks wrong (dates, IDs, places,
// column types, sequences). Nothing here blocks a launch: each finding is a count, a few
// examples, and the full list, for the person to judge. This module is plain logic (no page, no
// MT, no session): the view reads each file into the shape below and shows what comes back.
// The values are loaded data, so hostile: they are only compared and returned as text, which
// the view puts in with textContent.

import { MTDates } from './dates.js';
import { cleanID, isNumber } from './formats/shared.js';
import { count, plural } from './format.js';

/**
 * A file as the check reads it. `nodes` are the rows of a node list or the records of a FASTA
 * file, each with its `_id` as written (and `seq`, if it has one); `fields` are the node
 * columns other than the ID and sequence. `links` are a link list's [source, target] pairs as
 * written. `linked` are the IDs a file links some other way (a distance matrix, a tree).
 * `unread` marks a file the view could not read for the check (a tree, a matrix, a composite
 * format): which nodes it gives is unknown, so the files are not compared for #582.
 * @typedef {object} CheckedFile
 * @property {string} name
 * @property {Record<string, any>[]} [nodes]
 * @property {string[]} [fields]
 * @property {[unknown, unknown][]} [links]
 * @property {unknown[]} [linked]
 * @property {boolean} [unread]
 */

/**
 * One thing the check found: `text` says what, with how many and a few examples, and `all`
 * lists every case, one line each.
 * @typedef {{ key: string, text: string, count: number, examples: string[], all: string[] }} Finding
 */

// How many examples a finding names in its sentence
const EXAMPLES = 3;
// A column is checked for type outliers once it has this many values, and called mostly one
// type when this share of them is
const MIN_VALUES = 5;
const MOSTLY = 0.8;
// A sequence this far from the median length (as a share of it) is very different
const LENGTH_SPREAD = 0.2;
// A sequence with fewer than this share of plain bases (A, C, G, T, U) is mostly ambiguous
const MIN_PLAIN_BASES = 0.5;
// Columns named like this hold dates, whatever their values look like. ("Birth" alone is not
// one: "Sex at Birth" holds no dates, and called every value a bad date (#549))
const DATE_NAME = /date|onset|collect|birthday|\bdob\b/i;
// A value written like a date: yyyy-mm-dd (perhaps with a time), or numbers with / - or .
const DATE_LIKE = /^(\d{4}-\d{1,2}(-\d{1,2})?([T ]\d{1,2}:\d{2}.*)?|\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}(\s+\d{1,2}:\d{2}(:\d{2})?)?)$/;

const quoted = value => '"' + String(value) + '"';
const blank = value => value == null || (typeof value === 'string' && value.trim() === '');
const asText = value => value instanceof Date ? value.toISOString().slice(0, 10) : String(value);

/**
 * A finding from its cases: `lines` are the full list and `examples` the first few, quoted
 * @param {string} key
 * @param {(examples: string) => string} sentence the text, given the examples joined
 * @param {number} n
 * @param {string[]} examples
 * @param {string[]} lines
 * @returns {Finding}
 */
function finding(key, sentence, n, examples, lines) {
  const shown = examples.slice(0, EXAMPLES);
  return { key, text: sentence(shown.join(', ')), count: n, examples: shown, all: lines };
}

const fileList = names => names.length > 3 ? names.slice(0, 3).join(', ') + ' and others' : names.join(', ');

// Where the files disagree about which nodes exist (#582): IDs that only links name, which have
// no node values, and nodes nothing links, which are drawn alone. Sequences are compared with
// each other, so a node with a sequence is linked when there are other sequences.
/** @param {CheckedFile[]} files @returns {Finding[]} */
function checkExistence(files) {
  if (files.some(file => file.unread)) return [];
  const listed = new Map(), linkedBy = new Map();
  const note = (map, id, file) => {
    if (id === '') return;
    if (!map.has(id)) map.set(id, []);
    const names = map.get(id);
    if (!names.includes(file.name)) names.push(file.name);
  };
  let sequences = 0, linkFiles = 0, nodeFiles = 0;
  for (const file of files) {
    if (file.nodes) {
      nodeFiles++;
      for (const node of file.nodes) {
        note(listed, cleanID(node._id), file);
        if (typeof node.seq === 'string' && /[^-\s]/.test(node.seq)) sequences++;
      }
    }
    if (file.links) {
      linkFiles++;
      for (const [source, target] of file.links) {
        const s = cleanID(source), t = cleanID(target);
        if (s === '' || t === '') continue;
        note(linkedBy, s, file);
        note(linkedBy, t, file);
      }
    }
    if (file.linked) {
      linkFiles++;
      for (const id of file.linked) note(linkedBy, cleanID(id), file);
    }
  }
  const sequenced = new Set();
  if (sequences > 1) {
    for (const file of files) for (const node of file.nodes || []) {
      if (typeof node.seq === 'string' && /[^-\s]/.test(node.seq)) sequenced.add(cleanID(node._id));
    }
  }
  const found = [];
  if (nodeFiles && linkFiles) {
    const only = Array.from(linkedBy.keys()).filter(id => !listed.has(id));
    if (only.length) {
      const names = Array.from(new Set(only.flatMap(id => linkedBy.get(id))));
      found.push(finding('only-in-links', examples =>
        `${plural(only.length, 'node ID is', 'node IDs are')} only in the links (from ${fileList(names)}), so ${only.length === 1 ? 'it has' : 'they have'} no node values and ${only.length === 1 ? 'is' : 'are'} missing from the tables: for example ${examples}. A different ID convention between files is the usual cause.`,
      only.length, only.map(quoted), only.map(id => `${id} (in ${linkedBy.get(id).join(', ')})`)));
    }
  }
  if (nodeFiles && (linkFiles || sequences > 1)) {
    const alone = Array.from(listed.keys()).filter(id => !linkedBy.has(id) && !sequenced.has(id));
    if (alone.length) {
      const names = Array.from(new Set(alone.flatMap(id => listed.get(id))));
      found.push(finding('no-link', examples =>
        `${plural(alone.length, 'node has', 'nodes have')} no link${sequences > 1 ? ' and no sequence' : ''} (from ${fileList(names)}), so ${alone.length === 1 ? 'it is' : 'they are'} drawn alone: for example ${examples}.`,
      alone.length, alone.map(quoted), alone.map(id => `${id} (in ${listed.get(id).join(', ')})`)));
    }
  }
  return found;
}

// IDs repeated within a file (their rows are merged into one node), and IDs anywhere that
// differ only by case or spaces, which are kept as different nodes (#412, #624)
/** @param {CheckedFile[]} files @returns {Finding[]} */
function checkIds(files) {
  const found = [];
  for (const file of files) {
    if (!file.nodes) continue;
    const times = new Map();
    for (const node of file.nodes) {
      const id = cleanID(node._id);
      if (id !== '') times.set(id, (times.get(id) || 0) + 1);
    }
    const repeated = Array.from(times).filter(([, n]) => n > 1);
    if (repeated.length) {
      found.push(finding('repeated-ids:' + file.name, examples =>
        `${file.name}: ${plural(repeated.length, 'ID is', 'IDs are')} given more than once, and each one's rows are merged into one node: for example ${examples}.`,
      repeated.length, repeated.map(([id]) => quoted(id)), repeated.map(([id, n]) => `${id} (${count(n)} times)`)));
    }
  }
  // The IDs every file names, by their folded form (no case, no spaces)
  const byFold = new Map();
  const add = (value, file) => {
    const id = cleanID(value);
    if (id === '') return;
    const fold = id.toLowerCase().replace(/\s+/g, '');
    if (!byFold.has(fold)) byFold.set(fold, new Map());
    const ids = byFold.get(fold);
    if (!ids.has(id)) ids.set(id, new Set());
    ids.get(id).add(file.name);
  };
  for (const file of files) {
    for (const node of file.nodes || []) add(node._id, file);
    for (const [source, target] of file.links || []) { add(source, file); add(target, file); }
    for (const id of file.linked || []) add(id, file);
  }
  const clashes = Array.from(byFold.values()).filter(ids => ids.size > 1);
  if (clashes.length) {
    found.push(finding('case-ids', examples =>
      `${plural(clashes.length, 'set of IDs differs', 'sets of IDs differ')} only by case or spaces, and ${clashes.length === 1 ? 'is' : 'are'} read as different nodes: for example ${examples}. If they are the same, make them match in the files.`,
    clashes.length, clashes.map(ids => Array.from(ids.keys()).map(quoted).join(' and ')),
    clashes.map(ids => Array.from(ids).map(([id, names]) => `${quoted(id)} (in ${Array.from(names).join(', ')})`).join(', '))));
  }
  return found;
}

// Whether a column holds dates: by its name, or because most of its values are written as
// dates (plain numbers are not: they could be anything)
function isDateColumn(field, values) {
  if (DATE_NAME.test(field)) return true;
  if (values.length < 1) return false;
  const dated = values.filter(v => v instanceof Date || (typeof v === 'string' && DATE_LIKE.test(v.trim()))).length;
  return dated >= MOSTLY * values.length;
}

// A file's columns: dates that don't parse, are ambiguous or are in the future, and columns of
// mostly numbers with a few values that are not (#624)
/** @param {CheckedFile[]} files @param {number} now @returns {Finding[]} */
function checkColumns(files, now) {
  const found = [];
  for (const file of files) {
    if (!file.nodes || !file.fields) continue;
    for (const field of file.fields) {
      const values = [];
      for (const node of file.nodes) if (!blank(node[field])) values.push(node[field]);
      if (!values.length) continue;
      const where = `${file.name}, column ${quoted(field)}`;
      if (isDateColumn(field, values)) {
        const { order, status } = MTDates.dateOrderOf(values);
        const bad = [], future = [];
        for (const value of values) {
          const time = MTDates.parseDate(value, order);
          if (time === null) bad.push(value);
          else if (time.getTime() > now) future.push(value);
        }
        if (bad.length) {
          found.push(finding('bad-dates:' + where, examples =>
            `${where}: ${plural(bad.length, 'value is not a date', 'values are not dates')} MicrobeTrace can read, so ${bad.length === 1 ? 'its node has' : 'their nodes have'} no date: for example ${examples}.`,
          bad.length, bad.map(v => quoted(asText(v))), bad.map(asText)));
        }
        if (status === 'ambiguous' || status === 'inconsistent') {
          const either = values.filter(v => typeof v === 'string' && /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/.test(v.trim()));
          found.push(finding('ambiguous-dates:' + where, examples => status === 'ambiguous' ?
            `${where}: the dates could be day first or month first (for example ${examples}); they are read month first. Write them as yyyy-mm-dd to be sure.` :
            `${where}: some dates are day first and some month first (for example ${examples}); they are read month first, so the day-first ones are not read. Write them as yyyy-mm-dd.`,
          either.length, either.map(v => quoted(v)), either.map(asText)));
        }
        if (future.length) {
          found.push(finding('future-dates:' + where, examples =>
            `${where}: ${plural(future.length, 'date is', 'dates are')} in the future: for example ${examples}.`,
          future.length, future.map(v => quoted(asText(v))), future.map(asText)));
        }
        continue;
      }
      if (values.length < MIN_VALUES) continue;
      const others = values.filter(v => typeof v !== 'number' && !isNumber(v));
      if (others.length && others.length <= (1 - MOSTLY) * values.length) {
        found.push(finding('type-outliers:' + where, examples =>
          `${where}: ${plural(others.length, 'value is', 'values are')} not ${others.length === 1 ? 'a number' : 'numbers'}, though the other ${count(values.length - others.length)} are: for example ${examples}.`,
        others.length, others.map(v => quoted(asText(v))), others.map(asText)));
      }
    }
  }
  return found;
}

// Sequences of very different lengths, and sequences mostly of ambiguous bases (#624)
/** @param {CheckedFile[]} files @returns {Finding[]} */
function checkSequences(files) {
  /** @type {{ id: string, length: number, plain: number, nucleotides: boolean }[]} */
  const sequences = [];
  for (const file of files) {
    for (const node of file.nodes || []) {
      if (typeof node.seq !== 'string') continue;
      const bases = node.seq.replace(/[-.\s]/g, '').toUpperCase();
      if (!bases) continue;
      const plain = bases.replace(/[^ACGTU]/g, '').length;
      sequences.push({ id: cleanID(node._id), length: bases.length, plain, nucleotides: /^[ACGTURYMKWSBDHVN?]+$/.test(bases) });
    }
  }
  const found = [];
  if (sequences.length >= 3) {
    const lengths = sequences.map(s => s.length).sort((a, b) => a - b);
    const median = lengths[Math.floor(lengths.length / 2)];
    const odd = sequences.filter(s => Math.abs(s.length - median) > median * LENGTH_SPREAD);
    if (odd.length) {
      found.push(finding('sequence-lengths', examples =>
        `${plural(odd.length, 'sequence is', 'sequences are')} much shorter or longer than most (the median is ${plural(median, 'base')}), which can make ${odd.length === 1 ? 'its' : 'their'} distances wrong: for example ${examples}.`,
      odd.length, odd.map(s => `${quoted(s.id)} (${count(s.length)})`), odd.map(s => `${s.id}: ${plural(s.length, 'base')}`)));
    }
  }
  const ambiguous = sequences.filter(s => s.nucleotides && s.plain < MIN_PLAIN_BASES * s.length);
  if (ambiguous.length) {
    found.push(finding('ambiguous-sequences', examples =>
      `${plural(ambiguous.length, 'sequence is', 'sequences are')} mostly ambiguous bases (such as N), so ${ambiguous.length === 1 ? 'its' : 'their'} distances say little: for example ${examples}.`,
    ambiguous.length, ambiguous.map(s => quoted(s.id)), ambiguous.map(s => `${s.id}: ${Math.round(100 * s.plain / s.length)}% plain bases`)));
  }
  return found;
}

/**
 * Everything the check finds in the files, in the order the view lists it.
 * @param {CheckedFile[]} files
 * @param {{ now?: number }} [options] now: the time dates after are in the future
 * @returns {Finding[]}
 */
export function checkData(files, { now = Date.now() } = {}) {
  return [...checkExistence(files), ...checkIds(files), ...checkColumns(files, now), ...checkSequences(files)];
}

/**
 * The place values the map can't place (#624), found with the map's own finders
 * (MT.placeFinders): for each kind of place with a column, the values its finder finds
 * nothing for. Latitude and longitude are checked as numbers in range.
 * @param {Record<string, any>[]} nodes
 * @param {Record<string, string>} fields each kind of place to its column
 * @param {Record<string, (node: Record<string, any>) => unknown>} finders each kind to its finder
 * @returns {Finding[]}
 */
export function checkPlaces(nodes, fields, finders) {
  const found = [];
  const range = { lat: 90, lon: 180 };
  for (const [kind, field] of Object.entries(fields)) {
    const finder = finders[kind];
    const limit = range[kind];
    if (!finder && !limit) continue;
    /** @type {Map<string, number>} */
    const missed = new Map();
    for (const node of nodes) {
      const value = node[field];
      if (blank(value) || typeof value === 'object') continue;
      const placed = limit ? Math.abs(parseFloat(String(value))) <= limit : finder(node) !== undefined;
      if (!placed) missed.set(String(value), (missed.get(String(value)) || 0) + 1);
    }
    if (!missed.size) continue;
    const n = Array.from(missed.values()).reduce((a, b) => a + b, 0);
    const values = Array.from(missed.keys());
    found.push(finding('places:' + kind, examples =>
      `${plural(n, 'node has a', 'nodes have a')} ${quoted(field)} the map can't place (${plural(values.length, 'different value')}): for example ${examples}.`,
    n, values.map(quoted), Array.from(missed).map(([value, times]) => `${value} (${plural(times, 'node')})`)));
  }
  return found;
}

// @ts-check
// Nexus (.nex, .nexus, .nxs): what BEAST, MrBayes, PAUP*, FigTree, SplitsTree and Mesquite
// write (#316, #315). One file holds blocks of commands: TAXA (the names), DATA or CHARACTERS
// (an alignment), DISTANCES (a matrix) and TREES. This module reads such a file into the parts
// of a composite format (see index.js): the first tree as Newick text, the alignment as
// sequences, the distances as CSV text, and the values BEAST and MrBayes put on a tree's tips
// ([&height=...]) as node fields. It also writes the three kinds as Nexus, for the exports.
// Nothing here touches the session or the page.
//
// Nexus is case-insensitive; a command ends at ";"; comments are in [ ] and may nest; a label
// may be quoted in ' ', with '' for a quote inside it. An "_" in an unquoted label stands for a
// space in the standard, but it is kept as "_" here, as the Newick reader keeps it, so that the
// names match those of the other files (a metadata table names "A_2019" as the tree does).
export const name = 'nexus';
export const label = 'a Nexus file';
export const button = 'Nexus';
export const extensions = ['nex', 'nexus', 'nxs'];
export const carries = ['newick', 'matrix', 'node', 'fasta'];

export const matchName = extension => extensions.includes(extension);

// The first thing in the file is "#NEXUS", in any case, whatever the file is called (#316).
// (MEGA's header, "#mega", is told apart by the word.)
export const detect = text => /^\s*#nexus(?![^\s;[])/i.test(text.slice(0, 4096).replace(/^﻿/, ''));

// More taxa than this are not read as a matrix, which would have their square in cells
// (as for MEGA)
const MAX_MATRIX_TAXA = 5000;
// The most values kept from one tip's annotation
const MAX_FIELDS = 64;
// How much of a name goes in a message
const shown = text => JSON.stringify(text.length > 60 ? text.slice(0, 57) + '...' : text);
const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// ---- reading commands ----

// Reads a text one command at a time. `nl` says whether the last token began a line, which
// an interleaved matrix needs to tell a name from more sequence.
class Scanner {
  constructor(text, at = 0) {
    this.text = text;
    this.i = at;
    this.nl = false;
  }

  // Skips a comment, from its "[" to the "]" that closes it, over any nested in it; returns
  // its text when `keep`
  comment(keep) {
    const t = this.text, start = this.i;
    const brackets = /[[\]]/g;
    let depth = 0;
    brackets.lastIndex = start;
    for (let m; (m = brackets.exec(t));) {
      depth += m[0] === '[' ? 1 : -1;
      if (depth === 0) {
        this.i = m.index + 1;
        const body = keep ? t.slice(start + 1, m.index) : '';
        if (!keep && /[\r\n]/.test(t.slice(start, m.index))) this.nl = true;
        return body;
      }
    }
    throw new Error('a comment ("[") is never closed');
  }

  // Skips whitespace and comments
  space() {
    const t = this.text, n = t.length;
    while (this.i < n) {
      const c = t.charCodeAt(this.i);
      if (c === 10 || c === 13) { this.nl = true; this.i++; }
      else if (c <= 32) this.i++;
      else if (c === 91) this.comment(false);
      else return;
    }
  }

  // A quoted label, the scanner at its opening quote
  quoted() {
    const t = this.text;
    let out = '';
    let at = this.i + 1;
    for (;;) {
      const close = t.indexOf("'", at);
      if (close === -1) throw new Error('a quoted name (\') is never closed');
      out += t.slice(at, close);
      if (t[close + 1] === "'") { out += "'"; at = close + 2; }
      else { this.i = close + 1; return out; }
    }
  }

  // The next token: { type: 'word' | 'quoted' | ';' | '=' | ',', value, nl }, or null at the end
  token() {
    this.nl = false;
    this.space();
    const t = this.text, n = t.length;
    if (this.i >= n) return null;
    const nl = this.nl;
    const c = t[this.i];
    if (c === ';' || c === '=' || c === ',') { this.i++; return { type: c, value: c, nl }; }
    if (c === "'") return { type: 'quoted', value: this.quoted(), nl };
    const start = this.i;
    while (this.i < n) {
      const d = t.charCodeAt(this.i);
      // whitespace [ ; = , '
      if (d <= 32 || d === 91 || d === 59 || d === 61 || d === 44 || d === 39) break;
      this.i++;
    }
    return { type: 'word', value: t.slice(start, this.i), nl };
  }

  // The rest of a command, to its ";" (which is read and not returned)
  rest() {
    const tokens = [];
    for (let tok; (tok = this.token());) {
      if (tok.type === ';') return tokens;
      tokens.push(tok);
    }
    return tokens;
  }

  // Skips the rest of a command without keeping it: a tree after the first, in a file of
  // thousands, costs a scan and nothing more
  skip() {
    const t = this.text;
    const stops = /[;'[]/g;
    stops.lastIndex = this.i;
    for (let m; (m = stops.exec(t));) {
      this.i = m.index;
      if (m[0] === ';') { this.i++; return; }
      if (m[0] === "'") this.quoted(); else this.comment(false);
      stops.lastIndex = this.i;
    }
    this.i = t.length;
  }
}

const word = tok => tok && tok.type === 'word' ? tok.value.toLowerCase() : '';
const isValue = tok => tok && (tok.type === 'word' || tok.type === 'quoted');

// A command's settings ("NTAX=5 INTERLEAVE DATATYPE=DNA") by lower-case name; a setting
// with no "=" is true. Values are text as written.
function settings(tokens) {
  const out = new Map();
  for (let k = 0; k < tokens.length; k++) {
    if (!isValue(tokens[k])) continue;
    const key = tokens[k].value.toLowerCase();
    if (tokens[k + 1] && tokens[k + 1].type === '=' && isValue(tokens[k + 2])) {
      let value = tokens[k + 2].value;
      k += 2;
      // A value in double quotes, such as SYMBOLS="0 1 2", runs over tokens
      if (value.startsWith('"')) {
        while ((value.length < 2 || !value.endsWith('"')) && k + 1 < tokens.length && isValue(tokens[k + 1])) value += ' ' + tokens[++k].value;
      }
      out.set(key, value);
    } else out.set(key, true);
  }
  return out;
}

const count = (map, key) => {
  const v = map.get(key);
  return typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null;
};

// ---- trees ----

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
// Labels a Newick reader needs in quotes (as patristic writes them)
const NEWICK_QUOTES = /[\s(),:;[\]'"]/;
const newickLabel = label => NEWICK_QUOTES.test(label) || label === '' ? "'" + label.replace(/'/g, "''") + "'" : label;

// The values of a BEAST or MrBayes annotation ("&height=1.2,height_95%_HPD={1.0,1.5}") or of
// an NHX one ("&&NHX:S=x:E=1"), as { key: value }; a range in { } is a list. Keys beginning with
// "!" are FigTree's own (colors) and are left out, as is "__proto__".
export function annotationFields(body) {
  const fields = Object.create(null);
  let kept = 0;
  const nhx = /^&&NHX:/i.test(body);
  const text = body.replace(/^&+(NHX:)?/i, '');
  const parts = [];
  if (nhx) parts.push(...text.split(':'));
  else {
    let depth = 0, from = 0, quoted = false;
    for (let k = 0; k < text.length; k++) {
      const c = text[k];
      if (c === '"') quoted = !quoted;
      else if (quoted) continue;
      else if (c === '{') depth++;
      else if (c === '}') depth = Math.max(0, depth - 1);
      else if (c === ',' && depth === 0) { parts.push(text.slice(from, k)); from = k + 1; }
    }
    parts.push(text.slice(from));
  }
  const value = v => {
    v = v.trim().replace(/^"(.*)"$/s, '$1');
    return NUMBER.test(v) ? Number(v) : v;
  };
  for (const part of parts) {
    const eq = part.indexOf('=');
    const key = (eq === -1 ? part : part.slice(0, eq)).trim();
    if (!key || key[0] === '!' || key === '__proto__' || kept >= MAX_FIELDS) continue;
    let v = eq === -1 ? true : part.slice(eq + 1).trim();
    if (typeof v === 'string' && v.startsWith('{') && v.endsWith('}')) v = v.slice(1, -1).split(',').map(value);
    else if (typeof v === 'string') v = value(v);
    if (!(key in fields)) kept++;
    fields[key] = v;
  }
  return fields;
}

// Reads a tree from `start` (after "TREE name =") to its ";", and writes it as Newick: each tip's
// label goes through `leafName` (a TRANSLATE table), labels are quoted where a Newick reader
// needs it, and comments are left out. Comments beginning with "&" before the tree say whether
// it is rooted ([&R], [&U]); those on a tip are its annotation, read into fields when
// `annotations`. Returns { newick, end, leaves, branches, withLength, rooted, annotations }.
// Throws when the tree is malformed. A tree as deep as it is long is read with no recursion.
export function readTree(text, start, leafName = label => label, annotations = false) {
  const t = text, n = t.length;
  const out = [];
  const leaves = [];
  /** @type {[string, Record<string, any>][]} */
  const annotated = [];
  let depth = 0, branches = 0, withLength = 0;
  let rooted = null, started = false;
  let node = { leaf: true, label: null, length: null, fields: null };
  const scanner = new Scanner(t, start);
  const finish = () => {
    if (node.label !== null) {
      const label = node.leaf ? leafName(node.label) : node.label;
      out.push(newickLabel(label));
      if (node.leaf) {
        leaves.push(label);
        if (node.fields) annotated.push([label, node.fields]);
      }
    }
    if (node.length !== null) out.push(':' + node.length);
    if (depth > 0) {
      branches++;
      if (node.length !== null) withLength++;
    }
  };
  for (;;) {
    // (Whitespace only: comments are read here, since some say something)
    while (scanner.i < n && t.charCodeAt(scanner.i) <= 32) scanner.i++;
    if (scanner.i >= n) throw new Error('a tree is not ended by ";"');
    const c = t[scanner.i];
    if (c === '[') {
      const body = scanner.comment(true);
      if (body[0] !== '&') continue;
      if (!started) {
        if (/^&r$/i.test(body.trim())) rooted = true;
        else if (/^&u$/i.test(body.trim())) rooted = false;
      } else if (annotations && node.leaf) {
        node.fields = Object.assign(node.fields || Object.create(null), annotationFields(body));
      }
      continue;
    }
    if (c === '(') {
      if (node.label !== null || node.length !== null) throw new Error('a tree has a name or length before "("');
      started = true;
      depth++;
      out.push('(');
      node = { leaf: true, label: null, length: null, fields: null };
      scanner.i++;
    } else if (c === ',') {
      if (depth === 0) throw new Error('a tree has a "," outside its parentheses');
      finish();
      out.push(',');
      node = { leaf: true, label: null, length: null, fields: null };
      scanner.i++;
    } else if (c === ')') {
      if (depth === 0) throw new Error('a tree has a ")" with no "(" before it');
      finish();
      depth--;
      out.push(')');
      node = { leaf: false, label: null, length: null, fields: null };
      scanner.i++;
    } else if (c === ';') {
      if (depth !== 0) throw new Error('a tree\'s parentheses do not balance');
      finish();
      out.push(';');
      scanner.i++;
      break;
    } else if (c === ':') {
      scanner.i++;
      while (scanner.i < n && t.charCodeAt(scanner.i) <= 32) scanner.i++;
      const from = scanner.i;
      while (scanner.i < n && !/[\s(),:;[\]']/.test(t[scanner.i])) scanner.i++;
      const length = t.slice(from, scanner.i);
      if (!NUMBER.test(length)) throw new Error(`a branch length in a tree is not a number: ${shown(length)}`);
      node.length = length;
    } else {
      started = true;
      let label;
      if (c === "'") label = scanner.quoted();
      else {
        const from = scanner.i;
        while (scanner.i < n && !/[\s(),:;[\]']/.test(t[scanner.i])) scanner.i++;
        label = t.slice(from, scanner.i);
      }
      // (Words with spaces between them, unquoted, are one label, as patristic reads them)
      node.label = node.label === null ? label : node.label + ' ' + label;
    }
  }
  return { newick: out.join(''), end: scanner.i, leaves, branches, withLength, rooted, annotations: annotated };
}

// ---- sequences ----

// Sets of bases, written (AG) or {AG}, as their IUPAC code
const IUPAC = { A: 'A', C: 'C', G: 'G', T: 'T', AC: 'M', AG: 'R', AT: 'W', CG: 'S', CT: 'Y', GT: 'K', ACG: 'V', ACT: 'H', AGT: 'D', CGT: 'B', ACGT: 'N' };
const baseSet = (set, nucleotide) => {
  if (!nucleotide) return 'X';
  const key = Array.from(new Set(set.toUpperCase().replace(/U/g, 'T').replace(/[^ACGT]/g, ''))).sort().join('');
  return IUPAC[key] || 'N';
};

// How many sites a run of matrix text holds, a set in ( ) or { } being one; `state.open` carries
// an unclosed set over to the next run
function addSites(piece, state) {
  let sites = 0;
  for (let k = 0; k < piece.length; k++) {
    const c = piece[k];
    if (state.open) {
      if (c === ')' || c === '}') { state.open = false; sites++; }
    } else if (c === '(' || c === '{') state.open = true;
    else sites++;
  }
  return sites;
}

// The DATA (or CHARACTERS, or UNALIGNED) block's MATRIX as [{ id, seq }]
function readSequences(tokens, format, nchar, taxa, warnings) {
  const nucleotide = /^(dna|rna|nucleotide)$/i.test(format.get('datatype') || 'standard');
  const labels = format.get('nolabels') !== true;
  const lineByLine = format.get('interleave') === true || /^y/i.test(String(format.get('interleave') || '')) || nchar === null;
  if (!labels && (lineByLine || !taxa)) throw new Error('its alignment has no names (NOLABELS) and is interleaved or has no TAXA block, which is not read');
  /** @type {Map<string, { id: string, raw: string[] }>} */
  const rows = new Map();
  const order = [];
  const row = id => {
    let r = rows.get(id);
    if (!r) { r = { id, raw: [] }; rows.set(id, r); order.push(r); }
    return r;
  };
  if (lineByLine) {
    // Each line is a name and then sequence; an interleaved file names each taxon again in
    // each block, and the pieces are joined
    let current = null, open = false;
    for (const tok of tokens) {
      if ((tok.nl || !current) && !open) {
        current = row(tok.value);
        continue;
      }
      current.raw.push(tok.value);
      const state = { open };
      addSites(tok.value, state);
      open = state.open;
    }
  } else {
    let k = 0, r = 0;
    while (k < tokens.length) {
      const id = labels ? tokens[k++].value : taxa[r];
      if (id === undefined) break;
      const current = row(id);
      const state = { open: false };
      let sites = 0;
      while (k < tokens.length && (sites < nchar || state.open)) {
        current.raw.push(tokens[k].value);
        sites += addSites(tokens[k++].value, state);
      }
      r++;
    }
  }
  const keepCase = format.get('respectcase') === true;
  const symbol = (key, fallback) => {
    const v = format.get(key);
    return typeof v === 'string' ? (keepCase ? v : v.toUpperCase()) : fallback;
  };
  const missing = symbol('missing', '?'), gap = symbol('gap', '-'), match = symbol('matchchar', null);
  // A missing site is written as the code for any base (or residue), which the distance
  // models read as unknown
  const unknown = nucleotide ? 'N' : /^protein$/i.test(format.get('datatype')) ? 'X' : '?';
  let first = null;
  const out = order.map(r => {
    let seq = r.raw.join('').replace(/[({][^)}]*[)}]/g, set => baseSet(set.slice(1, -1), nucleotide));
    if (!keepCase) seq = seq.toUpperCase();
    let fixed = '';
    for (let k = 0; k < seq.length; k++) {
      const c = seq[k];
      if (match !== null && c === match && first !== null) fixed += first[k] || '?';
      else if (c === missing) fixed += unknown;
      else if (c === gap && gap !== '-') fixed += '-';
      else fixed += c;
    }
    if (first === null) first = fixed;
    return { id: r.id, seq: fixed };
  });
  if (nchar !== null) {
    const off = out.filter(s => s.seq.length !== nchar).length;
    if (off) warnings.push(`${plural(off, 'sequence')} in its alignment ${off === 1 ? 'does' : 'do'} not have the ${nchar.toLocaleString()} sites its DIMENSIONS say.`);
  }
  return out;
}

// ---- distances ----

const csvQuote = s => '"' + s.replace(/"/g, '""') + '"';

// The DISTANCES block's MATRIX as a square CSV (a header row of names, then a row per name),
// and its names
function readDistances(tokens, format, n, taxa) {
  if (n === null) throw new Error('its DISTANCES block does not say how many taxa it has (DIMENSIONS NTAX=), and there is no TAXA block');
  if (n < 2) throw new Error('its DISTANCES block has fewer than two taxa');
  if (n > MAX_MATRIX_TAXA) throw new Error(`its DISTANCES block has more than ${MAX_MATRIX_TAXA.toLocaleString()} taxa`);
  if (format.get('interleave') === true || /^y/i.test(String(format.get('interleave') || ''))) throw new Error('its DISTANCES are interleaved, which is not read');
  const triangle = String(format.get('triangle') || 'lower').toLowerCase();
  if (!['lower', 'upper', 'both'].includes(triangle)) throw new Error(`its DISTANCES have TRIANGLE=${shown(triangle)}, which is not LOWER, UPPER or BOTH`);
  const diagonal = format.get('nodiagonal') !== true;
  const labels = format.get('nolabels') !== true;
  if (!labels && (!taxa || taxa.length < n)) throw new Error('its DISTANCES have no names (NOLABELS) and there is no TAXA block to name them');
  const missing = typeof format.get('missing') === 'string' ? format.get('missing') : '?';
  const names = [];
  const cells = Array.from({ length: n }, () => new Array(n).fill(''));
  let k = 0;
  for (let r = 0; r < n; r++) {
    if (labels) {
      if (k >= tokens.length) throw new Error(`its DISTANCES have ${r} rows, and its DIMENSIONS say ${n}`);
      names.push(tokens[k++].value);
    } else names.push(taxa[r]);
    let from, to;
    if (triangle === 'lower') { from = 0; to = diagonal ? r : r - 1; }
    else if (triangle === 'upper') { from = diagonal ? r : r + 1; to = n - 1; }
    else { from = 0; to = n - 1; }
    for (let c = from; c <= to; c++) {
      const tok = tokens[k++];
      if (!tok) throw new Error(`its DISTANCES end in row ${r + 1}, before all the distances its DIMENSIONS say`);
      let v = tok.value;
      if (v === missing) v = '';
      else if (!NUMBER.test(v)) throw new Error(`its DISTANCES hold ${shown(v)}, which is not a number`);
      cells[r][c] = v;
      if (cells[c][r] === '' || triangle !== 'both') cells[c][r] = v;
    }
    if (!diagonal || cells[r][r] === '') cells[r][r] = '0';
  }
  if (k < tokens.length) throw new Error(`its DISTANCES hold more values than ${n} taxa need`);
  const csv = [',' + names.map(csvQuote).join(',')]
    .concat(cells.map((row, i) => csvQuote(names[i]) + ',' + row.join(',')))
    .join('\n') + '\n';
  return { csv, names };
}

// ---- the file ----

// The file's parts (see the contract in index.js): { tree?, matrix?, sequences?, nodes?,
// warnings }. Throws an Error that says what is wrong when the file cannot be read. Only the
// first tree is read; the others are counted and skipped. The work is in proportion to the
// file's size.
export function parse(contents, options = {}) {
  // Which tree to read, counting from 0: the first by default (#316, #310). In a BEAST or MrBayes
  // posterior the first is the starting state, so the Files view lets the user choose.
  const want = Number.isInteger(options.tree) && options.tree > 0 ? options.tree : 0;
  const text = String(contents).replace(/^﻿/, '');
  const header = /^\s*#nexus/i.exec(text);
  if (!header) throw new Error('it does not start with #NEXUS');
  const s = new Scanner(text, header[0].length);
  const warnings = [];
  const skipped = [];
  /** @type {string[] | null} */
  let taxa = null;
  let tree = null, treeName = '', trees = 0;
  let sequences = null, sequencesBlock = '';
  let distances = null;
  const translate = new Map();

  for (let tok; (tok = s.token());) {
    if (word(tok) !== 'begin') {
      // (A command outside any block says nothing)
      if (tok.type !== ';') s.skip();
      continue;
    }
    const blockTok = s.token();
    const block = blockTok ? blockTok.value : '';
    const kind = block.toLowerCase();
    s.rest();
    const readTreesHere = kind === 'trees';
    const known = ['taxa', 'data', 'characters', 'unaligned', 'distances', 'trees'].includes(kind);
    const repeat = (kind === 'taxa' && taxa) || (['data', 'characters', 'unaligned'].includes(kind) && sequences) || (kind === 'distances' && distances);
    if (!known || repeat) {
      skipped.push(repeat ? `a second ${block.toUpperCase()}` : block.toUpperCase());
      for (let c; (c = s.token());) {
        if (c.type === ';') continue;
        const w = word(c);
        s.skip();
        if (w === 'end' || w === 'endblock') break;
      }
      continue;
    }
    const format = new Map();
    let dims = new Map();
    /** @type {string[] | null} */
    let blockLabels = null;
    for (let c; (c = s.token());) {
      if (c.type === ';') continue;
      const command = word(c);
      if (command === 'end' || command === 'endblock') { s.rest(); break; }
      if (readTreesHere && (command === 'tree' || command === 'utree')) {
        if (trees++ !== want) { s.skip(); continue; }
        let nameTok = s.token();
        if (nameTok && nameTok.value === '*') nameTok = s.token();
        const eq = s.token();
        if (!isValue(nameTok) || !eq || eq.type !== '=') throw new Error('a TREE command has no "name =" before its tree');
        treeName = nameTok.value;
        const read = readTree(text, s.i, label => {
          if (translate.has(label)) return translate.get(label);
          // (With no TRANSLATE, a number may name a taxon by its place in the TAXA block)
          if (!translate.size && taxa && /^\d+$/.test(label) && !taxa.includes(label)) {
            const k = Number(label);
            if (k >= 1 && k <= taxa.length) return taxa[k - 1];
          }
          return label;
        }, true);
        s.i = read.end;
        tree = read;
        continue;
      }
      const tokens = s.rest();
      if (command === 'dimensions') dims = settings(tokens);
      else if (command === 'format') settings(tokens).forEach((v, k) => format.set(k, v));
      else if (command === 'taxlabels') blockLabels = tokens.filter(isValue).map(t => t.value);
      else if (command === 'translate' && readTreesHere) {
        for (let k = 0; k < tokens.length; k++) {
          if (tokens[k].type === ',') continue;
          const key = tokens[k], value = tokens[k + 1];
          if (!isValue(key) || !isValue(value)) throw new Error('its TRANSLATE table is not a list of "number name" pairs');
          translate.set(key.value, value.value);
          k++;
        }
      } else if (command === 'matrix') {
        if (kind === 'taxa') continue;
        if (kind === 'distances') {
          const n = count(dims, 'ntax') ?? (blockLabels ? blockLabels.length : taxa ? taxa.length : null);
          distances = readDistances(tokens, format, n, blockLabels || taxa);
        } else {
          const datatype = String(format.get('datatype') || 'standard');
          if (!/^(dna|rna|nucleotide|protein)$/i.test(datatype)) {
            skipped.push(`${block.toUpperCase()} (its characters are ${datatype.toUpperCase()}, not sequences)`);
            continue;
          }
          if (format.get('transpose') === true) throw new Error('its alignment is transposed (TRANSPOSE), which is not read');
          sequences = readSequences(tokens, format, kind === 'unaligned' ? null : count(dims, 'nchar'), blockLabels || taxa, warnings);
          sequencesBlock = block.toUpperCase();
        }
      }
    }
    if (kind === 'taxa') {
      taxa = blockLabels || [];
      const n = count(dims, 'ntax');
      if (n !== null && n !== taxa.length) warnings.push(`Its TAXA block says ${plural(n, 'taxon', 'taxa')} and names ${taxa.length.toLocaleString()}.`);
    }
  }

  const parts = { warnings };
  if (taxa) {
    const known = new Set(taxa);
    const check = (ids, where) => {
      const strangers = ids.filter(id => !known.has(id));
      if (strangers.length) warnings.push(`${plural(strangers.length, 'name')} in its ${where} ${strangers.length === 1 ? 'is' : 'are'} not in its TAXA block, such as ${shown(strangers[0])}.`);
    };
    if (sequences) check(sequences.map(r => r.id), sequencesBlock + ' block');
    if (distances) check(distances.names, 'DISTANCES block');
    if (tree) check(tree.leaves, 'tree');
  }
  if (sequences) parts.sequences = sequences;
  if (distances) parts.matrix = distances.csv;
  if (tree) {
    if (tree.withLength > 0) {
      parts.tree = tree.newick;
      // The values on its tips (BEAST's height and rate, MrBayes' probabilities) are node fields
      if (tree.annotations.length) parts.nodes = tree.annotations.map(([id, fields]) => Object.assign(Object.create(null), fields, { _id: id }));
    } else if (sequences || distances) {
      warnings.push(`Its tree ${shown(treeName)} has no branch lengths, so it gives no distances and was not loaded; the distances come from its ${sequences ? 'sequences' : 'DISTANCES block'}.`);
    } else {
      throw new Error(`its tree ${shown(treeName)} has no branch lengths, so it gives no distances, and the file has no sequences or distances either`);
    }
    if (trees > 1) warnings.push(`It holds ${trees.toLocaleString()} trees; only ${want === 0 ? 'the first' : 'tree ' + (want + 1).toLocaleString()}, ${shown(treeName)}, was read.`);
  } else if (want > 0) {
    throw new Error(`it has ${plural(trees, 'tree')}, so there is no tree ${(want + 1).toLocaleString()}`);
  }
  if (!parts.tree && !parts.sequences && !parts.matrix && taxa && taxa.length) {
    // Only names: they are nodes, with nothing to link them
    parts.nodes = taxa.map(id => ({ _id: id }));
  }
  if (skipped.length) warnings.push(`Skipped ${skipped.length === 1 ? 'the block' : 'the blocks'} it holds that MicrobeTrace does not read: ${skipped.join(', ')}.`);
  if (!parts.tree && !parts.sequences && !parts.matrix && !parts.nodes) {
    throw new Error('it has no TREES, DATA, CHARACTERS, DISTANCES or TAXA block that MicrobeTrace reads');
  }
  return parts;
}

// The trees a file holds, for the Files view's Tree menu (#316, #310): { count, shown }, where
// `shown` is [{ index, name }] (index from 0) for the first few and the last few. It scans the
// file once, skipping each tree's text without reading it, and keeps no more than a few names,
// so a posterior of thousands of trees is cheap. Text it cannot read lists the trees found so far.
const LIST_EDGE = 5;
export function listTrees(contents) {
  const text = String(contents).replace(/^﻿/, '');
  const header = /^\s*#nexus/i.exec(text);
  if (!header) return { count: 0, shown: [] };
  const first = [], last = [];
  let count = 0;
  try {
    const s = new Scanner(text, header[0].length);
    for (let tok; (tok = s.token());) {
      if (word(tok) !== 'begin') { if (tok.type !== ';') s.skip(); continue; }
      const block = s.token();
      s.rest();
      const inTrees = word(block) === 'trees';
      for (let c; (c = s.token());) {
        if (c.type === ';') continue;
        const command = word(c);
        if (command === 'end' || command === 'endblock') { s.rest(); break; }
        if (inTrees && (command === 'tree' || command === 'utree')) {
          let nameTok = s.token();
          if (nameTok && nameTok.value === '*') nameTok = s.token();
          const entry = { index: count++, name: nameTok && isValue(nameTok) ? nameTok.value : '' };
          if (first.length < LIST_EDGE) first.push(entry);
          else { last.push(entry); if (last.length > LIST_EDGE) last.shift(); }
        }
        s.skip();
      }
    }
  } catch {
    // A file that stops making sense lists what was found; reading it says what is wrong
  }
  return { count, shown: first.concat(last) };
}

// ---- writing ----

// Characters a Nexus label needs quotes for: whitespace, punctuation, and "_", which Nexus
// readers may turn into a space when it is not quoted (#315)
const PUNCTUATION = /[\s()[\]{}/\\,;:=*'"`+<>_-]/;

// A label as Nexus writes it: as it is, or in single quotes with '' for a quote
export const quoteLabel = label => (label !== '' && !PUNCTUATION.test(label) ? label : "'" + label.replace(/'/g, "''") + "'");

// Names for the taxa: their IDs as they are, but with line breaks and other control
// characters as spaces, and repeats numbered, since Nexus tools match taxa by name. Returns
// { names, changed }, `changed` being [{ from, to }].
export function taxonNames(ids) {
  const used = new Set();
  const names = [], changed = [];
  for (const id of ids) {
    const from = String(id);
    let name = from.replace(/[\x00-\x1f\x7f]/g, ' ') || 'unnamed';
    if (used.has(name)) {
      for (let k = 2; ; k++) if (!used.has(name + '_' + k)) { name = name + '_' + k; break; }
    }
    used.add(name);
    names.push(name);
    if (name !== from) changed.push({ from, to: name });
  }
  return { names, changed };
}

const taxaBlock = names => ['BEGIN TAXA;', `  DIMENSIONS NTAX=${names.length};`, '  TAXLABELS']
  .concat(names.map(n => '    ' + quoteLabel(n)), ['  ;', 'END;']);

const header = ['#NEXUS', '[Written by MicrobeTrace]', ''];

// A tree (Newick text, as patristic writes it) as a Nexus file with a TAXA block and a TREES
// block, the tips numbered through a TRANSLATE table (what FigTree opens). Returns
// { text, changed }.
export function writeTree(newick, { title = 'tree1' } = {}) {
  const labels = [];
  const read = readTree(newick, 0, label => { labels.push(label); return String(labels.length); });
  const { names, changed } = taxonNames(labels);
  const translate = names.map((n, i) => `    ${i + 1} ${quoteLabel(n)}`).join(',\n');
  const text = header.concat(taxaBlock(names), ['', 'BEGIN TREES;', '  TRANSLATE', translate, '  ;',
    `  TREE ${quoteLabel(String(title))} = [&R] ${read.newick}`, 'END;']).join('\n') + '\n';
  return { text, changed };
}

const NUCLEOTIDES = /^[ACGTURYKMSWBDHVN?-]*$/i;

// An alignment ([{ id, seq }]) as a Nexus file with a TAXA block and a DATA block, one sequence
// to a line. Sequences shorter than the longest are padded with "-" (one length is needed),
// and characters Nexus would misread ([ ; and the like) become "?". Returns
// { text, changed, padded, replaced }.
export function writeAlignment(records) {
  const { names, changed } = taxonNames(records.map(r => r.id));
  let replaced = 0;
  const seqs = records.map(r => String(r.seq == null ? '' : r.seq).replace(/\s+/g, '').replace(/[^A-Za-z?*-]/g, () => { replaced++; return '?'; }));
  const sites = seqs.reduce((most, s) => Math.max(most, s.length), 0);
  let padded = 0;
  const dna = seqs.every(s => NUCLEOTIDES.test(s));
  const labels = names.map(quoteLabel);
  const width = labels.reduce((most, l) => Math.max(most, l.length), 0);
  const rows = seqs.map((s, i) => {
    if (s.length < sites) { padded++; s = s + '-'.repeat(sites - s.length); }
    return '    ' + labels[i].padEnd(width) + '  ' + s;
  });
  const text = header.concat(taxaBlock(names), ['', 'BEGIN DATA;', `  DIMENSIONS NTAX=${names.length} NCHAR=${sites};`,
    `  FORMAT DATATYPE=${dna ? 'DNA' : 'PROTEIN'} MISSING=? GAP=-;`, '  MATRIX'], rows, ['  ;', 'END;']).join('\n') + '\n';
  return { text, changed, padded, replaced };
}

// A distance matrix (`matrix` is n*n, row by row) as a Nexus file with a TAXA block and a
// DISTANCES block: the lower triangle with its diagonal, as SplitsTree reads it. Nexus has no
// way to write a distance that is not a number (no comparable sites) or infinite (saturated),
// so those are written as missing ("?") and counted. Returns { text, changed, special }.
export function writeDistances(ids, matrix) {
  const n = ids.length;
  const { names, changed } = taxonNames(ids);
  const labels = names.map(quoteLabel);
  const width = labels.reduce((most, l) => Math.max(most, l.length), 0);
  let special = 0;
  const rows = [];
  for (let r = 0; r < n; r++) {
    const cells = [];
    for (let c = 0; c <= r; c++) {
      const v = r === c ? 0 : matrix[r * n + c];
      if (Number.isFinite(v)) cells.push(String(v));
      else { special++; cells.push('?'); }
    }
    rows.push('    ' + labels[r].padEnd(width) + '  ' + cells.join(' '));
  }
  const text = header.concat(taxaBlock(names), ['', 'BEGIN DISTANCES;', `  DIMENSIONS NTAX=${n};`,
    '  FORMAT TRIANGLE=LOWER DIAGONAL LABELS MISSING=?;', '  MATRIX'], rows, ['  ;', 'END;']).join('\n') + '\n';
  return { text, changed, special };
}

// What an export tells the user about the names it changed, as one sentence (or '')
export function describeChanges(changed) {
  if (!changed.length) return '';
  const list = changed.slice(0, 3).map(c => `${shown(c.from)} is ${shown(c.to)}`).join(', ');
  return `${plural(changed.length, 'name')} ${changed.length === 1 ? 'was' : 'were'} changed so that Nexus readers can tell the taxa apart (repeats numbered, line breaks made spaces): ${list}${changed.length > 3 ? ', ...' : ''}.`;
}

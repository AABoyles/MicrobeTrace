// @ts-check
// PHYLIP: alignments and distance matrices (#304, #313). Not a format of its own in the
// Files view: an alignment is read as FASTA and a matrix as a distance matrix, so this
// module recognises the two forms and turns them into the text those formats read
// (asFasta, asMatrixCsv); fasta.detect and matrix.detect call `sniff`. It also writes
// both forms (writeMatrix, writeAlignment). Nothing here touches the session or the page.
//
// An alignment starts with "taxa sites" (PHYLIP options such as "I" may follow), then a
// name and sequence for each taxon: sequential (a taxon's whole sequence, wrapped or not,
// before the next taxon) or interleaved (a block of taxa with names, then blocks of
// sequence alone). A matrix starts with "taxa" alone, then a name and distances per taxon:
// the full square, or the lower triangle with or without the diagonal. Names are strict
// (the first 10 characters) or relaxed (up to the first whitespace).

const RESIDUES = /^[A-Za-z\-?.*=]+$/;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const MISSING = /^[+-]?(nan|na)$/i;
const INFINITE = /^([+-]?)(inf|infinity)$/i;
const lines = text => text.split(/\r\n|\r|\n/).map(l => l.trim()).filter(l => l !== '');
const STRICT = 10;
// How many rows detection reads: enough to tell the forms from tables, bounded for huge files
const SAMPLE = 30;

const splitName = (line, strict) => {
  if (strict) return { name: line.slice(0, STRICT).trim(), rest: line.slice(STRICT) };
  const m = /^(\S+)\s+(.*)$/.exec(line);
  return m ? { name: m[1], rest: m[2] } : { name: line, rest: '' };
};
const residues = s => s.replace(/\s+/g, '');
const validResidues = s => s === '' || RESIDUES.test(s);

// The taxa of an alignment's lines (after the header) as [{ id, seq }], or null when they
// do not fit the header's counts. `partial` only checks that the lines it is given look
// like names with sequence (detection).
function readAlignment(rows, n, m, strict, interleaved, partial) {
  const first = rows.slice(0, n).map(l => splitName(l, strict));
  if (first.length < n && !partial) return null;
  if (first.some(f => f.name === '')) return null;
  if (partial) {
    return first.length > 0 && first.every(f => {
      const s = residues(f.rest);
      return s.length > 0 && s.length <= m && validResidues(s);
    }) ? [] : null;
  }
  const names = first.map(f => f.name);
  if (interleaved) {
    const seqs = first.map(f => residues(f.rest));
    if (!seqs.every(validResidues) || new Set(names).size !== n) return null;
    const rest = rows.slice(n);
    if (rest.length % n !== 0) return null;
    for (let i = 0; i < rest.length; i++) {
      const s = residues(rest[i]);
      if (!validResidues(s)) return null;
      seqs[i % n] += s;
    }
    return seqs.every(s => s.length === m) ? names.map((id, i) => ({ id, seq: seqs[i] })) : null;
  }
  // Sequential: a taxon's sequence runs over lines until it holds all the sites
  const out = [];
  let at = 0;
  for (let k = 0; k < n; k++) {
    const { name, rest } = splitName(rows[at++] || '', strict);
    let seq = residues(rest);
    while (seq.length < m && at < rows.length) {
      const s = residues(rows[at++]);
      if (!validResidues(s)) return null;
      seq += s;
    }
    if (name === '' || seq.length !== m || !validResidues(seq)) return null;
    out.push({ id: name, seq });
  }
  return at === rows.length ? out : null;
}

// The shapes of a matrix's rows: how many distances row r (from 0) holds
const SHAPES = {
  square: (r, n) => n,
  'lower-diagonal': r => r + 1,
  lower: r => r
};

const cell = token => {
  if (NUMBER.test(token)) return Number(token);
  if (MISSING.test(token)) return null;
  const inf = INFINITE.exec(token);
  return inf ? (inf[1] === '-' ? -Infinity : Infinity) : undefined;
};

// A matrix's rows as { names, rows, shape }, or null. `partial`: only the rows given, which
// need not be all n (detection).
function readMatrix(rows, n, strict, shape, partial) {
  if (!partial && rows.length !== n) return null;
  const names = [], values = [];
  for (let r = 0; r < rows.length; r++) {
    const want = SHAPES[shape](r, n);
    let name, tokens;
    if (strict) {
      name = rows[r].slice(0, STRICT).trim();
      tokens = rows[r].slice(STRICT).split(/\s+/).filter(Boolean);
    } else {
      tokens = rows[r].split(/\s+/);
      name = tokens.shift();
    }
    if (!name || tokens.length !== want) return null;
    const cells = tokens.map(cell);
    if (cells.includes(undefined)) return null;
    names.push(name);
    values.push(cells);
  }
  return { names, rows: values, shape };
}

// What a text is: { kind: 'alignment', records: [{ id, seq }] }, { kind: 'matrix', names,
// rows, shape }, or one of those kinds with a `problem` when it begins as PHYLIP does and then is not. Returns null
// for text that does not begin as PHYLIP. With `partial`, reads only the first rows, and
// the result holds no data (it is for detection).
/** @returns {any} */
export function read(text, partial = false) {
  // (A first line that is not a count ends it before the text is split: a FASTA file may be huge)
  if (!/^\s*\d/.test(text)) return null;
  const all = lines(partial ? text.slice(0, 20000) : text);
  if (all.length < 2) return null;
  const alignmentHeader = /^(\d+)\s+(\d+)(\s+[A-Za-z]+)*$/.exec(all[0]);
  const matrixHeader = /^(\d+)$/.exec(all[0]);
  if (!alignmentHeader && !matrixHeader) return null;
  const body = all.slice(1);
  if (alignmentHeader) {
    const n = Number(alignmentHeader[1]), m = Number(alignmentHeader[2]);
    if (n < 1 || m < 1 || n > body.length) return null;
    if (partial) {
      const rows = body.slice(0, Math.min(n, SAMPLE));
      return [false, true].some(strict => readAlignment(rows, rows.length, m, strict, false, true)) ? { kind: 'alignment', records: [] } : null;
    }
    for (const strict of [false, true]) {
      for (const interleaved of [true, false]) {
        const records = readAlignment(body, n, m, strict, interleaved, false);
        if (records) return { kind: 'alignment', records };
      }
    }
    return { kind: 'alignment', problem: `its header says ${n} sequence${n === 1 ? '' : 's'} of ${m} sites, but the sequences below it do not match that` };
  }
  const n = Number(matrixHeader[1]);
  if (n < 2 || (partial && body.length < 2)) return null;
  const rows = partial ? body.slice(0, Math.min(n, SAMPLE)) : body;
  for (const shape of Object.keys(SHAPES)) {
    for (const strict of [false, true]) {
      const matrix = readMatrix(rows, n, strict, shape, partial);
      if (matrix) return partial ? { kind: 'matrix', names: [], rows: [], shape } : { kind: 'matrix', ...matrix };
    }
  }
  if (partial) return null;
  return { kind: 'matrix', problem: body.length !== n
    ? `its header says ${n} taxa but it has ${body.length} row${body.length === 1 ? '' : 's'}`
    : `its ${n} rows are not a square or lower-triangular table of distances` };
}

// 'alignment', 'matrix' or null: what the start of a text is, for detection
export function sniff(text) {
  const found = read(text, true);
  return found && found.kind || null;
}

// An alignment as FASTA text, which the FASTA reader takes; text that is not a PHYLIP
// alignment comes back as it is. Whitespace in a name becomes "_", since FASTA ends an ID there.
export function asFasta(text) {
  const found = read(text);
  if (!found || found.kind !== 'alignment') return text;
  if (found.problem) throw new Error(found.problem);
  return found.records.map(r => '>' + r.id.replace(/\s+/g, '_') + '\n' + r.seq).join('\n') + '\n';
}

const quote = s => '"' + s.replace(/"/g, '""') + '"';

// A matrix as CSV text for the matrix reader: no header row, a name and then a full row of
// cells (empty above the diagonal of a triangle, and for a distance given as nan, which is
// no distance). Text that is not a PHYLIP matrix comes back as it is.
export function asMatrixCsv(text) {
  const found = read(text);
  if (!found || found.kind !== 'matrix') return text;
  if (found.problem) throw new Error(found.problem);
  const { names, rows } = found;
  return names.map((name, r) => {
    const cells = new Array(names.length).fill('');
    rows[r].forEach((v, c) => { if (v !== null) cells[c] = String(v); });
    return quote(name) + ',' + cells.join(',');
  }).join('\n') + '\n';
}

// ---- writing ----

// Names every reader takes: whitespace and the characters tree and PHYLIP readers end a
// name at become "_"; strict names are cut to 10 characters; a repeat after either gets a
// number. Returns { names, changed }, `changed` being [{ from, to }] for each name that is
// not as it was, so that the export can say so.
export function safeNames(ids, { strict = false } = {}) {
  const used = new Set();
  const names = [], changed = [];
  for (const id of ids) {
    const from = String(id);
    let name = from.replace(/[\s()[\]:;,'"<>]/g, '_') || 'x';
    if (strict) name = name.slice(0, STRICT);
    if (used.has(name)) {
      for (let k = 2; ; k++) {
        const suffix = strict ? String(k) : '_' + k;
        const candidate = (strict ? name.slice(0, STRICT - suffix.length) : name) + suffix;
        if (!used.has(candidate)) { name = candidate; break; }
      }
    }
    used.add(name);
    names.push(name);
    if (name !== from) changed.push({ from, to: name });
  }
  return { names, changed };
}

const label = (name, strict) => (strict ? name.padEnd(STRICT) : name) + ' ';

// One distance as PHYLIP readers take it: nan for no comparable sites and inf for a
// saturated distance (C's scanf and R's as.numeric read both; PHYLIP's own programs do not,
// so a file holding them is flagged, see `special`)
const number = v => v !== v ? 'nan' : v === Infinity ? 'inf' : v === -Infinity ? '-inf' : String(v);

// A distance matrix (`matrix` is n*n, row by row) as PHYLIP text.
// options.layout: 'square' (default) or 'lower' (the lower triangle without the diagonal);
// options.strict: names of 10 characters. Returns { text, changed, special }, `special` being
// how many written distances are nan or inf.
export function writeMatrix(labels, matrix, { layout = 'square', strict = false } = {}) {
  const n = labels.length;
  const { names, changed } = safeNames(labels, { strict });
  const out = [String(n)];
  let special = 0;
  for (let r = 0; r < n; r++) {
    const cells = [];
    const end = layout === 'lower' ? r : n;
    for (let c = 0; c < end; c++) {
      const v = r === c ? 0 : matrix[r * n + c];
      if (!Number.isFinite(v)) special++;
      cells.push(number(v));
    }
    out.push((label(names[r], strict) + cells.join(' ')).trimEnd());
  }
  return { text: out.join('\n') + '\n', changed, special };
}

// An alignment ([{ id, seq }]) as sequential PHYLIP text. Sequences shorter than the longest
// are padded with "-" (PHYLIP needs one length); `padded` counts them.
export function writeAlignment(records, { strict = false } = {}) {
  const { names, changed } = safeNames(records.map(r => r.id), { strict });
  const seqs = records.map(r => residues(String(r.seq)));
  const sites = seqs.reduce((most, s) => Math.max(most, s.length), 0);
  let padded = 0;
  const out = [`${records.length} ${sites}`];
  seqs.forEach((s, i) => {
    if (s.length < sites) { padded++; s = s + '-'.repeat(sites - s.length); }
    out.push(label(names[i], strict) + s);
  });
  return { text: out.join('\n') + '\n', changed, padded };
}

// What an export tells the user about the names it changed, as one sentence (or '')
export function describeChanges(changed, strict) {
  if (!changed.length) return '';
  const shown = changed.slice(0, 3).map(c => `"${c.from}" is "${c.to}"`).join(', ');
  return `${changed.length.toLocaleString()} name${changed.length === 1 ? ' was' : 's were'} changed so that PHYLIP readers accept ${changed.length === 1 ? 'it' : 'them'} (${strict ? 'cut to 10 characters, ' : ''}spaces and ( ) [ ] : ; , replaced with "_", repeats numbered): ${shown}${changed.length > 3 ? ', ...' : ''}.`;
}

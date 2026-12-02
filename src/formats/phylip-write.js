// @ts-check
// PHYLIP written: distance matrices and alignments, for the Heatmap's and the Sequences view's
// exports (#313). Apart from the reader (phylip.js), which the Files view loads with the page,
// so that these load only when an export runs (Refs #421). Nothing here touches the session or
// the page.
import { STRICT, residues } from './phylip.js';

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

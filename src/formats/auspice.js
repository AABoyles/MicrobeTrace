// @ts-check
// Nextstrain's Auspice JSON, version 2 (what `augur export v2` writes): a tree with each
// node's metadata (#309). A composite format (see src/formats/index.js): it gives the tree as
// Newick text, which the Files view reads as it reads a Newick file (so the Phylogenetic Tree
// view and the patristic distances work unchanged), and the tips' values as node fields.
//
// Decisions, made so a maintainer can revisit them:
//  - Branch lengths are the difference in `node_attrs.div` (divergence) along each branch. A
//    tree with no `div` anywhere (a time-only export) uses the difference in `num_date`, in
//    years; a tree with neither cannot give distances, and the file is refused.
//  - Internal nodes (NODE_0000123) are not nodes and are left unnamed in the tree; they only
//    give the distances.
//  - A node attribute is `{ value, confidence? }` (or a bare value): the value is the field.
//    Objects with no value, and `hidden`, are dropped. The order of `meta.colorings` sets the
//    order of the fields; their titles are not used, since a field has no display title here.
//  - `num_date` is a decimal year (2020.5). It stays a number field, and `date` is added as an
//    ISO date (yyyy-mm-dd) for the Timeline and date fields, unless the file has a `date` of its
//    own. A confidence interval becomes `num_date_lower` and `num_date_upper`.
//  - Names that Newick cannot hold (spaces and ( ) [ ] : ; , ' ") become "_", in the tree and
//    the nodes alike, so they still match; a repeated name gets "_2", "_3"... after it.
//  - It is not read in a worker: the file is parsed once, in linear time, and the work that
//    grows with the square of the tips (their links) is the Newick path's, which it already does
//    in chunks. Revisit if a real build is slow.
//  - Version 1 (a `*_tree.json` and `*_meta.json` pair), narratives and mutations are not read.
export const name = 'auspice';
export const label = 'Auspice JSON';
export const button = 'Auspice';
export const extensions = ['json'];
export const carries = ['newick', 'node'];

// A tree this large is not read, so a hostile file cannot make the page build text without end
const MAX_TREE_NODES = 2000000;

// Nextstrain's own files are often called auspice.json or something_auspice.json, but a bare
// .json is not enough to call a file this kind (and the contents decide first, see detect)
export const matchName = (extension, fileName = '') => extension === 'json' && /auspice/i.test(fileName);

// The text last parsed, so detecting a file and reading it do not parse it twice
let lastText = null, lastValue = null;
function json(text) {
  if (text === lastText) return lastValue;
  const value = JSON.parse(text);
  lastText = text;
  lastValue = value;
  return value;
}

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

// A version 2 Auspice file has `version` "v2", a `meta` object and a `tree` object that is a
// node (with a name or children). Sessions, HIV-TRACE and GHOST output, and Microreact projects
// have no such version and tree, so none of them is taken for one. The text is checked for the
// three keys before it is parsed, so other files are not parsed for this.
export const detect = text => {
  const start = text.trimStart();
  if (!start.startsWith('{')) return false;
  if (!/"version"\s*:\s*"v2"/.test(start) || !/"meta"\s*:\s*\{/.test(start) || !/"tree"\s*:\s*\{/.test(start)) return false;
  try {
    const data = json(start);
    return isObject(data) && data.version === 'v2' && isObject(data.meta) && isObject(data.tree) && ('name' in data.tree || Array.isArray(data.tree.children));
  } catch {
    return false;
  }
};

// A decimal year as an ISO date, or undefined when it is not a year this can name
export function isoDate(year) {
  if (typeof year !== 'number' || !Number.isFinite(year) || year < 1000 || year >= 10000) return undefined;
  const whole = Math.floor(year);
  const start = Date.UTC(whole, 0, 1), end = Date.UTC(whole + 1, 0, 1);
  return new Date(start + (year - whole) * (end - start)).toISOString().slice(0, 10);
}

const number = value => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

// An attribute's value: from { value }, or the bare value; objects without one are dropped
function valueOf(attr) {
  const value = isObject(attr) ? attr.value : attr;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  return number(value);
}

// Names the node list reads specially, so an attribute called that is kept under another name
const RESERVED = new Set(['_id', 'origin', 'seq']);

// The tip's name as Newick can hold it
const safe = text => String(text).replace(/[\s()[\]:;,'"]/g, '_');

// A branch length, without the noise of subtracting two decimals
const length = value => Number(value.toFixed(12));

// The file as { tree, nodes, warnings }, or throws an Error saying what is wrong
export function parse(contents) {
  let data;
  try {
    data = json(String(contents).replace(/^﻿/, '').trimStart());
  } catch {
    throw new Error('This is not valid JSON, so it cannot be read as an Auspice file');
  }
  if (!isObject(data) || !isObject(data.tree)) throw new Error('This JSON has no tree, so it is not an Auspice file');
  if (data.version !== 'v2') throw new Error('Only Auspice version 2 files are read (an old one is a pair of _tree.json and _meta.json files). Export it again with augur export v2');

  // Pass 1, without recursion (a hostile tree can be as deep as the file is long): the nodes in
  // an order that has every parent before its children
  const order = [];
  const stack = [{ node: data.tree, parent: -1 }];
  let anyDiv = false;
  while (stack.length) {
    const { node, parent } = /** @type {any} */ (stack.pop());
    if (!isObject(node)) throw new Error('The tree has a node that is not an object');
    if (order.length >= MAX_TREE_NODES) throw new Error(`The tree has more than ${MAX_TREE_NODES.toLocaleString()} nodes, which is too many to read`);
    const attrs = isObject(node.node_attrs) ? node.node_attrs : {};
    const div = number(isObject(attrs.div) ? attrs.div.value : attrs.div);
    const date = number(isObject(attrs.num_date) ? attrs.num_date.value : attrs.num_date);
    if (div !== undefined) anyDiv = true;
    const index = order.length;
    const children = Array.isArray(node.children) ? node.children : [];
    order.push({ node, attrs, parent, div, date, children: [], leaf: children.length === 0 });
    if (parent >= 0) order[parent].children.push(index);
    // (Pushed in reverse so the children come out in the file's order)
    for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i], parent: index });
  }
  const useDate = !anyDiv;
  if (useDate && !order.some(n => n.date !== undefined)) {
    throw new Error('This tree has no divergence (node_attrs.div) or dates (num_date), so it gives no distances');
  }
  const measure = n => useDate ? n.date : n.div;

  const tips = order.filter(n => n.leaf);
  if (tips.length < 2) throw new Error('This tree has fewer than two tips, so it holds nothing to connect');
  const warnings = [];

  // Unique, Newick-safe names for the tips
  const used = new Set();
  const names = new Map();
  let renamed = 0;
  tips.forEach((tip, i) => {
    const given = typeof tip.node.name === 'string' && tip.node.name !== '' ? tip.node.name : `tip_${i + 1}`;
    const base = safe(given);
    if (base !== given) renamed++;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
    used.add(id);
    names.set(tip, id);
  });
  if (renamed) warnings.push(`${renamed.toLocaleString()} tip name${renamed === 1 ? ' has' : 's have'} spaces or punctuation that a tree cannot hold, so ${renamed === 1 ? 'it was' : 'they were'} changed to underscores.`);

  // Branch lengths; a branch with no value at one end counts as 0, and those are counted
  let missing = 0, negative = 0;
  const lengths = new Array(order.length);
  order.forEach((n, i) => {
    if (n.parent < 0) { lengths[i] = null; return; }
    const here = measure(n), above = measure(order[n.parent]);
    if (here === undefined || above === undefined) { missing++; lengths[i] = 0; return; }
    const d = here - above;
    if (d < 0) negative++;
    lengths[i] = length(d);
  });
  if (missing) warnings.push(`${missing.toLocaleString()} branch${missing === 1 ? ' has' : 'es have'} no ${useDate ? 'date' : 'divergence'} at one end, so ${missing === 1 ? 'it counts' : 'they count'} as length 0.`);
  if (negative) warnings.push(`${negative.toLocaleString()} branch${negative === 1 ? ' has a negative length' : 'es have negative lengths'} (the ${useDate ? 'date' : 'divergence'} goes down ${negative === 1 ? 'it' : 'them'}), so some distances may be too short.`);
  if (useDate) warnings.push('This tree has no divergence, so its branch lengths are the years between dates.');

  // The Newick text, written in one pass over a stack of what is still to write: a node
  // (a number) or text. Joining each node's text into its parent's would copy a deep tree's
  // text once per level, which grows with the square of the depth.
  const out = [];
  /** @type {(number | string)[]} */
  const todo = [0];
  while (todo.length) {
    const item = todo.pop();
    if (typeof item === 'string') { out.push(item); continue; }
    const n = order[item];
    const tail = (n.leaf ? names.get(n) : '') + (lengths[item] === null ? '' : ':' + lengths[item]);
    if (!n.children.length) { out.push(tail); continue; }
    todo.push(')' + tail);
    for (let k = n.children.length - 1; k >= 0; k--) {
      todo.push(n.children[k]);
      if (k > 0) todo.push(',');
    }
    out.push('(');
  }
  const tree = out.join('') + ';';

  // The tips' fields, those named in meta.colorings first
  const colorings = Array.isArray(data.meta && data.meta.colorings) ? data.meta.colorings.map(c => isObject(c) ? c.key : null).filter(k => typeof k === 'string') : [];
  const nodes = tips.map(tip => {
    /** @type {Record<string, any>} */
    const row = { _id: names.get(tip) };
    const ordered = colorings.filter(k => k in tip.attrs).concat(Object.keys(tip.attrs).filter(k => !colorings.includes(k)));
    for (const key of ordered) {
      if (key === '__proto__' || key === 'hidden') continue;
      const value = valueOf(tip.attrs[key]);
      if (value === undefined) continue;
      row[RESERVED.has(key) || key.startsWith('_') ? 'auspice' + (key.startsWith('_') ? '' : '_') + key : key] = value;
    }
    if (tip.date !== undefined) {
      row.num_date = tip.date;
      if (!('date' in row)) {
        const iso = isoDate(tip.date);
        if (iso) row.date = iso;
      }
      const confidence = isObject(tip.attrs.num_date) ? tip.attrs.num_date.confidence : undefined;
      if (Array.isArray(confidence) && confidence.length === 2) {
        const [low, high] = confidence.map(number);
        if (low !== undefined && high !== undefined && low !== high) { row.num_date_lower = low; row.num_date_upper = high; }
      }
    }
    return row;
  });
  return { tree, nodes, warnings };
}

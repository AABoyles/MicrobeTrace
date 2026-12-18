// @ts-check
// Filtering nodes by their values (#456): rules like "state is Georgia", "age
// from 20 to 40" or "sampled on or before 2020-03-01", kept in the settings
// (node-filters, never in session.data) and combined with AND or OR. A node
// that fails them is hidden the way the timeline hides one: it keeps its
// cluster, and MT.setNodeVisibility leaves it out of every view.
//
// The rules are a flat list with one AND/OR choice for all of them, which is
// all a first version needs; groups of rules could come later.
//
// Rules on the network's structure (#588) sit in the same list: within N links
// of chosen nodes (ego), a range of links (degree), the k-core, the largest
// cluster, and a range of cluster sizes. They have no field. Each is worked out
// on the visible links (under the threshold, in the clusters shown), before the
// node filters hide anything, so every rule sees the same network and AND/OR
// mean what they say. The ego rule keeps the IDs of the nodes it starts from,
// so it lasts through a change of threshold or selection.
//
// action "filter" (the default) hides the nodes that fail; "select" hides
// nothing, and the nodes that pass are selected when the filters change.
//
// Saved sessions are hostile, so a stored value is read through
// normalizeFilters, and a node's value through Object.hasOwn (a field may be
// named __proto__ or constructor).
import { MTDates } from './dates.js';
import { coreNumbers, bfsDistances } from './network-algorithms.js';

/** The rules on a node's value */
export const VALUE_OPERATORS = ['equals', 'one-of', 'range', 'before', 'after', 'contains'];
/** The rules on the network's structure (#588), which take no field */
export const STRUCTURE_OPERATORS = ['ego', 'degree', 'k-core', 'giant-component', 'cluster-size'];
export const OPERATORS = VALUE_OPERATORS.concat(STRUCTURE_OPERATORS);
export const ACTIONS = ['filter', 'select'];
const MATCHES = ['all', 'any'];

/** Whether a rule is on the network's structure (and so needs the network) */
export const isStructural = rule => STRUCTURE_OPERATORS.includes(rule.op);

// Enough for any filter a person builds, and a bound on what a session file can ask for
export const MAX_RULES = 50;
const MAX_VALUES = 1000;
const MAX_TEXT = 1000;
// The most links an ego rule reaches out, and the largest k of a k-core
export const MAX_DEPTH = 100;
const MAX_K = 1e6;

export const emptyFilters = () => ({ match: 'all', rules: [], action: 'filter' });

const text = value => String(value).slice(0, MAX_TEXT);
// Text and numbers only: a value from a session file may be an object whose
// toString is not a function
const plain = v => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
const finite = value => {
  if (!plain(value) || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return isNaN(n) ? null : n;
};

// One rule as stored, or null if it isn't one
export function normalizeRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const own = key => Object.hasOwn(raw, key) ? raw[key] : undefined;
  const field = own('field'), op = own('op'), value = own('value'), values = own('values');
  if (typeof op === 'string' && STRUCTURE_OPERATORS.includes(op)) return normalizeStructural(op, own);
  if (typeof field !== 'string' || !field || typeof op !== 'string' || !OPERATORS.includes(op)) return null;
  const rule = { field: text(field), op };
  if (op === 'one-of') {
    if (!Array.isArray(values)) return null;
    rule.values = values.slice(0, MAX_VALUES).filter(plain).map(text);
    if (!rule.values.length) return null;
  } else if (op === 'range') {
    rule.min = finite(own('min'));
    rule.max = finite(own('max'));
    if (rule.min === null && rule.max === null) return null;
  } else {
    if (!plain(value)) return null;
    rule.value = text(value);
    if ((op === 'before' || op === 'after') && !MTDates.parseDate(rule.value)) return null;
    // (Containing nothing would keep every node: no rule at all)
    if (op === 'contains' && rule.value === '') return null;
  }
  return rule;
}

// A whole number from min to max, or null
const whole = (value, min, max) => {
  const n = finite(value);
  return n !== null && Number.isInteger(n) && n >= min && n <= max ? n : null;
};

// A rule on the structure, or null. A range needs one end at least, and not
// the larger first.
function normalizeStructural(op, own) {
  if (op === 'giant-component') return { op };
  if (op === 'k-core') {
    const k = whole(own('k'), 1, MAX_K);
    return k === null ? null : { op, k };
  }
  if (op === 'ego') {
    const ids = own('ids');
    if (!Array.isArray(ids)) return null;
    const kept = Array.from(new Set(ids.slice(0, MAX_VALUES).filter(plain).map(text)));
    const depth = own('depth') === undefined ? 1 : whole(own('depth'), 0, MAX_DEPTH);
    return kept.length && depth !== null ? { op, ids: kept, depth } : null;
  }
  // degree and cluster-size: a range of whole numbers
  const min = finite(own('min')), max = finite(own('max'));
  if (min === null && max === null) return null;
  if (min !== null && max !== null && min > max) return null;
  return { op, min, max };
}

// The filters as stored, with what isn't a rule left out
export function normalizeFilters(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyFilters();
  const match = Object.hasOwn(raw, 'match') && MATCHES.includes(raw.match) ? raw.match : 'all';
  const rules = Object.hasOwn(raw, 'rules') && Array.isArray(raw.rules) ? raw.rules.slice(0, MAX_RULES).map(normalizeRule).filter(Boolean) : [];
  const action = Object.hasOwn(raw, 'action') && ACTIONS.includes(raw.action) ? raw.action : 'filter';
  return { match, rules, action };
}

// Saved combinations of filters (#588), kept with the session as a list of
// {name, filters} (a list, not an object keyed by name: a name may be
// __proto__). Names are unique; a later one of the same name is dropped.
export const MAX_PRESETS = 50;
const MAX_NAME = 100;

export function normalizePresets(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(), out = [];
  for (const item of raw.slice(0, MAX_PRESETS)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const name = Object.hasOwn(item, 'name') && typeof item.name === 'string' ? item.name.trim().slice(0, MAX_NAME) : '';
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, filters: normalizeFilters(Object.hasOwn(item, 'filters') ? item.filters : null) });
  }
  return out;
}

/**
 * The presets with filters saved under a name, replacing one of that name (the
 * name is trimmed); null when the name is empty or there are too many
 * @param {any} presets
 * @param {string} name
 * @param {any} filters
 */
export function savePreset(presets, name, filters) {
  const list = normalizePresets(presets);
  const key = String(name).trim().slice(0, MAX_NAME);
  if (!key) return null;
  const at = list.findIndex(p => p.name === key);
  const entry = { name: key, filters: normalizeFilters(filters) };
  if (at >= 0) list[at] = entry;
  else if (list.length >= MAX_PRESETS) return null;
  else list.push(entry);
  return list;
}

// A node's own value for a field (never one inherited from Object.prototype)
const valueOf = (node, field) => node && Object.hasOwn(node, field) ? node[field] : undefined;

const isMissing = v => v === null || v === undefined || v === '' || (typeof v === 'number' && isNaN(v)) || (Array.isArray(v) && v.length === 0);

// Equal as text, or as numbers when both read as numbers ("10" and 10, "1.50" and 1.5)
function equal(value, wanted) {
  const a = String(value).trim(), b = wanted.trim();
  if (a === b) return true;
  const x = finite(a), y = finite(b);
  return x !== null && y !== null && x === y;
}

// A value that is a list (a node's files) matches when one of its items does
const anyItem = (value, test) => Array.isArray(value) ? value.some(test) : test(value);

// A predicate for one rule over these nodes. Dates are read in the order the
// field's own values are written in (day or month first), as the timeline does.
export function compileRule(rule, nodes = [], context = {}) {
  const { field, op } = rule;
  if (isStructural(rule)) return compileStructural(rule, nodes, context);
  if (op === 'equals' || op === 'one-of') {
    const wanted = op === 'equals' ? [rule.value] : rule.values;
    // Equals "" matches a missing value: the only way to ask for one
    const wantsMissing = wanted.some(w => w.trim() === '');
    return node => {
      const v = valueOf(node, field);
      if (isMissing(v)) return wantsMissing;
      return anyItem(v, item => !isMissing(item) && wanted.some(w => equal(item, w)));
    };
  }
  if (op === 'range') {
    const min = rule.min, max = rule.max;
    return node => {
      const v = valueOf(node, field);
      return anyItem(v, item => {
        const n = typeof item === 'boolean' ? null : finite(item);
        return n !== null && (min === null || n >= min) && (max === null || n <= max);
      });
    };
  }
  if (op === 'before' || op === 'after') {
    const order = MTDates.dateOrderOf(nodes.map(d => valueOf(d, field))).order;
    const bound = MTDates.parseDate(rule.value);
    const limit = bound ? +bound : NaN;
    // A node with no date in the field fails: nothing says when it was
    return node => {
      const date = MTDates.parseDate(valueOf(node, field), order);
      if (!date) return false;
      return op === 'before' ? +date <= limit : +date >= limit;
    };
  }
  // contains: text, ignoring case; a list's items are searched one by one
  const needle = String(rule.value).toLowerCase();
  return node => {
    const v = valueOf(node, field);
    if (isMissing(v)) return false;
    return anyItem(v, item => !isMissing(item) && String(item).toLowerCase().includes(needle));
  };
}

// The network over node positions: given, made on demand, or no links at all
function networkOf(nodes, context) {
  if (!context.cache) context.cache = {};
  if (!context.cache.net) {
    const given = typeof context.network === 'function' ? context.network() : context.network;
    context.cache.net = given || { nbr: nodes.map(() => []), eds: nodes.map(() => []) };
  }
  return context.cache.net;
}

// How many nodes are in each node's cluster (its `cluster`, which tagClusters
// sets from the visible links; a node without one is a cluster of its own)
function clusterSizes(nodes, context) {
  if (!context.cache) context.cache = {};
  if (!context.cache.sizes) {
    const keyOf = d => {
      const c = valueOf(d, 'cluster');
      return typeof c === 'number' && c >= 0 ? c : null;
    };
    const count = new Map();
    nodes.forEach(d => { const c = keyOf(d); if (c !== null) count.set(c, (count.get(c) || 0) + 1); });
    // The largest cluster; of those that tie, the first numbered
    let giant = null;
    count.forEach((n, c) => { if (giant === null || n > /** @type {number} */ (count.get(giant)) || (n === count.get(giant) && c < giant)) giant = c; });
    context.cache.sizes = { keyOf, count, giant };
  }
  return context.cache.sizes;
}

// A predicate (node, position) for a rule on the structure
function compileStructural(rule, nodes, context) {
  const inRange = n => (rule.min === null || n >= rule.min) && (rule.max === null || n <= rule.max);
  if (rule.op === 'cluster-size' || rule.op === 'giant-component') {
    const { keyOf, count, giant } = clusterSizes(nodes, context);
    if (rule.op === 'giant-component') {
      // With no clusters tagged, every node is on its own and none is the largest
      return node => giant !== null && keyOf(node) === giant;
    }
    return node => { const c = keyOf(node); return inRange(c === null ? 1 : count.get(c)); };
  }
  const net = networkOf(nodes, context);
  if (rule.op === 'degree') return (node, i) => inRange(net.nbr[i] ? net.nbr[i].length : 0);
  if (rule.op === 'k-core') {
    const core = coreNumbers(net);
    return (node, i) => core[i] >= rule.k;
  }
  // ego: the nodes within depth links of the nodes it names
  const wanted = new Set(rule.ids);
  const seeds = [];
  nodes.forEach((d, i) => {
    if (wanted.has(String(valueOf(d, '_id')))) seeds.push(i);
  });
  const dist = bfsDistances(net, seeds, rule.depth);
  return (node, i) => dist[i] >= 0;
}

/**
 * Evaluates the filters over the nodes. Returns null when there are no rules
 * (nothing is filtered); otherwise `pass` (1 for each node kept, in node
 * order), `kept`, and for each rule `fails`: how many nodes it rejects by
 * itself. With "all", that is how many nodes the rule removes; with "any" a
 * node is kept by any rule it passes, so `matches` (the nodes it keeps) is
 * the count that means something.
 *
 * Rules on the structure need `options.network`: the links among the nodes,
 * indexed by position in `nodes` (see networkOfNodes in
 * src/network-algorithms.js), or a function that makes it, called only when
 * such a rule is there. Without it, no node has a link.
 * @param {any[]} nodes
 * @param {any} filters
 * @param {{ network?: import('./network-algorithms.js').Network | (() => import('./network-algorithms.js').Network) }} [options]
 */
export function evaluateFilters(nodes, filters, options = {}) {
  const { match, rules, action } = normalizeFilters(filters);
  if (!rules.length) return null;
  const context = { network: options.network, cache: {} };
  const tests = rules.map(rule => compileRule(rule, nodes, context));
  const n = nodes.length;
  const pass = new Uint8Array(n);
  const fails = new Array(rules.length).fill(0);
  let kept = 0;
  for (let i = 0; i < n; i++) {
    let all = true, any = false;
    for (let r = 0; r < tests.length; r++) {
      if (tests[r](nodes[i], i)) any = true;
      else { all = false; fails[r]++; }
    }
    const ok = match === 'any' ? any : all;
    if (ok) { pass[i] = 1; kept++; }
  }
  return {
    match, rules, action, pass, kept, total: n,
    counts: rules.map((rule, r) => ({ fails: fails[r], matches: n - fails[r] }))
  };
}

const quote = value => '"' + value + '"';

// The rule in words, for its chip (shown as text, never as HTML)
export function describeRule(rule) {
  switch (rule.op) {
    case 'equals': return rule.value.trim() === '' ? `${rule.field} is empty` : `${rule.field} is ${quote(rule.value)}`;
    case 'one-of': {
      const shown = rule.values.slice(0, 5).map(quote).join(', ');
      return `${rule.field} is one of ${shown}${rule.values.length > 5 ? ` and ${rule.values.length - 5} more` : ''}`;
    }
    case 'range':
      if (rule.min !== null && rule.max !== null) return `${rule.field} from ${rule.min} to ${rule.max}`;
      return rule.min !== null ? `${rule.field} at least ${rule.min}` : `${rule.field} at most ${rule.max}`;
    case 'before': return `${rule.field} on or before ${rule.value}`;
    case 'after': return `${rule.field} on or after ${rule.value}`;
    case 'ego': {
      const links = rule.depth === 1 ? '1 link' : `${rule.depth} links`;
      const from = rule.ids.length === 1 ? quote(rule.ids[0])
        : rule.ids.length <= 3 ? rule.ids.map(quote).join(', ') : `${rule.ids.length} chosen nodes`;
      return `within ${links} of ${from}`;
    }
    case 'degree':
      if (rule.min !== null && rule.max !== null) return `has ${rule.min} to ${rule.max} links`;
      return rule.min !== null ? `has at least ${rule.min} links` : `has at most ${rule.max} links`;
    case 'k-core': return `in the ${rule.k}-core (at least ${rule.k} links among its nodes)`;
    case 'giant-component': return 'in the largest cluster';
    case 'cluster-size':
      if (rule.min !== null && rule.max !== null) return `in a cluster of ${rule.min} to ${rule.max} nodes`;
      return rule.min !== null ? `in a cluster of at least ${rule.min} nodes` : `in a cluster of at most ${rule.max} nodes`;
    default: return `${rule.field} contains ${quote(rule.value)}`;
  }
}

/**
 * The whole combination in words: the rules joined by "and" or "or", with what
 * is done to the nodes that pass. An empty string for no rules.
 * @param {any} filters
 */
export function describeFilters(filters) {
  const { match, rules, action } = normalizeFilters(filters);
  if (!rules.length) return '';
  const joined = rules.map(describeRule).join(match === 'any' ? ' or ' : ' and ');
  return (action === 'select' ? 'Select nodes: ' : 'Show nodes: ') + joined;
}

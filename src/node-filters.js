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
// Saved sessions are hostile, so a stored value is read through
// normalizeFilters, and a node's value through Object.hasOwn (a field may be
// named __proto__ or constructor).
import { MTDates } from './dates.js';

export const OPERATORS = ['equals', 'one-of', 'range', 'before', 'after', 'contains'];
export const MATCHES = ['all', 'any'];

// Enough for any filter a person builds, and a bound on what a session file can ask for
export const MAX_RULES = 50;
const MAX_VALUES = 1000;
const MAX_TEXT = 1000;

export const emptyFilters = () => ({ match: 'all', rules: [] });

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

// The filters as stored, with what isn't a rule left out
export function normalizeFilters(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyFilters();
  const match = Object.hasOwn(raw, 'match') && MATCHES.includes(raw.match) ? raw.match : 'all';
  const rules = Object.hasOwn(raw, 'rules') && Array.isArray(raw.rules) ? raw.rules.slice(0, MAX_RULES).map(normalizeRule).filter(Boolean) : [];
  return { match, rules };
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
export function compileRule(rule, nodes = []) {
  const { field, op } = rule;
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

/**
 * Evaluates the filters over the nodes. Returns null when there are no rules
 * (nothing is filtered); otherwise `pass` (1 for each node kept, in node
 * order), `kept`, and for each rule `fails`: how many nodes it rejects by
 * itself. With "all", that is how many nodes the rule removes; with "any" a
 * node is kept by any rule it passes, so `matches` (the nodes it keeps) is
 * the count that means something.
 * @param {any[]} nodes
 * @param {any} filters
 */
export function evaluateFilters(nodes, filters) {
  const { match, rules } = normalizeFilters(filters);
  if (!rules.length) return null;
  const tests = rules.map(rule => compileRule(rule, nodes));
  const n = nodes.length;
  const pass = new Uint8Array(n);
  const fails = new Array(rules.length).fill(0);
  let kept = 0;
  for (let i = 0; i < n; i++) {
    let all = true, any = false;
    for (let r = 0; r < tests.length; r++) {
      if (tests[r](nodes[i])) any = true;
      else { all = false; fails[r]++; }
    }
    const ok = match === 'any' ? any : all;
    if (ok) { pass[i] = 1; kept++; }
  }
  return {
    match, rules, pass, kept, total: n,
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
    default: return `${rule.field} contains ${quote(rule.value)}`;
  }
}

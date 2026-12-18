// @ts-check
// The filter language, sorting and paging the query tools share, and the guard on agents'
// regular expressions (#667: split from src/webmcp.js). Pure: no page state, so it is tested in
// Node directly. The tools reach these through MTWebMCP (src/webmcp/core.js).

import { fail } from './errors.js';

// Tools that pick out nodes, links or clusters share one filter language:
//
//   filter: [ { field: 'cluster', op: 'eq', value: 3 },
//             { field: 'tn93', op: 'lte', value: 0.01 } ],
//   match: 'all'   // or 'any'
//
// Comparisons with numbers compare numerically (and dates as dates when both
// sides read as dates); text comparisons ignore case unless caseSensitive.

// Regular expressions from agents run in the page, where a slow one freezes
// it. Each is compiled once per query, and bounded: a pattern of at most
// MAX_REGEX characters, with no backreferences and no repeated group that
// itself repeats (such as (a+)+, the shape that backtracks exponentially) and no repeated group
// whose alternatives start with the same character (such as (a|a)*, #402),
// tested against at most the first MAX_REGEX_INPUT characters of a value.
export const MAX_REGEX = 200;
export const MAX_REGEX_INPUT = 10000;

// Whether a pattern repeats (*, +, {n,} or {n,m} with m > 1) a group that
// contains a repeat
function nestedRepeat(pattern) {
  const stack = [{ repeats: false }];
  const repeatAt = i => {
    const c = pattern[i];
    if (c === '*' || c === '+') return true;
    if (c !== '{') return false;
    const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i));
    return !!m && (m[2] ? m[3] === '' || +m[3] > 1 : +m[1] > 1);
  };
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') { // a character class: skip to its end
      for (i++; i < pattern.length && pattern[i] !== ']'; i++) if (pattern[i] === '\\') i++;
      continue;
    }
    if (c === '(') { stack.push({ repeats: false }); continue; }
    if (c === ')' && stack.length > 1) {
      const group = stack.pop();
      const repeated = repeatAt(i + 1);
      if (group.repeats && repeated) return true;
      if (group.repeats || repeated) stack[stack.length - 1].repeats = true;
      continue;
    }
    if (repeatAt(i)) stack[stack.length - 1].repeats = true;
  }
  return false;
}

// The first thing a branch of an alternation must match, as a test on one character, or null when
// that cannot be told cheaply (a nested group, an optional first atom, an empty branch). null is
// treated as "could match anything" by the caller, which is the safe side (#402).
function firstAtom(pattern, start, end, flags) {
  if (start >= end) return null;
  let i = start;
  let source;
  const c = pattern[i];
  if (c === '\\') {
    if (i + 1 >= end) return null;
    source = pattern.slice(i, i + 2);
    i += 2;
  } else if (c === '[') {
    let j = i + 1;
    for (; j < end && pattern[j] !== ']'; j++) if (pattern[j] === '\\') j++;
    if (j >= end) return null;
    source = pattern.slice(i, j + 1);
    i = j + 1;
  } else if (c === '(' || c === ')' || c === '|' || c === '*' || c === '+' || c === '?') {
    return null;
  } else {
    source = c === '.' ? '.' : pattern[i] === '{' || pattern[i] === '}' || pattern[i] === '^' || pattern[i] === '$' ? '\\' + c : c;
    i += 1;
  }
  // An optional first atom lets the next one start the branch too
  if (/^(?:[*?]|\{0)/.test(pattern.slice(i, end))) return null;
  try { return new RegExp('^(?:' + source + ')$', flags.replace(/[gy]/g, '')); } catch { return null; }
}

// Characters to test two branches' first atoms on: ASCII, plus a few others
const SAMPLE = Array.from({ length: 256 }, (_, k) => String.fromCharCode(k)).concat(['Ā', 'α', '中', '\u{1F600}']);

// Whether a repeated group has alternatives that can start with the same character, like (a|a)*b
// or (\w|\d)+: a string the repeat can split many ways, which is the other shape behind
// exponential backtracking (#402). Judged on the first character of each alternative only, so it
// also rejects harmless ones like (ab|ac)*; the message says to make the alternatives differ.
function overlappingAlternation(pattern, flags) {
  const repeatAt = i => {
    const c = pattern[i];
    if (c === '*' || c === '+') return true;
    if (c !== '{') return false;
    const m = /^\{(\d+)(,(\d*))?\}/.exec(pattern.slice(i));
    return !!m && (m[2] ? m[3] === '' || +m[3] > 1 : +m[1] > 1);
  };
  const stack = [];
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') {
      for (i++; i < pattern.length && pattern[i] !== ']'; i++) if (pattern[i] === '\\') i++;
      continue;
    }
    if (c === '(') {
      // Skip a group prefix: (?: and (?<name>; lookarounds keep theirs, so they look "unknown"
      let from = i + 1;
      const m = /^\?(?::|<[A-Za-z_$][\w$]*>)/.exec(pattern.slice(from));
      if (m) from += m[0].length;
      stack.push({ from, bars: [] });
      continue;
    }
    if (c === '|' && stack.length) { stack[stack.length - 1].bars.push(i); continue; }
    if (c === ')' && stack.length) {
      const g = stack.pop();
      if (!g.bars.length || !repeatAt(i + 1)) continue;
      const bounds = [g.from - 1, ...g.bars, i];
      const atoms = [];
      for (let b = 0; b + 1 < bounds.length; b++) atoms.push(firstAtom(pattern, bounds[b] + 1, bounds[b + 1], flags));
      // (a repeated group's first branch starts at g.from, not after a bar)
      atoms[0] = firstAtom(pattern, g.from, g.bars[0], flags);
      if (atoms.some(a => !a)) return true;
      for (let a = 0; a < atoms.length; a++) {
        for (let b = a + 1; b < atoms.length; b++) {
          if (SAMPLE.some(ch => atoms[a].test(ch) && atoms[b].test(ch))) return true;
        }
      }
    }
  }
  return false;
}

// Compiles an agent's pattern, or fails saying why it won't
export function regex(pattern, flags = '') {
  pattern = String(pattern);
  if (pattern.length > MAX_REGEX) fail('That regex is too long (' + pattern.length + ' characters; at most ' + MAX_REGEX + ').');
  if (/\\[1-9]|\\k</.test(pattern)) fail('Regexes with backreferences are not allowed: they can be very slow.');
  if (nestedRepeat(pattern)) fail('That regex repeats a group that itself repeats (like (a+)+), which can take practically forever. Rewrite it without the nesting.');
  if (overlappingAlternation(pattern, flags)) fail('That regex repeats a group whose alternatives can match the same text (like (a|a)*), which can take practically forever. Make the alternatives start differently, or drop the repeat.');
  try { return new RegExp(pattern, flags); } catch { return fail('Invalid regex: ' + pattern); }
}
// A value as a regex is tested against it: text, cut to MAX_REGEX_INPUT
export const regexInput = x => { x = String(x); return x.length > MAX_REGEX_INPUT ? x.slice(0, MAX_REGEX_INPUT) : x; };

export const OPS = ['eq', 'ne', 'lt', 'lte', 'gt', 'gte', 'in', 'nin', 'contains', 'startsWith', 'endsWith', 'regex', 'empty', 'notEmpty'];

export const filterSchema = {
  type: 'array',
  description: 'Conditions an item must meet. Each is {field, op, value}. ops: ' + OPS.join(', ') +
    '. "in"/"nin" take an array value; "regex" a regular expression (at most ' + MAX_REGEX + ' characters, with no backreferences or nested repeats like (a+)+; ' +
    'it is tested on the first ' + MAX_REGEX_INPUT + ' characters of a value); "empty"/"notEmpty" no value. ' +
    'Numbers compare numerically, ISO dates as dates, text case-insensitively unless caseSensitive is set.',
  items: {
    type: 'object',
    properties: {
      field: { type: 'string', description: 'The field to test' },
      op: { type: 'string', enum: OPS },
      value: { description: 'The value to compare with' },
      caseSensitive: { type: 'boolean' }
    },
    required: ['field', 'op']
  }
};
export const matchSchema = { type: 'string', enum: ['all', 'any'], description: 'Whether items must meet all conditions (default) or any one' };

export const isEmpty = v => v === undefined || v === null || v === '' || (typeof v === 'number' && isNaN(v)) || (Array.isArray(v) && !v.length);
const asNumber = v => typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : NaN;
const asTime = v => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string' && /^\d{4}-\d{1,2}(-\d{1,2})?|[A-Za-z]{3} [A-Za-z]{3} \d/.test(v)) {
    const t = Date.parse(v);
    return isNaN(t) ? NaN : t;
  }
  return NaN;
};

export function compare(a, b) {
  const na = asNumber(a), nb = asNumber(b);
  // Not na - nb: two Infinity (saturated distances, #281) would give NaN
  if (!isNaN(na) && !isNaN(nb)) return na < nb ? -1 : na > nb ? 1 : 0;
  const ta = asTime(a), tb = asTime(b);
  if (!isNaN(ta) && !isNaN(tb)) return ta - tb;
  return String(a).localeCompare(String(b));
}

// A function that tests an item against a condition. What is slow to prepare
// (a regex) is prepared here, once per query, not once per item.
function compile({ field, op, value, caseSensitive }) {
  if (op === 'regex') {
    const re = regex(value, caseSensitive ? '' : 'i');
    return item => {
      const v = item[field];
      return !isEmpty(v) && [].concat(v).some(x => re.test(regexInput(x)));
    };
  }
  return item => test(item, field, op, value, caseSensitive);
}

function test(item, field, op, value, caseSensitive) {
  const v = item[field];
  const text = x => caseSensitive ? String(x) : String(x).toLowerCase();
  const equals = (x, y) => {
    if (isEmpty(x) || isEmpty(y)) return isEmpty(x) && isEmpty(y);
    const nx = asNumber(x), ny = asNumber(y);
    if (!isNaN(nx) && !isNaN(ny)) return nx === ny;
    return text(x) === text(y);
  };
  const values = [].concat(v); // links' origins and the like are lists
  switch (op) {
    case 'eq': return values.some(x => equals(x, value));
    case 'ne': return !values.some(x => equals(x, value));
    case 'lt': return !isEmpty(v) && compare(v, value) < 0;
    case 'lte': return !isEmpty(v) && compare(v, value) <= 0;
    case 'gt': return !isEmpty(v) && compare(v, value) > 0;
    case 'gte': return !isEmpty(v) && compare(v, value) >= 0;
    case 'in': return [].concat(value).some(y => values.some(x => equals(x, y)));
    case 'nin': return ![].concat(value).some(y => values.some(x => equals(x, y)));
    case 'contains': return !isEmpty(v) && values.some(x => text(x).includes(text(value)));
    case 'startsWith': return !isEmpty(v) && values.some(x => text(x).startsWith(text(value)));
    case 'endsWith': return !isEmpty(v) && values.some(x => text(x).endsWith(text(value)));
    case 'empty': return isEmpty(v);
    case 'notEmpty': return !isEmpty(v);
    default: fail('Unknown filter op ' + JSON.stringify(op) + '; use one of ' + OPS.join(', '));
  }
}

// The items meeting the filter (all of them, with no filter)
export function filter(items, conditions, match = 'all') {
  if (!conditions || !conditions.length) return items;
  conditions.forEach(c => { if (!c || !c.field || !OPS.includes(c.op)) fail('Each filter condition needs a field and an op (' + OPS.join(', ') + ')'); });
  const tests = conditions.map(compile);
  const any = match === 'any';
  return items.filter(item => any ? tests.some(t => t(item)) : tests.every(t => t(item)));
}

// Sorts items by fields ({field, descending}), numbers as numbers
export function sort(items, by) {
  if (!by || !by.length) return items;
  by = [].concat(by).map(s => typeof s === 'string' ? { field: s } : s);
  return items.slice().sort((a, b) => {
    for (const { field, descending } of by) {
      const ea = isEmpty(a[field]), eb = isEmpty(b[field]);
      if (ea || eb) { if (ea !== eb) return ea ? 1 : -1; continue; } // empty last
      const c = compare(a[field], b[field]);
      if (c) return descending ? -c : c;
    }
    return 0;
  });
}

// Pages a list: { total, offset, limit, items }
export function page(items, { offset = 0, limit = 100 } = {}) {
  offset = Math.max(0, offset | 0);
  limit = Math.max(0, Math.min(limit == null ? 100 : limit, 10000));
  return { total: items.length, offset, limit, returned: Math.min(limit, Math.max(items.length - offset, 0)), items: items.slice(offset, offset + limit) };
}

export const sortSchema = {
  type: 'array',
  description: 'Fields to sort by, in order: each a field name or {field, descending}',
  items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { field: { type: 'string' }, descending: { type: 'boolean' } }, required: ['field'] }] }
};
export const pageSchema = {
  offset: { type: 'integer', minimum: 0, description: 'Items to skip (default 0)' },
  limit: { type: 'integer', minimum: 0, maximum: 10000, description: 'Most items to return (default 100)' }
};

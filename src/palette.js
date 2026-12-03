// @ts-check
// Palettes: the colors and shapes a session gives the values of each field, saved as a small JSON
// file with no data in it, so that one palette can color the next dataset (#451).
//
// The file (version 1):
//   {
//     "microbetracePalette": 1,
//     "nodeColors": { "<node field>": { "<value>": "#rrggbb", ... }, ... },
//     "linkColors": { "<link field>": { "<value>": "#rrggbb", ... }, ... },
//     "nodeShapes": { "<node field>": { "<value>": "symbolCircle", ... }, ... }
//   }
// Each section is optional and holds only the fields the session has tables for. Values are
// matched by name, so a palette applies to any dataset with the same values. Sizes are not saved:
// the session keeps no size for each value.
//
// Pure functions with no globals (an ES module, #323). src/colors.js saves and loads palettes
// through MT. A palette file is hostile text (#451): only the sections above are read, keys named
// __proto__, constructor or prototype are skipped, and a color or shape that is not valid refuses
// the whole file, so nothing is applied from it.

export const PALETTE_VERSION = 1;
export const PALETTE_MAX_CHARS = 1024 * 1024;

// The sections, with the session.style tables each one saves and loads
const SECTIONS = [
  { section: 'nodeColors', table: 'nodeColorsTable', keys: 'nodeColorsTableKeys', kind: 'color' },
  { section: 'linkColors', table: 'linkColorsTable', keys: 'linkColorsTableKeys', kind: 'color' },
  { section: 'nodeShapes', table: 'nodeSymbolsTable', keys: 'nodeSymbolsTableKeys', kind: 'shape' }
];

const SKIPPED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const isPlainObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);

// #rgb becomes #rrggbb, in lower case, so a palette file reads the same however its colors were typed
const normalizeHex = hex => (hex.length === 4 ? '#' + [...hex.slice(1)].map(c => c + c).join('') : hex).toLowerCase();

// Whether a table entry can be saved or loaded: a color, or one of the session's shapes
const isValid = (kind, item, shapes) => kind === 'shape' ? shapes.includes(item) : typeof item === 'string' && HEX.test(item);

// The palette the session's tables make. style is session.style. A value is kept only when its
// table entry is valid, so the file never holds a value it could not load back.
export function buildPalette(style) {
  const palette = { microbetracePalette: PALETTE_VERSION };
  const shapes = style.nodeSymbols || [];
  for (const { section, table, keys, kind } of SECTIONS) {
    const fields = {};
    for (const field of Object.keys(style[table] || {})) {
      const names = style[keys] && style[keys][field], items = style[table][field];
      if (SKIPPED_KEYS.has(field) || !Array.isArray(names) || !Array.isArray(items)) continue;
      const row = {};
      names.forEach((value, i) => {
        const name = String(value);
        if (!SKIPPED_KEYS.has(name) && isValid(kind, items[i], shapes)) row[name] = items[i];
      });
      if (Object.keys(row).length) fields[field] = row;
    }
    if (Object.keys(fields).length) palette[section] = fields;
  }
  return palette;
}

// Reads a palette file's text. Returns { ok: true, palette } or { ok: false, message }, where the
// message is plain text for the user. In palette, each section is an object of fields, each field
// an object of values, all with null prototypes, so a name from the file is only ever an own key.
// shapes is the list of shapes the session can draw.
export function readPalette(text, shapes) {
  if (typeof text !== 'string' || text.length > PALETTE_MAX_CHARS) return refuse('This file is larger than 1 MB, so it is not a palette.');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return refuse('This file is not a palette: it is not valid JSON.');
  }
  if (!isPlainObject(data) || data.microbetracePalette !== PALETTE_VERSION) {
    return refuse('This file is not a MicrobeTrace palette. A palette has "microbetracePalette": 1 at its top.');
  }
  const palette = {}, problems = [];
  for (const { section, kind } of SECTIONS) {
    if (data[section] === undefined) continue;
    if (!isPlainObject(data[section])) {
      problems.push(section + ' is not an object');
      continue;
    }
    const fields = Object.create(null);
    for (const field of Object.keys(data[section])) {
      if (SKIPPED_KEYS.has(field)) continue;
      const values = data[section][field];
      if (!isPlainObject(values)) {
        problems.push('"' + field + '" in ' + section + ' is not an object');
        continue;
      }
      const row = Object.create(null);
      for (const value of Object.keys(values)) {
        if (SKIPPED_KEYS.has(value)) continue;
        const item = values[value];
        if (!isValid(kind, item, shapes)) {
          problems.push('"' + String(item) + '" for "' + value + '" in ' + field + ' is not ' + (kind === 'shape' ? 'a shape this app draws' : 'a color such as #1f77b4'));
        } else {
          row[value] = kind === 'shape' ? item : normalizeHex(item);
        }
      }
      fields[field] = row;
    }
    palette[section] = fields;
  }
  if (problems.length) {
    const shown = problems.slice(0, 3).join('; ');
    return refuse('This palette is not valid, so nothing was loaded: ' + shown + (problems.length > 3 ? '; and ' + (problems.length - 3) + ' more' : '') + '.');
  }
  return { ok: true, palette };
}

// Gives each value in keys the color or shape its palette row has, in place: table[i] is the entry
// for keys[i]. A value the row lacks keeps its own entry. Returns how many values were given one.
export function applyValues(row, keys, table) {
  let applied = 0;
  keys.forEach((value, i) => {
    const name = String(value);
    if (Object.hasOwn(row, name)) {
      table[i] = row[name];
      applied++;
    }
  });
  return applied;
}

function refuse(message) {
  return { ok: false, message };
}

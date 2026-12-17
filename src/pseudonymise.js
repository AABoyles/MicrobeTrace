// @ts-check
// Sharing data without identifiers (#458): a pure transform over a copy of the data.
// It never touches the live session. The caller gives it the session as saved (parsed
// from MT.sessionJSON, so already a copy) or the rows of a table, and gets back copies
// with IDs replaced by pseudonyms, chosen date fields coarsened to a month or a year,
// and chosen columns removed.
//
// This is not anonymisation, and the dialog that uses it says so: small populations,
// rare values, the sequences themselves and dates can still identify people.
//
// Pseudonyms are random (crypto.getRandomValues), never computed from the ID, so there
// is no function anyone could run over a list of likely IDs to confirm a guess. One
// sharer holds one map, so a node's pseudonym is the same in the nodes, the links, the
// computed distances and every file made with it. The key (original, pseudonym) is the
// only way back, and is for the user to keep apart from what they share.
import { MTDates } from './dates.js';

const { parseDate, dateOrderOf } = MTDates;

// No 0/O or 1/l/i, which are misread when an ID is read aloud or typed
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const LENGTH = 8;

// Fields the app needs to read the data back, so they cannot be dropped or coarsened
const PROTECTED = new Set(['_id', 'index', 'source', 'target']);
// Parts of a saved session's style that are keyed by the values of a field, and rebuilt
// when a view needs them: left out, as the values could be dates or names
const VALUE_KEYED = /(Table|TableKeys|ValueNames)$|^overwrite$/;

const defaultRandom = bytes => globalThis.crypto.getRandomValues(bytes);

// A random pseudonym. Bytes at or over 248 are thrown away so that every letter is as
// likely as any other (248 is the largest multiple of 31 that fits in a byte).
function randomName(random) {
  let out = 'P-';
  while (out.length < 2 + LENGTH) {
    const bytes = random(new Uint8Array(LENGTH * 2));
    for (let i = 0; i < bytes.length && out.length < 2 + LENGTH; i++) {
      if (bytes[i] < 248) out += ALPHABET[bytes[i] % ALPHABET.length];
    }
  }
  return out;
}

const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// A saved layout keeps only its shape (#598): each pane's view name and number, and the
// containers around them. Nothing else in a pane is kept, so no ID can be carried in one.
const LAYOUT_CONTAINERS = ['stack', 'row', 'column'];
export function layoutShape(c) {
  if (!c || typeof c !== 'object') return undefined;
  const out = {};
  if (typeof c.type === 'string') out.type = c.type;
  if (Number.isInteger(c.instance)) out.instance = c.instance;
  if (Number.isInteger(c.activeItemIndex)) out.activeItemIndex = c.activeItemIndex;
  if (LAYOUT_CONTAINERS.includes(out.type)) {
    out.content = Array.isArray(c.content) ? c.content.map(layoutShape).filter(Boolean) : [];
  }
  return out;
}

/**
 * @param {{ rename?: boolean, dates?: Record<string, 'month' | 'year'>, drop?: string[], random?: (bytes: Uint8Array) => Uint8Array }} options
 *   rename: replace IDs (default true); dates: field name to 'month' or 'year'; drop: field names to remove
 * @param {{ nodes?: any[], links?: any[] }} [data] the rows the sharer will be used on: the original IDs are read from the
 *   nodes, and the order each date column is written in from the nodes and links
 */
export function createSharer(options = {}, { nodes = [], links = [] } = {}) {
  const rename = options.rename !== false;
  const random = options.random || defaultRandom;
  const drop = new Set((options.drop || []).filter(f => !PROTECTED.has(f)));
  const dateFields = new Map(Object.entries(options.dates || {}).filter(([f, unit]) => !PROTECTED.has(f) && !drop.has(f) && (unit === 'month' || unit === 'year')));

  // Keys are text, as IDs always are (cleanID); a Map, as an ID could be "__proto__"
  const map = new Map();
  const taken = new Set();
  nodes.forEach(n => taken.add(String(n._id)));
  const idOf = original => {
    const key = String(original);
    let name = map.get(key);
    if (name === undefined) {
      // (Never a name that is also an ID in the data, or a name already given)
      do name = randomName(random); while (taken.has(name));
      taken.add(name);
      map.set(key, name);
    }
    return name;
  };
  // Assigned up front, in node order, so the key lists every node even if a table has fewer
  if (rename) nodes.forEach(n => idOf(n._id));

  // Each date column is read in the order it is written in (day first or month first)
  const orders = new Map();
  dateFields.forEach((unit, field) => {
    const values = [];
    nodes.forEach(n => { if (n && own(n, field)) values.push(n[field]); });
    links.forEach(l => { if (l && own(l, field)) values.push(l[field]); });
    orders.set(field, dateOrderOf(values).order);
  });

  const stats = { unreadableDates: 0 };
  const coarsen = (value, field) => {
    if (value === null || value === undefined || value === '') return value;
    const date = parseDate(value, orders.get(field));
    if (!date) {
      // A value that is not a date can't be coarsened, so it is not kept
      stats.unreadableDates++;
      return '';
    }
    const year = String(date.getFullYear());
    return dateFields.get(field) === 'year' ? year : year + '-' + String(date.getMonth() + 1).padStart(2, '0');
  };

  // A value that is, exactly, an ID of the data (a label column that copies the ID, say)
  // becomes the pseudonym too
  const scrub = value => {
    if (!rename) return value;
    if (typeof value === 'string') return map.has(value) ? map.get(value) : value;
    if (Array.isArray(value)) return value.map(scrub);
    return value;
  };

  const fieldValue = (field, value, idFields) => {
    if (rename && idFields.has(field)) return value === null || value === undefined || value === '' ? value : idOf(value);
    if (dateFields.has(field)) return coarsen(value, field);
    return scrub(value);
  };

  // A copy of a row (a node, a link or a network point) without the dropped fields
  // (fromEntries, so a field called "__proto__" is an ordinary one)
  const row = (item, idFields) => {
    if (!item || typeof item !== 'object') return item;
    return Object.fromEntries(Object.entries(item).filter(([field]) => !drop.has(field)).map(([field, value]) => [field, fieldValue(field, value, idFields)]));
  };
  const NODE_IDS = new Set(['_id']);
  const LINK_IDS = new Set(['source', 'target']);
  const node = item => row(item, NODE_IDS);
  const link = item => row(item, LINK_IDS);

  const fields = list => Array.isArray(list) ? list.filter(f => !drop.has(f)) : list;
  const mapId = id => rename ? idOf(id) : id;

  // Where each file's values came from (see MTNodeSources.save): keys are node IDs,
  // and columns, rules and picks name fields
  const nodeSources = saved => {
    if (!saved || typeof saved !== 'object') return saved;
    const picks = [];
    const list = Array.isArray(saved.picks) ? saved.picks : [];
    for (let i = 0; i + 2 < list.length; i += 3) {
      if (!drop.has(list[i + 1])) picks.push(mapId(list[i]), list[i + 1], list[i + 2]);
    }
    return {
      ...saved,
      // A source is named by its file's name, which can identify (#598), so it is named by its place in the list
      sources: (saved.sources || []).map((source, i) => ({
        ...source,
        name: 'source ' + (i + 1),
        keys: (source.keys || []).map(mapId),
        columns: Object.fromEntries(Object.entries(source.columns || {}).filter(([field]) => !drop.has(field)).map(([field, column]) => [
          field,
          Array.isArray(column) ? column.map(cell => Array.isArray(cell) ? cell.map(v => fieldValue(field, v, NODE_IDS)) : cell) : column
        ]))
      })),
      rules: Object.fromEntries(Object.entries(saved.rules || {}).filter(([field]) => !drop.has(field))),
      picks
    };
  };

  // The view settings: a setting that names a dropped field is turned off, and the
  // tables keyed by values are left out
  const style = saved => {
    if (!saved || typeof saved !== 'object') return saved;
    const out = {};
    for (const [key, value] of Object.entries(saved)) {
      if (VALUE_KEYED.test(key)) continue;
      if (key === 'widgets' && value && typeof value === 'object') {
        const off = s => typeof s === 'string' && drop.has(s) ? 'None' : scrub(s);
        out.widgets = Object.fromEntries(Object.entries(value).map(([name, setting]) => [name, Array.isArray(setting) ? setting.map(off) : off(setting)]));
      } else {
        out[key] = value;
      }
    }
    return out;
  };

  // The network keeps copies of the nodes it places, which hold every field of a node, so they
  // are mapped as nodes; nothing else in it is kept but its pin flags and the two lists
  const networkShape = saved => ({
    allPinned: saved.allPinned,
    timelinePinned: saved.timelinePinned,
    nodes: (saved.nodes || []).map(node),
    timelineNodes: (saved.timelineNodes || []).map(node)
  });

  // The whole saved session (what MT.sessionJSON gives, parsed). Only what is named here
  // is kept: the loaded files (their text holds every ID and value as it was), the loading
  // messages and anything else are left out, so nothing new can slip through (#598).
  // The reference sequence is left out: it is the user's own, often a case's, and the
  // dialog says so. The timeline's position and the file's times are left out, as the
  // position is a date from the data; the layout keeps only its views and their numbers.
  const session = saved => {
    const data = saved.data || {};
    const out = {
      formatVersion: saved.formatVersion,
      data: {
        nodes: (data.nodes || []).map(node),
        links: (data.links || []).map(link),
        clusters: data.clusters,
        nodeFields: fields(data.nodeFields),
        linkFields: fields(data.linkFields),
        clusterFields: data.clusterFields,
        nodeExclusions: Array.isArray(data.nodeExclusions) ? data.nodeExclusions.map(mapId) : data.nodeExclusions,
        reference: ''
      },
      files: [],
      layout: layoutShape(saved.layout),
      messages: [],
      network: saved.network && networkShape(saved.network),
      style: style(saved.style),
      warnings: []
    };
    if (data.nodeSources) out.data.nodeSources = nodeSources(data.nodeSources);
    // The computed distances list their nodes' IDs, in row order, and nothing else
    if (data.distances) out.data.distances = { ...data.distances, ids: data.distances.ids.map(mapId) };
    return out;
  };

  return {
    node, link, session,
    // [original, pseudonym] for every ID given a pseudonym, in the order they were first seen
    key: () => Array.from(map),
    stats
  };
}

// The key file's rows
export const keyRows = key => key.map(([original, pseudonym]) => ({ original_id: original, pseudonym }));

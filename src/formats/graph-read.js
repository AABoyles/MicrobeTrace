// @ts-check
// Reading a network from GraphML, GEXF or GML (#306): what Cytoscape, Gephi, NetworkX, igraph
// and yEd write. The readers give plain data (the parts of a composite file, see index.js) and
// touch nothing else. This module is loaded when such a file is read, not at startup, so the
// three small format modules that name the formats (graphml-file.js, gexf.js, gml.js) hold only
// what detecting a file needs.
//
// The XML is read by a small tokenizer of our own, not DOMParser, because DOMParser is not in
// Node (where the unit tests run) or in workers. It does not validate. It reads elements,
// attributes, text, CDATA, comments and processing instructions; it expands only the five XML
// entities and numeric references (anything else is an error, so a hostile DOCTYPE cannot
// expand into gigabytes, the "billion laughs"), and it refuses a DOCTYPE with an internal
// subset (where entities are declared). Its depth and the numbers of nodes and edges are
// capped, so a hostile file cannot make the page build without end.
//
// Decisions, made so a maintainer can revisit them:
//  - A node's ID is its GraphML id (which our own export writes, so a file we wrote reads back
//    the same). GEXF and GML files from Gephi and NetworkX often have numbers for ids and the
//    real names as labels, so there the label is the ID when every node has one and no two
//    are alike; the file's own id is then a field called `id`. Otherwise the id is the ID and
//    the label a field.
//  - Node attributes (GraphML data, GEXF attvalues, GML values) are node fields, typed by what
//    the file declares: boolean, whole numbers and numbers become such values, other types stay
//    text. A value that does not fit its declared type is left out and counted in a warning.
//    NaN and infinite numbers are left out, as our export leaves them out.
//  - A link's distance is its first attribute named, in this order and in any case, `distance`,
//    `weight`, `length`, `dist`, `genetic_distance`, `value`. It is stored as `distance`, and
//    the attribute stays a field too, as a column does in a link list. A file with no such
//    attribute gives links with no distance, and a warning says so.
//  - Direction: a graph's `edgedefault` (GraphML), `defaultedgetype` (GEXF) or `directed` (GML)
//    and an edge's own `directed` or `type` set the link's `directed` flag, which is left off an
//    undirected link.
//  - GEXF's viz: position, color and size, and GML's graphics x, y and fill, are the node
//    fields x, y, size and color, as our export writes them. Dynamic (time) attributes, GEXF
//    hierarchies and GraphML's ports, hyperedges and yEd's own extensions are not read.
//  - An edge attribute named like a link's own bookkeeping (source, target, origin, index,
//    visible, cluster, nn, directed, unmeasured) is a field named edge_ plus its name, so it
//    cannot overwrite them.
import { cleanID } from './shared.js';

export const MAX_NODES = 500000;
export const MAX_EDGES = 5000000;
const MAX_FIELDS = 2000;
const MAX_DEPTH = 200;
const MAX_ELEMENTS = 20000000;

const DISTANCE_NAMES = ['distance', 'weight', 'length', 'dist', 'genetic_distance', 'value'];
const LINK_RESERVED = new Set(['source', 'target', 'origin', 'index', 'visible', 'cluster', 'nn', 'directed', 'unmeasured']);

// ---- XML ----

/** @typedef {{ name: string, attrs: Record<string, string>, kids: Element[], text: string }} Element */

const ENTITIES = /** @type {Record<string, string>} */ ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" });
const xmlChar = cp => cp === 9 || cp === 10 || cp === 13 || (cp >= 0x20 && cp <= 0xD7FF) || (cp >= 0xE000 && cp <= 0xFFFD) || (cp >= 0x10000 && cp <= 0x10FFFF);

// Text with its references replaced: the five entities and numeric references only
function decode(text) {
  if (!text.includes('&')) return text;
  return text.replace(/&([^;&<\s]{0,10})(;?)/g, (all, body, semicolon) => {
    if (semicolon && body in ENTITIES) return ENTITIES[body];
    const m = semicolon && /^#(?:x([0-9a-fA-F]{1,6})|([0-9]{1,7}))$/.exec(body);
    if (m) {
      const cp = m[1] ? parseInt(m[1], 16) : parseInt(m[2], 10);
      return xmlChar(cp) ? String.fromCodePoint(cp) : '';
    }
    throw new Error(`it uses the entity "${all}", which MicrobeTrace does not read (only &amp; &lt; &gt; &quot; &apos; and numbers)`);
  });
}

const NAME = /[^\s/>=<"'&!?]+/y;
const SPACE = /\s*/y;
const localName = name => name.slice(name.indexOf(':') + 1);

// The document's root element, with every element's local name (without its prefix)
/** @param {string} text @returns {Element} */
export function parseXml(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const length = text.length;
  /** @type {Element[]} */
  const stack = [];
  /** @type {Element | null} */
  let root = null;
  let i = 0, count = 0;
  const fail = message => { throw new Error(`it is not well-formed XML (${message})`); };
  while (i < length) {
    const lt = text.indexOf('<', i);
    const chunk = text.slice(i, lt === -1 ? length : lt);
    if (chunk !== '') {
      if (stack.length) stack[stack.length - 1].text += decode(chunk);
      else if (chunk.trim() !== '') fail('text outside the root element');
    }
    if (lt === -1) break;
    i = lt;
    if (text.startsWith('<!--', i)) {
      const end = text.indexOf('-->', i + 4);
      if (end === -1) fail('a comment is not closed');
      i = end + 3;
    } else if (text.startsWith('<![CDATA[', i)) {
      const end = text.indexOf(']]>', i + 9);
      if (end === -1 || !stack.length) fail('a CDATA section is not closed or is outside the root');
      stack[stack.length - 1].text += text.slice(i + 9, end);
      i = end + 3;
    } else if (text.startsWith('<?', i)) {
      const end = text.indexOf('?>', i + 2);
      if (end === -1) fail('a processing instruction is not closed');
      i = end + 2;
    } else if (text.startsWith('<!', i)) {
      // A DOCTYPE may name an external DTD (ignored) but not declare entities in the file
      const end = text.indexOf('>', i);
      if (!/^<!DOCTYPE\b/i.test(text.slice(i, i + 9)) || end === -1) fail('an unknown declaration');
      if (text.slice(i, end).includes('[')) throw new Error('it has a DOCTYPE with an internal subset, which MicrobeTrace does not read');
      i = end + 1;
    } else if (text.startsWith('</', i)) {
      NAME.lastIndex = i + 2;
      const m = NAME.exec(text);
      const open = stack.pop();
      if (!m || !open) fail('an end tag with nothing to close');
      else {
        if (localName(m[0]) !== open.name) fail(`</${m[0]}> does not close <${open.name}>`);
        SPACE.lastIndex = NAME.lastIndex;
        SPACE.exec(text);
        if (text[SPACE.lastIndex] !== '>') fail('an end tag is not closed');
        i = SPACE.lastIndex + 1;
      }
    } else {
      NAME.lastIndex = i + 1;
      const m = NAME.exec(text);
      if (!m) fail('a tag with no name');
      else {
        if (++count > MAX_ELEMENTS) throw new Error('it has too many elements');
        /** @type {Element} */
        const element = { name: localName(m[0]), attrs: Object.create(null), kids: [], text: '' };
        let at = NAME.lastIndex, selfClosed = false;
        for (;;) {
          SPACE.lastIndex = at;
          SPACE.exec(text);
          at = SPACE.lastIndex;
          const c = text[at];
          if (c === '>') { at++; break; }
          if (c === '/' && text[at + 1] === '>') { at += 2; selfClosed = true; break; }
          if (c === undefined) fail('a tag is not closed');
          NAME.lastIndex = at;
          const a = NAME.exec(text);
          if (!a) fail('an attribute with no name');
          else {
            SPACE.lastIndex = NAME.lastIndex;
            SPACE.exec(text);
            if (text[SPACE.lastIndex] !== '=') fail(`the attribute ${a[0]} has no value`);
            SPACE.lastIndex++;
            SPACE.exec(text);
            const q = text[SPACE.lastIndex];
            if (q !== '"' && q !== "'") fail(`the attribute ${a[0]} is not quoted`);
            const end = text.indexOf(q, SPACE.lastIndex + 1);
            if (end === -1) fail('an attribute is not closed');
            const raw = text.slice(SPACE.lastIndex + 1, end);
            if (raw.includes('<')) fail('an attribute holds a "<"');
            if (a[0] === 'xmlns' || a[0].startsWith('xmlns:')) { at = end + 1; continue; }
            const key = localName(a[0]);
            if (key in element.attrs) fail(`the attribute ${a[0]} is given twice`);
            element.attrs[key] = decode(raw);
            at = end + 1;
          }
        }
        i = at;
        if (stack.length) stack[stack.length - 1].kids.push(element);
        else if (root) fail('more than one root element');
        else root = element;
        if (!selfClosed) {
          if (stack.length >= MAX_DEPTH) throw new Error('its elements are nested too deeply');
          stack.push(element);
        }
      }
    }
  }
  if (stack.length) fail(`<${stack[stack.length - 1].name}> is not closed`);
  if (!root) throw new Error('it has no elements');
  return root;
}

// ---- What the three readers share ----

// A value as the file's declared type says it, undefined when it does not fit (or is NaN or
// infinite, which our export leaves out)
function coerce(text, type) {
  switch (type) {
    case 'boolean': {
      const t = text.trim().toLowerCase();
      return t === 'true' || t === '1' ? true : t === 'false' || t === '0' ? false : undefined;
    }
    case 'int': case 'integer': case 'long': {
      const t = text.trim();
      if (!/^[+-]?\d+$/.test(t)) return undefined;
      const n = Number(t);
      return Number.isSafeInteger(n) ? n : t; // too big for a number is kept whole, as text
    }
    case 'float': case 'double': case 'real': {
      const t = text.trim();
      if (t === '') return undefined;
      const n = Number(t);
      return Number.isFinite(n) ? n : undefined;
    }
    default:
      return text;
  }
}

// Whether a value that did not fit its type is worth a warning: an empty one, NaN and infinity
// are simply no value
const misfit = text => !/^\s*([+-]?(nan|inf(inity)?))?\s*$/i.test(text);

// A distance as the number it is: a number, or text of one
const asDistance = value => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') { const n = Number(value); return Number.isFinite(n) ? n : undefined; }
  return undefined;
};

const noProto = () => /** @type {Record<string, any>} */ (Object.create(null));

/**
 * What a reader found, before the shared checks.
 * @typedef {{ id: string, label?: string, data: Record<string, any> }} RawNode
 * @typedef {{ source: string, target: string, directed: boolean, data: Record<string, any> }} RawEdge
 */

// Nodes and links as the parts of a composite file: IDs chosen, duplicates and blank IDs
// dropped, field names checked, distances found
/**
 * @param {{ nodes: RawNode[], edges: RawEdge[], labelAsId: boolean, bad: number }} raw
 */
function assemble({ nodes, edges, labelAsId, bad }) {
  const warnings = [];
  if (bad) warnings.push(`${bad} value${bad === 1 ? '' : 's'} did not fit the type the file gives its attribute, and ${bad === 1 ? 'was' : 'were'} left out`);
  if (nodes.length > MAX_NODES) throw new Error(`it has more than ${MAX_NODES.toLocaleString('en-US')} nodes, which is more than MicrobeTrace reads from a graph file`);
  if (edges.length > MAX_EDGES) throw new Error(`it has more than ${MAX_EDGES.toLocaleString('en-US')} edges, which is more than MicrobeTrace reads from a graph file`);

  // The ID each node goes by
  let useLabel = labelAsId && nodes.length > 0;
  if (useLabel) {
    const seen = new Set();
    for (const node of nodes) {
      const label = cleanID(node.label);
      if (label === '' || seen.has(label)) { useLabel = false; break; }
      seen.add(label);
    }
  }
  const finalId = new Map(); // the file's id for a node -> its ID here
  const outNodes = [], taken = new Set();
  const nodeFields = new Set();
  let blanks = 0, repeats = 0;
  for (const node of nodes) {
    const own = cleanID(node.id);
    const id = useLabel ? cleanID(node.label) : own;
    if (id === '') { blanks++; continue; }
    if (!finalId.has(own)) finalId.set(own, id);
    if (taken.has(id)) { repeats++; continue; }
    taken.add(id);
    const row = { _id: id };
    const data = Object.assign(noProto(), node.data);
    if (useLabel) data.id = node.id;
    else if (node.label !== undefined && !('label' in data)) data.label = node.label;
    for (const key of Object.keys(data)) {
      if (key === '__proto__' || key === '_id' || key === '') continue;
      nodeFields.add(key);
      if (nodeFields.size > MAX_FIELDS) throw new Error('it has too many different node attributes');
      Object.defineProperty(row, key, { value: data[key], enumerable: true, writable: true, configurable: true });
    }
    outNodes.push(row);
  }
  if (blanks) warnings.push(`${blanks} node${blanks === 1 ? ' has' : 's have'} no ID and ${blanks === 1 ? 'was' : 'were'} left out`);
  if (repeats) warnings.push(`${repeats} node${repeats === 1 ? ' repeats' : 's repeat'} an earlier node's ID, and ${repeats === 1 ? 'was' : 'were'} left out`);

  const outLinks = [], edgeFields = new Set();
  let unknownEnd = 0, anyDistance = false;
  for (const edge of edges) {
    const from = finalId.get(cleanID(edge.source)), to = finalId.get(cleanID(edge.target));
    if (from === undefined || to === undefined) { unknownEnd++; continue; }
    const row = { source: from, target: to };
    let distance;
    const lower = noProto();
    for (const key of Object.keys(edge.data)) if (!(key.toLowerCase() in lower)) lower[key.toLowerCase()] = edge.data[key];
    for (const name of DISTANCE_NAMES) {
      if (!(name in lower)) continue;
      distance = asDistance(lower[name]);
      if (distance !== undefined) break;
    }
    for (const key of Object.keys(edge.data)) {
      if (key === '__proto__' || key === '') continue;
      const name = LINK_RESERVED.has(key) ? 'edge_' + key : key;
      edgeFields.add(name);
      if (edgeFields.size > MAX_FIELDS) throw new Error('it has too many different edge attributes');
      Object.defineProperty(row, name, { value: edge.data[key], enumerable: true, writable: true, configurable: true });
    }
    if (distance !== undefined) { Object.defineProperty(row, 'distance', { value: distance, enumerable: true, writable: true, configurable: true }); anyDistance = true; }
    if (edge.directed) Object.defineProperty(row, 'directed', { value: true, enumerable: true, writable: true, configurable: true });
    outLinks.push(row);
  }
  if (unknownEnd) warnings.push(`${unknownEnd} edge${unknownEnd === 1 ? ' names' : 's name'} a node the file does not have, and ${unknownEnd === 1 ? 'was' : 'were'} left out`);
  if (outLinks.length && !anyDistance) warnings.push(`no edge has a distance (an attribute named ${DISTANCE_NAMES.slice(0, 3).join(', ')} and so on), so the links have none`);
  if (!outNodes.length && !outLinks.length) throw new Error('it holds no nodes or edges');
  /** @type {{ nodes: any[], links?: any[], warnings: string[] }} */
  const parts = { nodes: outNodes, warnings };
  if (outLinks.length) parts.links = outLinks;
  return parts;
}

const children = (element, name) => element.kids.filter(k => k.name === name);
const isTrue = value => typeof value === 'string' && /^(true|1)$/i.test(value.trim());

// ---- GraphML ----

// A <key> declares an attribute: its name and type, the kind of element it is for, and a default
export function readGraphML(text) {
  const root = parseXml(text);
  if (root.name !== 'graphml') throw new Error('it is not GraphML (its root element is not <graphml>)');
  const keys = new Map();
  for (const key of children(root, 'key')) {
    const id = key.attrs.id;
    if (id === undefined) continue;
    const def = children(key, 'default')[0];
    keys.set(id, { name: key.attrs['attr.name'] !== undefined ? key.attrs['attr.name'] : id, type: (key.attrs['attr.type'] || 'string').toLowerCase(), for: key.attrs.for || 'all', def: def ? def.text : undefined });
  }
  let bad = 0;
  const dataOf = (element, kind) => {
    const data = noProto();
    const given = new Set();
    for (const d of children(element, 'data')) {
      const key = keys.get(d.attrs.key);
      if (!key || (key.for !== 'all' && key.for !== kind)) continue;
      given.add(d.attrs.key);
      const value = coerce(d.text, key.type);
      if (value === undefined) { if (misfit(d.text)) bad++; continue; }
      data[key.name] = value;
    }
    for (const [id, key] of keys) {
      if (given.has(id) || key.def === undefined || (key.for !== 'all' && key.for !== kind)) continue;
      const value = coerce(key.def, key.type);
      if (value !== undefined) data[key.name] = value;
    }
    return data;
  };
  /** @type {RawNode[]} */
  const nodes = [];
  /** @type {RawEdge[]} */
  const edges = [];
  let graphs = 0;
  const walk = (graph, fallbackDirected) => {
    graphs++;
    const directed = graph.attrs.edgedefault !== undefined ? graph.attrs.edgedefault.toLowerCase() === 'directed' : fallbackDirected;
    for (const kid of graph.kids) {
      if (kid.name === 'node') {
        if (nodes.length > MAX_NODES) throw new Error(`it has more than ${MAX_NODES.toLocaleString('en-US')} nodes, which is more than MicrobeTrace reads from a graph file`);
        nodes.push({ id: kid.attrs.id === undefined ? '' : kid.attrs.id, data: dataOf(kid, 'node') });
        for (const sub of children(kid, 'graph')) walk(sub, directed);
      } else if (kid.name === 'edge') {
        if (edges.length > MAX_EDGES) throw new Error(`it has more than ${MAX_EDGES.toLocaleString('en-US')} edges, which is more than MicrobeTrace reads from a graph file`);
        const own = kid.attrs.directed;
        edges.push({ source: kid.attrs.source || '', target: kid.attrs.target || '', directed: own !== undefined ? isTrue(own) : directed, data: dataOf(kid, 'edge') });
      }
    }
  };
  const top = children(root, 'graph');
  if (!top.length) throw new Error('it has no <graph>');
  for (const graph of top) walk(graph, false);
  const parts = assemble({ nodes, edges, labelAsId: false, bad });
  if (graphs > 1) parts.warnings.unshift(`it has ${graphs} graphs (or nested ones), read together as one network`);
  return parts;
}

// ---- GEXF ----

export function readGEXF(text) {
  const root = parseXml(text);
  if (root.name !== 'gexf') throw new Error('it is not GEXF (its root element is not <gexf>)');
  const graph = children(root, 'graph')[0];
  if (!graph) throw new Error('it has no <graph>');
  // The attributes each kind of element may have: by id, with a title and a type
  const declared = { node: new Map(), edge: new Map() };
  for (const block of children(graph, 'attributes')) {
    const kind = block.attrs.class === 'edge' ? 'edge' : 'node';
    for (const attribute of children(block, 'attribute')) {
      const id = attribute.attrs.id, title = attribute.attrs.title;
      if (id === undefined && title === undefined) continue;
      const def = children(attribute, 'default')[0];
      const entry = { name: title !== undefined && title !== '' ? title : id, type: (attribute.attrs.type || 'string').toLowerCase(), def: def ? def.text : undefined };
      if (id !== undefined) declared[kind].set(id, entry);
      if (title !== undefined && !declared[kind].has(title)) declared[kind].set(title, entry);
    }
  }
  let bad = 0;
  const dataOf = (element, kind) => {
    const data = noProto();
    const given = new Set();
    for (const group of children(element, 'attvalues')) {
      for (const v of children(group, 'attvalue')) {
        const id = v.attrs.for !== undefined ? v.attrs.for : v.attrs.id;
        const entry = declared[kind].get(id);
        if (!entry || v.attrs.value === undefined) continue;
        given.add(entry);
        const value = coerce(v.attrs.value, entry.type);
        if (value === undefined) { if (misfit(v.attrs.value)) bad++; continue; }
        data[entry.name] = value;
      }
    }
    for (const entry of new Set(declared[kind].values())) {
      if (given.has(entry) || entry.def === undefined) continue;
      const value = coerce(entry.def, entry.type);
      if (value !== undefined) data[entry.name] = value;
    }
    return data;
  };
  const directedByDefault = (graph.attrs.defaultedgetype || '').toLowerCase() === 'directed';
  /** @type {RawNode[]} */
  const nodes = [];
  /** @type {RawEdge[]} */
  const edges = [];
  // Nodes may sit in <nodes>, or nested in other nodes (a hierarchy, read flat)
  const collectNodes = element => {
    for (const kid of element.kids) {
      if (kid.name === 'nodes') collectNodes(kid);
      else if (kid.name === 'node') {
        if (nodes.length > MAX_NODES) throw new Error(`it has more than ${MAX_NODES.toLocaleString('en-US')} nodes, which is more than MicrobeTrace reads from a graph file`);
        const data = dataOf(kid, 'node');
        for (const viz of kid.kids) {
          if (viz.name === 'position') {
            for (const axis of ['x', 'y']) { const n = viz.attrs[axis] === undefined ? undefined : coerce(viz.attrs[axis], 'double'); if (n !== undefined) data[axis] = n; }
          } else if (viz.name === 'size') {
            const n = viz.attrs.value === undefined ? undefined : coerce(viz.attrs.value, 'double');
            if (n !== undefined) data.size = n;
          } else if (viz.name === 'color') {
            const channels = ['r', 'g', 'b'].map(c => Math.round(Number(viz.attrs[c])));
            if (channels.every(c => c >= 0 && c <= 255)) data.color = '#' + channels.map(c => c.toString(16).padStart(2, '0')).join('');
          }
        }
        nodes.push({ id: kid.attrs.id === undefined ? '' : kid.attrs.id, label: kid.attrs.label, data });
        collectNodes(kid);
      }
    }
  };
  collectNodes(graph);
  for (const block of children(graph, 'edges')) {
    for (const kid of children(block, 'edge')) {
      if (edges.length > MAX_EDGES) throw new Error(`it has more than ${MAX_EDGES.toLocaleString('en-US')} edges, which is more than MicrobeTrace reads from a graph file`);
      const data = dataOf(kid, 'edge');
      if (kid.attrs.weight !== undefined) { const w = coerce(kid.attrs.weight, 'double'); if (w !== undefined && !('weight' in data)) data.weight = w; }
      if (kid.attrs.label !== undefined && !('label' in data)) data.label = kid.attrs.label;
      const type = (kid.attrs.type || '').toLowerCase();
      edges.push({ source: kid.attrs.source || '', target: kid.attrs.target || '', directed: type ? type === 'directed' : directedByDefault, data });
    }
  }
  return assemble({ nodes, edges, labelAsId: true, bad });
}

// ---- GML ----

// A GML list as [key, value] pairs, in order (a key can repeat: node, edge), a value being a
// number, text or another list of pairs
/** @param {string} text */
export function parseGmlTokens(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const length = text.length;
  const root = /** @type {any[]} */ ([]);
  const stack = [root];
  let key = null, i = 0, values = 0;
  const fail = message => { throw new Error(`it is not well-formed GML (${message})`); };
  while (i < length) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
    if (c === '#') { const end = text.indexOf('\n', i); i = end === -1 ? length : end + 1; continue; }
    const top = stack[stack.length - 1];
    if (c === ']') {
      if (key !== null) fail(`the key "${key}" has no value`);
      if (stack.length === 1) fail('a "]" with no "["');
      stack.pop();
      i++;
      continue;
    }
    if (++values > 50000000) throw new Error('it has too many values');
    let token, quoted = false;
    if (c === '"') {
      const end = text.indexOf('"', i + 1);
      if (end === -1) fail('a string is not closed');
      token = text.slice(i + 1, end).replace(/&(amp|lt|gt|quot|apos);/g, (all, name) => ENTITIES[name]);
      quoted = true;
      i = end + 1;
    } else if (c === '[') {
      if (key === null) fail('a "[" with no key');
      if (stack.length >= 64) throw new Error('its lists are nested too deeply');
      const list = [];
      top.push([key, list]);
      stack.push(list);
      key = null;
      i++;
      continue;
    } else {
      let end = i;
      while (end < length && !' \t\n\r[]"'.includes(text[end])) end++;
      token = text.slice(i, end);
      i = end;
    }
    if (key === null) {
      if (quoted) fail('a string where a key should be');
      key = token;
    } else {
      let value = token;
      if (!quoted && /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(token)) {
        const n = Number(token);
        // A whole number too long for a number stays text, so an ID is not rounded
        value = Number.isFinite(n) && (!/^[+-]?\d+$/.test(token) || Number.isSafeInteger(n)) ? n : token;
      }
      top.push([key, value]);
      key = null;
    }
  }
  if (key !== null) fail(`the key "${key}" has no value`);
  if (stack.length > 1) fail('a list is not closed');
  return root;
}

// A list's values as flat fields: a nested list's are named by its key and theirs, with a dot
function flatten(pairs, prefix, out, depth = 0) {
  for (const [key, value] of pairs) {
    const name = prefix + key;
    if (Array.isArray(value)) {
      if (depth < 3) flatten(value, name + '.', out, depth + 1);
    } else if (!(name in out)) out[name] = value;
  }
}

export function readGML(text) {
  const top = parseGmlTokens(text);
  const graphs = top.filter(([key, value]) => key.toLowerCase() === 'graph' && Array.isArray(value));
  if (!graphs.length) throw new Error('it has no "graph [ ... ]"');
  const graph = graphs[0][1];
  const get = (pairs, name) => { const p = pairs.find(([k]) => k.toLowerCase() === name); return p ? p[1] : undefined; };
  const directed = get(graph, 'directed') === 1 || isTrue(String(get(graph, 'directed')));
  /** @type {RawNode[]} */
  const nodes = [];
  /** @type {RawEdge[]} */
  const edges = [];
  for (const [key, value] of graph) {
    if (!Array.isArray(value)) continue;
    const kind = key.toLowerCase();
    if (kind === 'node') {
      if (nodes.length > MAX_NODES) throw new Error(`it has more than ${MAX_NODES.toLocaleString('en-US')} nodes, which is more than MicrobeTrace reads from a graph file`);
      const flat = noProto();
      flatten(value, '', flat);
      const id = flat.id, label = flat.label;
      delete flat.id;
      delete flat.label;
      // Where the node is drawn and how, as the fields our export writes
      for (const [from, to] of [['graphics.x', 'x'], ['graphics.y', 'y'], ['graphics.fill', 'color']]) {
        if (from in flat) { if (!(to in flat)) flat[to] = flat[from]; delete flat[from]; }
      }
      nodes.push({ id: id === undefined ? '' : String(id), label: label === undefined ? undefined : String(label), data: flat });
    } else if (kind === 'edge') {
      if (edges.length > MAX_EDGES) throw new Error(`it has more than ${MAX_EDGES.toLocaleString('en-US')} edges, which is more than MicrobeTrace reads from a graph file`);
      const flat = noProto();
      flatten(value, '', flat);
      const source = flat.source, target = flat.target;
      delete flat.source;
      delete flat.target;
      const own = flat.directed;
      delete flat.directed;
      edges.push({ source: source === undefined ? '' : String(source), target: target === undefined ? '' : String(target), directed: own !== undefined ? own === 1 || isTrue(String(own)) : directed, data: flat });
    }
  }
  return assemble({ nodes, edges, labelAsId: true, bad: 0 });
}

// @ts-check
// GraphML: the network as a GraphML file, which Cytoscape, Gephi, NetworkX, igraph and yEd
// read (#314). An export only, so it is not in formats/index.js, which lists the formats
// MicrobeTrace reads.
//
// toGraphML is a pure function of plain data, so Node can test it. Nodes are read by their
// _id (the ID that links name as source and target), and each field is a <key>, typed by
// its values: boolean when every value is one, int when every value is a whole number in
// 32-bit range, double when every value is a number, and string otherwise. Key IDs are
// generated (nk0, ek0, ...), since a field name need not be a valid XML name; the field's
// own name is the key's attr.name, escaped like every other text.
//
// A null or undefined value, and a number that is NaN or Infinity (a distance with no
// comparable sites, or a saturated one), is written as no <data> element at all, not as
// "NaN" or an empty value: a reader then sees no value, rather than one that was never
// measured. Such values do not count towards a field's type, so a column of distances with
// some NaN is still double.
//
// Characters XML 1.0 forbids are dropped (they cannot be written even escaped), and
// & < > " ' are escaped in every ID, name and value. The values are hostile input: they
// are text here, never markup.

const ESCAPES = /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' });
// A valid surrogate pair is kept whole; any other character outside XML 1.0's set (a lone surrogate included) is dropped
const FORBIDDEN = /[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD]/g;
const INT_MAX = 2147483647;

// The text, safe to put in an element or an attribute: forbidden characters dropped, then escaped
export const xmlText = value => String(value).replace(FORBIDDEN, m => m.length === 2 ? m : '').replace(/[&<>"']/g, c => ESCAPES[c]);

// A field's value on an item. Only the item's own property counts, so a field named
// __proto__ reads the value it was given, not Object.prototype.
const valueOf = (item, field) => Object.prototype.hasOwnProperty.call(item, field) ? item[field] : undefined;

// Whether a value is written at all (see the header on NaN and Infinity)
const written = value => value !== null && value !== undefined && !(typeof value === 'number' && !Number.isFinite(value));

// The text of a written value: a list (a node's origins, say) is joined
const textOf = value => Array.isArray(value) ? value.join('; ') : String(value);

const typeOf = values => {
  if (values.length === 0) return 'string';
  if (values.every(v => typeof v === 'boolean')) return 'boolean';
  if (values.every(v => typeof v === 'number')) {
    return values.every(v => Number.isInteger(v) && Math.abs(v) <= INT_MAX) ? 'int' : 'double';
  }
  return 'string';
};

// One <key> per field, given the items it describes. A field named twice is declared once.
function declare(items, fields, forKind, prefix) {
  return Array.from(new Set(fields)).map((name, i) => {
    const values = [];
    for (const item of items) {
      const value = valueOf(item, name);
      if (written(value)) values.push(Array.isArray(value) ? textOf(value) : value);
    }
    return { id: prefix + i, name, forKind, type: typeOf(values) };
  });
}

// The <data> elements of an item, one for each key that has a value to write
function dataOf(keys, item) {
  const out = [];
  for (const key of keys) {
    const value = valueOf(item, key.name);
    if (!written(value)) continue;
    const text = key.type === 'string' ? textOf(value) : String(value);
    out.push(`      <data key="${key.id}">${xmlText(text)}</data>`);
  }
  return out;
}

// The network as GraphML text. nodes are the visible nodes, each with its _id and field
// values; links are the visible links, each with source and target (the _id of an end)
// and its field values. nodeFields and linkFields name the fields to write. directed sets
// the graph's edge default. A link whose end is not among the nodes is left out, as a
// reader would have no node to join it to.
/**
 * @param {any[]} nodes
 * @param {any[]} links
 * @param {string[]} [nodeFields]
 * @param {string[]} [linkFields]
 * @param {boolean} [directed]
 * @returns {string}
 */
export function toGraphML(nodes, links, nodeFields = [], linkFields = [], directed = false) {
  const nodeKeys = declare(nodes, nodeFields, 'node', 'nk');
  const edgeKeys = declare(links, linkFields, 'edge', 'ek');

  // A node's element is n0, n1, ... (an ID is not always a valid XML name); the first node
  // with an ID is the one a link joins to
  const elementOf = new Map();
  nodes.forEach((node, i) => {
    const id = String(valueOf(node, '_id'));
    if (!elementOf.has(id)) elementOf.set(id, 'n' + i);
  });

  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<graphml xmlns="http://graphml.graphdrawing.org/xmlns">'];
  for (const key of [...nodeKeys, ...edgeKeys]) {
    lines.push(`  <key id="${key.id}" for="${key.forKind}" attr.name="${xmlText(key.name)}" attr.type="${key.type}"/>`);
  }
  lines.push(`  <graph id="G" edgedefault="${directed ? 'directed' : 'undirected'}">`);
  nodes.forEach((node, i) => {
    const data = dataOf(nodeKeys, node);
    lines.push(data.length ? `    <node id="n${i}">` : `    <node id="n${i}"/>`);
    if (data.length) lines.push(...data, '    </node>');
  });
  links.forEach((link, i) => {
    const source = elementOf.get(String(valueOf(link, 'source')));
    const target = elementOf.get(String(valueOf(link, 'target')));
    if (source === undefined || target === undefined) return;
    const data = dataOf(edgeKeys, link);
    const open = `    <edge id="e${i}" source="${source}" target="${target}"`;
    lines.push(data.length ? open + '>' : open + '/>');
    if (data.length) lines.push(...data, '    </edge>');
  });
  lines.push('  </graph>', '</graphml>');
  return lines.join('\n') + '\n';
}

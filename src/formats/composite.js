// @ts-check
// The parts of a composite file: one that holds more than one kind of data, such as a GenBank
// file's sequences and their metadata or an Auspice tree with its node values (#308, #309, #310,
// #316). A composite format's parse gives its parts (see the contract in index.js); readParts
// checks them and puts them in the shapes the single-kind readers take, so the Files view merges
// each part as it merges a file of that kind. Nothing here reads or writes the session.

// The kinds, in the order the Files view loads them (its `hierarchy`), with each part's name
export const PART_KINDS = [['tree', 'newick'], ['matrix', 'matrix'], ['links', 'link'], ['nodes', 'node'], ['sequences', 'fasta'], ['profiles', 'profile']];

// A value as a node or link keeps it: text, a number or true/false; a list of those is joined
// with "; ", as the exports join lists; anything else (an object) is left out.
function cell(value) {
  if (value == null) return undefined;
  const type = typeof value;
  if (type === 'string' || type === 'number' || type === 'boolean') return value;
  if (Array.isArray(value) && value.every(v => v == null || ['string', 'number', 'boolean'].includes(typeof v))) {
    return value.filter(v => v != null).join('; ');
  }
  return undefined;
}

// A record's own fields, copied, without "__proto__" (a key JSON.parse makes an own one, which
// assigning would turn into the object's prototype)
function record(value, what, i) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${what} ${i + 1} is not a record`);
  /** @type {Record<string, any>} */
  const copy = {};
  for (const key of Object.keys(value)) {
    if (key === '__proto__') continue;
    const v = cell(value[key]);
    if (v !== undefined) copy[key] = v;
  }
  return copy;
}

const list = (value, what) => {
  if (!Array.isArray(value)) throw new Error(`its ${what} are not a list`);
  return value;
};
const text = (value, what) => {
  if (typeof value !== 'string') throw new Error(`its ${what} is not text`);
  return value;
};

// Allele profiles (#305): { loci: [name], rows: [{ id, calls }] }, the names and calls as text
// (a call that is no text or number is a missing one)
function profilesPart(value) {
  if (!value || typeof value !== 'object') throw new Error('its allele profiles are not a record');
  const loci = list(value.loci, 'loci').map(name => String(name));
  const rows = list(value.rows, 'allele profiles').map((row, i) => {
    if (!row || typeof row !== 'object' || (typeof row.id !== 'string' && typeof row.id !== 'number')) throw new Error(`Allele profile ${i + 1} has no ID`);
    const calls = list(row.calls, 'allele calls').map(call => typeof call === 'string' || typeof call === 'number' ? String(call) : '');
    return { id: String(row.id), calls };
  });
  return { loci, rows };
}

// The parts a composite format's parse gave, checked and in the readers' shapes, or throws an
// Error saying what is wrong with them. Returns { tree, matrix, links, nodes, sequences,
// warnings, kinds }, each null when the file has no such part:
//   tree, matrix   text, for the Newick and matrix readers
//   links          { rows, distance }: rows with `source` and `target` (and maybe `distance`)
//                  for links.parse, and whether any row has a distance
//   nodes          { rows, seq }: rows with `_id` for nodes.parse, and whether any has a `seq`
//   sequences      [{ id, seq, description? }], for fasta.parse
//   profiles       { loci, rows: [{ id, calls }] }: allele profiles (#305), the loci and the
//                  calls as text
//   kinds          the kinds of the parts it has, in the load order ('newick', 'node', ...)
export function readParts(parts) {
  if (!parts || typeof parts !== 'object') throw new Error('it was read as nothing');
  const result = { tree: null, matrix: null, links: null, nodes: null, sequences: null, profiles: null, warnings: [], kinds: [] };
  if (parts.tree != null) result.tree = text(parts.tree, 'tree');
  if (parts.matrix != null) result.matrix = text(parts.matrix, 'distance matrix');
  if (parts.links != null) {
    const rows = list(parts.links, 'links').map((r, i) => record(r, 'Link', i));
    result.links = { rows, distance: rows.some(r => 'distance' in r) };
  }
  if (parts.nodes != null) {
    const rows = list(parts.nodes, 'nodes').map((r, i) => record(r, 'Node', i));
    result.nodes = { rows, seq: rows.some(r => typeof r.seq === 'string' && r.seq !== '') };
  }
  if (parts.sequences != null) {
    result.sequences = list(parts.sequences, 'sequences').map((r, i) => {
      const { id, seq, description } = record(r, 'Sequence', i);
      return description === undefined ? { id, seq: seq == null ? '' : String(seq) } : { id, seq: seq == null ? '' : String(seq), description: String(description) };
    });
  }
  if (parts.profiles != null) result.profiles = profilesPart(parts.profiles);
  if (parts.warnings != null) result.warnings = list(parts.warnings, 'warnings').map(String);
  result.kinds = PART_KINDS.filter(([part]) => result[part] !== null).map(([, kind]) => kind);
  if (!result.kinds.length) throw new Error('it holds no tree, distances, links, nodes, sequences or allele profiles');
  return result;
}

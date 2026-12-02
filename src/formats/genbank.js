// @ts-check
// GenBank (.gb, .gbk, .gbff) and EMBL (.embl) flat files: what NCBI, NCBI Virus and ENA hand out
// (#308). A record carries a sequence and its metadata, so this is a composite format (see
// index.js): each record gives a sequence and a node with fields taken from it. A GenBank record
// runs from LOCUS to "//", an EMBL one from ID to "//". Only the record's header lines, the
// source feature's qualifiers and the sequence are read; other features (genes, CDS) are not.
//
// Decisions, easy to change here:
//  - The node's ID is the versioned accession (GenBank VERSION, EMBL "SV"), else the accession,
//    else the LOCUS or ID name. The accession is a field too.
//  - A record with several source features (a multi-segment or chimeric genome) uses the first,
//    and the file's warnings say how many records had more.
//  - Field values are text as loaded, so collection_date stays as written ("2019", "Mar-2019",
//    "13-Mar-2019") and the app's date reading applies to it. country "USA: Georgia" gives
//    country "USA" and region "Georgia"; lat_lon "38.98 N 77.11 W" also gives numeric latitude
//    and longitude (south and west negative); the lat_lon text is kept.
export const name = 'genbank';
export const label = 'GenBank or EMBL';
export const button = 'GenBank/EMBL';
export const extensions = ['gb', 'gbk', 'gbff', 'genbank', 'embl'];
export const carries = ['node', 'fasta'];

export const matchName = extension => extensions.includes(extension);

const GENBANK_START = /^LOCUS {2,}\S/;
// "ID   X56734; SV 1; linear; ..." (a CSV header "ID,..." or "ID   x" without a ";" is not)
const EMBL_START = /^ID {2,}[^\s;,]+;/;

const firstLine = text => /^[\s﻿]*([^\r\n]*)/.exec(text.slice(0, 2000))?.[1] || '';

export const detect = (text, fileName = '') => {
  const first = firstLine(text);
  if (GENBANK_START.test(first) || EMBL_START.test(first)) return true;
  return extensions.includes(fileName.split('.').pop().toLowerCase()) && /^(LOCUS|ID)\s/.test(first);
};

// Bounds, so a hostile file costs time in proportion to its size and no more
const MAX_RECORDS = 1000000;
const MAX_FIELDS = 60; // distinct fields over the file
const MAX_VALUE = 2000; // characters of one value
const MAX_NAME = 60; // characters of a field's name

// Fields that are the node's own, which a qualifier of the same name must not overwrite
const RESERVED = new Set(['_id', 'id', 'seq', 'origin', 'index', 'selected', 'visible', 'cluster', 'degree', 'nn', 'x', 'y']);

const clip = text => text.length > MAX_VALUE ? text.slice(0, MAX_VALUE) : text;

// The file as { nodes: [{ _id, ...fields }], sequences: [{ id, seq, description? }], warnings }
export function parse(contents) {
  const text = String(contents).replace(/^﻿/, '');
  /** @type {any[]} */
  const records = [];
  /** @type {any} */
  let record = null;
  let section = ''; // the section a continuation line belongs to
  /** @type {string | null} */
  let feature = null; // the feature key being read in the feature table
  /** @type {{ name: string, value: string } | null} */
  let qualifier = null; // the qualifier being read
  let sources = 0;
  let extraSources = 0;
  let skipped = 0;

  const endQualifier = () => {
    if (qualifier && record && feature === 'source' && sources === 1) record.qualifiers.push(qualifier);
    qualifier = null;
  };
  const begin = format => {
    endQualifier();
    sources = 0;
    feature = null;
    section = '';
    if (records.length >= MAX_RECORDS) { skipped++; record = null; return; }
    record = { format, accession: '', version: '', name: '', definition: [], organism: '', qualifiers: [], seq: [] };
    records.push(record);
  };
  const finish = () => {
    endQualifier();
    if (record && sources > 1) extraSources++;
    record = null;
    section = '';
    feature = null;
  };

  // A feature-table line in GenBank's layout: a key at column 5, qualifiers from column 21
  const readFeature = raw => {
    const m = /^ {1,6}(\S+)(?:\s+.*)?$/.exec(raw);
    if (m && !/^ {7,}/.test(raw)) {
      endQualifier();
      feature = m[1];
      if (feature === 'source') sources++;
      return;
    }
    if (feature !== 'source' || sources !== 1) return;
    const line = raw.trim();
    const q = /^\/([A-Za-z_][\w-]*)(?:=(.*))?$/.exec(line);
    if (q) {
      endQualifier();
      qualifier = { name: q[1], value: q[2] === undefined ? 'true' : clip(q[2]) };
    } else if (qualifier && qualifier.value.length < MAX_VALUE) {
      qualifier.value += ' ' + line; // a wrapped value: the lines are joined with a space
    }
  };

  for (const raw of text.split(/\r\n|\r|\n/)) {
    if (raw.startsWith('//')) { finish(); continue; }
    if (raw.trim() === '') continue;
    if (GENBANK_START.test(raw)) {
      begin('genbank');
      if (record) record.name = raw.slice(5).trim().split(/\s+/)[0];
      section = 'locus';
      continue;
    }
    if (EMBL_START.test(raw)) {
      begin('embl');
      if (record) readEmblId(record, raw);
      section = 'id';
      continue;
    }
    if (!record) continue;
    if (record.format === 'embl') {
      const code = raw.slice(0, 2);
      if (code === 'FT') {
        section = 'features';
        // EMBL's "FT   key  location" is GenBank's line indented by 5 spaces
        readFeature(raw.replace(/^FT {1,3}/, '     ').replace(/^FT$/, ''));
        continue;
      }
      const body = raw.slice(5).trim();
      if (code === 'AC') { if (!record.accession) record.accession = body.split(/[;\s]+/)[0] || ''; section = 'ac'; }
      else if (code === 'DE') { record.definition.push(body); section = 'de'; }
      else if (code === 'OS') { if (!record.organism) record.organism = body; }
      else if (code === 'SQ') section = 'seq';
      else if (section === 'seq') addSequence(record, raw);
      continue;
    }
    // GenBank: a section starts at the left edge, its continuation is indented
    if (/^\S/.test(raw)) {
      const key = raw.split(/\s+/)[0];
      const body = raw.slice(key.length).trim();
      endQualifier();
      feature = null;
      section = 'other';
      if (key === 'DEFINITION') { section = 'definition'; record.definition.push(body); }
      else if (key === 'ACCESSION') { if (!record.accession) record.accession = body.split(/\s+/)[0] || ''; }
      else if (key === 'VERSION') { if (!record.version) record.version = body.split(/\s+/)[0] || ''; }
      else if (key === 'SOURCE') { section = 'source'; if (!record.organism) record.organism = body; }
      else if (key === 'FEATURES') section = 'features';
      else if (key === 'ORIGIN') section = 'seq';
      continue;
    }
    if (section === 'definition') record.definition.push(raw.trim());
    else if (section === 'seq') addSequence(record, raw);
    else if (section === 'features') readFeature(raw);
  }
  finish();

  const fields = new Set();
  const nodes = [];
  const sequences = [];
  for (const rec of records) {
    const id = rec.version || rec.accession || rec.name;
    if (!id) continue;
    /** @type {Record<string, any>} */
    const row = { _id: id };
    const put = (key, value) => {
      if (value === undefined || value === '') return;
      key = key.slice(0, MAX_NAME);
      if (RESERVED.has(key)) key = 'source_' + key;
      if (key === '__proto__') return;
      if (!fields.has(key) && fields.size >= MAX_FIELDS) return;
      fields.add(key);
      row[key] = typeof value === 'string' ? clip(value) : value;
    };
    put('accession', rec.accession);
    put('definition', rec.definition.join(' ').replace(/\s+/g, ' ').trim().replace(/\.$/, ''));
    const q = new Map();
    for (const { name: key, value } of rec.qualifiers) {
      const v = unquote(value);
      q.set(key, q.has(key) ? q.get(key) + '; ' + v : v);
    }
    put('organism', q.get('organism') || rec.organism);
    for (const [key, value] of q) {
      if (key === 'organism' || key === 'translation') continue;
      if (key === 'country') {
        const i = value.indexOf(':');
        put('country', (i < 0 ? value : value.slice(0, i)).trim());
        if (i >= 0) put('region', value.slice(i + 1).trim());
      } else if (key === 'lat_lon') {
        put('lat_lon', value);
        const ll = latLon(value);
        if (ll) { put('latitude', ll[0]); put('longitude', ll[1]); }
      } else put(key, value);
    }
    nodes.push(row);
    const seq = rec.seq.join('').toUpperCase();
    if (seq === '') continue;
    /** @type {{ id: string, seq: string, description?: string }} */
    const entry = { id, seq };
    if (row.definition) entry.description = String(row.definition);
    sequences.push(entry);
  }
  if (!nodes.length) throw new Error('it holds no GenBank (LOCUS) or EMBL (ID) records');
  const warnings = [];
  if (extraSources) warnings.push(`${extraSources} record${extraSources === 1 ? ' has' : 's have'} more than one source feature; the first was used`);
  if (skipped) warnings.push(`only the first ${MAX_RECORDS} records were read`);
  const without = nodes.length - sequences.length;
  if (without) warnings.push(`${without} record${without === 1 ? ' has' : 's have'} no sequence`);
  return { nodes, sequences, warnings };
}

function addSequence(record, raw) {
  const letters = raw.replace(/[^A-Za-z*.-]/g, '');
  if (letters) record.seq.push(letters);
}

// "ID   MN908947; SV 3; linear; genomic RNA; STD; VRL; 29903 BP." gives the accession and, from
// "SV 3", the version MN908947.3
function readEmblId(record, raw) {
  const parts = raw.slice(2).split(';').map(s => s.trim());
  record.name = parts[0] || '';
  record.accession = record.name;
  const sv = /^SV\s+(\d+)/i.exec(parts[1] || '');
  if (sv && record.name) record.version = record.name + '.' + sv[1];
}

// A qualifier's value as text: its quotes taken off and doubled quotes made single
function unquote(value) {
  let v = value.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  else if (v.startsWith('"')) v = v.slice(1);
  return v.replace(/""/g, '"').trim();
}

// "38.98 N 77.11 W" as [latitude, longitude] (south and west negative), or null
function latLon(text) {
  const m = /^\s*(\d{1,3}(?:\.\d+)?)\s*([NS])[\s,]+(\d{1,3}(?:\.\d+)?)\s*([EW])\s*$/i.exec(text);
  if (!m) return null;
  const lat = (m[2].toUpperCase() === 'S' ? -1 : 1) * +m[1];
  const lon = (m[4].toUpperCase() === 'W' ? -1 : 1) * +m[3];
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}

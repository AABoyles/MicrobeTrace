// @ts-check
import { debugTime, serve } from './serve.js';

// Random sequences that evolve (#472): the Generate button's files. Each new
// sequence descends from one that came before it, picked at random, with a Poisson
// number of substitutions; the first is the root (the reference, or a random sequence).
// The tree this makes is a random recursive tree, in which the number of generations
// between two sequences picked at random is close to normal (with mean about 2 ln n),
// so their distances are too, as they were when every sequence was a few changes from
// one picked at random. Unlike then, the genealogy is real and is recorded: each node
// names its parent and generation, so a tree or network inferred from the sequences can
// be checked against the truth.
//
// The sequences are written as FASTA and the rest about each node (its parent and generation,
// and any made-up data) as a CSV node list, as the files a person loads usually are (#549).
//
// It runs here, off the page, because 50,000 sequences took the page over a second
// (#473). The rows are written as bytes straight into each file's buffer: a depth-first
// walk of the tree keeps one working sequence, applying a node's substitutions on the
// way down and undoing them on the way back, so no sequence is ever built as a string.

// A seeded generator (mulberry32): the same seed gives the same sequences
export function random(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A Poisson draw: Knuth's method for small means, a rounded normal for large ones
// (where exp(-mean) would underflow, and the two hardly differ)
export function poisson(mean, r01) {
  if (!(mean > 0)) return 0;
  if (mean > 50) {
    const z = Math.sqrt(-2 * Math.log(1 - r01())) * Math.cos(2 * Math.PI * r01());
    return Math.max(0, Math.round(mean + Math.sqrt(mean) * z));
  }
  const limit = Math.exp(-mean);
  let k = 0, p = r01();
  while (p > limit) { k++; p *= r01(); }
  return k;
}

// Bases by code (A0 C1 G2 T3), upper and lower case. A substitution is a code XORed
// with 2 (a transition: A<->G, C<->T) or 1 or 3 (the transversions)
const BASES = [65, 67, 71, 84], LOWER = [97, 99, 103, 116];
const CODE = new Int8Array(256).fill(-1);
BASES.forEach((b, i) => { CODE[b] = i; CODE[LOWER[i]] = i; });
// Transitions twice as likely as each transversion (#472)
const KINDS = [2, 2, 1, 3];

// The genealogy of count sequences: each one's parent (-1 for the root) and
// generation, and its substitutions (from mutStart[i] to mutStart[i + 1] in mutSite and
// mutKind) as positions in sites (the places that hold a base) and kinds (see KINDS).
// rate is the mean number of substitutions a generation, per site.
export function spawnGenealogy(count, siteCount, rate, r01) {
  const parents = new Int32Array(count), generations = new Int32Array(count);
  const counts = new Int32Array(count);
  parents[0] = -1;
  let total = 0;
  for (let i = 1; i < count; i++) {
    const p = Math.floor(r01() * i);
    parents[i] = p;
    generations[i] = generations[p] + 1;
    counts[i] = siteCount ? poisson(rate * siteCount, r01) : 0;
    total += counts[i];
  }
  const mutStart = new Int32Array(count + 1), mutSite = new Int32Array(total), mutKind = new Uint8Array(total);
  let m = 0;
  for (let i = 0; i < count; i++) {
    mutStart[i] = m;
    for (let k = 0; k < counts[i]; k++, m++) {
      mutSite[m] = Math.floor(r01() * siteCount);
      mutKind[m] = KINDS[Math.floor(r01() * 4)];
    }
  }
  mutStart[count] = m;
  return { parents, generations, mutStart, mutSite, mutKind };
}

const encoder = new TextEncoder();

const digits = n => n < 10 ? 1 : Math.floor(Math.log10(n)) + 1;

// Writes n's digits at offset; returns the next offset
function writeNumber(out, offset, n) {
  const end = offset + digits(n);
  for (let i = end - 1; i >= offset; i--) { out[i] = 48 + n % 10; n = Math.floor(n / 10); }
  return end;
}

// The generated sequences as FASTA bytes (a `>id` line, then the sequence on one line), in
// files of perFile sequences each. options: { idPrefix, count, reference (the root's
// sequence), rate, seed, perFile }. onProgress(done, total) is told now and then how far it
// has got. Returns the files and the genealogy, for spawnData to write the node list from.
/**
 * @param {{ idPrefix?: string, count: number, reference: string, rate: number, seed?: number, perFile?: number }} options
 * @param {(done: number, total: number) => void} [onProgress]
 */
export function spawnSequences({ idPrefix = 'gen-', count, reference, rate, seed = 1, perFile = Infinity }, onProgress = () => {}) {
  const r01 = random(seed);
  // (A reference is loaded data, and may hold anything: a line break in it would end the
  // sequence's line, so line breaks are dropped. A FASTA ID ends at the first space.)
  const root = encoder.encode(String(reference).replace(/[\r\n]/g, ''));
  if (/\s/.test(String(idPrefix))) throw new Error('The ID prefix cannot hold spaces or line breaks');
  const prefix = encoder.encode(String(idPrefix));
  const sites = [];
  root.forEach((b, i) => { if (CODE[b] >= 0) sites.push(i); });
  const g = spawnGenealogy(count, sites.length, rate, r01);

  // Each record's length (>id, a line break, the sequence, a line break), then each file's
  // buffer and each record's place in it
  const rowLength = i => 1 + prefix.length + digits(i) + 1 + root.length + 1;
  perFile = Math.max(1, Math.min(count, Math.floor(perFile) || count));
  const files = Math.ceil(count / perFile), buffers = [], offsets = new Float64Array(count);
  for (let f = 0; f < files; f++) {
    let size = 0;
    for (let i = f * perFile; i < Math.min(count, (f + 1) * perFile); i++) { offsets[i] = size; size += rowLength(i); }
    buffers.push(new Uint8Array(size));
  }

  // The children of each node, for the walk
  const childStart = new Int32Array(count + 1), children = new Int32Array(Math.max(0, count - 1));
  for (let i = 1; i < count; i++) childStart[g.parents[i] + 1]++;
  for (let i = 0; i < count; i++) childStart[i + 1] += childStart[i];
  const fill = childStart.slice(0, count);
  for (let i = 1; i < count; i++) children[fill[g.parents[i]]++] = i;

  const seq = root.slice(), undo = new Uint8Array(g.mutSite.length);
  const writeRow = i => {
    const out = buffers[Math.floor(i / perFile)];
    let o = offsets[i];
    out[o++] = 62;
    out.set(prefix, o); o = writeNumber(out, o + prefix.length, i);
    out[o++] = 10;
    out.set(seq, o); o += seq.length;
    out[o] = 10;
  };
  // Depth first: a node is pushed as itself to enter it, and as ~itself to leave it
  const stack = [0];
  const every = Math.max(1, Math.floor(count / 100));
  let done = 0;
  while (stack.length) {
    const top = stack.pop();
    if (top < 0) {
      const i = ~top;
      for (let m = g.mutStart[i + 1] - 1; m >= g.mutStart[i]; m--) seq[sites[g.mutSite[m]]] = undo[m];
      continue;
    }
    for (let m = g.mutStart[top]; m < g.mutStart[top + 1]; m++) {
      const at = sites[g.mutSite[m]], b = seq[at];
      undo[m] = b;
      const code = CODE[b] ^ g.mutKind[m];
      seq[at] = b >= 97 ? LOWER[code] : BASES[code];
    }
    writeRow(top);
    if (++done % every === 0) onProgress(done, count);
    stack.push(~top);
    for (let c = childStart[top]; c < childStart[top + 1]; c++) stack.push(children[c]);
  }
  return { files: buffers, parents: g.parents, generations: g.generations, substitutions: g.mutStart };
}

// Made-up data about each generated case, to go with its sequence (#513): who they are, where
// they live and when things happened, from the logic of the Bubbles demo's made-up patients
// (github.com/AABoyles/Bubbles, spawnData.R). It follows the true genealogy where that would be
// true of an outbreak: a case usually lives where the one who infected them does, and is exposed
// after them. Nothing here describes anyone real.

// [value, weight] lists, as spawnData.R draws them
const AGES = [['13-19', 1675], ['20-29', 14740], ['30-39', 9943], ['40-49', 6490], ['50-59', 4882], ['60+', 1930]];
const RACES = [['White', 10329], ['Hispanic/Latinx', 9750], ['Black', 17450], ['American Indian/Alaska Native', 243],
  ['Asian', 969], ['Pacific Islander', 48], ['Multiple', 871]];
const REGIONS = [['South', 16.8], ['Northeast', 11.2], ['West', 10.2], ['Midwest', 7.5]];
const CARE = [['In HIV Care', 73], ['Not In HIV Care', 27]];
// Cities by census region: [city, state, latitude, longitude]
const CITIES = {
  South: [['Atlanta', 'Georgia', 33.749, -84.388], ['Houston', 'Texas', 29.76, -95.37], ['Miami', 'Florida', 25.762, -80.192],
    ['Dallas', 'Texas', 32.777, -96.797], ['Washington', 'District of Columbia', 38.907, -77.037], ['Charlotte', 'North Carolina', 35.227, -80.843],
    ['Nashville', 'Tennessee', 36.163, -86.781], ['New Orleans', 'Louisiana', 29.951, -90.072], ['Baltimore', 'Maryland', 39.29, -76.612]],
  Northeast: [['New York', 'New York', 40.713, -74.006], ['Philadelphia', 'Pennsylvania', 39.953, -75.165], ['Boston', 'Massachusetts', 42.36, -71.059],
    ['Newark', 'New Jersey', 40.736, -74.172], ['Pittsburgh', 'Pennsylvania', 40.441, -79.996]],
  West: [['Los Angeles', 'California', 34.052, -118.244], ['San Francisco', 'California', 37.775, -122.419], ['Seattle', 'Washington', 47.606, -122.332],
    ['Phoenix', 'Arizona', 33.448, -112.074], ['Denver', 'Colorado', 39.739, -104.99], ['Las Vegas', 'Nevada', 36.17, -115.14]],
  Midwest: [['Chicago', 'Illinois', 41.878, -87.63], ['Detroit', 'Michigan', 42.331, -83.046], ['Minneapolis', 'Minnesota', 44.978, -93.265],
    ['St. Louis', 'Missouri', 38.627, -90.199], ['Columbus', 'Ohio', 39.961, -82.999], ['Indianapolis', 'Indiana', 39.768, -86.158]]
};
// How often a case lives in the same city as the one who infected them
const SAME_CITY = 0.75;
// The first case's exposure; the others' follow it down the genealogy, and the last is exposed by
// LAST_EXPOSURE. A genealogy grows deeper with the count (about 2 ln n generations, more at the
// tips), so for large counts the gaps between generations are shrunk to fit, or the dates would run
// years into the future (#656). The latest date a case can have is about four and a half years
// after its exposure (interviewed up to 24 months later, treated within two, treatment over up to
// 900 days after), so every date ends by late 2025 whatever the count, and today's date plays no part.
const FIRST_EXPOSURE = Date.UTC(2015, 0, 1);
const LAST_EXPOSURE = Date.UTC(2021, 0, 1);
const DAY = 86400000;

export const DATA_COLUMNS = {
  demographics: ['Age at Diagnosis', 'Sex at Birth', 'Gender', 'Race/Ethnicity', 'Region', 'Transmission Category', 'Care'],
  places: ['City', 'State', 'latitude', 'longitude'],
  dates: ['riskBegins', 'exposureDate', 'interviewDate', 'treatmentBegins', 'treatmentEnds', 'riskEnds']
};

const pick = (choices, r01) => {
  let total = 0;
  for (const [, w] of choices) total += w;
  let at = r01() * total;
  for (const [value, w] of choices) if ((at -= w) < 0) return value;
  return choices[choices.length - 1][0];
};
const between = (lo, hi, r01) => lo + (hi - lo) * r01();
const isoDay = ms => new Date(Math.round(ms / DAY) * DAY).toISOString().slice(0, 10);

// The node list's text, in parts (a Blob takes them as they are): a row per case, its id as
// spawnSequences writes it, its parent's id (blank for the first) and generation, then the
// made-up columns of the kinds asked for ({ demographics, places, dates }). parents is the
// genealogy (-1 for the first case), each case after its parent.
/**
 * @param {{ idPrefix?: string, parents: ArrayLike<number>, demographics?: boolean, places?: boolean, dates?: boolean, seed?: number }} options
 * @returns {string[]}
 */
export function spawnData({ idPrefix = 'gen-', parents, demographics = false, places = false, dates = false, seed = 1 }) {
  const r01 = random(seed ^ 0x2545f491);
  const count = parents.length;
  const columns = ['id', 'parent', 'generation', ...(demographics ? DATA_COLUMNS.demographics : []), ...(places ? DATA_COLUMNS.places : []), ...(dates ? DATA_COLUMNS.dates : [])];
  const text = value => /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
  const city = new Int32Array(count), region = new Array(count), exposure = new Float64Array(count);
  const generation = new Int32Array(count);
  const allCities = Object.entries(CITIES).flatMap(([r, list]) => list.map(c => [r, c]));
  const parts = [columns.map(text).join(',') + '\n'];
  // Each case's days after the first exposure, from its own generator so the other columns' draws
  // don't depend on it, then scaled so the last exposure falls by LAST_EXPOSURE (#656)
  const after = new Float64Array(count);
  let scale = 1;
  if (dates) {
    const gaps = random(seed ^ 0x68e31da4);
    let latest = 0;
    for (let i = 0; i < count; i++) {
      const p = parents[i];
      if (p >= 0) after[i] = after[p] + between(21, 540, gaps);
      if (after[i] > latest) latest = after[i];
    }
    scale = Math.min(1, (LAST_EXPOSURE - FIRST_EXPOSURE) / DAY / latest);
  }
  let rows = [];
  for (let i = 0; i < count; i++) {
    const p = parents[i];
    if (p >= 0) generation[i] = generation[p] + 1;
    const row = [text(idPrefix + i), p >= 0 ? text(idPrefix + p) : '', String(generation[i])];
    // Where: the city of the one who infected them, mostly; else one in a region drawn by its weight
    if (p >= 0 && r01() < SAME_CITY) city[i] = city[p];
    else {
      const r = pick(REGIONS, r01), list = CITIES[r];
      const c = list[Math.floor(r01() * list.length)];
      city[i] = allCities.findIndex(([, d]) => d === c);
    }
    region[i] = allCities[city[i]][0];
    if (demographics) {
      const sex = r01() < 0.81 ? 'Male' : 'Female';
      const gender = sex === 'Male' ? (r01() < 0.02125 ? 'Trans Woman' : 'Cis Man') : (r01() < 0.015 ? 'Trans Man' : 'Cis Woman');
      const msm = sex === 'Male' && r01() < 0.8645, pwid = r01() < 0.09;
      const category = msm && pwid ? 'MSM who Inject Drugs' : msm ? 'MSM' : pwid ? 'People who Inject Drugs' : r01() > 0.01 ? 'Heterosexual' : 'Other';
      // (The region is where they live, so it agrees with the places when those are made too)
      row.push(pick(AGES, r01), sex, gender, pick(RACES, r01), region[i], category, pick(CARE, r01));
    }
    if (places) {
      const [name, state, lat, lon] = /** @type {[string, string, number, number]} */ (allCities[city[i]][1]);
      // A little apart within the city, so they don't sit on one point
      row.push(text(name), text(state), between(lat - 0.15, lat + 0.15, r01).toFixed(4), between(lon - 0.15, lon + 0.15, r01).toFixed(4));
    }
    if (dates) {
      // Exposed some weeks to a year and a half after the one who infected them (less in a deep
      // genealogy, see LAST_EXPOSURE); risk from up
      // to three years before, interviewed (diagnosed) one to 24 months after exposure,
      // treated within two months of that, treatment over for about a third of them, and risk
      // ending around the interview
      exposure[i] = FIRST_EXPOSURE + after[i] * scale * DAY;
      const riskBegins = exposure[i] - between(0, 3 * 365, r01) * DAY;
      const interview = exposure[i] + between(30, 730, r01) * DAY;
      const treatment = interview + between(0, 60, r01) * DAY;
      const treatmentEnds = r01() < 0.35 ? isoDay(treatment + between(30, 900, r01) * DAY) : '';
      const riskEnds = Math.max(exposure[i] + DAY, interview + between(-60, 365, r01) * DAY);
      row.push(isoDay(riskBegins), isoDay(exposure[i]), isoDay(interview), isoDay(treatment), treatmentEnds, isoDay(riskEnds));
    }
    rows.push(row.join(','));
    // (In parts of 10,000 rows: hundreds of thousands make one string longer than it need be)
    if (rows.length === 10000) {
      parts.push(rows.join('\n') + '\n');
      rows = [];
    }
  }
  if (rows.length) parts.push(rows.join('\n') + '\n');
  return parts;
}

// A random root of length bases, when there is no reference to start from
export function randomRoot(length, seed) {
  const r01 = random(seed ^ 0x5bd1e995);
  let s = '';
  for (let i = 0; i < length; i++) s += 'ACGT'[Math.floor(r01() * 4)];
  return s;
}

// message: as spawnSequences, with length (for a random root) when there is no
// reference, and data ({ demographics, places, dates }) for the made-up data to go with them.
// Replies { files: [Blob] (FASTA), nodes: Blob (CSV) }, after { progress } (0 to 1) as it goes.
export function handle(message, post) {
  const start = Date.now();
  const reference = message.reference || randomRoot(message.length, message.seed);
  const { files, parents } = spawnSequences({ ...message, reference }, (done, total) => post({ progress: done / total }));
  // Blobs go to the page by reference, not copied, and become files as they are
  const blobs = files.map(bytes => new Blob([bytes], { type: 'text/plain' }));
  const kinds = message.data || {};
  const nodes = new Blob(spawnData({ idPrefix: message.idPrefix, parents, demographics: !!kinds.demographics, places: !!kinds.places, dates: !!kinds.dates, seed: message.seed }), { type: 'text/csv' });
  debugTime('Sequence spawn', start);
  post({ files: blobs, nodes });
}

serve(handle);

// @ts-check
// Cluster growth: for each cluster of two or more nodes, its size, first and last dates, how many
// members fall in two recent windows, and growth per year (#455). Pure: it reads the nodes it is
// given and the options, and nothing else, so tests can fix the reference date.
//
// Decisions a maintainer may want to revisit:
//   - The reference date is the latest date in the data by default, not today. Data is nearly always
//     exported some time before it is looked at; measured from today, an old file would show no
//     recent members anywhere. "Today" and a chosen date are options.
//   - A window of N months ends at the end of the reference day and starts N calendar months before
//     it, so 12 months back from 15 June 2024 runs from 16 June 2023 to 15 June 2024, both included.
//   - Growth per year is the members in the flagging window divided by that window's length in
//     years, so a 36-month window gives the average over three years.
//   - Nodes with no readable date are counted for their cluster and in total, never dropped
//     silently, and never placed in a window. Nodes dated after the reference are counted
//     separately and are not in any window.
import { MTDates } from './dates.js';

/** @typedef {{ field: string, reference?: 'latest' | 'today' | 'date', referenceDate?: any, now?: Date, windows?: number[], flagWindow?: number, minRecent?: number, minGrowth?: number, order?: string }} GrowthOptions */

const startOfDay = (/** @type {Date} */ d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (/** @type {Date} */ d, /** @type {number} */ n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// The day n calendar months from another, the day of the month kept as far as it exists
// (31 May less 3 months is 29 February, not 2 March)
function addMonths(/** @type {Date} */ d, /** @type {number} */ n) {
  const out = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const last = new Date(out.getFullYear(), out.getMonth() + 1, 0).getDate();
  out.setDate(Math.min(d.getDate(), last));
  return out;
}

export const formatDay = (/** @type {Date | null} */ d) => d ? `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';

/**
 * @param {any[]} nodes The visible nodes (each with a cluster)
 * @param {GrowthOptions} options
 */
export function computeClusterGrowth(nodes, options) {
  const { field } = options;
  const windows = (options.windows || [12, 36]).map(w => Math.max(1, Math.round(+w) || 1));
  const flagWindow = options.flagWindow === 1 ? 1 : 0;
  const minRecent = Math.max(0, +(options.minRecent ?? 1) || 0);
  const minGrowth = Math.max(0, +(options.minGrowth ?? 0) || 0);
  const hasField = !!field && field !== 'None';
  const order = options.order || (hasField ? MTDates.dateOrderOf(nodes.map(n => n[field])).order : 'mdy');

  /** @type {Map<any, { nodes: any[], times: (Date | null)[] }>} */
  const groups = new Map();
  nodes.forEach(n => {
    if (n.cluster == null) return;
    if (!groups.has(n.cluster)) groups.set(n.cluster, { nodes: [], times: [] });
    const g = /** @type {any} */ (groups.get(n.cluster));
    g.nodes.push(n);
    g.times.push(hasField ? MTDates.parseDate(n[field], order) : null);
  });
  // Clusters of a single visible node are not clusters here
  const listed = [...groups.entries()].filter(([, g]) => g.nodes.length >= 2);

  /** @type {Date | null} */
  let latest = null;
  for (const [, g] of listed) for (const t of g.times) if (t && (!latest || t > latest)) latest = t;
  const mode = options.reference || 'latest';
  /** @type {Date | null} */
  let reference;
  if (mode === 'today') reference = options.now || new Date();
  else if (mode === 'date') reference = MTDates.parseDate(options.referenceDate, order);
  else reference = latest;
  const referenceDay = reference ? startOfDay(reference) : null;
  const end = referenceDay ? addDays(referenceDay, 1) : null; // exclusive
  const starts = end ? windows.map(w => addMonths(end, -w)) : [];

  let undatedTotal = 0, datedTotal = 0, afterReferenceTotal = 0;
  const rows = listed.map(([id, g]) => {
    /** @type {Date | null} */
    let first = null, last = null;
    let undated = 0, after = 0;
    const counts = windows.map(() => 0);
    g.times.forEach(t => {
      if (!t) { undated++; return; }
      if (!first || t < first) first = t;
      if (!last || t > last) last = t;
      if (!end) return;
      if (t >= end) { after++; return; }
      starts.forEach((s, i) => { if (t >= s) counts[i]++; });
    });
    undatedTotal += undated;
    afterReferenceTotal += after;
    datedTotal += g.nodes.length - undated;
    const recent = counts[flagWindow] ?? 0;
    const growth = recent / (windows[flagWindow] / 12);
    return {
      cluster: id,
      size: g.nodes.length,
      dated: g.nodes.length - undated,
      undated,
      first: formatDay(first),
      last: formatDay(last),
      recentShort: counts[0],
      recentLong: counts[1] ?? 0,
      afterReference: after,
      growthPerYear: Math.round(growth * 100) / 100,
      flagged: !!end && recent >= minRecent && recent > 0 && growth >= minGrowth,
      nodeIds: g.nodes.map(n => '' + n._id)
    };
  });

  return {
    field,
    referenceMode: mode,
    reference: formatDay(referenceDay),
    windows,
    flagWindow,
    minRecent,
    minGrowth,
    dateOrder: order,
    clusters: rows.length,
    flagged: rows.filter(r => r.flagged).length,
    datedNodes: datedTotal,
    undatedNodes: undatedTotal,
    afterReferenceNodes: afterReferenceTotal,
    rows
  };
}

// The date field the view and the WebMCP tool use: a field chosen, else the timeline's, else the
// first column that holds dates. 'None' if there is none.
export function growthField(/** @type {any} */ MT, /** @type {any} */ session, /** @type {string} */ chosen, /** @type {string} */ timeline) {
  const names = session.data.nodeFields;
  if (chosen && chosen !== 'None' && names.includes(chosen)) return chosen;
  if (timeline && timeline !== 'None' && names.includes(timeline)) return timeline;
  return MT.dateFields(session.data.nodes, names)[0] || 'None';
}

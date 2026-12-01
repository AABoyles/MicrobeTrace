// @ts-check
import { requireData, page } from '../core.js';
import { RO, P, MT_, settings } from './helpers.js';
import { computeClusterGrowth, growthField } from '../../cluster-growth.js';

export default {
  name: 'get_cluster_growth',
  title: 'Get cluster growth',
  description: 'The Cluster Growth table: for each cluster of two or more visible nodes, its size, first and last dates, members in a short and a long recent window (12 and 36 months by default), growth per year, and whether it meets the criteria. ' +
    'The flags are the user\'s own criteria (members at least minRecent in the flagging window, growth per year at least minGrowth), not an official classification: say so when reporting them. ' +
    'Uses the Cluster Growth view\'s settings unless an argument overrides them. The reference date is the latest date in the data unless reference is "today" or "date" (then give referenceDate). Nodes with no readable date are counted (undated, undatedNodes), never dropped. ' +
    'Returns the criteria used, the counts and {total, offset, limit, returned, items} of clusters, largest first.',
  inputSchema: {
    type: 'object',
    properties: Object.assign({
      field: { type: 'string', description: 'The node date field (default: the view\'s, else the timeline\'s, else the first date column)' },
      reference: { type: 'string', enum: ['latest', 'today', 'date'], description: 'Measure back from the latest date in the data (default), today, or referenceDate' },
      referenceDate: { type: 'string', description: 'The date to measure back from when reference is "date", such as 2024-06-30' },
      shortMonths: { type: 'integer', minimum: 1, maximum: 600, description: 'The short window in months (default 12)' },
      longMonths: { type: 'integer', minimum: 1, maximum: 600, description: 'The long window in months (default 36)' },
      flagWindow: { type: 'string', enum: ['short', 'long'], description: 'Which window the flags and growth use (default short)' },
      minRecent: { type: 'integer', minimum: 1, description: 'Flag clusters with at least this many members in that window' },
      minGrowth: { type: 'number', minimum: 0, description: 'and growth per year of at least this' },
      flaggedOnly: { type: 'boolean', description: 'Only the clusters that meet the criteria' },
      includeMembers: { type: 'boolean', description: 'Include member node IDs (default false)' }
    }, P)
  },
  annotations: RO,
  execute: async (/** @type {any} */ args) => {
    const MT = MT_(), s = settings();
    const d = requireData();
    const pick = (/** @type {any} */ given, /** @type {string} */ key) => given !== undefined ? given : s[key] !== undefined ? s[key] : (MT.defaultWidgets || {})[key];
    const field = growthField(MT, { data: d }, pick(args.field, 'cluster-growth-field'), s['timeline-date-field']);
    const out = computeClusterGrowth(MT.getVisibleNodes(), {
      field,
      reference: pick(args.reference, 'cluster-growth-reference'),
      referenceDate: pick(args.referenceDate, 'cluster-growth-reference-date'),
      windows: [pick(args.shortMonths, 'cluster-growth-short'), pick(args.longMonths, 'cluster-growth-long')],
      flagWindow: pick(args.flagWindow, 'cluster-growth-flag-window') === 'long' ? 1 : 0,
      minRecent: pick(args.minRecent, 'cluster-growth-min-recent'),
      minGrowth: pick(args.minGrowth, 'cluster-growth-min-growth')
    });
    const rows = (args.flaggedOnly ? out.rows.filter(r => r.flagged) : out.rows)
      .sort((a, b) => b.size - a.size || a.cluster - b.cluster)
      .map(({ nodeIds, ...r }) => args.includeMembers ? { ...r, members: nodeIds } : r);
    const summary = { ...out, rows: undefined };
    return {
      note: 'Flags show clusters meeting the user\'s own criteria, not an official classification.',
      ...summary,
      clusterGrowth: page(rows, args)
    };
  }
};

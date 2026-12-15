// @ts-check
import { requireData, fail } from '../core.js';
import { RO, MT_, session_ } from './helpers.js';
import { runThresholdSweep, sweepRange, thresholdList, MAX_STEPS } from '../../threshold-sweep.js';

// The threshold sweep of Settings > Link Filtering (#452), for an agent choosing a threshold
export default {
  name: 'get_threshold_sweep',
  title: 'Threshold sweep',
  description: 'What each link threshold in a range would do to the network: for each threshold, the links, the clusters (connected groups of two or more nodes), the largest cluster\'s size and the singletons, as the Threshold Sweep in Settings > Link Filtering shows them. ' +
    'Counts use the current link filter variable (link-sort-variable) and pruning (link-prune), and the threshold comparison the network uses; links with no distance from a file without a distance column count at every threshold. They ignore the minimum cluster size and the timeline. ' +
    'The range defaults to the one the panel shows (0 to twice the metric\'s default threshold: 0 to 0.03 in steps of 0.0005 for TN93); at most 1000 thresholds. It doesn\'t change the threshold: use set_link_filter for that. ' +
    'Returns {field, pruned, from, to, step, current, nodes, unmeasured, storedUpTo, rows:[{threshold, links, clusters, largest_cluster, singletons}]}.',
  inputSchema: {
    type: 'object',
    properties: {
      from: { type: 'number', description: 'The first threshold (default: the panel\'s)' },
      to: { type: 'number', description: 'The last threshold (default: the panel\'s)' },
      step: { type: 'number', description: 'The step between thresholds, above 0 (default: the panel\'s)' }
    }
  },
  annotations: RO,
  execute: async ({ from, to, step }) => {
    requireData();
    const MT = MT_(), session = session_();
    const range = sweepRange(MT, session, { from, to, step });
    if (!thresholdList(range.from, range.to, range.step, MAX_STEPS)) {
      fail(`The range ${range.from} to ${range.to} in steps of ${range.step} makes no thresholds: the step must be above 0, "to" at or above "from", and at most ${MAX_STEPS} thresholds.`);
    }
    const result = await runThresholdSweep(MT, session, range);
    return {
      field: result.field,
      pruned: result.pruned,
      from: range.from, to: range.to, step: range.step,
      current: Number(MT.settings.get('link-threshold')),
      nodes: result.nodes,
      unmeasured: result.unmeasured,
      storedUpTo: result.storedUpTo,
      rows: result.rows
    };
  }
};

// @ts-check
import { requireData } from '../core.js';
import { degreeSummary } from '../../network-algorithms.js';
import { RO, round, scopeSchema, adjacency } from './helpers.js';

export default {
  name: 'get_degree_distribution',
  title: 'Degree distribution',
  description: 'How many links each node has: a histogram of degree (the number of nodes with 0, 1, 2, ... links), summary statistics (mean, median, max, singletons), and the highest-degree nodes (hubs). Uses visible links by default, among visible nodes; scope "all" counts every link. ' +
    'Returns {nodes, mean, median, max, singletons, distribution:[{degree,count}], hubs:[{id, degree, cluster}]}.',
  inputSchema: {
    type: 'object',
    properties: { scope: scopeSchema, topHubs: { type: 'integer', minimum: 0, maximum: 1000, description: 'Highest-degree nodes listed (default 10)' }, visibleOnly: { type: 'boolean', description: 'Count only visible nodes (default true)' } }
  },
  annotations: RO,
  execute: async ({ scope = 'visible', topHubs = 10, visibleOnly = true }) => {
    const d = requireData();
    const { nbr, g } = adjacency(scope);
    const nodes = d.nodes.filter(n => !visibleOnly || n.visible);
    const deg = nodes.map(n => ({ n, k: nbr[g.index.get('' + n._id)].length }));
    const sum = degreeSummary(deg.map(x => x.k));
    return {
      scope, nodes: nodes.length,
      mean: sum.mean === null ? null : round(sum.mean, 4), median: sum.median, max: sum.max,
      singletons: sum.singletons,
      distribution: sum.distribution,
      hubs: deg.sort((a, b) => b.k - a.k).slice(0, topHubs).map(x => ({ id: x.n._id, degree: x.k, cluster: x.n.cluster }))
    };
  }
};

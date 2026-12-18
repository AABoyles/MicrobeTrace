// @ts-check
import { ctx } from '../context.js';
import { fail, requireData, sort } from '../core.js';
import { brandes } from '../../network-algorithms.js';
import { RO, round, scopeSchema, adjacency } from './helpers.js';

export default {
  name: 'get_centrality',
  title: 'Node centrality',
  description: 'Centrality measures for nodes in the network of links: degree (links), betweenness (how often a node lies on shortest paths between others; unweighted, normalized 0..1) and closeness (inverse mean hop distance to the nodes it can reach, scaled by the fraction reachable). Returns the top nodes by the chosen measure, or specific nodes by ids. ' +
    'Uses visible links by default. Betweenness and closeness cost time proportional to nodes x links and are refused above maxNodes (default 3000 connected nodes).',
  inputSchema: {
    type: 'object',
    properties: {
      measures: { type: 'array', items: { type: 'string', enum: ['degree', 'betweenness', 'closeness'] }, description: 'Measures to compute (default all three)' },
      sortBy: { type: 'string', enum: ['degree', 'betweenness', 'closeness'], description: 'Measure to rank by (default betweenness)' },
      scope: scopeSchema,
      ids: { type: 'array', items: { type: 'string' }, description: 'Report only these nodes (default: the top ones)' },
      top: { type: 'integer', minimum: 1, maximum: 1000, description: 'How many top nodes to return (default 20)' },
      maxNodes: { type: 'integer', minimum: 10, description: 'Refuse betweenness/closeness above this many connected nodes (default 3000)' }
    }
  },
  annotations: RO,
  execute: async ({ measures = ['degree', 'betweenness', 'closeness'], sortBy = 'betweenness', scope = 'visible', ids, top = 20, maxNodes = 3000 }) => {
    const d = requireData();
    const net = adjacency(scope), { nbr, g } = net;
    const connected = net.nbr.reduce((k, list) => k + (list.length ? 1 : 0), 0);
    const heavy = measures.includes('betweenness') || measures.includes('closeness');
    if (heavy && connected > maxNodes) fail(connected + ' connected nodes is more than maxNodes (' + maxNodes + '); use measures:["degree"] or raise maxNodes.');
    const n = g.nodeCount;
    const { betweenness: bet, closeness: close } = heavy ? brandes(net) : { betweenness: new Float64Array(n), closeness: new Float64Array(n) };
    let rows = d.nodes.filter(nd => g.index.has('' + nd._id)).map(nd => {
      const x = g.index.get('' + nd._id), r = { id: nd._id, cluster: nd.cluster };
      if (measures.includes('degree')) r.degree = nbr[x].length;
      if (measures.includes('betweenness')) r.betweenness = round(bet[x], 6);
      if (measures.includes('closeness')) r.closeness = round(close[x], 6);
      return r;
    });
    if (ids && ids.length) { ids.forEach(id => { if (!ctx.MT.nodeById(id)) fail('No node has the ID ' + JSON.stringify(id)); }); const want = new Set(ids.map(String)); rows = rows.filter(r => want.has('' + r.id)); }
    else { if (!measures.includes(sortBy)) fail('sortBy ' + sortBy + ' is not among measures'); rows = sort(rows, [{ field: sortBy, descending: true }]).slice(0, top); }
    return { scope, connectedNodes: connected, items: rows };
  }
};

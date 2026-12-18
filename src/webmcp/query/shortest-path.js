// @ts-check
import { fail, requireData, nodeById } from '../core.js';
import { shortestPath } from '../../network-algorithms.js';
import { RO, round, scopeSchema, visibleSet, linkFieldNames, linkOut, adjacency } from './helpers.js';

export default {
  name: 'shortest_path',
  title: 'Shortest path',
  description: 'The shortest path between two nodes through links. By default it minimises the number of hops; give weight (a link field such as tn93 or distance) to minimise the total of that field instead (links with no value for it are not used). scope "visible" (default) uses the links currently shown, "all" every link. ' +
    'Returns {found, hops, totalWeight, path:[node IDs], links:[the link between each pair]}; found is false if the nodes are not connected. Fails for unknown IDs.',
  inputSchema: {
    type: 'object',
    properties: {
      source: { type: 'string' }, target: { type: 'string' },
      weight: { type: 'string', description: 'Link field to minimise the sum of (default: hop count)' },
      scope: scopeSchema,
      linkFields: { type: 'array', items: { type: 'string' }, description: 'Link fields to return for the path links (default all)' }
    },
    required: ['source', 'target']
  },
  annotations: RO,
  execute: async ({ source, target, weight, scope = 'visible', linkFields }) => {
    requireData();
    nodeById(source); nodeById(target);
    const net = adjacency(scope), g = net.g;
    const s = g.index.get('' + source), t = g.index.get('' + target);
    if (weight && !linkFieldNames().includes(weight)) fail('Unknown link field ' + JSON.stringify(weight));
    const found = weight ? shortestPath(net, s, t, { by: 'weight', weight: e => parseFloat(g.getValue(e, weight)) }) : shortestPath(net, s, t);
    if (!found.found) return { found: false, source, target, scope };
    const vis = visibleSet();
    return { found: true, hops: found.links, totalWeight: round(found.distance), weight: weight || 'hops', path: found.path.map(x => g.ids[x]), links: found.edges.map(e => linkOut(e, linkFields, vis)) };
  }
};

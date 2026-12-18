// @ts-check
import { ctx } from '../context.js';
import { fail, requireData } from '../core.js';
import { obj, str, num } from '../schema.js';
import { findCommunities, COMMUNITY_FIELD } from '../../communities-run.js';

// The Communities panel's work, for an agent (#586). It writes only the community node field,
// as compare_clusters writes cluster_change, so it needn't ask.
export default {
  name: 'find_communities',
  title: 'Find communities inside clusters',
  description: 'Finds communities inside clusters: groups of nodes more tightly linked to each other than to the rest of their cluster, by maximising modularity with the Leiden method, on the visible network (visible links between visible nodes). ' +
    'Sets the node field ' + COMMUNITY_FIELD + ' (cluster 3\'s communities are 3a, 3b, ...; a run after a small change keeps the names), which color_nodes, set_node_filters, query_nodes and aggregate can use. Hidden nodes get none. ' +
    'resolution (default the setting, 1): higher finds more, smaller communities. weights: "closeness" (default) weighs a link 1 / (1 + distance / threshold) by the link filter variable, a link with no distance 0.5 and an infinite one 0; "none" weighs every link 1. Both are also saved as the panel\'s settings. ' +
    'Returns {field, communities, clusters, nodes, links, modularity (at resolution 1), quality (at the resolution used), resolution, weights, distanceField, scale, items}; items lists communities (name, cluster, size), largest first.',
  inputSchema: obj({
    resolution: num('Resolution, 0 or more (default the community-resolution setting, 1)', { minimum: 0 }),
    weights: str('How links are weighted: "closeness" or "none" (default the community-weights setting)', { enum: ['closeness', 'none'] }),
    maxRows: num('Most communities to list (default 100)', { minimum: 0 })
  }),
  execute: async args => {
    requireData();
    const MT = ctx.MT;
    if (args.resolution != null) MT.settings.set('community-resolution', args.resolution);
    if (args.weights) MT.settings.set('community-weights', args.weights);
    let result;
    try {
      result = await findCommunities(MT, ctx.session);
    } catch (error) {
      fail("Couldn't find communities: " + ((error && error.message) || error));
    }
    const sizes = new Map();
    ctx.session.data.nodes.forEach(d => {
      const name = d[COMMUNITY_FIELD];
      if (name == null) return;
      const entry = sizes.get(name) || { name, cluster: d.cluster, size: 0 };
      entry.size++;
      sizes.set(name, entry);
    });
    const items = Array.from(sizes.values()).sort((a, b) => b.size - a.size || (a.name < b.name ? -1 : 1));
    return Object.assign({}, result, { items: items.slice(0, args.maxRows != null ? args.maxRows : 100) });
  }
};

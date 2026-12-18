// @ts-check
import { obj } from '../schema.js';
import { emptyFilters, normalizeFilters } from '../../node-filters.js';
import { T, W, applySetting, nodeFilterState } from './helpers.js';

export default {
  name: 'clear_node_filters',
  title: 'Clear node filters',
  description: 'Removes every node filter (set_node_filters), so no node is hidden by its values or the network\'s structure. Saved combinations (save_node_filters) are kept. The timeline, link threshold and minimum cluster size are unchanged. Returns the visible counts. Requires loaded data.',
  inputSchema: obj({}),
  execute: async () => {
    T.requireData();
    await applySetting('node-filters', Object.assign(emptyFilters(), { action: normalizeFilters(W()['node-filters']).action }));
    return nodeFilterState();
  }
};

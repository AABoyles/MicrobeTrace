// @ts-check
import { fail } from '../core.js';
import { obj } from '../schema.js';
import { normalizeFilters, normalizePresets, savePreset, MAX_PRESETS } from '../../node-filters.js';
import { T, W, applySetting, nodeFilterState } from './helpers.js';

// Saved combinations of node filters (#588): Settings > Node Filtering > Save Filters
export default {
  name: 'save_node_filters',
  title: 'Save node filters',
  description: 'Saves the current node filters (set_node_filters) under a name, kept with the session (setting node-filter-presets), replacing any saved under the same name; ' +
    'or, with remove: true, deletes the ones saved under that name. use_node_filters applies a saved combination again. ' +
    'Returns the node filters\' state, with the saved combinations in saved. At most ' + MAX_PRESETS + ' are kept. Requires loaded data.',
  inputSchema: obj({
    name: { type: 'string', description: 'The name to save under (or to remove)' },
    remove: { type: 'boolean', description: 'Delete the combination of this name instead (default false)' }
  }, ['name']),
  execute: async ({ name, remove = false }) => {
    T.requireData();
    const key = String(name).trim();
    if (!key) fail('Give a name');
    const presets = normalizePresets(W()['node-filter-presets']);
    if (remove) {
      if (!presets.some(p => p.name === key)) fail('No node filters are saved as ' + JSON.stringify(key));
      await applySetting('node-filter-presets', presets.filter(p => p.name !== key));
      return nodeFilterState();
    }
    const filters = normalizeFilters(W()['node-filters']);
    if (!filters.rules.length) fail('There are no node filters to save; set them with set_node_filters first');
    const list = savePreset(presets, key, filters);
    if (!list) fail('At most ' + MAX_PRESETS + ' combinations can be saved; remove one first');
    await applySetting('node-filter-presets', list);
    return nodeFilterState();
  }
};

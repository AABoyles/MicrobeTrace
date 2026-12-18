// @ts-check
import { fail } from '../core.js';
import { obj } from '../schema.js';
import { normalizePresets } from '../../node-filters.js';
import { T, W, applySetting, nodeFilterState } from './helpers.js';

export default {
  name: 'use_node_filters',
  title: 'Use saved node filters',
  description: 'Applies node filters saved with save_node_filters (or in Settings > Node Filtering), replacing the current ones: their rules, match and action. ' +
    'Returns the node filters\' state as set_node_filters does. Requires loaded data.',
  inputSchema: obj({ name: { type: 'string', description: 'The name they were saved under' } }, ['name']),
  execute: async ({ name }) => {
    T.requireData();
    const presets = normalizePresets(W()['node-filter-presets']);
    const found = presets.find(p => p.name === String(name).trim());
    if (!found) fail('No node filters are saved as ' + JSON.stringify(name) + (presets.length ? '. Saved: ' + presets.map(p => JSON.stringify(p.name)).join(', ') : ''));
    await applySetting('node-filters', found.filters);
    return nodeFilterState();
  }
};

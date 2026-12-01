// @ts-check
import { obj } from '../schema.js';
import { emptyFilters } from '../../node-filters.js';
import { T, applySetting, nodeFilterState } from './helpers.js';

export default {
  name: 'clear_node_filters',
  title: 'Clear node filters',
  description: 'Removes every node filter (set_node_filters), so no node is hidden by its values. The timeline, link threshold and minimum cluster size are unchanged. Returns the visible counts. Requires loaded data.',
  inputSchema: obj({}),
  execute: async () => {
    T.requireData();
    await applySetting('node-filters', emptyFilters());
    return nodeFilterState();
  }
};

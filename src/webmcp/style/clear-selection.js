// @ts-check
import { ctx } from '../context.js';
import { obj } from '../schema.js';
import { applySelection, selectionSummary } from './helpers.js';

export default {
  name: 'clear_selection',
  title: 'Clear selection',
  description: 'Deselects every node (and empties the search box). Returns the selection summary.',
  inputSchema: obj({}),
  execute: async () => {
    // The page's own call, not a write to the box by its ID (#242, #437)
    if (ctx.MT.clearSearch) ctx.MT.clearSearch();
    applySelection(new Set(), 'replace');
    return selectionSummary();
  }
};

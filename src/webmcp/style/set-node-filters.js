// @ts-check
import { fail } from '../core.js';
import { obj } from '../schema.js';
import { normalizeRule, normalizeFilters, OPERATORS, MAX_RULES } from '../../node-filters.js';
import { T, W, checkVariable, applySetting, nodeFilterState } from './helpers.js';

const ruleHelp = 'op "equals" and "contains" take value (contains ignores case; equals "" matches a missing value); "one-of" takes values; ' +
  '"range" takes min and/or max (inclusive, numbers); "before" and "after" take value as a date like "2020-03-01" (inclusive; nodes with no date fail).';

const rule = {
  type: 'object',
  description: 'One rule. ' + ruleHelp,
  properties: {
    field: { type: 'string', description: 'A node field' },
    op: { type: 'string', enum: OPERATORS, description: 'The kind of rule' },
    value: { type: 'string', description: 'For equals, contains, before and after' },
    values: { type: 'array', items: { type: 'string' }, description: 'For one-of' },
    min: { type: 'number', description: 'For range: the smallest value kept' },
    max: { type: 'number', description: 'For range: the largest value kept' }
  },
  required: ['field', 'op']
};

export default {
  name: 'set_node_filters',
  title: 'Set node filters',
  description: 'Hides the nodes whose values fail a list of rules, in every view and export, without changing the data (Settings > Node Filtering > Filter Nodes, setting node-filters). ' +
    'match "all" keeps nodes that pass every rule (AND), "any" those that pass at least one (OR); there is one match for the whole list. ' +
    'mode "replace" (default) replaces the rules, "add" appends to them. Filtered nodes are hidden as the timeline hides nodes: clusters are not recomputed, the minimum cluster size counts every node, and links to hidden nodes are hidden. ' +
    'Returns the rules with, for each, how many nodes it fails (removes, with match all) and matches, and how many nodes are kept. Use clear_node_filters to remove them. Requires loaded data.',
  inputSchema: obj({
    rules: { type: 'array', items: rule, description: 'The rules (at most ' + MAX_RULES + ')' },
    match: { type: 'string', enum: ['all', 'any'], description: 'How the rules combine (default: as they are now, at first "all")' },
    mode: { type: 'string', enum: ['replace', 'add'], description: 'Replace the rules (default) or add to them' }
  }, ['rules']),
  execute: async ({ rules, match, mode = 'replace' }) => {
    T.requireData();
    const before = normalizeFilters(W()['node-filters']);
    const checked = rules.map((raw, i) => {
      checkVariable('node', raw.field, { allowNone: false, what: 'rules[' + i + '].field' });
      const r = normalizeRule(raw);
      if (!r) fail('rules[' + i + '] is not a complete rule: ' + ruleHelp);
      return r;
    });
    const all = (mode === 'add' ? before.rules : []).concat(checked);
    if (all.length > MAX_RULES) fail('At most ' + MAX_RULES + ' rules');
    await applySetting('node-filters', { match: match || before.match, rules: all });
    return nodeFilterState();
  }
};

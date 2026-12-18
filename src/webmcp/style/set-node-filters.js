// @ts-check
import { fail } from '../core.js';
import { obj } from '../schema.js';
import { normalizeRule, normalizeFilters, isStructural, OPERATORS, ACTIONS, MAX_RULES, MAX_DEPTH } from '../../node-filters.js';
import { T, W, checkVariable, applySetting, nodeFilterState } from './helpers.js';

const ruleHelp = 'On a field\'s value (these take field): op "equals" and "contains" take value (contains ignores case; equals "" matches a missing value); "one-of" takes values; ' +
  '"range" takes min and/or max (inclusive, numbers); "before" and "after" take value as a date like "2020-03-01" (inclusive; nodes with no date fail). ' +
  'On the network\'s structure (no field; worked out on the visible links, before the node filters hide anything): "ego" keeps the nodes within depth links (default 1, 0 to ' + MAX_DEPTH + ') of the nodes in ids; ' +
  '"degree" takes min and/or max links; "k-core" takes k and keeps the nodes with at least k links among themselves; "giant-component" keeps the largest cluster; "cluster-size" takes min and/or max nodes in the node\'s cluster.';

const rule = {
  type: 'object',
  description: 'One rule. ' + ruleHelp,
  properties: {
    field: { type: 'string', description: 'A node field (not for the rules on the structure)' },
    op: { type: 'string', enum: OPERATORS, description: 'The kind of rule' },
    value: { type: 'string', description: 'For equals, contains, before and after' },
    values: { type: 'array', items: { type: 'string' }, description: 'For one-of' },
    min: { type: 'number', description: 'For range: the smallest value kept' },
    max: { type: 'number', description: 'For range: the largest value kept' },
    ids: { type: 'array', items: { type: 'string' }, description: 'For ego: the node IDs to start from' },
    depth: { type: 'integer', minimum: 0, maximum: MAX_DEPTH, description: 'For ego: how many links out (default 1)' },
    k: { type: 'integer', minimum: 1, description: 'For k-core' }
  },
  required: ['op']
};

export default {
  name: 'set_node_filters',
  title: 'Set node filters',
  description: 'Hides the nodes that fail a list of rules on their values or the network\'s structure, in every view and export, without changing the data (Settings > Node Filtering > Filter Nodes, setting node-filters). ' +
    'match "all" keeps nodes that pass every rule (AND), "any" those that pass at least one (OR); there is one match for the whole list. ' +
    'action "filter" (default: as it is now) hides the nodes that fail; "select" hides nothing and selects the nodes that pass, once, as the filters are set. ' +
    'mode "replace" (default) replaces the rules, "add" appends to them. Filtered nodes are hidden as the timeline hides nodes: clusters are not recomputed, the minimum cluster size counts every node, and links to hidden nodes are hidden. ' +
    'Returns the rules with, for each, how many nodes it fails (removes, with match all) and matches, and how many nodes are kept. Use clear_node_filters to remove them. Requires loaded data.',
  inputSchema: obj({
    rules: { type: 'array', items: rule, description: 'The rules (at most ' + MAX_RULES + ')' },
    match: { type: 'string', enum: ['all', 'any'], description: 'How the rules combine (default: as they are now, at first "all")' },
    action: { type: 'string', enum: ACTIONS, description: 'Hide the nodes that fail ("filter") or select the nodes that pass ("select"); default: as it is now, at first "filter"' },
    mode: { type: 'string', enum: ['replace', 'add'], description: 'Replace the rules (default) or add to them' }
  }, ['rules']),
  execute: async ({ rules, match, action, mode = 'replace' }) => {
    T.requireData();
    const before = normalizeFilters(W()['node-filters']);
    const checked = rules.map((raw, i) => {
      if (!raw || typeof raw !== 'object') fail('rules[' + i + '] is not a rule');
      if (!isStructural(raw)) checkVariable('node', raw.field, { allowNone: false, what: 'rules[' + i + '].field' });
      const r = normalizeRule(raw);
      if (!r) fail('rules[' + i + '] is not a complete rule: ' + ruleHelp);
      return r;
    });
    const all = (mode === 'add' ? before.rules : []).concat(checked);
    if (all.length > MAX_RULES) fail('At most ' + MAX_RULES + ' rules');
    await applySetting('node-filters', { match: match || before.match, rules: all, action: action || before.action });
    return nodeFilterState();
  }
};

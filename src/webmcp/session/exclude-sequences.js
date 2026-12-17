// @ts-check
import { ctx } from '../context.js';
import { obj, bool } from '../schema.js';
import { dataLoaded, filesView, unique, checksSchema, pendingSequences } from './helpers.js';

// What each mode does to the list, for the user to allow (#599)
const CHANGES = { add: 'Add to', remove: 'Remove from', set: 'Replace', clear: 'Empty' };

export default {
  name: 'exclude_sequences',
  title: 'Exclude sequences from loading',
  description: 'Manages the list of node IDs left out of the network when files are launched (the Audit tab\'s Exclude buttons). ' +
    'mode: add (default) puts ids (and, with fromAudit, everything audit_sequences finds using the checks given) on the list; remove takes ids off; set replaces the list; clear empties it; list just returns it. ' +
    'Exclusions apply as nodes are loaded, so set them before launch; they do not remove nodes from a network already loaded. Returns the exclusion list.',
  inputSchema: obj({
    mode: { type: 'string', enum: ['add', 'remove', 'set', 'clear', 'list'], default: 'add' },
    ids: { type: 'array', items: { type: 'string' }, description: 'Node/sequence IDs' },
    fromAudit: bool('Also exclude every sequence the audit flags', false),
    checks: checksSchema
  }),
  annotations: { consequentialHint: true },
  // Changing the list changes which sequences the next launch uses, so the user allows it.
  // Listing it changes nothing, so it asks nothing (#599).
  confirm: args => {
    const mode = args.mode || 'add';
    if (mode === 'list') return null;
    const count = (args.ids || []).length;
    return (CHANGES[mode] || 'Change') + ' the list of sequences left out of the next launch' +
      (count ? ' (' + count + ' ID' + (count === 1 ? '' : 's') + ')' : '') +
      (args.fromAudit ? ', including every sequence the audit flags' : '') + '.';
  },
  execute: async (args) => {
    const list = ctx.session.data.nodeExclusions;
    const mode = args.mode || 'add';
    let ids = (args.ids || []).map(String);
    if (args.fromAudit) {
      const view = await filesView();
      ids = unique(ids.concat(view.auditSequences(await pendingSequences(), args.checks || {}).map(f => f.id)));
    }
    if (mode === 'add') ctx.MT.session.excludeNodes(ids);
    else if (mode === 'remove') ctx.MT.session.includeNodes(ids);
    else if (mode === 'set') ctx.MT.session.setExclusions(unique(ids));
    else if (mode === 'clear') ctx.MT.session.setExclusions([]);
    return { excluded: list.slice(), count: list.length, note: dataLoaded() ? 'A network is loaded: exclusions only apply to nodes added by a later launch.' : undefined };
  }
};

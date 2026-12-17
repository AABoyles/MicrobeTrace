// @ts-check
import { ctx } from '../context.js';
import { fail, requireData } from '../core.js';
import { obj, str, num } from '../schema.js';
import { findStash, stashRef } from './helpers.js';
import { stashes } from '../../stashes.js';
import { db } from '../../db.js';
import { readEarlierSession, setEarlier, compareWithEarlier, CHANGE_FIELD } from '../../cluster-compare.js';

// The Cluster Changes view's comparison, for an agent (#454): a stash, read
// beside the current session and never into it. It writes only the
// cluster_change node field, so it needn't ask.
export default {
  name: 'compare_clusters',
  title: 'Compare clusters with a stash',
  description: 'Compares the current clusters with those of an earlier run stashed in this browser (by key, or by name for the most recent with that name; list_stashes shows them), without replacing the current session. ' +
    'Clusters are matched by their members\' IDs and each is New, Merged, Split, Grown, Shrunk, Changed (gained and lost members), Unchanged or Dissolved. ' +
    'The earlier clusters are found at the stash\'s own saved threshold (threshold "saved", the default) or the current one ("current"). ' +
    'Sets the node field ' + CHANGE_FIELD + ' (color_nodes can color by it) and shows the result in the Cluster Changes view if it is open. ' +
    'Returns {comparedWith, savedAt, before, after, counts, added, removed, rows, totalRows}; rows have status, cluster, earlier, size, earlierSize, joined, left.',
  inputSchema: obj(Object.assign({}, stashRef, {
    threshold: str('Which threshold to find the earlier clusters at: "saved" (its own, the default) or "current"', { enum: ['saved', 'current'] }),
    maxRows: num('Most rows, and added or removed IDs, to return (default 100)', { minimum: 1 })
  })),
  execute: async args => {
    requireData();
    if (!args.key && !args.name && args.name !== '') fail('Give the stash\'s key or name (list_stashes shows them)');
    const stash = await findStash(args);
    let saved;
    try { saved = JSON.parse(await stashes.text(await db.getItem(stash.key))); } catch (error) { fail('That stash could not be read: ' + error.message); }
    const MT = ctx.MT;
    let result;
    // The view (if open) compares at the setting, so it shows the same comparison
    MT.settings.set('cluster-changes-threshold', args.threshold || 'saved');
    try {
      setEarlier({ earlier: readEarlierSession(saved, MT.defaultWidgets), name: stash.name, savedAt: stash.time });
      result = compareWithEarlier(MT, ctx.session, args.threshold || 'saved');
    } catch (error) {
      fail(error.message);
    }
    const max = args.maxRows || 100;
    return {
      comparedWith: stash.name,
      savedAt: stash.stashed,
      before: result.before, after: result.after,
      counts: result.counts,
      added: result.added.slice(0, max), removed: result.removed.slice(0, max),
      rows: result.rows.slice(0, max),
      totalRows: result.rows.length
    };
  }
};

// @ts-check
import { ctx } from '../context.js';
import { requireData } from '../core.js';
import { obj, str } from '../schema.js';
import { quote, stashOf } from './helpers.js';
import { stashes } from '../../stashes.js';

export default {
  name: 'stash_session',
  title: 'Stash the session',
  description: 'Saves the current session in this browser under a name (key stash-<time>-<name>), to recall later with recall_stash, as File > Stash does. Stashed data stays on this computer\'s disk, which may matter for PII. Returns the stash\'s key.',
  inputSchema: obj({ name: str('A name for the stash (may be empty)') }),
  confirm: args => 'Store a copy of the session, with all its data, in this browser' + (args.name ? ' as ' + quote(args.name) : '') + '.',
  execute: async (args) => {
    requireData();
    const key = 'stash-' + Date.now() + '-' + (args.name || '');
    if (ctx.MT.syncLayout) ctx.MT.syncLayout();
    // (MT.sessionJSON says so when the session is too large to stash, #414. The sequences
    // are kept apart, once for all stashes, where the browser can, #469.)
    await stashes.save(key, ctx.session, ctx.MT.sessionJSON);
    return stashOf(key);
  }
};

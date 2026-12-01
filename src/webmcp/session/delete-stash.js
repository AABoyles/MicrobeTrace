// @ts-check
import { obj } from '../schema.js';
import { quote, listStashes, findStash, stashRef } from './helpers.js';
import { db } from '../../db.js';
import { stashes } from '../../stashes.js';

export default {
  name: 'delete_stash',
  title: 'Delete a stash',
  description: 'Permanently deletes a stashed session (by key, or by name: the most recent with that name). It cannot be undone.',
  inputSchema: obj(stashRef),
  annotations: { consequentialHint: true },
  confirm: args => 'Permanently delete the stashed session ' + quote(args.key || args.name) + '.',
  execute: async (args) => {
    const stash = await findStash(args);
    await db.removeItem(stash.key);
    // Its sequences too, unless another stash uses them (#469)
    await stashes.cleanup().catch(error => console.warn('Couldn\'t remove sequences no stash uses:', error));
    return { deleted: stash, remaining: (await listStashes()).length };
  }
};

// @ts-check
// What the page checks about the origin-private file system without loading the store itself
// (src/opfs-store.js), which loads on first use (Refs #421): whether the browser has it, and
// whether a name read back from a stash or session is a content name (#469).

const CONTENT_NAME = /^sha256-[0-9a-f]{64}$/;

export const isContentName = name => typeof name === 'string' && CONTENT_NAME.test(name);

/** @param {any} [env] */
export function isSupported(env = globalThis) {
  return !!(env && env.navigator && env.navigator.storage && typeof env.navigator.storage.getDirectory === 'function' &&
    env.crypto && env.crypto.subtle && typeof env.crypto.subtle.digest === 'function');
}

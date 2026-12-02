// @ts-check
// What MicrobeTrace keeps in the browser, and how to delete only that (#397).
// The page shares its origin with other sites (GitHub Pages serves every
// project of an account from one), so "delete everything" must not clear
// storage it didn't write. Its IndexedDB is named in db.js; the rest is here.

// Caches the service worker makes are named with this prefix (scripts/sw.template.js)
export const CACHE_PREFIX = 'microbetrace-';
// The localStorage keys the app uses (src/common.js debug switch, and the
// Light/Dark/System choice in src/theme.js, #427)
export const LOCAL_KEYS = ['MT.debug', 'microbetrace-theme'];
// The sessionStorage keys the app uses (src/webmcp.js)
export const SESSION_KEYS = ['microbetrace-webmcp'];

export const ownedCacheNames = names => names.filter(name => name.startsWith(CACHE_PREFIX));

// Deletes the caches, storage keys and service worker registration that are
// MicrobeTrace's. `env` is the page (self); the database is deleted by the caller.
export async function deleteOwnedStorage(env) {
  for (const key of LOCAL_KEYS) { try { env.localStorage.removeItem(key); } catch { /* unavailable */ } }
  for (const key of SESSION_KEYS) { try { env.sessionStorage.removeItem(key); } catch { /* unavailable */ } }
  // The origin-private file system's microbetrace directory: stashed sequences (#469)
  // and anything else src/opfs-store.js keeps (loaded here, not with the page, Refs #421)
  const { deleteAppDirectory } = await import('./opfs-store.js');
  await deleteAppDirectory(env);
  if (env.caches) {
    const names = ownedCacheNames(await env.caches.keys());
    await Promise.all(names.map(name => env.caches.delete(name)));
  }
  // getRegistration() answers for this page's own scope, not other sites' workers
  if (env.navigator.serviceWorker) {
    const registration = await env.navigator.serviceWorker.getRegistration();
    if (registration) await registration.unregister();
  }
}

// Delete-everything touches only what MicrobeTrace owns (#397), and a second tab
// doesn't reload when the first accepts an update (#438).
import test from 'node:test';
import assert from 'node:assert';
import { deleteOwnedStorage, ownedCacheNames } from '../../src/owned-storage.js';
import { onControllerChange } from '../../src/update-reload.js';

test('only caches with the microbetrace- prefix are ours', () => {
  assert.deepStrictEqual(ownedCacheNames(['microbetrace-abc', 'other-site', 'workbox-1']), ['microbetrace-abc']);
});

test('deleteOwnedStorage removes our keys, caches and registration, and nothing else', async () => {
  const store = () => { const m = new Map(); return { m, removeItem: k => m.delete(k) }; };
  const local = store(), session = store();
  for (const k of ['MT.debug', 'microbetrace-theme', 'foreign']) local.m.set(k, '1');
  for (const k of ['microbetrace-webmcp', 'foreign']) session.m.set(k, '1');
  const caches = new Set(['microbetrace-1', 'foreign-cache']);
  let unregistered = 0;
  await deleteOwnedStorage({
    localStorage: local, sessionStorage: session,
    caches: { keys: async () => [...caches], delete: async n => caches.delete(n) },
    navigator: { serviceWorker: { getRegistration: async () => ({ unregister: async () => { unregistered++; } }) } }
  });
  assert.deepStrictEqual([...local.m.keys()], ['foreign']);
  assert.deepStrictEqual([...session.m.keys()], ['foreign']);
  assert.deepStrictEqual([...caches], ['foreign-cache']);
  assert.strictEqual(unregistered, 1);
});

test('only the tab that accepted the update reloads', () => {
  assert.strictEqual(onControllerChange({ hadController: true, reloading: false, requestedHere: true }), 'reload');
  assert.strictEqual(onControllerChange({ hadController: true, reloading: false, requestedHere: false }), 'notify');
  assert.strictEqual(onControllerChange({ hadController: false, reloading: false, requestedHere: false }), 'ignore');
  assert.strictEqual(onControllerChange({ hadController: true, reloading: true, requestedHere: true }), 'ignore');
});

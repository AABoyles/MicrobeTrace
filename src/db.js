// @ts-check
// Lightweight IndexedDB wrapper — replaces localforage.
// API matches localforage's core methods:
//   db.getItem(key)         → Promise(value)
//   db.setItem(key, value)  → Promise(undefined), once the write has committed
//                             (rejects if it fails, e.g. QuotaExceededError)
//   db.removeItem(key)      → Promise(undefined), once the removal has committed
//   db.keys()               → Promise([string])
//
// All values are JSON-serialized. Dates are preserved via toJSON.

export var DB_NAME = 'MicrobeTrace';
var DB_STORE = 'items';
var DB_VERSION = 1;
var _db; // Promise<IDBDatabase>

function openDB() {
  if (_db) return _db;
  _db = new Promise(function (resolve, reject) {
    var req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = function (e) {
      var db = /** @type {IDBOpenDBRequest} */ (e.target).result;
      if (!db.objectStoreNames.contains(DB_STORE)) {
        db.createObjectStore(DB_STORE);
      }
    };
    req.onsuccess = function (e) { resolve(/** @type {IDBOpenDBRequest} */ (e.target).result); };
    req.onerror = function (e) { _db = undefined; reject(/** @type {IDBOpenDBRequest} */ (e.target).error); };
  });
  return _db;
}

// Resolves once the transaction has committed (with the request's result),
// and rejects, with the error, if it fails or aborts (as it does when the
// storage quota is exceeded).
function tx(mode, fn) {
  return openDB().then(function (db) {
    return new Promise(function (resolve, reject) {
      var t, request;
      try {
        t = db.transaction(DB_STORE, mode);
        t.oncomplete = function () { resolve(request ? request.result : undefined); };
        t.onerror = function () { reject((request && request.error) || t.error); };
        t.onabort = function () { reject(t.error || (request && request.error) || new Error('The transaction was aborted')); };
        request = fn(t.objectStore(DB_STORE));
      } catch (error) {
        try { if (t) t.abort(); } catch { /* already finished */ }
        reject(error);
      }
    });
  });
}

// Other tabs are told when a stash is written or removed, so a Recall list left open there
// stays current (#494). The message is just "changed": it carries no session data and the
// receiver reads the list from IndexedDB itself. The name is namespaced because the origin
// (aaboyles.github.io) hosts other apps (#396).
export var STASH_CHANNEL = 'microbetrace:stashes';
var STASH_KEY_RE = /^stash-\d+-/;
var STASH_MESSAGE = 'changed';
var channel;
function stashChannel() {
  if (channel === undefined) {
    try { channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(STASH_CHANNEL) : null; } catch { channel = null; }
  }
  return channel;
}
function announce(key) {
  if (typeof key !== 'string' || !STASH_KEY_RE.test(key)) return;
  var c = stashChannel();
  try { if (c) c.postMessage(STASH_MESSAGE); } catch { /* closed; the list refreshes when reopened */ }
}
// Calls `fn` (debounced, so a burst is one refresh) when another tab changes the stashes.
// Anything but the exact message is ignored: messages from other tabs are untrusted.
export function onStashesChanged(fn, delay) {
  var c = stashChannel();
  if (!c) return function () {};
  var timer;
  var listener = function (event) {
    if (event.data !== STASH_MESSAGE) return;
    clearTimeout(timer);
    timer = setTimeout(fn, delay === undefined ? 250 : delay);
  };
  c.addEventListener('message', listener);
  return function () { clearTimeout(timer); c.removeEventListener('message', listener); };
}

export var db = {
  getItem: function (key) {
    return tx('readonly', function (store) { return store.get(key); });
  },
  setItem: function (key, value) {
    return tx('readwrite', function (store) { return store.put(value, key); }).then(function (r) { announce(key); return r; });
  },
  removeItem: function (key) {
    return tx('readwrite', function (store) { return store.delete(key); }).then(function (r) { announce(key); return r; });
  },
  keys: function () {
    return tx('readonly', function (store) {
      return store.getAllKeys();
    });
  }
};

// Deletes the whole database (stashes, autostashes, the accepted license
// and the settings kept with them). Resolves once it is gone.
db.deleteAll = function () {
  var open = _db;
  _db = undefined;
  return (open ? open.then(function (d) { d.close(); }, function () {}) : Promise.resolve()).then(function () {
    return new Promise(function (/** @type {(value?: any) => void} */ resolve, reject) {
      var req = indexedDB.deleteDatabase(DB_NAME);
      req.onsuccess = function () { announce('stash-0-'); resolve(); };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('Another MicrobeTrace Classic tab is open; close it and try again.')); };
    });
  });
};

// A sentence on why a write failed, for the user. `what` is 'distances' for every pairwise
// distance, kept so a higher link threshold shows more links (src/distance-store.js, #468),
// and a stash or a setting otherwise.
db.describeError = function (error, what) {
  var quota = error && (error.name === 'QuotaExceededError' || error.name === 'QuotaExceeded');
  if (what === 'distances') {
    var then = ', so a higher link threshold shows no more links until the data is loaded again.';
    if (error && error.tooLarge) return 'There are too many pairs of sequences to keep every distance in this browser' + then;
    if (quota) return 'This browser has no room left to keep every distance' + then + ' Delete old stashes (File > Recall from Browser) to make room.';
    return 'This browser could not keep every distance (' + ((error && error.message) || 'it refused') + ')' + then;
  }
  if (quota) {
    return 'This browser has no room left to keep it. Delete old stashes (File > Recall from Browser) or save a file instead.';
  }
  return (error && error.message) || 'The browser refused to store it.';
};

// @ts-check
// MTSettings: MicrobeTrace's settings as one observable store.
//
// The values live where they always have, in session.style.widgets, so saved
// and stashed sessions keep working; `source` returns that object (it is
// replaced whenever a session is loaded). Views read with get(), write with
// set(), and subscribe() to the keys they draw from, instead of reading
// settings back from the DOM or listening for each other's clicks.
//
// Code that still writes session.style.widgets directly doesn't notify
// subscribers; it is being moved onto set() view by view.

export class MTSettings {
  // `resolve(key, value)`, if given, turns a stored value into the one that is
  // used (the drawing background's "auto" into the theme's color, #427)
  constructor(source, resolve) {
    this.source = source;
    this.resolve = resolve;
    this.subscribers = new Map();
    // An MTHistory, once the page makes one (#457): set() tells it what a person changed
    this.history = null;
  }

  get(key) {
    const value = this.source()[key];
    return this.resolve ? this.resolve(key, value) : value;
  }

  // The value as stored, before it is resolved
  raw(key) {
    return this.source()[key];
  }

  // Stores a value and notifies the key's subscribers, if it changed. With
  // { record: false } the change is not an undo step (for code that is not
  // answering a person, such as undo itself). A setting with no value yet is
  // being initialised, not changed, so it isn't recorded either (#457).
  set(key, value, { record = true } = {}) {
    const values = this.source();
    const before = values[key];
    if (before === value) return;
    values[key] = value;
    if (record && this.history && before !== undefined) this.history.record('setting', key, before, value);
    this.notify(key);
  }

  // Calls fn(value, key) whenever one of the keys is set. Returns a function
  // that unsubscribes. With { reload: true }, fn is also called by reload().
  subscribe(keys, fn, { reload = false } = {}) {
    keys = [].concat(keys);
    if (reload) fn.reload = true;
    keys.forEach(key => {
      if (!this.subscribers.has(key)) this.subscribers.set(key, new Set());
      this.subscribers.get(key).add(fn);
    });
    return () => keys.forEach(key => this.subscribers.get(key).delete(fn));
  }

  notify(key, only) {
    const fns = this.subscribers.get(key);
    if (!fns) return;
    const value = this.get(key);
    // A subscriber may unsubscribe (or subscribe others) while being called
    Array.from(fns).filter(fn => !only || only(fn)).forEach(fn => fn(value, key));
  }

  // After every value has been replaced at once (a session or style was
  // loaded), calls the subscribers that asked to hear it: the controls showing
  // the values, not the code that acts on each change.
  reload() {
    // What was done to the old values can't be undone onto the new ones (#457)
    if (this.history) this.history.clear();
    Array.from(this.subscribers.keys()).forEach(key => this.notify(key, fn => fn.reload));
  }
}

// The settings as one view sees them, when it's not the first of its kind open
// (#365): the view's own settings, those whose keys start with its prefix
// (map-, say), are kept apart under key@instance, and the rest are shared. The
// values stay in the one store, so they're saved with the session and loaded
// with it. The first view of a kind uses the store itself, so its settings keep
// the keys they've always had. A setting of its own not set yet is its default.
export class MTViewSettings {
  constructor(store, prefix, instance, defaults = {}) {
    this.store = store;
    this.prefix = prefix;
    this.instance = instance;
    this.defaults = defaults;
  }

  own(key) {
    return key.startsWith(this.prefix);
  }

  key(key) {
    return this.own(key) ? key + '@' + this.instance : key;
  }

  get(key) {
    const value = this.store.get(this.key(key));
    return value === undefined && this.own(key) ? this.defaults[key] : value;
  }

  // (options as MTSettings.set takes them: { record: false } for a change no person made)
  set(key, value, options) {
    if (this.get(key) !== value) this.store.set(this.key(key), value, options);
  }

  subscribe(keys, fn, options) {
    const stop = [].concat(keys).map(key => this.store.subscribe(this.key(key), () => fn(this.get(key), key), options));
    return () => stop.forEach(fn => fn());
  }

  notify(key) {
    this.store.notify(this.key(key));
  }
}

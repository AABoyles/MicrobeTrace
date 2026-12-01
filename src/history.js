// @ts-check
// MTHistory: undo and redo for what a person changes by hand, the settings and
// the selection (#457). Loading data is not undoable, so a load clears it.
//
// An entry is { kind, key, before, after }. A step is the entries of one user
// gesture, undone together. Only gestures are recorded: `gesture()` says
// whether the code running now is answering a person's input, so settings
// written by a load, a default or a timer are never steps. Entries join the
// last step when they come within `window` ms and are either from the same
// input event (a color change that also sets its contrast color) or for a key
// the step already holds (a slider drag, a color picker moving).

export class MTHistory {
  /**
   * @param {object} options
   * @param {(entry: any, value: any) => void} options.apply puts one entry's value back
   * @param {() => boolean} [options.gesture] whether a person's input is being handled
   * @param {() => any} [options.source] names the input event, to group entries made by one
   * @param {() => number} [options.now]
   * @param {number} [options.limit] most steps kept
   * @param {number} [options.window] ms within which entries for one key join a step
   */
  constructor({ apply, gesture = () => true, source = () => null, now = () => Date.now(), limit = 100, window = 600 }) {
    this.applyEntry = apply;
    this.gesture = gesture;
    this.source = source;
    this.now = now;
    this.limit = limit;
    this.window = window;
    /** @type {{ entries: any[], time: number, source: any }[]} */
    this.undos = [];
    /** @type {{ entries: any[], time: number, source: any }[]} */
    this.redos = [];
    this.applying = false;
    /** @type {Set<Function>} */
    this.listeners = new Set();
  }

  get canUndo() { return this.undos.length > 0; }
  get canRedo() { return this.redos.length > 0; }

  // Calls fn whenever what can be undone or redone changes. Returns a function that stops.
  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  changed() {
    this.listeners.forEach(fn => fn(this));
  }

  static same(a, b) {
    return a === b || JSON.stringify(a) === JSON.stringify(b);
  }

  // Notes a change from `before` to `after`. Ignored while undoing or redoing,
  // and when no person's input is being handled.
  record(kind, key, before, after) {
    if (this.applying || !this.gesture() || MTHistory.same(before, after)) return;
    const time = this.now(), source = this.source();
    const last = this.undos[this.undos.length - 1];
    const joins = last && time - last.time <= this.window && (
      (source != null && source === last.source) ||
      last.entries.some(e => e.kind === kind && e.key === key));
    if (joins) {
      const held = last.entries.find(e => e.kind === kind && e.key === key);
      if (held) held.after = after;
      else last.entries.push({ kind, key, before, after });
      last.time = time;
      last.source = source;
      // A drag that came back to where it began leaves nothing to undo
      if (last.entries.every(e => MTHistory.same(e.before, e.after))) this.undos.pop();
    } else {
      this.undos.push({ entries: [{ kind, key, before, after }], time, source });
      if (this.undos.length > this.limit) this.undos.shift();
    }
    this.redos = [];
    this.changed();
  }

  // Runs fn without recording what it changes
  quietly(fn) {
    const was = this.applying;
    this.applying = true;
    try { return fn(); } finally { this.applying = was; }
  }

  // Undoes the last step. Returns whether there was one.
  undo() {
    const step = this.undos.pop();
    if (!step) return false;
    this.quietly(() => step.entries.slice().reverse().forEach(e => this.applyEntry(e, e.before)));
    this.redos.push(step);
    // The next change is a gesture of its own, not part of the one just undone
    step.time = -Infinity;
    this.changed();
    return true;
  }

  redo() {
    const step = this.redos.pop();
    if (!step) return false;
    this.quietly(() => step.entries.forEach(e => this.applyEntry(e, e.after)));
    step.time = -Infinity;
    this.undos.push(step);
    this.changed();
    return true;
  }

  clear() {
    if (!this.undos.length && !this.redos.length) return;
    this.undos = [];
    this.redos = [];
    this.changed();
  }
}

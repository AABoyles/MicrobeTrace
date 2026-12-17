// @ts-check
// MTEvents: the app-wide events views use to tell each other about changes.
//
//   const off = events.on('node-color-change', () => redraw());
//   events.emit('node-selection-change');
//
// Each event is listed below with what it means.

const EVENTS = {
  'node-color-change': 'node colors (variable, palette or values) changed',
  'link-color-change': 'link colors changed',
  'background-color-change': 'the background color changed',
  'selected-color-change': 'the color of selected nodes changed',
  'node-selection-change': 'the selection changed, including being cleared (detail: the view that changed it, if one did)',
  'node-visibility-change': 'the set of visible nodes changed',
  'node-values-change': 'nodes took other files\' values for a field (detail: the field)',
  'link-visibility-change': 'the set of visible links changed',
  'cluster-visibility-change': 'the set of visible clusters changed',
  'session-data-change': 'session.data was written through src/session.js (detail: a list of what changed: nodes, links, fields, exclusions, reference, consensus, clusters, sources or reset)',
  'session-loaded': 'a network finished loading and its clusters are tagged (files were launched or a session was opened)',
  'session-load-failed': 'launching the files failed (detail: the message the user was shown)',
  'stored-distances-change': 'every distance started or finished being written to disk, or could not be (src/distance-store.js, #468)',
  'search-match-change': 'the search box moved to one of its matches, or was cleared (detail: { id, index, count }: the node to show, or null, which match it is and how many there are, #575)',
  'stop-force-simulation': 'the network layout should stop (a new session is replacing this one)'
};

export class MTEvents {
  constructor() {
    this.target = new EventTarget();
    /** @type {Set<Function> | null} */
    this.together = null;
  }

  // Calls fn(detail) on each event of this type. Returns a function that stops.
  on(type, fn) {
    if (!(type in EVENTS)) throw new Error('Unknown MicrobeTrace event: ' + type);
    const listener = e => {
      // (In emitTogether, a function that listens to several of its events runs once)
      if (this.together) {
        if (this.together.has(fn)) return;
        this.together.add(fn);
      }
      fn(e.detail === null ? undefined : e.detail);
    };
    this.target.addEventListener(type, listener);
    return () => this.target.removeEventListener(type, listener);
  }

  emit(type, detail) {
    if (!(type in EVENTS)) throw new Error('Unknown MicrobeTrace event: ' + type);
    this.target.dispatchEvent(new CustomEvent(type, { detail }));
  }

  // Emits events of several types as one change: a function that listens to
  // more than one of them (a view that redraws on each) runs once, not once per
  // event. Where they are listened to for different things, use emit.
  emitTogether(types, detail) {
    this.together = new Set();
    try {
      types.forEach(type => this.emit(type, detail));
    } finally {
      this.together = null;
    }
  }
}

MTEvents.EVENTS = EVENTS;

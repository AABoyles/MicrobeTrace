// @ts-check
// Helpers the tools share that read the page (#667: split from src/webmcp.js): waiting for a
// condition or an event, and finding the loaded data and its nodes. They read `self` when called,
// as loading a session replaces `self.session`.

import { ToolError, fail } from './errors.js';

// Waits until test() is truthy (polling), or fails after timeout ms
export function waitFor(test, { timeout = 120000, interval = 50, message = 'Timed out' } = {}) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const check = () => {
      let value;
      try { value = test(); } catch { value = false; }
      if (value) return resolve(value);
      if (Date.now() - start > timeout) return reject(new ToolError(message));
      setTimeout(check, interval);
    };
    check();
  });
}

// Resolves on the next MicrobeTrace event of this type (see src/events.js)
export function nextEvent(type, { timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new ToolError('Timed out waiting for ' + type)); }, timeout);
    const off = self.MT.events.on(type, detail => { clearTimeout(timer); off(); resolve(detail); });
  });
}

// Fails unless a network has been loaded
export function requireData() {
  if (!self.session || !self.session.data || !self.session.data.nodes.length) {
    fail('No data is loaded. Load files (add_file then launch), open a session, or load the demo first.');
  }
  return self.session.data;
}

// The node with this ID, or a failure naming it
export function nodeById(id) {
  requireData();
  const node = self.MT.nodeById(id);
  if (!node) fail('No node has the ID ' + JSON.stringify(id));
  return node;
}

// A plain copy of an item with only these fields (all of its own, if none)
export function pick(item, fields) {
  const out = {};
  (fields && fields.length ? fields : Object.keys(item)).forEach(f => {
    const v = item[f];
    if (typeof v !== 'function') out[f] = v === undefined ? null : v;
  });
  return out;
}

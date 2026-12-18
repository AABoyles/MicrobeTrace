// @ts-check
// MTWebMCP: MicrobeTrace's tools for AI agents, through WebMCP
// (https://webmachinelearning.github.io/webmcp/).
//
// Each file in src/webmcp/<group>/ defines one tool, which src/webmcp/index.js
// passes to define (#340):
//
//   MTWebMCP.define({
//     name: 'get_node',                       // [A-Za-z0-9_.-]{1,128}
//     title: 'Get node',
//     description: 'What it does, for the agent choosing a tool',
//     inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
//     annotations: { readOnlyHint: true },     // or consequentialHint: true
//     execute: async (args, { signal }) => ({ ... })   // any JSON value
//   });
//
// Where the browser has WebMCP (document.modelContext, or navigator.modelContext
// in earlier builds) each tool is registered with it as it's defined. Either
// way, MTWebMCP.call(name, args) runs one from the page (as the tests do), and
// MTWebMCP.list() describes them all.
//
// execute returns a plain value; the agent is given it as JSON text. To give it
// an image too, return MTWebMCP.image(dataURL, value). Throwing an Error (or
// MTWebMCP.fail('message')) tells the agent what went wrong instead.
//
// Safety (see src/webmcp/README.md):
//
// - WebMCP is off until the user turns it on (Settings > AI Agents). While it
//   is off no tool is registered with the browser, and call/callAsAgent fail.
//   Turning it on lasts for this tab (sessionStorage): a reload keeps it, a
//   new tab or a restarted browser starts with it off.
// - A tool that discards the user's work, brings content into the page, writes
//   outside the page (downloads, browser storage) or clicks an arbitrary button
//   says so with confirm: a message, or a function of the arguments returning
//   one (or nothing, when that call needs no confirmation). Before it runs the
//   user is asked in the page, and must click Allow; no argument can do it.
// - Results may hold text from the loaded files, which anyone may have
//   written. Every tool's description says so, unless it is defined with
//   untrusted: false (its result holds no text from the data).

import TOOL_INDEX from './webmcp/tool-index.js';
import { bindContext } from './webmcp/context.js';
// The core's parts (#667): this file keeps the registry, whether WebMCP is on, loading the tools
// and running them; src/webmcp/core/ holds the rest, each part importing only what it needs.
import { ToolError, fail } from './webmcp/core/errors.js';
import { validate } from './webmcp/core/args.js';
import { image, toContent, envelope, errorContent } from './webmcp/core/results.js';
import { prepareTool, describeTool } from './webmcp/core/tool.js';
import { modelContext, register as offer, unregister, unregisterAll } from './webmcp/core/browser.js';
import { askUser, declineAll } from './webmcp/core/confirm.js';
import { OFF, stored, store, gestureActive, statusText, bindSwitch } from './webmcp/core/opt-in.js';
import { waitFor, nextEvent, requireData, nodeById, pick } from './webmcp/core/helpers.js';
import {
  filter, sort, page, compare, isEmpty, regex, regexInput,
  filterSchema, matchSchema, sortSchema, pageSchema, OPS, MAX_REGEX, MAX_REGEX_INPUT
} from './webmcp/core/filters.js';

const tools = new Map();

// On or off -------------------------------------------------------------------

let enabled = stored();
const isOn = () => enabled;
const listeners = new Set();

// The tools themselves (src/webmcp/index.js) are imported the first time WebMCP is on,
// not at startup (#351), so a page that never turns it on fetches none of them. `loading`
// is the import in flight (concurrent enables share it, so it is imported once), and
// `loaded` says the tools are defined. A failed import turns WebMCP off again, and
// `loadError` says why until the next attempt succeeds.
let loading = null;
let loaded = false;
let loadError = null;

// MTWebMCP.ready: resolves once the tools are defined, and stays resolved. It is pending
// until then (so while WebMCP has never been on). If the import fails, it rejects, and a
// fresh pending promise takes its place for the next attempt. Nothing is left unhandled
// when nobody awaits it.
let ready;
let resolveReady, rejectReady;
function newReady() {
  ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {});
}
newReady();

// Runs a tool, with its result (or error) as content
async function run(tool, args, options) {
  try {
    await authorize(tool, args || {}, options && options.signal);
    const result = await tool.execute(args || {}, options || {});
    return toContent(envelope(tool, result));
  } catch (error) {
    if (!(error instanceof ToolError)) console.error('WebMCP tool ' + tool.name + ' failed:', error);
    return errorContent(error && error.message || error);
  }
}

// Offers a tool to the browser's agents, while WebMCP is on
function register(tool) {
  if (enabled) offer(tool, (args, options) => run(tool, args, options));
}

function define(tool) {
  tool = prepareTool(tool, tools);
  tools.set(tool.name, tool);
  register(tool);
  return tool;
}

function undefine(name) {
  tools.delete(name);
  unregister(name);
}

function notify() {
  listeners.forEach(fn => { try { fn(enabled); } catch (e) { console.error(e); } });
}

// Imports the tool modules, once. Each tool registers as it is defined (define checks
// `enabled`), so turning WebMCP on during the import is enough to register them all.
function loadTools() {
  if (loaded) return Promise.resolve();
  if (!loading) {
    loading = import('./webmcp/index.js').then(() => {
      loaded = true;
      loading = null;
      loadError = null;
      resolveReady();
      notify();
    }, error => {
      // Failed: WebMCP is off again, so no half-registered set is left behind, and the
      // switch says why. Turning it on again starts another attempt.
      loading = null;
      loadError = error;
      console.error('WebMCP: the tools could not be loaded', error);
      if (enabled) {
        enabled = false;
        store(false);
        unregisterAll();
        declineAll();
      }
      rejectReady(error);
      newReady();
      notify();
      // The switch is off now, and the user may not have Settings open to see why
      if (typeof self !== 'undefined' && self.MT && self.MT.toast) {
        self.MT.toast.error('AI agents could not be turned on: the WebMCP tools failed to load. Try again in Settings > AI Agents.');
      }
    });
  }
  return loading;
}

// Turns WebMCP on or off: registers or unregisters every tool, and remembers
// the choice for this tab. Turning it on imports the tools the first time (#351),
// and needs a user gesture (#405, see gestureActive); turning it off is always allowed.
// Returns whether WebMCP is on afterwards.
function setEnabled(on) {
  on = !!on;
  if (on && !enabled && !gestureActive()) {
    console.warn('WebMCP can only be turned on by the user (Settings > AI Agents), not by a script.');
    return false;
  }
  store(on);
  if (on === enabled) return enabled;
  enabled = on;
  if (on) {
    if (loaded) tools.forEach(register);
    else loadTools();
  } else {
    unregisterAll();
    declineAll();
  }
  notify();
  return enabled;
}
const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };

// Running tools -----------------------------------------------------------------

// Fails unless WebMCP is on and, for a tool that asks, the user allows the call
async function authorize(tool, args, signal) {
  if (!enabled) fail(OFF);
  // Before anything is asked: a bad call is refused, not put to the user
  validate(tool, args);
  if (!tool.confirm) return;
  const message = typeof tool.confirm === 'function' ? tool.confirm(args) : tool.confirm;
  if (!message) return;
  if (typeof document === 'undefined' || !self.MT || !self.MT.dialog) {
    fail(tool.name + ' needs the user\'s permission, and this page cannot ask for it.');
  }
  if (!(await askUser(tool, String(message), args, signal, isOn))) fail('The user did not allow ' + tool.name + '.');
  if (!enabled) fail(OFF);
}

// The tool with this name. While WebMCP is off, nothing runs; a call made while the
// tools are still loading waits for them.
async function toolNamed(name) {
  if (loading) await loading;
  if (!enabled) fail(OFF);
  const tool = tools.get(name);
  if (!tool) throw new Error('No WebMCP tool named ' + name);
  return tool;
}

// Runs a tool from the page, returning its plain result (or throwing). It is
// held to the same rules as an agent: WebMCP must be on, and the user asked.
async function call(name, args = {}) {
  const tool = await toolNamed(name);
  await authorize(tool, args, null);
  return tool.execute(args, {});
}

// Runs a tool from the page as an agent would, returning its content blocks
async function callAsAgent(name, args = {}) {
  if (loading) await loading;
  if (!enabled) return errorContent(OFF);
  const tool = tools.get(name);
  if (!tool) throw new Error('No WebMCP tool named ' + name);
  return run(tool, args, {});
}

// What MTWebMCP.list() describes. With WebMCP on and the tools defined, each full tool:
// name, title, description, inputSchema, annotations, asksUser, and full: true. Otherwise
// (WebMCP off, or the tools still loading) the static index (tool-index.js): name, title,
// group, readOnly, consequential, asksUser, and full: false. An index entry has no
// description or schema, and cannot be called until WebMCP is on (#351).
const list = () => enabled && tools.size ?
  Array.from(tools.values()).map(describeTool) :
  TOOL_INDEX.map(entry => Object.assign({}, entry, { full: false }));

export const MTWebMCP = {
  define, undefine, call, callAsAgent, list, tools,
  // Resolves once the tools are defined (see `ready` above); a getter, as it is replaced on a failed load
  get ready() { return ready; },
  available: () => !!modelContext(),
  enabled: () => enabled, setEnabled, onChange,
  fail, image, ToolError,
  waitFor, nextEvent, requireData, nodeById, pick,
  filter, sort, page, compare, isEmpty, regex, regexInput,
  schemas: { filter: filterSchema, match: matchSchema, sort: sortSchema, page: pageSchema },
  OPS, MAX_REGEX, MAX_REGEX_INPUT
};

// Give the tools their MT, session, temp and layout (read from self when used) and this
// registry, before any tool loads (#613)
bindContext(self, MTWebMCP);

// What the switch's status line says
const status = () => statusText({
  enabled, loaded, loadError, available: !!modelContext(), count: enabled && loaded ? list().length : 0
});

if (typeof document !== 'undefined') {
  // Once the page is parsed, so the switch exists; the status is refreshed when the tools load
  const bind = () => bindSwitch({ enabled: isOn, setEnabled, onChange, status });
  if (document.readyState === 'complete') bind();
  else document.addEventListener('DOMContentLoaded', bind);
}

// A page that was left with WebMCP on loads the tools now (#351); one that was not, doesn't
if (enabled) loadTools();

// The one core object that stays on the page's self, as a public API (#358): scripts and
// the E2E specs call MTWebMCP.call, list and setEnabled from outside the module graph.
// Everything else in src/ imports what it uses instead of reading a global.
globalThis.MTWebMCP = MTWebMCP;

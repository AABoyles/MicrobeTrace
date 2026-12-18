// @ts-check
// The core of MT: createMT, the settings store, events and undo, and resetting the session.
//
// The rest of the core is split by concern (#667), each installed from here:
//   default-widgets.js: the settings' defaults (defaultWidgets)
//   session-model.js: the session's shape and saved text (sessionSkeleton, dataSkeleton,
//     tempSkeleton, attachGraph, sessionJSON, defaultNode)
//   link-model.js: nodes by ID and links as objects (nodeById, getLink, linkObject, ...)
//   work.js: workers, their cancellation and the loading dialog's progress (runWorker, ...)
//   view-computing.js: a view's own computation, with Cancel and Retry (viewComputing)
// and the session's writes are src/session.js's (MT.session).
//
// An ES module (#323). createMT(env) makes an MT, runs the other core modules'
// installers on it and returns it; importing a module does nothing (#341). src/mt.js
// calls it once for the page and sets self.MT, which the page's modules read; tests call it
// for each fake env. It uses these MT names from the other files at run time:
//   colors.js: contrastColor
//   ui.js: enableSearch
//   views.js: createLayout, launchView
// env supplies session and temp (self on the page, a plain object in tests); document, Worker
// and the libraries are read as globals. The body of createMT is not indented, so that the
// diff of the change that wrapped it stays small.
import { db } from './db.js';
import { MTDates } from './dates.js';
import { MTEvents } from './events.js';
import { MTHistory } from './history.js';
import { MTSettings } from './settings.js';
import { cleanID } from './formats/shared.js';
import { makeSession } from './session.js';
import { defaultWidgets } from './default-widgets.js';

import { installSessionModel } from './session-model.js';
import { installLinkModel } from './link-model.js';
import { installWork } from './work.js';
import { installViewComputing } from './view-computing.js';
import { installLoading } from './loading.js';
import { installLinksClusters } from './links-clusters.js';
import { installColors } from './colors.js';
import { installExport } from './export.js';
import { installViews } from './views.js';
import { installUI } from './ui.js';
import { installAnalysisLog } from './analysis-log.js';

export function createMT(env = self) {
const MT = {};

// The settings' defaults (src/default-widgets.js)
MT.defaultWidgets = defaultWidgets();

installSessionModel(MT, env);

// Items count as equal when they print the same (1 and "1" are one), as they
// always have. A Set keeps "__proto__" or "constructor" from being special (#403).
let uniq = a => {
  const seen = new Set();
  const out = [];
  const len = a.length;
  for (let i = 0; i < len; i++) {
    const item = a[i], key = String(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};
// Used by session.js too (merging origins, and the fields of a loaded session)
MT.uniq = uniq;

// An ID as the app keeps it: text, without the spaces around it. Every
// path that loads data goes through this, so one ID from two sources is one
// node. (Matching stays case-sensitive: "a" and "A" are different IDs.)
// One rule for IDs, shared with the format parsers so one ID from two files is one node (#337)
MT.cleanID = cleanID;

// The session's owner (src/session.js): every write to session.data goes through it (#338).
// The old MT.addNode, addLink, addNodeField, preferSource, pickSource and resetSession aliases
// are gone: callers use MT.session.* directly (#615).
MT.session = makeSession(MT, env);

installLinkModel(MT, env);
installWork(MT, env);
installViewComputing(MT, env);

MT.reset = () => {

  // temp variables is affecting the recall file's link visibility when recalling the same file
  // reset temp causing register component error since file view has been registered and 2nd_network view via ansyc call also causing register error
  // reset temp but retain componentCache
  MT.session.reset({ keepComponents: true });
  
  // The controls show the new session's settings (and the statistics hide,
  // having no network)
  MT.settings.reload();
  knownSelection = [];
  MT.enableSearch(false);
  // A new layout also drops the stateChanged listeners the old views added
  MT.createLayout();
  MT.launchView("files");
};

// The settings store and event bus that views use (see src/settings.js and
// src/events.js)
// The drawing background is "auto" until the user picks a color: it follows the
// theme (light or dark), and its contrast color follows it (#427). A session saved
// before that stored "#ffffff" as the default, and loads as that explicit white.
MT.themeBackground = () => {
  try {
    // (Not --bs-body-bg: that is the dark gray of dialogs and menus in dark mode (#543))
    const value = getComputedStyle(document.documentElement).getPropertyValue('--mt-drawing').trim();
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillStyle = value; // stays white if the value isn't a color
    return /^#[0-9a-f]{6}$/i.test(ctx.fillStyle) ? ctx.fillStyle : '#ffffff';
  } catch { return '#ffffff'; }
};
MT.settings = new MTSettings(() => env.session.style.widgets, (key, value) => {
  if (key === 'background-color') return value === 'auto' ? MT.themeBackground() : value;
  if (key === 'background-color-contrast' && env.session.style.widgets['background-color'] === 'auto') {
    return MT.contrastColor(MT.themeBackground());
  }
  return value;
});
MT.events = new MTEvents();

// Undo and redo for settings and the selection (#457). Settings are recorded by
// MT.settings.set itself, so a setting any view adds is covered with no code of
// its own. Only changes made while a person's input event (a click, a key, a
// control's input or change) is being handled are steps: a load, a default or a timer
// isn't. The selection is noted when node-selection-change is emitted, as the IDs selected
// before and after.
const selectedIds = () => (env.session.data.nodes || []).filter(d => d.selected).map(d => String(d._id));
let knownSelection = [];
// The person's input event being handled, if any. window.event can't say: while a handler emits
// node-selection-change, that event is the current one. Set on the way down, cleared on the way back up.
let userEvent = null;
const USER_EVENTS = ['click', 'dblclick', 'input', 'change', 'keydown', 'keyup', 'pointerdown', 'pointerup',
  'pointermove', 'mousedown', 'mouseup', 'mousemove', 'contextmenu', 'drop'];
if (typeof addEventListener === 'function') {
  USER_EVENTS.forEach(type => {
    addEventListener(type, e => {
      userEvent = e;
      setTimeout(() => { if (userEvent === e) userEvent = null; }, 0);
    }, true);
    addEventListener(type, () => { userEvent = null; });
  });
}
MT.history = new MTHistory({
  apply: (entry, value) => {
    if (entry.kind === 'setting') {
      MT.settings.set(entry.key, value, { record: false });
    } else {
      const ids = new Set(value);
      env.session.data.nodes.forEach(d => { d.selected = ids.has(String(d._id)); });
      knownSelection = value;
      MT.events.emit('node-selection-change');
    }
  },
  gesture: () => userEvent !== null,
  source: () => userEvent
});
MT.settings.history = MT.history;
MT.events.on('node-selection-change', () => {
  const now = selectedIds();
  const before = knownSelection;
  knownSelection = now;
  MT.history.record('selection', 'selection', before, now);
});
// A new or loaded session starts with a clean history and its own selection
MT.events.on('session-loaded', () => { MT.history.clear(); knownSelection = selectedIds(); });

// Today, as YYYY-MM-DD in local time
MT.today = () => {
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Turns autostash on or off, as the Files view's Session Recovery buttons do
// (and WebMCP's set_autostash). Turning it off stops the copies made each minute.
MT.setAutostash = enabled => {
  enabled = !!enabled;
  db.setItem('stash-auto', enabled ? 'true' : 'false');
  if (!enabled && env.temp.autostash) clearInterval(env.temp.autostash.interval);
  const radio = document.querySelector('input[name="stash-auto"][value="' + (enabled ? 'true' : 'false') + '"]');
  if (radio) /** @type {HTMLInputElement} */ (radio).checked = true;
};

// Reads a date field (see src/dates.js): null if it is not a date.
MT.parseDate = MTDates.parseDate;

installLoading(MT, env);
installLinksClusters(MT, env);
installColors(MT, env);
installExport(MT, env);
installViews(MT, env);
installUI(MT, env);
installAnalysisLog(MT, env);

return MT;
}

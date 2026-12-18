// @ts-check
// View lifecycle: the layout, panels, panes, mounting and what views need.
//
// Views register and mount, open and launch, park and place their panels in the
// GoldenLayout, slide their settings panes, describe themselves, and cache and
// load the layout.
//
// An ES module (#323) that adds to MT: installX(MT, env), which createMT in common.js calls
// (#341). It uses these MT names from the other files at run time, through MT:
//   common.js: events, settings
//   field-kinds.js: dateFields
//   loading.js: loadDemo, updateDemoButtons
//   locations.js: locationKinds, pickLocationFields
//   ui.js: fillSelect, showColorOptions, showOnline, titleize
// It reads the session and temp (and the layout) from env, which is self on the page and a
// fake in tests; the browser and library globals (document, Worker, d3, ...) it reads bare.
// The body of the installer is not indented, so that the diff of the change that wrapped it
// stays small.

import { MTViewSettings } from './settings.js';
import * as intl from './format.js';
import { fetchViewHTML, html } from './trusted.js';
import { prepareTabs } from './tabs.js';
import { VIEW_ALIASES, VIEW_NAMES, viewNameOf, isViewName } from './view-names.js';

export function installViews(MT, env) {
let peek = ra => ra[ra.length - 1];

const emptyLayout = {
  settings: { showPopoutIcon: false },
  dimensions: { headerHeight: 26 },
  root: { type: "stack", content: [] }
};

// The view (component) items in a layout subtree, in layout order
const viewItems = item => !item ? [] : item.isComponent ? [item] : item.contentItems.flatMap(viewItems);
const stacks = item => !item || item.isComponent ? [] : (item.isStack ? [item] : []).concat(item.contentItems.flatMap(stacks));

MT.createLayout = () => {
  if (env.layout) {
    parkPanels();
    env.layout.destroy();
  }
  recentViews.length = 0;
  env.layout = new goldenLayout.GoldenLayout(document.getElementById("main-panel"));
  env.layout.resizeWithContainerAutomatically = true;
  // golden-layout builds a component before its element is in the page, where
  // a view's inline scripts couldn't find their own elements. Components are
  // therefore empty here, and renderView fills each one in once it's attached.
  // They are bound with the bind and unbind events, not registerComponentFunction:
  // golden-layout 2.6 keeps each registered component's container in a map it
  // never deletes from, so every view ever closed stayed in memory, with its
  // elements, its tables and everything its code held (#419).
  env.layout.bindComponentEvent = () => ({ component: undefined, virtual: false });
  env.layout.unbindComponentEvent = () => {};
  // MicrobeTrace's open views, which golden-layout 1 called contentItems
  Object.defineProperty(env.layout, "contentItems", { get: () => viewItems(env.layout.rootItem) });
  env.layout.loadLayout(emptyLayout);
  env.layout.on("stateChanged", () => env.session.layout = MT.cacheLayout(env.layout.rootItem));
  env.layout.on("activeContentItemChanged", bringForward);
  env.layout.on("focus", e => bringForward(e.target));
};

// Every view is an ES module (#339): components/NAME.js exports mount(root, ctx) and
// optionally `libraries`, and is loaded with import(). The imported modules, by view name.
const modules = new Map();

// A view is opened only by a name in the list of views (#597). Anything else (a path such as
// ../src/settings, or a property name such as constructor) is refused before it is fetched or
// imported, and the pane that named it is dropped with a warning (see loadLayout).
const refuseView = name => {
  console.warn("Not a view: " + JSON.stringify(String(name)) + ". Its pane is not opened (#597).");
  return new Error("Not a view: " + JSON.stringify(String(name)) + ".");
};

// Fetches a view's HTML into temp.componentCache, and imports its module (so
// that both are cached for the worker and a missing or wrong file shows up here,
// not when the view opens). A failed fetch (offline, 404, or a server answering
// with something other than HTML or script) is not cached, so the next attempt
// tries again, and rejects with a message naming the view.
const fetchView = view => {
  if (!isViewName(view)) return Promise.reject(refuseView(view));
  if (env.temp.componentCache.has(view)) return Promise.resolve();
  const fail = () => {
    throw new Error("Could not load the " + MT.titleize(view) + " view. Check your connection and try again.");
  };
  // Importing fetches and checks the view's file as well as fetching does. Its mount is also
  // listed in MT.views, which WebMCP reads for the view names.
  const code = import("../components/" + view + ".js").then(module => {
    modules.set(view, module);
    MT.views[view] = module.mount;
  }, fail);
  // (fetchViewHTML fetches it as the one kind of HTML the CSP's Trusted Types
  // accept from a fetch: a view's own, #486; and turns away the app shell, which
  // a server may answer an unknown path with)
  return Promise.all([fetchViewHTML(view).catch(fail), code])
    .then(([markup]) => { env.temp.componentCache.set(view, markup); });
};
const viewFailed = error => MT.toast.error(error.message);

// Renders a view's HTML into its (newly attached) layout item. A view's code is
// its module, imported by fetchView, so the HTML holds no scripts.
const renderView = contentItem => {
  const template = document.createElement("template");
  // (TrustedHTML, from fetchViewHTML, #486)
  // eslint-disable-next-line mt/no-html-sinks -- TrustedHTML from fetchViewHTML (#666)
  template.innerHTML = env.temp.componentCache.get(contentItem.componentType);
  // (Before it joins the page, where its radio buttons would join the first copy's groups)
  if (contentItem.instance > 1) renumber(template.content, "-" + contentItem.instance);
  // (Its tabs' roving tabindex, #565)
  prepareTabs(template.content);
  contentItem.container.element.replaceChildren(template.content);
};

// The views that can be open only once: the files being loaded and their
// conflicts are the session's, and the network's layout is too (its nodes'
// positions are saved with it). Any other can be open several times (#365),
// each an instance: 1, 2, 3 and so on.
MT.singleViews = ["files", "conflicts", "network", "cluster_changes", "network_statistics"];
const instancesOf = view => env.layout.contentItems.filter(item => item.componentType === view).map(item => item.instance);
const firstFree = used => {
  let instance = 1;
  while (used.includes(instance)) instance++;
  return instance;
};
// What an open view is called by: its name, with its instance after the first
// (geo_map@2), and the title of its tab (Map 2)
MT.viewId = item => item.componentType + (item.instance > 1 ? "@" + item.instance : "");
MT.viewTitle = (view, instance = 1) => MT.titleize(view) + (instance > 1 ? " " + instance : "");
// A view's name and instance (undefined if it doesn't say) from its ID
MT.parseViewId = id => {
  const [, view, instance] = /^(.*?)(?:@([1-9]\d?))?$/.exec(String(id));
  return { view: MT.viewName(view), instance: instance && !MT.singleViews.includes(MT.viewName(view)) ? +instance : undefined };
};

// A second copy of a view can't share its IDs, nor the names that make its radio
// buttons groups, with the first: they get a suffix, as does what refers to them
const REFERENCES = ["for", "aria-labelledby", "aria-describedby", "aria-controls", "aria-owns"];
const TARGETS = ["href", "data-bs-target", "data-bs-parent"];
const renumber = (root, suffix) => {
  const ids = new Set(Array.from(root.querySelectorAll("[id]"), element => element.id));
  root.querySelectorAll("*").forEach(element => {
    REFERENCES.filter(name => element.hasAttribute(name)).forEach(name => {
      element.setAttribute(name, element.getAttribute(name).split(/\s+/).map(id => ids.has(id) ? id + suffix : id).join(" "));
    });
    TARGETS.filter(name => element.hasAttribute(name)).forEach(name => {
      const target = element.getAttribute(name);
      if (target[0] === "#" && ids.has(target.slice(1))) element.setAttribute(name, target + suffix);
    });
    if (element.id) element.id += suffix;
    if (element.type === "radio" && element.name) element.name += suffix;
  });
};

// The lazy libraries (see MT.loadLibrary) each view needs before it can be set up,
// which are fetched when the view first opens and not with the page (#324).
// Libraries needed only by an action, like the spreadsheet one for an Excel
// export, are loaded by that action.
const VIEW_LIBRARIES = {
  // A session can hold spreadsheets added but not yet read, which the view lists
  files: () => env.session.files.some(f => /^xlsx?$/i.test(f.extension || "")) ? ["xlsx"] : []
};
// A view names its own in `export const libraries`; the table above is only for a
// need that depends on the session.
const librariesOf = view => {
  const listed = Object.hasOwn(VIEW_LIBRARIES, view) ? VIEW_LIBRARIES[view] : undefined;
  const declared = modules.get(view) && modules.get(view).libraries;
  return [].concat(typeof listed === "function" ? listed() : listed || [], declared || []);
};
const loadLibraries = view => Promise.all(librariesOf(view).map(MT.loadLibrary)).catch(() => {
  throw new Error("Could not load the " + MT.titleize(view) + " view. Check your connection and try again.");
});

// Renders a view once its libraries have loaded, then sets it up and mounts it.
// A view closed while they loaded is left alone. A view whose library couldn't
// load is closed, with a message.
const openView = contentItem => {
  const ready = loadLibraries(contentItem.componentType).then(() => renderView(contentItem)).then(() => {
    if (!contentItem.container.element.isConnected) return;
    setupView(contentItem);
    mountView(contentItem);
  }, error => {
    viewFailed(error);
    if (contentItem.container.element.isConnected) contentItem.remove();
  }).finally(() => { if (contentItem.ready === ready) contentItem.ready = null; });
  contentItem.ready = ready;
  return ready;
};

// A view is the mount function its module exports:
//
//   export const libraries = ['sankey'];  // optional, loaded before mount
//   export function mount(root, { settings, events, MT, session, temp }) {
//     ...
//     return { resize() { ... }, destroy() { ... } };
//   }
//
// mount runs once the view is in the layout, with the view's own element as
// root (query inside it rather than by global ID). resize() runs when the view
// changes size or its tab is shown, and destroy() when it closes. MT.views has a key
// for every view (VIEW_NAMES, #597), and holds each mount function once it is imported.
MT.views = Object.fromEntries(VIEW_NAMES.map(view => [view, null]));

// A settings pane (.left-pane) is this many pixels wide, and slides in from
// this far off the left edge when closed (the -400px in main.css)
const PANE_WIDTH = 400;

// Slides a view's settings pane (.left-pane) in or out
MT.slidePane = (pane, open) => {
  if (pane.slide) pane.slide.cancel();
  const from = getComputedStyle(pane).display === 'none' ? `-${PANE_WIDTH}px` : getComputedStyle(pane).left;
  const to = open ? '0px' : `-${PANE_WIDTH}px`;
  pane.style.display = 'block';
  pane.style.left = to;
  pane.slide = pane.animate([{ left: from }, { left: to }], { duration: 400, easing: 'ease-in-out' });
  pane.slide.onfinish = () => {
    pane.slide = null;
    if (!open) pane.style.display = 'none';
  };
};

// Makes a view's settings button slide its pane in and out. The pane also
// gets a close button, and Escape closes it, unless it's closing a dialog or
// a menu first or is typed in a text field. `push`, if given, is an element
// moved aside while the pane is open instead of covered by it. `beside` is
// one moved aside only while the view is wide enough to keep a good width
// beside the pane (in a narrower view the pane covers it, as others do);
// `resize` redraws the view when it moves.
// A view that moves aside for an open pane gives up the pane's width plus 10px,
// and only does so while it is at least besideAtLeast pixels wide
const paneRoom = PANE_WIDTH + 10, besideAtLeast = 600;
// The width a view has to draw in: all of it, less what an open pane beside
// it takes
MT.viewWidth = root => root.clientWidth - (root.classList.contains('pane-beside-open') ? paneRoom : 0);
// Each open pane's close, by its pane
const openPanes = new Map();
// A view closed with its pane open leaves its close here, and with it the whole
// view, until Escape is next pressed; closing a view lets go of it (#419)
const forgetClosedPanes = () => openPanes.forEach((pane, close) => { if (!pane.isConnected) openPanes.delete(close); });
const typing = target => target.isContentEditable || target.tagName === 'TEXTAREA' ||
  (target.tagName === 'INPUT' && !['checkbox', 'radio', 'range', 'button', 'color'].includes(target.type));
// In the capture phase, before a menu that Escape closes has closed
document.addEventListener('keydown', e => {
  // (Not while a legend's popover is open: Escape closes that, #542)
  if (e.key !== 'Escape' || typing(e.target) || document.querySelector('.modal.show, .dropdown-menu.show, .legend-popover:popover-open')) return;
  Array.from(openPanes.keys()).forEach(close => close());
}, true);
/** @param {any} button @param {any} pane @param {boolean} [open] @param {{ push?: any, beside?: any, resize?: any }} [options] */
MT.paneToggle = (button, pane, open = false, { push, beside, resize } = {}) => {
  const root = pane.parentElement;
  let aside = false;
  // The observers below do nothing while the view is out of the page: as a
  // closed view's element left it, it shrank to nothing, and the resize that
  // followed restarted the closed view's drawing (the bubbles' layout, say),
  // which kept it in memory (#418, #419). (They aren't disconnected: Golden
  // Layout may move a view's element while it's dragged.)
  const placeBeside = () => {
    const now = Boolean(open && root.clientWidth >= paneRoom + besideAtLeast);
    if (now === aside) return;
    aside = now;
    beside.classList.toggle('pane-beside', aside);
    root.classList.toggle('pane-beside-open', aside);
    if (resize) resize();
  };
  if (beside) {
    new ResizeObserver(() => { if (root.isConnected) placeBeside(); }).observe(root);
  }
  const set = value => {
    open = value;
    button.classList.toggle('active', open);
    MT.slidePane(pane, open);
    if (push) [].concat(push).forEach(element => element.classList.toggle('pane-pushed', open));
    if (beside) placeBeside();
    if (open) openPanes.set(close, pane);
    else openPanes.delete(close);
  };
  const close = () => {
    if (!pane.isConnected) return openPanes.delete(close);
    if (open) set(false);
  };
  // A text Close, not an icon: on a phone the pane fills the view, and an X alone
  // was the only way out (#603)
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'btn btn-light btn-sm pane-close';
  closeButton.title = 'Close settings';
  closeButton.textContent = 'Close';
  closeButton.addEventListener('click', close);
  pane.prepend(closeButton);
  // The pane's tabs start below the view's toolbar, however tall it grows
  const controls = button.closest('.view-controls');
  if (controls) {
    new ResizeObserver(() => {
      if (controls.isConnected) pane.style.setProperty('--controls-height', controls.offsetHeight + 'px');
    }).observe(controls);
  }
  button.addEventListener('click', () => set(!open));
  if (open) set(true);
};

// The room a view's docked tables take at its right (0 without any), and a
// way to hear when that changes: they come and go as views move to the
// front, and grow as they're expanded
MT.dockRoom = root => {
  const dock = Array.from(root.children).find(child => child.classList.contains('panel-dock'));
  return dock && dock.children.length ? dock.offsetWidth + 10 : 0;
};
MT.onDockChange = (root, fn) => {
  let room = MT.dockRoom(root);
  const observer = new ResizeObserver(() => {
    const now = MT.dockRoom(root);
    if (now !== room) { room = now; fn(); }
  });
  observer.observe(MT.panelDock(root));
  return () => observer.disconnect();
};

// A view's panel dock: a column down its right-hand side that holds its
// floating tables, stacked so they never overlap.
MT.panelDock = element => {
  let dock = Array.from(element.children).find(child => child.classList.contains('panel-dock'));
  if (!dock) {
    dock = document.createElement('div');
    dock.className = 'panel-dock';
    element.appendChild(dock);
  }
  return dock;
};

// The page's floating panels, and what a view says (with `panels` in what its
// mount function returns: a list, or a function giving one) to show them: the
// color tables in views that draw node or link colors. Each sits in the dock of the view in front that shows it, or
// nowhere if there's none. A view whose list changes calls MT.placePanels.
const pagePanels = { 'link-colors': 'link-color-table-wrapper', 'node-colors': 'node-color-table-wrapper' };
const recentViews = [];
const parking = () => {
  let element = document.getElementById('panel-parking');
  if (!element) {
    element = document.createElement('div');
    element.id = 'panel-parking';
    element.hidden = true;
    document.body.appendChild(element);
  }
  return element;
};
// Panels inside a view go with it when it closes, so they're parked first
const parkPanels = element => Object.values(pagePanels).forEach(id => {
  const panel = document.getElementById(id);
  if (panel && (!element || element.contains(panel))) parking().appendChild(panel);
});
const inFront = item => item.parent && item.parent.isStack && item.parent.getActiveComponentItem() === item;
MT.placePanels = () => {
  if (!env.layout || !env.layout.rootItem) return parkPanels();
  const views = env.layout.contentItems.filter(inFront)
    .sort((a, b) => (recentViews.indexOf(a) + 1 || Infinity) - (recentViews.indexOf(b) + 1 || Infinity));
  Object.entries(pagePanels).forEach(([kind, id]) => {
    const panel = document.getElementById(id);
    if (!panel) return;
    const host = views.find(item => (typeof item.panels === 'function' ? item.panels() : item.panels || []).includes(kind));
    const into = host ? MT.panelDock(host.container.element) : parking();
    if (panel.parentElement !== into) into.appendChild(panel);
  });
};
const bringForward = item => {
  if (!item || !item.isComponent) return;
  const i = recentViews.indexOf(item);
  if (i >= 0) recentViews.splice(i, 1);
  recentViews.unshift(item);
  MT.placePanels();
};

// Names a view's graphic for assistive technology (#184): a region with a
// label, and a visually hidden summary (what's plotted, how much, and that the
// Table view lists the same data) that its description points to. Pass the
// element, its name, and a function that gives the summary's first sentence(s);
// it is written again when the data's visibility changes. Returns the refresh.
let summaryCount = 0;
MT.describeView = (element, name, summary, { role = 'region' } = {}) => {
  if (!element) return () => {};
  element.setAttribute('role', role);
  element.setAttribute('aria-label', name);
  const note = document.createElement('p');
  note.className = 'visually-hidden view-summary';
  note.id = 'view-summary-' + (++summaryCount);
  element.insertAdjacentElement('afterend', note);
  element.setAttribute('aria-describedby', note.id);
  const nodes = () => env.session.data.nodes.filter(d => d.visible !== false).length;
  // The graph keeps its count of visible links. Reading session.data.links
  // instead built an object for every pair of nodes, visible or not: 50 million
  // of them at 10,000 sequences, which crashed the tab as the Heatmap (or any
  // view with a summary) opened (#460).
  const links = () => env.session.data.graph.visibleCount;
  const refresh = () => {
    let text = '';
    try { text = summary ? summary({ nodes: nodes(), links: links() }) : ''; } catch { /* the name stands alone */ }
    note.textContent = (text ? text + ' ' : '') + 'The Table view lists the same data.';
  };
  refresh();
  const events = MT.events, names = ['node-visibility-change', 'link-visibility-change', 'session-loaded'];
  const offs = names.map(n => events.on(n, refresh));
  return () => { offs.forEach(off => typeof off === 'function' && off()); note.remove(); };
};
const nodesOf = n => intl.count(n) + (n === 1 ? ' node' : ' nodes');
const linksOf = n => intl.count(n) + (n === 1 ? ' link' : ' links');
// Each view's graphic: where it is, what it's called, and what it plots (by the
// view's own settings, which differ between two copies of it)
MT.viewGraphics = {
  graph: ['.graph-plot', 'Graph', (c, settings) => {
    const data = settings.get('graph-data'), x = MT.titleize(settings.get('graph-x'));
    const what = { bar: 'Bar chart', line: 'Line plot', scatter: 'Scatterplot', rose: 'Wind rose' }[settings.get('graph-type')] || 'Histogram';
    const of = data === 'nodes' ? nodesOf(c.nodes) : data === 'links' ? linksOf(c.links) + ' between ' + nodesOf(c.nodes) : 'the clusters of ' + nodesOf(c.nodes);
    return what + ' of ' + (what === 'Scatterplot' ? MT.titleize(settings.get('graph-y')) + ' against ' : '') + x + ', for ' + of + '.';
  }],
  heatmap: ['.heatmap-plot', 'Heatmap of pairwise distances', c => `Heatmap of the distances between ${nodesOf(c.nodes)}.`],
  bubbles: ['svg.bubbles', 'Bubble chart of node groups', c => `Bubbles for the groups of ${nodesOf(c.nodes)}.`],
  sankey_diagram: ['.sankey-plot', 'Sankey diagram of node groups', c => `Flows between the groups of ${nodesOf(c.nodes)}.`],
  geo_map: ['canvas.map-canvas', 'Map of node locations', (c, settings) => `${settings.get('map-projection') === 'globe' ? 'Globe' : 'Map'} of ${nodesOf(c.nodes)} by location${settings.get('map-shade') !== 'none' ? ', with ' + settings.get('map-shade') + ' shaded by their counts' : ''}. Drag or use the arrow keys to move it, and the wheel or + and - to zoom.`, 'img'],
  phylogenetic_tree: ['.tree', 'Phylogenetic tree', c => `Tree of ${nodesOf(c.nodes)}. Right-click or press Shift+F10 on a branch for its menu.`],
  sequences: ['.sequences-panel', 'Sequence alignment', c => `Alignment of the sequences of ${nodesOf(c.nodes)}.`]
};

// The settings a view reads and writes: MT.settings, or for a second copy of
// the view, one that keeps the view's own apart (see MTViewSettings). `module`
// names the view's own with `export const settingsPrefix = 'map-'`.
const settingsOf = contentItem => {
  const { settingsPrefix } = modules.get(contentItem.componentType) || {};
  if (!settingsPrefix || !(contentItem.instance > 1)) return MT.settings;
  return new MTViewSettings(MT.settings, settingsPrefix, contentItem.instance, MT.defaultWidgets);
};

const mountView = contentItem => {
  const view = contentItem.componentType;
  const mount = modules.get(view) && modules.get(view).mount;
  if (!mount) return;
  const container = contentItem.container;
  const settings = contentItem.settings = settingsOf(contentItem);
  // What a module view gets in place of the MT, session and temp globals (#339). session and
  // temp are getters because loading a session replaces them.
  const ctx = {
    settings, events: MT.events, container, MT,
    get session() { return env.session; },
    get temp() { return env.temp; }
  };
  const handle = mount(container.element, ctx) || {};
  contentItem.panels = handle.panels || [];
  const graphic = MT.viewGraphics[contentItem.componentType];
  if (graphic) {
    const element = container.element.querySelector(graphic[0]);
    if (element && !element.hasAttribute('aria-label')) {
      const undescribe = MT.describeView(element, graphic[1], counts => graphic[2](counts, settings), { role: graphic[3] });
      container.on('destroy', undescribe);
    }
  }
  const resize = () => handle.resize && handle.resize();
  // Golden Layout resizes a container as it shows it, so 'resize' covers
  // 'show' too: listening for both drew a view twice each time it came to the
  // front (#418)
  container.on('resize', resize);
  // A view behind another can stop what only shows (an animation, say)
  if (handle.show) container.on('show', handle.show);
  if (handle.hide) container.on('hide', handle.hide);
  container.on('destroy', () => {
    parkPanels(container.element);
    const i = recentViews.indexOf(contentItem);
    if (i >= 0) recentViews.splice(i, 1);
    if (handle.destroy) handle.destroy();
    // Once the layout has settled, the view now in front takes the panels
    setTimeout(() => {
      forgetClosedPanes();
      MT.placePanels();
    });
  });
  bringForward(contentItem);
};

// Views that were renamed or removed, and the view that opens in their place
// (in saved sessions, layouts and settings). The globe and the choropleth are
// modes of the map; a session that had them opens the map in that mode (see
// upgradeMapSettings in geo.js). The histogram, the scatterplot and the epi curve
// are types of graph; a session that had them opens a graph for each, with its
// settings (see upgradeGraphs in charts.js). The Crosstab took the old Aggregation's place and
// name: a session that had either opens the Aggregation.
// (The names are in view-names.js, which is what a view name is checked against, #597.)
MT.viewAliases = VIEW_ALIASES;
MT.viewName = viewNameOf;

// Opens a view, or brings it to the front if it's open: the copy of it named
// (see MT.viewId), or else the one most recently in front. With `another`, it
// opens another copy of a view that's open (if it can be open more than once).
// A name that isn't a view is refused (#597): no callback is made, as no view opens.
MT.launchView = (id, callback, { another = false } = {}) => {
  let { view, instance } = MT.parseViewId(id);
  if (!isViewName(view)) {
    console.warn("Not a view: " + JSON.stringify(String(id)) + ". No view is opened (#597).");
    return undefined;
  }
  if (!env.temp.componentCache.has(view)) {
    fetchView(view).then(() => MT.launchView(id, callback, { another }), viewFailed);
  } else {
    const open = another && !MT.singleViews.includes(view) ? [] : env.layout.contentItems
      .filter(item => item.componentType === view && (!instance || item.instance === instance));
    let contentItem = recentViews.find(item => open.includes(item)) || open[0];
    if (contentItem) {
      contentItem.parent.setActiveComponentItem(contentItem, true);
      // A view still loading its script is set up when it has
      if (!contentItem.ready) setupView(contentItem);
      else if (callback) { contentItem.ready.then(() => callback(contentItem)); return; }
    } else {
      if (!env.layout.rootItem) env.layout.loadLayout(emptyLayout);
      let lastStack = peek(stacks(env.layout.rootItem)) || env.layout.rootItem;
      if (!instance || another) instance = firstFree(instancesOf(view));
      contentItem = lastStack.newComponent(view, { instance }, MT.viewTitle(view, instance));
      contentItem.instance = instance;
      // The item is in the layout now; it is set up once its script has run
      // (the callback waits for that too)
      const ready = openView(contentItem);
      if (callback) { ready.then(() => callback(contentItem)); return; }
      return contentItem;
    }
    if (callback) {
      callback(contentItem);
    } else {
      return contentItem;
    }
  }
};

// Fills in a view's variable menus, and binds its common controls
const setupView = contentItem => {
  const element = contentItem.element;
  const fill = (selector, fields) => element.querySelectorAll(selector).forEach(select => MT.fillSelect(select, fields, { none: true }));
  fill("select.node-variables", env.session.data.nodeFields);
  fill("select.link-variables", env.session.data.linkFields);
  element.querySelectorAll("select.mixed-variables").forEach(select => {
    MT.fillSelect(select, env.session.data.linkFields, { none: true, prefix: "links-", label: "Link " });
    MT.fillSelect(select, env.session.data.nodeFields, { prefix: "nodes-", label: "Node ", append: true });
  });
  fill("select.branch-variables", ["id", "depth", "height", "length", "value"]);
  element.querySelectorAll(".launch-color-options").forEach(button => button.addEventListener("click", MT.showColorOptions));
  if (navigator.onLine) MT.showOnline(element);
  MT.updateViewNeeds(contentItem);
};

// What each view needs of the session. A view lacking it opens with a short
// note (see MT.updateViewNeeds) saying what to add, rather than blank. Each
// entry returns the note's text, or "" when the session has what the view needs.
const hasLinks = () => env.session.data.graph.edgeCount > 0;
const hasSequences = () => env.session.data.nodes.some(d => d.seq);
const FILES_HINT = "Add them in the Files view (the File menu's Add Data).";
const chosenField = (key, settings = MT.settings) => { const v = settings.get(key); return v != null && v !== "None" && v !== ""; };
const MAP_NEEDS = name => "The " + name + " places nodes by latitude and longitude columns, or by country, state, district, county, city, postcode or zipcode. Choose the columns that hold them in this view's settings (the gear). If the data has none, add a node list that does.";
MT.viewNeeds = {
  sequences: () => hasSequences() ? "" : "This view lines up nodes' sequences, and none of these nodes has one. Add a FASTA file, or a node list with a sequence column. " + FILES_HINT,
  phylogenetic_tree: () => hasLinks() || hasSequences() || env.session.files.some(f => f.format === "newick") ? "" :
    "A tree needs sequences, a distance matrix, or a Newick tree file. " + FILES_HINT,
  heatmap: () => hasLinks() || hasSequences() ? "" : "The heatmap draws the distances between nodes, which needs sequences (a FASTA file) or a distance matrix. " + FILES_HINT,
  cluster_changes: () => hasLinks() ? "" : "This view compares this session's clusters with an earlier run's, and there are no links to make clusters. Links come from a link list, a distance matrix, or sequences close enough to link. " + FILES_HINT,
  network_statistics: () => env.session.data.nodes.length ? "" : "This view describes the network of nodes and links, and there are no nodes. " + FILES_HINT,
  waterfall: () => hasLinks() ? "" : "This view lists each cluster's links, and there are none. Links come from a link list, a distance matrix, or sequences close enough to link. " + FILES_HINT,
  cluster_growth: () => MT.dateFields(env.session.data.nodes, env.session.data.nodeFields).length ? "" :
    "This view counts each cluster's members by date, and no column holds dates. Add a node list with a date column. " + FILES_HINT,
  geo_map: settings => MT.settingsHaveLocation("map-field-", settings) ? "" : MAP_NEEDS("map"),
  gantt: settings => MT.dateFields(env.session.data.nodes, env.session.data.nodeFields).length || (settings.get("gantt-dates") || []).length ? "" :
    "This view draws each node's dates as bars, and no column holds dates. Add a node list with a date column. " + FILES_HINT
};

// Whether a map view's settings (the prefix then a kind of location) name a
// field of places or coordinates, once fields named for them are taken up
MT.settingsHaveLocation = (prefix, settings = MT.settings) => {
  MT.pickLocationFields(settings, prefix);
  return [...MT.locationKinds, "lat", "lon"].some(kind => chosenField(prefix + kind, settings));
};

// Shows or hides a view's note of what it needs. With no data at all every
// view says so, and offers the demo; otherwise a view says what it lacks.
MT.updateViewNeeds = contentItem => {
  if (!contentItem || !contentItem.container) return;
  const view = contentItem.componentType, element = contentItem.container.element;
  if (view === "files" || view === "conflicts" || !element) return;
  // A change in the view's own settings (choosing a field) may meet its need
  if (!element.dataset.needsWatched) {
    element.dataset.needsWatched = "1";
    element.addEventListener("change", () => setTimeout(() => MT.updateViewNeeds(contentItem)));
  }
  let text = "";
  if (!env.session.data.nodes.length) {
    text = "There's no data yet. Add files in the Files view (link or node lists, a distance matrix, FASTA or Newick), or look around with the demo data.";
  } else if (MT.viewNeeds[view]) {
    try { text = MT.viewNeeds[view](settingsOf(contentItem)); } catch (error) { console.error(error); }
  }
  let note = element.querySelector(":scope > .view-needs");
  element.classList.toggle("view-needed", !!text);
  if (!text) { if (note) note.remove(); return; }
  if (!note) {
    note = document.createElement("div");
    note.className = "view-needs";
    note.setAttribute("role", "status");
    note.append(html`<div class="view-needs-title"></div><p class="view-needs-text"></p>
      <div class="view-needs-actions"><button type="button" class="btn btn-primary btn-sm view-needs-files">Open Files</button>
      <button type="button" class="btn btn-light btn-sm view-needs-demo">Try the demo data</button></div>`);
    note.querySelector(".view-needs-files").addEventListener("click", () => MT.launchView("files"));
    note.querySelector(".view-needs-demo").addEventListener("click", () => MT.loadDemo());
    element.appendChild(note);
  }
  const empty = !env.session.data.nodes.length;
  note.querySelector(".view-needs-title").textContent = empty ? "No data yet" : MT.titleize(view) + " needs more data";
  note.querySelector(".view-needs-text").textContent = text;
  // The demo replaces the session, so only an empty one offers it
  note.querySelector(".view-needs-demo").hidden = !empty;
  if (empty) MT.updateDemoButtons();
};
MT.updateAllViewNeeds = () => env.layout.contentItems.forEach(MT.updateViewNeeds);

MT.cacheLayout = contentItem => {
  if (!contentItem) return { type: "stack", content: [] };
  if (["stack", "row", "column"].includes(contentItem.type)) {
    return {
      type: contentItem.type,
      content: contentItem.contentItems.map(MT.cacheLayout)
    };
  }
  return { type: contentItem.componentType, ...(contentItem.instance > 1 ? { instance: contentItem.instance } : {}) };
};

// Replaces the layout with one saved by MT.cacheLayout
MT.loadLayout = component => {
  // A layout saved with several views that now open the same one gets it once,
  // and so does one with several of a view that can be open only once
  const views = [], instances = {}, leaves = [], containers = ["stack", "row", "column"];
  const collect = c => containers.includes(c.type) ? (c.content || []).forEach(collect) : leaves.push(c.type);
  collect(component || emptyLayout.root);
  const toConfig = c => {
    if (["stack", "row", "column"].includes(c.type)) {
      const content = c.content.map(toConfig).filter(Boolean);
      // As launching them one by one did, the last view in each stack is active
      return c.type === "stack" ? { type: c.type, content, activeItemIndex: Math.max(content.length - 1, 0) } : { type: c.type, content };
    }
    // A pane that names no view is dropped, and the others open (#597)
    if (!isViewName(c.type)) {
      console.warn("Dropped the pane " + JSON.stringify(String(c.type)) + " from the saved layout: it is not a view (#597).");
      return null;
    }
    const view = MT.viewName(c.type), used = instances[view] || (instances[view] = []);
    const retired = view !== c.type;
    if (used.length && (retired || MT.singleViews.includes(view)) || retired && leaves.includes(view)) return null;
    // (Each keeps its number, which names its settings)
    const free = Number.isInteger(c.instance) && c.instance > 0 && c.instance < 100 && !used.includes(c.instance) && !MT.singleViews.includes(view);
    const instance = free ? c.instance : firstFree(used);
    used.push(instance);
    if (!views.includes(view)) views.push(view);
    return { type: "component", componentType: view, componentState: { instance }, title: MT.viewTitle(view, instance) };
  };
  // (If every pane was dropped, the layout is empty, as a new session's is)
  const root = toConfig(component || emptyLayout.root) || emptyLayout.root;
  return Promise.all(views.map(fetchView)).then(() => {
    env.layout.loadLayout(Object.assign({}, emptyLayout, { root }));
    env.layout.contentItems.forEach(item => { item.instance = item.container.initialState.instance; });
    // One at a time and in order, as each view's script runs when it loads.
    // Each item is marked as loading from the start, so a launchView for a
    // view still waiting its turn waits too, rather than setting up an empty
    // element (openView replaces the mark with its own when it starts).
    return env.layout.contentItems.reduce((done, item) => {
      const opened = done.then(() => openView(item));
      item.ready = opened;
      opened.finally(() => { if (item.ready === opened) item.ready = null; });
      return opened;
    }, Promise.resolve());
  }, viewFailed);
};
}

// @ts-check
import { ctx } from '../context.js';
import { fail, waitFor } from '../core.js';

// How long a tool waits for a view's network to start, and for a view it
// opened to show up
export const GRAPH_WAIT_MS = 20000, VIEW_SHOW_WAIT_MS = 5000;

export const VIEWS = [
  { id: 'files', title: 'Files', group: 'Data', description: 'Where data is loaded: the file list, field and distance-metric choices, and the Launch button. Opens by default until data is launched.', requires: 'nothing' },
  { id: 'network', title: 'Network', group: 'Visualizations', description: 'The 2D force-directed network of nodes (people/sequences) and links (genetic or other relationships), colored and sized by node/link variables, with clusters, polygons, labels, legends and a timeline player.', requires: 'loaded data' },
  { id: 'graph', title: 'Graph', group: 'Visualizations', description: 'Nodes, links or clusters as a histogram, bar or column chart, line plot of counts, scatterplot of two variables, or wind roses (set graph-type and graph-data). Dates are counted by day, week, month or year, as an epidemic curve. Colored by the node or link color variable.', requires: 'loaded data' },
  { id: 'bubbles', title: 'Bubbles', group: 'Visualizations', description: 'Packed bubbles of nodes grouped by a variable (counts per category).', requires: 'loaded data' },
  { id: 'sankey_diagram', title: 'Sankey Diagram', group: 'Visualizations', description: 'A Sankey-style diagram of how nodes flow between the categories of two variables.', requires: 'loaded data with categorical node fields' },
  { id: 'heatmap', title: 'Heatmap', group: 'Visualizations', description: 'A pairwise distance matrix between nodes (or clusters) as a heatmap, in a chosen order (heatmap-order) and of a chosen numeric link field (heatmap-variable); can export the matrix as CSV.', requires: 'loaded data with link distances' },
  { id: 'gantt', title: 'Gantt', group: 'Visualizations', description: 'Timeline bars per node from start and end date fields.', requires: 'loaded data with date fields' },
  { id: 'table', title: 'Table', group: 'Tables', description: 'A sortable table of the nodes, links or clusters shown, with chosen columns. Exports CSV, XLSX or JSON.', requires: 'loaded data' },
  { id: 'aggregation', title: 'Aggregation', group: 'Tables', description: 'Counts of the nodes, links or clusters by one variable (the other None), or a contingency table of two. Open more than one for several.', requires: 'loaded data' },
  { id: 'waterfall', title: 'Waterfall', group: 'Tables', description: 'Clusters and their members listed by size, as a waterfall of the cluster structure.', requires: 'loaded data with clusters' },
  { id: 'cluster_growth', title: 'Cluster Growth', group: 'Tables', description: 'Each cluster of two or more visible nodes with its size, first and last dates, members in a short and a long recent window (12 and 36 months by default, measured back from the latest date, today or a chosen date) and growth per year, flagged by thresholds the user sets (the user\'s own criteria, not an official classification). Settings: cluster-growth-field, -reference, -reference-date, -short, -long, -flag-window, -min-recent, -min-growth. Clicking a row selects the cluster. Exports CSV or XLSX; get_cluster_growth gives the same figures.', requires: 'loaded data with a date field' },
  { id: 'conflicts', title: 'Conflicts', group: 'Tables', description: 'Where several loaded files disagree about a node field, with per-file values and a choice of which file wins.', requires: 'two or more files giving the same node different values' },
  { id: 'cluster_changes', title: 'Cluster Changes', group: 'Tables', description: 'This session\'s clusters compared with an earlier run\'s (a saved session file or a stash, read beside this one): new, grown, shrunk, merged, split, unchanged and dissolved clusters matched by member IDs, with the node field cluster_change to color by. See compare_clusters.', requires: 'loaded data with links, and an earlier session' },
  { id: 'network_statistics', title: 'Network Statistics', group: 'Tables', description: 'Statistics of the visible network: a summary (nodes, links, density, components, clustering coefficient, average path length, diameter), the degree distribution, each node\'s degree, betweenness, closeness, eigenvector, PageRank and clustering coefficient (clicking a row selects the node), and each cluster\'s size, links, density, mean degree and diameter. Recomputed when the visible network changes; on a large network estimates come first. Setting network-statistics-fields writes measures to the nodes as fields (network_degree, network_betweenness, ...). Exports XLSX (a sheet per section) or JSON; get_centrality gives the same centralities.', requires: 'loaded data' },
  { id: 'geo_map', title: 'Map', group: 'Maps', description: 'Nodes and links on a map, placed by latitude/longitude fields or by zipcode, postcode (with country), city, county, district (with country), state or country fields. Setting map-projection draws it flat (mercator) or as a globe; setting map-shade shades countries or states by how many nodes each holds (a choropleth). Works offline.', requires: 'loaded data with geographic fields' },
  { id: 'phylogenetic_tree', title: 'Phylogenetic Tree', group: 'Sequences', description: 'A phylogenetic tree built from the sequences (neighbor-joining or similar), or a loaded Newick tree, with layouts (vertical, horizontal, circular) and node styling. Exports Newick.', requires: 'sequences, or a loaded Newick tree' },
  { id: 'sequences', title: 'Sequences', group: 'Sequences', description: 'The aligned sequences as a colored grid of bases, with consensus and variant highlighting. Exports FASTA/MEGA/PNG.', requires: 'sequences' }
];

const VIEW_IDS = VIEWS.map(v => v.id);

export const viewSchema = { type: 'string', description: 'The view\'s id: ' + VIEW_IDS.join(', ') + ' (see list_views). When a view is open more than once, the second and later copies are its id with a number: geo_map@2. Old names such as 2d_network or pixi mean network. Omit for the active view where the tool says so.' };

export const openSchema = { type: 'boolean', description: 'Open the view first if it is not open (default false: fails if the view is not open)' };

const MT = () => ctx.MT;

const nextFrame = () => new Promise(r => requestAnimationFrame(() => r(undefined)));

const sleep = ms => new Promise(r => setTimeout(r, ms));

export const settle = async (ms = 80) => { await nextFrame(); await nextFrame(); await sleep(ms); };

const canon = view => {
  if (!view) return view;
  const { view: name, instance } = MT().parseViewId(String(view).trim().toLowerCase().replace(/[\s-]+/g, '_'));
  return name + (instance > 1 ? '@' + instance : '');
};

// An open view's id: its name, with its number after the first copy (geo_map@2)
export const idOf = item => MT().viewId(item);


export const hasLayout = () => ctx.layout && ctx.layout.rootItem;

export const items = () => hasLayout() ? ctx.layout.contentItems : [];

export const itemOf = view => items().find(i => idOf(i) === view) ||
  // With only a second copy of a view open, the view's own name means it
  items().find(i => i.componentType === view);

// The id the next copy of a view would have
export const nextId = view => {
  const used = items().filter(i => i.componentType === view).map(i => i.instance);
  let n = 1;
  while (used.includes(n)) n++;
  return view + (n > 1 ? '@' + n : '');
};

// The settings a view reads and writes (see MTViewSettings)
export const settingsFor = item => item.settings || ctx.MT.settings;

export const rootOf = item => item.container.element;

export const isShown = item => { const r = rootOf(item); return !!(r && r.clientWidth && r.clientHeight); };

const activeOf = stack => stack && (typeof stack.getActiveComponentItem === 'function' ? stack.getActiveComponentItem() : stack.activeComponentItem);

export const isActive = item => item.parent && activeOf(item.parent) === item;

// Waits for a view's element to be filled in (and, for the network, its graph)
export async function mounted(item) {
  await waitFor(() => rootOf(item).children.length > 0, { timeout: 30000, message: 'The ' + item.componentType + ' view did not finish opening' });
  if (item.componentType === 'network') {
    await waitFor(() => ctx.temp && ctx.temp.network && ctx.temp.network.graph, { timeout: GRAPH_WAIT_MS }).catch(() => {});
  }
  await settle(50);
}

export async function activate(item) {
  if (!isActive(item)) item.parent.setActiveComponentItem(item, true);
  await waitFor(() => isShown(item), { timeout: VIEW_SHOW_WAIT_MS }).catch(() => {});
  await settle(60);
}

export function launch(view, options) {
  return new Promise((resolve, reject) => {
    try { MT().launchView(view, resolve, options); } catch (e) { reject(e); }
  });
}

export function checkView(view) {
  view = canon(view);
  if (!VIEW_IDS.includes(String(view).split('@')[0])) fail('Unknown view ' + JSON.stringify(view) + '. The views are: ' + VIEW_IDS.join(', '));
  return view;
}

// The open item for a view (opening it first if asked), or the active view's
export async function need(view, { open = false, show = false } = {}) {
  if (!hasLayout()) fail('MicrobeTrace has not finished starting.');
  let item;
  if (view) {
    view = checkView(view);
    item = itemOf(view);
    if (!item) {
      if (!open) fail('The ' + view + ' view is not open. Open it with open_view (or pass open: true). Open views: ' + (items().map(idOf).join(', ') || 'none'));
      item = await launch(view);
      await mounted(item);
    }
  } else {
    const all = items();
    item = all.find(i => isActive(i) && isShown(i)) || all.find(isShown) || all[0];
    if (!item) fail('No view is open. Open one with open_view.');
  }
  if (show) await activate(item);
  return item;
}

// The layout as MT.cacheLayout saves it, plus each stack's active view
export function snapshot(item = ctx.layout.rootItem) {
  if (!item) return { type: 'stack', content: [] };
  if (item.isComponent) return { type: item.componentType, ...(item.instance > 1 ? { instance: item.instance } : {}) };
  const out = { type: item.type, content: item.contentItems.map(snapshot) };
  if (item.type === 'stack') { const a = activeOf(item); if (a) out.active = idOf(a); }
  return out;
}

// The same, with sizes and titles, for reading
function describe(item = ctx.layout.rootItem) {
  if (!item) return { type: 'stack', content: [] };
  if (item.isComponent) {
    const r = rootOf(item);
    return { type: 'view', view: idOf(item), title: item.title, active: isActive(item), width: r ? r.clientWidth : 0, height: r ? r.clientHeight : 0 };
  }
  const out = { type: item.type, content: item.contentItems.map(describe) };
  if (item.type === 'stack') { const a = activeOf(item); out.activeView = a ? idOf(a) : null; }
  return out;
}

export const layoutState = () => ({
  openViews: items().map(idOf),
  activeViews: items().filter(isActive).map(idOf),
  tree: describe(),
  layout: snapshot()
});

// Applies a layout tree ({type: stack|row|column, content, active}; leaves
// {type: viewId, instance}), then makes each stack's `active` view the one in front
export async function applyLayout(tree) {
  const views = [];
  const check = (node, path) => {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') fail('Layout node at ' + path + ' needs a type');
    if (['stack', 'row', 'column'].includes(node.type)) {
      if (!Array.isArray(node.content)) fail('Layout node at ' + path + ' (' + node.type + ') needs a content array');
      node.content.forEach((c, i) => check(c, path + '.content[' + i + ']'));
    } else {
      // (A leaf may be written as its id, geo_map@2)
      const [v, number] = checkView(node.type).split('@');
      node.type = v;
      if (number) node.instance = +number;
      if (views.includes(v) && MT().singleViews.includes(v)) fail('The ' + v + ' view appears twice in the layout; it can be open once');
      views.push(v);
    }
  };
  check(tree, 'layout');
  // golden-layout wants rows and columns to hold stacks, so a bare view there is wrapped
  const wrap = n => {
    if (['row', 'column'].includes(n.type)) return Object.assign({}, n, { content: n.content.map(c => ['stack', 'row', 'column'].includes(c.type) ? wrap(c) : { type: 'stack', content: [c] }) });
    return n;
  };
  tree = ['stack', 'row', 'column'].includes(tree.type) ? wrap(tree) : { type: 'stack', content: [tree] };
  await MT().loadLayout(tree);
  await Promise.all(items().map(mounted));
  const front = node => {
    if (!node.content) return;
    if (node.type === 'stack' && node.active) {
      const it = itemOf(canon(node.active));
      if (it) it.parent.setActiveComponentItem(it, false);
    }
    node.content.forEach(front);
  };
  front(tree);
  await settle(120);
  items().forEach(i => { try { const m = MT().views[i.componentType]; void m; } catch { /* nothing */ } });
  window.dispatchEvent(new Event('resize'));
  await settle(80);
}

const text = el => el ? el.textContent.replace(/\s+/g, ' ').trim() : '';

const isOff = (el, root) => {
  for (let e = el; e && e !== root; e = e.parentElement) {
    if (e.matches('.left-pane, .tab-pane, .collapse, .modal')) continue;
    if (e.hidden || e.style.display === 'none' || e.classList.contains('d-none') || getComputedStyle(e).display === 'none') return true;
  }
  return false;
};

function labelOf(el, root) {
  if (el.id) {
    const l = root.querySelector('label[for="' + CSS.escape(el.id) + '"]');
    if (text(l)) return text(l);
  }
  const aria = el.getAttribute('aria-label');
  if (aria) return aria;
  // (A label around the control is its own, before any other in its group: the Table's column
  // checkboxes share a fieldset with its Find box)
  const wrapping = el.closest('label');
  if (wrapping && text(wrapping)) return text(wrapping);
  const group = el.closest('.row > div.col, .row');
  if (group) {
    const l = group.querySelector('label, .col-3, .col-4, .col-5');
    if (l && !l.contains(el) && text(l)) return text(l);
    if (l && l.querySelector('label') && text(l.querySelector('label'))) return text(l.querySelector('label'));
  }
  return '';
}

const descriptionOf = el => {
  const t = el.title || (el.closest('[title]') && el.closest('[title]').title) || '';
  return t.trim();
};

function sectionOf(el, root) {
  const out = {};
  const pane = el.closest('.tab-pane');
  if (pane) {
    const link = root.querySelector('[href="#' + CSS.escape(pane.id) + '"], [data-bs-target="#' + CSS.escape(pane.id) + '"]');
    out.tab = text(link) || pane.id;
  }
  const collapse = el.closest('.collapse');
  if (collapse && collapse !== pane) {
    const button = root.querySelector('[data-bs-target="#' + CSS.escape(collapse.id) + '"]');
    out.section = text(button) || collapse.id;
  }
  return out;
}

const optionsOf = select => Array.from(select.options).map(o => ({ value: o.value, label: o.textContent.trim() }));

// Every [data-setting] control in a view, one record per setting
export function settingsOf(item) {
  const root = rootOf(item), MTs = settingsFor(item);
  const records = new Map();
  root.querySelectorAll('[data-setting]').forEach(el => {
    if (el.closest('.modal')) return;
    const key = el.dataset.setting;
    let r = records.get(key);
    if (!r) {
      r = { key, controls: [] };
      records.set(key, r);
    }
    r.controls.push(el);
  });
  return Array.from(records.values()).map(({ key, controls }) => {
    const el = controls[0];
    const rec = Object.assign({ key, label: labelOf(el, root) || ctx.MT.titleize(key), description: descriptionOf(el) }, sectionOf(el, root));
    if (el.type === 'checkbox') rec.type = 'boolean';
    else if (el.type === 'radio') {
      const options = controls.map(c => {
        const lab = c.closest('label');
        return { value: c.value, label: text(lab) || c.value };
      });
      if (options.every(o => o.value === 'true' || o.value === 'false')) {
        rec.type = 'boolean';
        rec.options = options.map(o => ({ value: o.value === 'true', label: o.label }));
      } else {
        rec.type = 'choice';
        rec.options = options;
      }
    } else if (el.tagName === 'SELECT') {
      rec.type = el.multiple ? 'multi-choice' : 'choice';
      rec.options = optionsOf(el);
    } else if (el.type === 'range' || el.type === 'number') {
      rec.type = 'number';
      rec.control = el.type === 'range' ? 'slider' : 'number';
      ['min', 'max', 'step'].forEach(a => { if (el.getAttribute(a) !== null && el.getAttribute(a) !== '') rec[a] = Number(el.getAttribute(a)); });
    } else if (el.type === 'color') rec.type = 'color';
    else rec.type = 'text';
    rec.value = MTs.get(key);
    if (rec.value === undefined) rec.value = null;
    rec.disabled = controls.every(c => c.disabled);
    rec.visible = !controls.every(c => isOff(c, root));
    rec._controls = controls;
    return rec;
  });
}

// Drops the bound controls, which are DOM nodes, from a record
export const publicRecord = r => Object.fromEntries(Object.entries(r).filter(([k]) => k !== '_controls'));

// Inputs of a view that are not bound to settings
export function otherControls(root) {
  const out = [];
  root.querySelectorAll('select, input, textarea').forEach(el => {
    if (el.dataset.setting || el.closest('.modal, .mt-table, .dropdown-menu') || el.type === 'hidden' || el.type === 'file' || el.type === 'button') return;
    if (el.closest('.btn-group-toggle')) return;
    const control = controlSelector(root, el);
    if (!control) return;
    const rec = { control, label: labelOf(el, root) || el.title || '', type: el.tagName === 'SELECT' ? (el.multiple ? 'multi-choice' : 'choice') : el.type === 'checkbox' ? 'boolean' : el.type, value: el.type === 'checkbox' ? el.checked : (el.multiple ? Array.from(el.selectedOptions).map(o => o.value) : el.value), disabled: el.disabled };
    if (el.tagName === 'SELECT') rec.options = optionsOf(el);
    out.push(rec);
  });
  return out;
}

function controlSelector(root, el) {
  if (el.id && root.querySelectorAll('#' + CSS.escape(el.id)).length === 1) return '#' + el.id;
  // (A name can hold a loaded field's name, quotes and all: the Table's column checkboxes)
  const named = el.name ? '[name="' + CSS.escape(el.name) + '"]' : '';
  if (named && root.querySelectorAll(named).length === 1) return named;
  for (const c of el.classList) {
    if (/^(form-|btn|col-)/.test(c)) continue;
    if (root.querySelectorAll('.' + CSS.escape(c)).length === 1) return '.' + c;
  }
  return null;
}

export const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'button';

export function actionsOf(root, includeExport) {
  const seen = new Map(), out = [];
  root.querySelectorAll('button, [role="button"], a.btn, input[type="button"], .dropdown-item').forEach(el => {
    if (el.closest('.modal') || el.classList.contains('btn-close') || el.matches('label')) return;
    if (el.closest('.mt-table')) return;
    const toggle = el.dataset.bsToggle;
    if (toggle === 'tab' || toggle === 'collapse') return;
    if (el.dataset.setting || el.querySelector('[data-setting]') || el.closest('.btn-group-toggle')) return;
    const exportOpener = toggle === 'modal';
    if (exportOpener && !includeExport) return;
    const name = el.getAttribute('aria-label') || el.title || text(el) || el.dataset.bsOriginalTitle || '';
    if (!name) return;
    const base = slug(name), n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const menu = el.closest('.dropdown-menu');
    const toggler = menu && menu.parentElement.querySelector('[data-bs-toggle="dropdown"]');
    out.push({
      id: n > 1 ? base + '-' + n : base,
      title: name,
      text: text(el),
      where: el.closest('.view-controls') ? 'toolbar' : el.closest('.left-pane') ? 'settings pane' : 'view',
      kind: exportOpener ? 'export' : toggle === 'dropdown' ? 'menu' : menu ? 'menu item' : 'button',
      menu: toggler ? (toggler.title || text(toggler)) : undefined,
      pressed: el.getAttribute('aria-pressed') === 'true' || (el.classList.contains('active') && el.matches('.settings-toggle, [class*="toggle"]')) || undefined,
      enabled: !el.disabled && !el.classList.contains('disabled'),
      visible: !isOff(el, root),
      el
    });
  });
  return out;
}

export const publicAction = a => { const rest = Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'el')); Object.keys(rest).forEach(k => rest[k] === undefined && delete rest[k]); return rest; };

export const blobToDataURL = blob => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = reject;
  r.readAsDataURL(blob);
});

const loadImage = src => new Promise((resolve, reject) => {
  const i = new Image();
  i.onload = () => resolve(i);
  i.onerror = () => reject(new Error('The image could not be read'));
  i.src = src;
});

// Scales an image down to maxWidth wide, in the format asked
/**
 * @param {string} dataURL
 * @param {{ maxWidth?: number, format?: string, quality?: number, background?: any }} options
 */
export async function finish(dataURL, { maxWidth, format = 'png', quality = 0.9, background }) {
  const img = await loadImage(dataURL);
  let w = img.naturalWidth, h = img.naturalHeight;
  const wanted = 'image/' + format;
  const scale = maxWidth && w > maxWidth ? maxWidth / w : 1;
  if (scale === 1 && dataURL.startsWith('data:' + wanted + ';')) return { dataURL, width: w, height: h };
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const c = canvas.getContext('2d');
  if (format === 'jpeg') { c.fillStyle = background || '#ffffff'; c.fillRect(0, 0, canvas.width, canvas.height); }
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, 0, 0, canvas.width, canvas.height);
  return { dataURL: canvas.toDataURL(wanted, quality), width: canvas.width, height: canvas.height };
}

// The view's export dialog action (see MT.exporterOf): its file types, and run()
export const exporterOf = item => MT().exporterOf(rootOf(item));

// Runs a view's own export action with these settings, taking the file it
// saves (MT.saveAs) when `download` is false instead of letting it download
/**
 * @param {any} item
 * @param {{ format?: string, filename?: string, scale?: number, quality?: number, download?: boolean }} options
 */
export async function runExport(item, { format, filename, scale, quality, download }) {
  const exporter = exporterOf(item);
  if (!exporter) fail('The ' + item.componentType + ' view has no export dialog.');
  const formats = exporter.types;
  format = format ? String(format).toLowerCase().replace('jpg', 'jpeg') : formats[0].value;
  const chosen = formats.find(f => f.value === format || f.label.toLowerCase() === format);
  if (!chosen) fail('The ' + item.componentType + ' view exports: ' + formats.map(f => f.value).join(', ') + ' (not ' + format + ')');
  const m = MT(), original = m.saveAs;
  let saved = null;
  m.saveAs = (blob, name) => {
    saved = { blob, name };
    if (download) original.call(m, blob, name);
  };
  let base;
  try {
    // Resolves once the file is saved; a view that saves another way (XLSX) never reaches saveAs
    base = await exporter.run({ filetype: chosen.value, filename, scale, quality });
  } finally {
    m.saveAs = original;
  }
  if (!saved) {
    if (download) return { format: chosen.value, filename: base + '.' + chosen.value, formats, note: 'This format is saved by the browser directly, so its size is not known.' };
    fail('The ' + chosen.value + ' export does not hand its file back to the page; use download: true to save it instead.');
  }
  return Object.assign(saved, { format: chosen.value, formats });
}

export const networkHandle = () => {
  const h = ctx.temp && ctx.temp.network;
  if (!h || !h.graph) fail('The network view is not open (or its graph is still starting). Use open_view with view "network".');
  return h;
};

export const networkState = h => {
  const g = h.graph;
  return {
    nodes: h.points.length,
    links: h.links.length,
    allPinned: !!ctx.session.network.allPinned,
    zoom: typeof g.getZoomLevel === 'function' ? g.getZoomLevel() : null,
    simulationRunning: typeof g.isSimulationRunning === 'boolean' ? g.isSimulationRunning : (g.isSimulationRunning === undefined ? null : !!g.isSimulationRunning)
  };
};

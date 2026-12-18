// @ts-check
// The network view's keyboard and screen-reader support: one node has the keyboard focus, ringed on
// the overlay and described in the status region. Split out of components/network.js (#614). The
// view imports this; this never imports the view. What it needs of the view comes in as `ops` to
// bindKeyboard (app, clickHandler, togglePin, showContextMenu, hideContextMenu, updateTracking,
// drawOverlays, tooltipVariables) and is kept in `host` for the handlers, which the view's own `app` also does.

import * as intl from '../../src/format.js';
import { plural } from '../../src/format.js';
import { announce } from './announce.js';
import { clearAnalysis, finishPath, showLinksAway, startPath } from './analysis.js';

const isNumber = a => typeof a === 'number';
/** @type {any} */
let host;

// The graph has no element per node, so the view itself takes the keys. One
// node at a time has the keyboard focus: it's ringed on the overlay and
// described in the status region (its ID, cluster, label and tooltip
// variables, and its visible links, closest first). Only the ring is drawn
// per frame; the rest runs on a key press.
const format = v => isNumber(v) ? intl.number(v, { maximumSignificantDigits: 3 }) : host.app.MT.valueLabel(v);
export const ringed = view => view.keyed && view.focused !== undefined && view.points[view.focused] &&
  (document.activeElement === view.container || view.menu.contains(document.activeElement));

// The view's name says what's in it
export function describeView(view) {
  const clusters = new Set();
  view.points.forEach(d => { if (d.cluster != null) clusters.add(d.cluster); });
  view.container.setAttribute('aria-label', `Network of ${plural(view.points.length, 'node')} and ${plural(view.links.length, 'link')}` +
    (clusters.size ? ` in ${plural(clusters.size, 'cluster')}` : ''));
}

function neighbours(view, i) {
  if (!view.adjacency) {
    const key = view.get('link-sort-variable');
    view.adjacency = view.points.map(() => []);
    view.links.forEach(l => {
      const s = view.pointIndex.get(l.source), t = view.pointIndex.get(l.target);
      view.adjacency[s].push({ index: t, value: l[key] });
      if (t !== s) view.adjacency[t].push({ index: s, value: l[key] });
    });
    const order = v => isNumber(v) ? v : Infinity;
    view.adjacency.forEach(list => list.sort((a, b) => order(a.value) - order(b.value)));
  }
  return view.adjacency[i] || [];
}

// "Node S3, 4 of 300. Cluster 2, State Texas. Selected. 3 links: S1 0, S8 0.012, S9 0.015."
function describe(view, i, where) {
  const d = view.points[i];
  const parts = ['Node ' + d._id + (where ? ', ' + where : '')];
  const variables = [...new Set(['cluster', view.get('node-label-variable')].concat(host.tooltipVariables(view)))]
    .filter(v => v && v !== 'None' && v !== '_id' && d[v] != null && d[v] !== '' && d[v] !== d._id);
  if (variables.length) parts.push(variables.map(v => host.app.MT.titleize(v) + ' ' + format(d[v])).join(', '));
  const state = [d.selected && 'Selected', d.fixed && 'Pinned'].filter(Boolean);
  if (state.length) parts.push(state.join(', '));
  const near = neighbours(view, i);
  const listed = near.slice(0, 5).map(n => view.points[n.index]._id + (n.value == null ? '' : ' ' + format(n.value)));
  if (near.length > 5) listed.push(`and ${near.length - 5} more`);
  parts.push(near.length ? plural(near.length, 'link') + ': ' + listed.join(', ') : 'No links');
  return parts.join('. ') + '.';
}

function screenOf(view, i) {
  const p = view.positions.get();
  return view.graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
}

export function focusPoint(view, i, where, before) {
  if (!view.points[i]) return;
  view.focused = i;
  view.focusId = view.points[i]._id;
  view.ring = null;
  view.keyed = true;
  host.updateTracking(view);
  // Off screen, the view pans to it (keeping its zoom), at once with reduced motion preferred
  const [x, y] = screenOf(view, i), margin = 30;
  if (x < margin || y < margin || x > view.container.clientWidth - margin || y > view.container.clientHeight - margin) {
    view.autoFit = false;
    view.graph.zoomToPointByIndex(i, host.app.MT.reducedMotion() ? 0 : 400, view.graph.getZoomLevel(), true);
  }
  host.drawOverlays(view);
  announce(view, (before ? before + ' ' : '') + describe(view, i, where));
}

// The nearest point on screen in a direction, preferring those within 45°
// of it; with none focused, the one nearest the middle
function nearest(view, dx, dy) {
  const p = view.positions.get();
  const screen = i => view.graph.spaceToScreenPosition([p[2 * i], p[2 * i + 1]]);
  let best, bestScore = Infinity, wide, wideScore = Infinity;
  if (view.focused === undefined) {
    const cx = view.container.clientWidth / 2, cy = view.container.clientHeight / 2;
    view.points.forEach((d, i) => {
      const [x, y] = screen(i), score = Math.hypot(x - cx, y - cy);
      if (score < bestScore) [best, bestScore] = [i, score];
    });
    return best;
  }
  const [x0, y0] = screen(view.focused);
  for (let i = 0; i < view.points.length; i++) {
    if (i === view.focused) continue;
    const [x, y] = screen(i);
    const along = (x - x0) * dx + (y - y0) * dy, across = Math.abs((x - x0) * dy - (y - y0) * dx);
    if (!(along > 0.5)) continue;
    const score = along + 2 * across;
    if (across <= along) {
      if (score < bestScore) [best, bestScore] = [i, score];
    } else if (score < wideScore) [wide, wideScore] = [i, score];
  }
  return best !== undefined ? best : wide;
}

// The points within r links of point i, i included: a breadth-first walk
// along the links drawn
function within(view, i, r) {
  const seen = new Set([i]);
  let frontier = [i];
  for (let step = 0; step < r && frontier.length; step++) {
    const next = [];
    frontier.forEach(p => neighbours(view, p).forEach(({ index }) => {
      if (!seen.has(index)) {
        seen.add(index);
        next.push(index);
      }
    }));
    frontier = next;
  }
  return seen;
}

function selectGroup(view, ids, add) {
  host.app.session.data.nodes.forEach(d => { d.selected = ids.has(d._id) || (add && !!d.selected); });
  view.events.emit('node-selection-change', 'network');
}

const directions = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const noFocus = view => announce(view, 'No node is focused. Use the arrow keys or N to choose one.');

function onKey(view, e) {
  if (e.target !== view.container || !view.graph || e.altKey) return;
  const ctrl = e.ctrlKey || e.metaKey, key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const n = view.points.length;
  const needsFocus = action => () => view.focused === undefined ? noFocus(view) : action(view.points[view.focused]);
  let action;
  if (directions[key] && !ctrl) action = () => {
    const i = nearest(view, ...directions[key]);
    if (i === undefined) announce(view, 'No node that way.');
    else focusPoint(view, i);
  };
  else if (!ctrl && (key === 'n' || key === 'p' || key === 'Home' || key === 'End')) action = () => {
    const i = key === 'Home' ? 0 : key === 'End' ? n - 1 : view.focused === undefined ? (key === 'n' ? 0 : n - 1) : (view.focused + (key === 'n' ? 1 : n - 1)) % n;
    focusPoint(view, i, `${intl.count((i + 1))} of ${intl.count(n)}`);
  };
  else if (key === 'l' && !ctrl) action = needsFocus(() => {
    if (!view.walk || view.walk.at !== view.focused) view.walk = { from: view.focused, k: e.shiftKey ? 0 : -1 };
    const list = neighbours(view, view.walk.from), from = view.points[view.walk.from]._id;
    if (!list.length) return announce(view, `Node ${from} has no links.`);
    view.walk.k = (view.walk.k + (e.shiftKey ? list.length - 1 : 1)) % list.length;
    const { index, value } = list[view.walk.k];
    focusPoint(view, index, null, `Link ${view.walk.k + 1} of ${list.length} from ${from}` +
      (value == null ? '.' : `, ${host.app.MT.titleize(view.get('link-sort-variable'))} ${format(value)}.`));
    view.walk.at = index;
  });
  else if (key === 'Enter' || key === ' ') action = needsFocus(d => {
    host.clickHandler(view, view.focused, null, { ctrlKey: ctrl });
    const count = host.app.session.data.nodes.filter(node => node.selected).length;
    announce(view, `${d._id} ${d.selected ? 'selected' : 'deselected'}. ${plural(count, 'node')} selected.`);
  });
  else if (key === 'f' && !ctrl) action = needsFocus(d => {
    host.togglePin(view, d);
    announce(view, `${d._id} ${d.fixed ? 'pinned' : 'unpinned'}.`);
  });
  else if ((key === 'm' && !ctrl) || key === 'ContextMenu' || (key === 'F10' && e.shiftKey)) action = needsFocus(() => {
    const [x, y] = screenOf(view, view.focused), box = view.container.getBoundingClientRect();
    host.showContextMenu(view, view.focused, null, new MouseEvent('contextmenu', { clientX: box.left + x, clientY: box.top + y }));
    view.menu.querySelector('.dropdown-item').focus();
  });
  // A group around the focused node (#295): its neighbours, and each press
  // after takes in the nodes one more link out. Shift adds them to the
  // selection, as it does for a cluster.
  else if (key === 'g' && !ctrl) action = needsFocus(d => {
    if (!neighbours(view, view.focused).length) return announce(view, `Node ${d._id} has no links.`);
    const again = !!view.ring && view.ring.from === view.focused;
    const radius = again ? view.ring.radius + 1 : 1, members = within(view, view.focused, radius);
    if (again && members.size === view.ring.size) return announce(view, `No more nodes within ${view.ring.radius} link${view.ring.radius === 1 ? '' : 's'} of ${d._id}.`);
    view.ring = { from: view.focused, radius, size: members.size };
    selectGroup(view, new Set(Array.from(members, i => view.points[i]._id)), e.shiftKey);
    const selected = host.app.session.data.nodes.filter(node => node.selected).length;
    announce(view, `${plural(members.size, 'node')} within ${radius} link${radius === 1 ? '' : 's'} of ${d._id} selected. ${plural(selected, 'node')} selected in all.`);
  });
  // A group of nodes without the mouse (#185): the focused node's cluster
  // (Shift adds it to the selection), or every node drawn
  else if (key === 'c' && !ctrl) action = needsFocus(d => {
    const ids = new Set(view.points.filter(p => p.cluster === d.cluster).map(p => p._id));
    selectGroup(view, ids, e.shiftKey);
    announce(view, `Cluster ${d.cluster} selected, ${plural(ids.size, 'node')}. ${plural(host.app.session.data.nodes.filter(node => node.selected).length, 'node')} selected in all.`);
  });
  else if (key === 'a') action = () => {
    selectGroup(view, new Set(view.points.map(p => p._id)), false);
    announce(view, `All ${plural(view.points.length, 'node')} selected.`);
  };
  // The path tools (#589): S picks a shortest path's first node, then (on another node) shows the
  // path; H colours the nodes by how many links away from this one they are
  else if (key === 's' && !ctrl) action = needsFocus(() => view.pathFrom == null ? startPath(view, view.focused) : finishPath(view, view.focused));
  else if (key === 'h' && !ctrl) action = needsFocus(() => showLinksAway(view, view.focused));
  else if (key === 'i' && !ctrl) action = needsFocus(() => announce(view, describe(view, view.focused)));
  else if (key === '?') action = () => toggleKeys(view);
  if (!action) return;
  e.preventDefault();
  e.stopPropagation();
  view.keyed = true;
  if (!view.points.length) announce(view, 'The network has no nodes.');
  else action();
}

// Escape clears a path tool's colouring (#589), then the selection, then the focus; in the node menu, the
// arrows move between its items, Space or Enter chooses one, and Escape or
// Tab go back to the network. (These are taken before the page's own:
// its Escape would close the settings pane.)
function onKeyFirst(view, e) {
  if (view.menu.contains(e.target)) {
    const items = Array.from(view.menu.querySelectorAll('.dropdown-item')), at = items.indexOf(e.target);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    else if (e.key === ' ') e.target.click();
    else if (e.key === 'Escape' || e.key === 'Tab') host.hideContextMenu(view);
    else return;
  } else if (e.key !== 'Escape' || e.target !== view.container) return;
  else if (!view.keysPanel.hidden) toggleKeys(view, false);
  else if (clearAnalysis(view)) { /* (it says what it cleared) */ }
  else if (host.app.session.data.nodes.some(d => d.selected)) {
    host.app.session.data.nodes.forEach(d => { d.selected = false; });
    view.events.emit('node-selection-change', 'network');
    announce(view, 'Selection cleared.');
  } else if (view.focused !== undefined) {
    view.focused = view.focusId = undefined;
    view.walk = null;
    host.updateTracking(view);
    host.drawOverlays(view);
    announce(view, 'No node focused.');
  } else return;
  e.preventDefault();
  e.stopPropagation();
}

function toggleKeys(view, show = view.keysPanel.hidden) {
  view.keysPanel.hidden = !show;
  view.keysButton.setAttribute('aria-expanded', String(show));
  view.keysButton.classList.toggle('active', show);
}

export function bindKeyboard(view, ops) {
  host = ops;
  const { container, keysButton } = view;
  container.addEventListener('keydown', e => onKey(view, e));
  const keyFirst = e => onKeyFirst(view, e);
  window.addEventListener('keydown', keyFirst, true);

  // The ring shows while the view has the focus, from the keyboard
  view.container.addEventListener('mousedown', () => {
    if (!view.keyed) return;
    view.keyed = false;
    host.drawOverlays(view);
  });
  view.container.addEventListener('focus', () => host.drawOverlays(view));
  view.container.addEventListener('blur', () => host.drawOverlays(view));
  keysButton.addEventListener('click', () => toggleKeys(view));
  return () => window.removeEventListener('keydown', keyFirst, true);
}

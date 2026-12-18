// @ts-check
// The network view's node menu: pin or unpin a node, copy its ID or sequence, see its attributes,
// and the path tools (#589).
// Split out of components/network.js (#614). The view imports this; this never imports the view,
// so what it needs of the view comes in as `ops`: { MT, hideTooltip, togglePin }.

import { html } from '../../src/trusted.js';
import { finishPath, showLinksAway, startPath } from './analysis.js';

// The path tools' items say what choosing them will do (#589)
function pathLabels(view) {
  const id = view.menuNode._id, a = view.analysis;
  view.menu.querySelector('.shortest-path').textContent = view.pathFrom == null ? 'Shortest Path from Here'
    : view.pathFrom === id ? 'Cancel Shortest Path' : 'Shortest Path to Here';
  view.menu.querySelector('.links-away').textContent = a && a.kind === 'away' && a.from === id ? 'Clear Links Away' : 'Show Links Away';
}

// The node menu: pin or unpin it, copy its ID or sequence, see its attributes
export function showContextMenu(view, index, position, event, ops) {
  if (event) event.preventDefault();
  ops.hideTooltip(view);
  view.menuNode = view.points[index];
  if (!view.menuNode) return;
  view.menu.querySelector('.pin-node').textContent = view.menuNode.fixed ? 'Unpin Node' : 'Pin Node';
  pathLabels(view);
  const box = view.root.getBoundingClientRect();
  view.menu.classList.add('show');
  Object.assign(view.menu.style, { zIndex: 1000, opacity: 1, left: (event.clientX - box.left) + 'px', top: (event.clientY - box.top) + 'px' });
}


// (Opened from the keyboard, the focus goes back to the network)
export function hideContextMenu(view) {
  view.menu.classList.remove('show');
  if (view.menu.contains(document.activeElement)) view.container.focus();
}

export function bindContextMenu(view, ops) {
  view.menu.querySelector('.pin-node').addEventListener('click', e => {
    e.preventDefault();
    const d = view.menuNode;
    hideContextMenu(view);
    if (d) ops.togglePin(view, d);
  });

  // (By ID: the menu's node may have moved in the points since it opened)
  const menuIndex = () => view.menuNode ? view.pointIndex.get(view.menuNode._id) : undefined;
  view.menu.querySelector('.shortest-path').addEventListener('click', e => {
    e.preventDefault();
    const i = menuIndex();
    hideContextMenu(view);
    if (i === undefined) return;
    if (view.pathFrom == null) startPath(view, i);
    else finishPath(view, i);
  });
  view.menu.querySelector('.links-away').addEventListener('click', e => {
    e.preventDefault();
    const i = menuIndex();
    hideContextMenu(view);
    if (i !== undefined) showLinksAway(view, i);
  });

  view.menu.querySelector('.view-attributes').addEventListener('click', e => {
    e.preventDefault();
    const fromKeys = view.menu.contains(document.activeElement);
    hideContextMenu(view);
    if (!view.menuNode) return;
    const node = ops.MT.nodeById(view.menuNode._id) || view.menuNode;
    const modal = view.$('.network-attribute-modal');
    if (fromKeys) modal.addEventListener('dialog-hidden', () => view.container.focus(), { once: true });
    // Its ID first (_id), then the attributes that aren't MicrobeTrace's own
    modal.querySelector('tbody').replaceChildren(...['_id'].concat(Object.keys(node).filter(attribute => attribute[0] !== '_'))
      .map(attribute => html`<tr><td><strong>${ops.MT.titleize(attribute)}</strong></td><td>${node[attribute]}</td></tr>`));
    ops.MT.dialog(modal).show();
  });
  [['.copy-id', '_id'], ['.copy-sequence', 'seq']].forEach(([selector, key]) => view.menu.querySelector(selector).addEventListener('click', e => {
    e.preventDefault();
    if (!view.menuNode) return;
    navigator.clipboard.writeText(String(view.menuNode[key] ?? '')).then(() => hideContextMenu(view), () => ops.MT.toast.error("Couldn't copy to the clipboard"));
  }));
}

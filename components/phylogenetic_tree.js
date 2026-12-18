// @ts-check
// The phylogenetic_tree view, loaded as an ES module by src/views.js (#339). Library globals stay globals;
// MT, the session and temp come from ctx.

import { MTBind } from '../src/binder.js';
import * as intl from '../src/format.js';
import { parse as readNexus, writeTree as nexusTree, describeChanges as nexusChanges } from '../src/formats/nexus.js';
import { paintBackground } from '../src/view-background.js';
import { onSearchMatch, placeRing, removeRing, hideRingForExport } from '../src/view-search.js';
export const libraries = ['tree'];

// The settings each open copy of this view keeps to itself (#365)
export const settingsPrefix = 'tree-';

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const pane = $('.left-pane');
  const container = $('.tree');
  const menu = $('.tree-context-menu');
  const computing = MT.viewComputing(root, 'the tree');
  // The tree drawn, and the data it draws (rerooted, rotated and so on)
  let tree = null, data = null, size = null, destroyed = false;

  // The layout and branch mode are one setting each. Older sessions keep one
  // boolean per choice: read those when there's no setting, and keep them in
  // step. A layout not yet chosen (null, the default) is chosen for the view's
  // shape when the tree is first drawn (see draw).
  const choices = { 'tree-layout': ['vertical', 'horizontal', 'circular'], 'tree-mode': ['square', 'smooth', 'straight'] };
  const fallback = { 'tree-layout': null, 'tree-mode': 'square' };
  Object.entries(choices).forEach(([key, values]) => {
    if (!values.includes(settings.get(key))) settings.set(key, values.find(v => settings.get(`${key}-${v}`)) || fallback[key]);
  });
  const syncChoice = key => value => { if (value) choices[key].forEach(v => settings.set(`${key}-${v}`, v === value)); };
  Object.keys(choices).forEach(key => syncChoice(key)(settings.get(key)));

  // Leaves can be sized by a node variable, or by one of the tree's own
  const treeVariables = ['height', 'depth', 'length', 'representing', 'value'];
  // (Sessions saved before patristic 0.7 have its old spelling, #360)
  if (settings.get('tree-leaf-node-radius-variable') === 'respresenting') settings.set('tree-leaf-node-radius-variable', 'representing');
  MT.fillSelect($('[data-setting="tree-leaf-node-radius-variable"]'), treeVariables, { append: true });

  // Since 0.8, TidyTree hands each handler one array: [tree node, DOM event]
  // (and the tooltip text for showtooltip)
  const branchOf = args => args[0];
  const eventOf = args => args[1];
  const nodeOf = id => MT.nodeById(id);

  // Its SVG's transitions (a recentering, say) run the zoom on it, which reads the
  // SVG's width: that is relative, so it can't be read once the SVG has left the
  // page. So they are stopped while it's still in the page (#498).
  function stopTree() {
    if (!tree) return;
    d3.select(container).selectAll('svg').interrupt().on('.zoom', null);
    tree.destroy();
  }

  function draw() {
    if (!data || !root.clientWidth || !root.clientHeight) return;
    size = [root.clientWidth, root.clientHeight];
    // A tree whose layout isn't chosen grows along the view's longer side: left to right in a
    // view at least as wide as it is tall, top to bottom in a taller one. It's chosen once,
    // and kept, so resizing the view later doesn't turn the tree.
    if (!choices['tree-layout'].includes(settings.get('tree-layout'))) settings.set('tree-layout', size[0] >= size[1] ? 'horizontal' : 'vertical', { record: false });
    stopTree();
    tree = new TidyTree(data, {
      // Since 0.8, a d3 selection (or a selector, which would find any view's .tree)
      parent: d3.select(container),
      layout: settings.get('tree-layout'),
      type: settings.get('tree-type'),
      mode: settings.get('tree-mode'),
      animation: 0,
      hStretch: settings.get('tree-horizontal-stretch'),
      vStretch: settings.get('tree-vertical-stretch'),
      ruler: settings.get('tree-ruler-show'),
      branchNodes: settings.get('tree-branch-nodes-show'),
      branchDistances: !settings.get('tree-branch-distances-hide'),
      leafNodes: settings.get('tree-leaf-node-show'),
      leafLabels: settings.get('tree-leaf-label-show'),
      // (Clear of the color table docked at the right)
      margin: [60, 100 + MT.dockRoom(root), 60, 60]
    }, {
      select,
      contextmenu: showMenu,
      showtooltip: showTooltip,
      hidetooltip: () => MT.tooltip(null)
    });
    tree.setAnimation(settings.get('tree-animation-on') ? 1200 : 0);
    // (A tree drawn afresh is centred on its root: the search's match is brought back into view)
    if (matchId != null) revealPending = true;
    style();
  }

  // Since 0.8, TidyTree draws in the next animation frame. Frames run their
  // callbacks in the order they were asked for, so asking for one after a
  // change styles what that change drew.
  const style = () => requestAnimationFrame(styleNow);

  // Leaf sizes, colors, selection, tooltips and labels, and branch distances
  function styleNow() {
    if (!tree || destroyed) return;
    const nodes = new Map(ctx.session.data.nodes.map(d => [d._id, d]));
    const variable = settings.get('node-color-variable'), color = settings.get('node-color'), selected = settings.get('selected-color');
    const tooltip = settings.get('tree-leaf-tooltip-variable'), label = settings.get('tree-leaf-label-variable');
    const radius = radiusOf(nodes);
    leafCircles().forEach((c, i) => {
      const d = d3.select(c).datum();
      c.setAttribute('tabindex', i === 0 ? 0 : -1);
      c.setAttribute('role', 'button');
      c.setAttribute('aria-haspopup', 'menu');
      c.setAttribute('aria-label', 'Tree branch ' + d.data.id + ', press Enter for its menu');
    });
    tree.eachLeafNode((circle, d) => {
      const node = nodes.get(d.data.id);
      // Since 0.8 an animated redraw also fades each leaf's fill to TidyTree's
      // own color, which would end over this one: stop it, and show the leaf
      // as it would have
      d3.select(circle)
        .interrupt()
        .style('opacity', tree.leafNodes ? 1 : 0)
        .attr('r', radius(d, node))
        .attr('title', node && tooltip && tooltip !== 'None' ? (node[tooltip] == null ? '' : node[tooltip]) : d.data.id)
        .style('fill', node && variable !== 'None' ? ctx.temp.style.nodeColorMap(node[variable]) : color)
        .style('stroke', node && node.selected ? selected : '#ffffff')
        .style('stroke-width', node && node.selected ? 2 : 1);
    });
    tree.eachLeafLabel((text, d) => {
      const node = nodes.get(d.data.id);
      d3.select(text)
        .text(node && label && label !== 'None' ? (node[label] == null ? '' : node[label]) : d.data.id)
        .attr('dx', 8)
        .style('font-size', settings.get('tree-leaf-label-size') + 'px');
    });
    styleBranchDistances();
    ringMatch();
    if (revealPending) reveal();
  }

  // The search's current match (#654): its leaf is brought to the middle of the view and ringed.
  // The ring goes in the group the zoom moves, so it follows the leaf as the tree is panned.
  let matchId = null, revealPending = false, ringTimer = 0;
  const leafOf = id => id == null ? null : leafCircles().find(c => String(d3.select(c).datum().data.id) === id) || null;
  function ringMatch() {
    removeRing(container);
    clearTimeout(ringTimer);
    const circle = leafOf(matchId), node = matchId == null ? null : nodeOf(matchId);
    const svg = container.querySelector('svg'), g = svg && svg.querySelector(':scope > g');
    // (Only while the node is still selected: a click elsewhere takes the ring away, as in the network)
    if (!circle || !g || !node || !node.selected) return;
    const from = /** @type {SVGGraphicsElement} */ (g).getCTM(), to = /** @type {SVGGraphicsElement} */ (/** @type {unknown} */ (circle)).getCTM();
    if (!from || !to) return;
    const m = from.inverse().multiply(to);
    const cx = parseFloat(circle.getAttribute('cx') || '0') || 0, cy = parseFloat(circle.getAttribute('cy') || '0') || 0;
    placeRing(g, m.a * cx + m.c * cy + m.e, m.b * cx + m.d * cy + m.f, parseFloat(circle.getAttribute('r') || '0') || 0);
    // An animated change moves the leaf after this: the ring follows once it has
    if (tree && tree.animation) ringTimer = setTimeout(ringMatch, tree.animation + 50);
  }
  // Pans the leaf to the middle of the view, gliding unless reduced motion is preferred (#191).
  // A view not shown, or a tree not yet drawn, does it once it is.
  function reveal() {
    revealPending = false;
    if (matchId == null) return;
    const circle = leafOf(matchId), svg = container.querySelector('svg');
    // (A leaf not drawn yet may be once the tree is: a node not in the tree never is, and waits harmlessly)
    if (!tree || !svg || !circle || !root.clientWidth || !root.clientHeight) return void (revealPending = true);
    const at = circle.getBoundingClientRect(), box = svg.getBoundingClientRect();
    const dx = box.left + box.width / 2 - (at.left + at.width / 2), dy = box.top + box.height / 2 - (at.top + at.height / 2);
    // (Where to, from where the tree is now: a glide to the match before, still under way, ends
    // wherever it is when this one starts)
    const t = /** @type {any} */ (svg).__zoom || d3.zoomIdentity, to = d3.zoomIdentity.translate(t.x + dx, t.y + dy).scale(t.k), target = d3.select(svg);
    if (MT.reducedMotion()) target.interrupt().call(tree.zoom.transform, to);
    else target.transition().duration(500).call(tree.zoom.transform, to);
  }
  function showMatch(id) {
    matchId = id;
    ringMatch();
    reveal();
  }

  // The branch distances, rounded or not, at their size. Only what differs
  // is set, so the watcher below doesn't see its own changes.
  function styleBranchDistances() {
    if (!tree || destroyed) return;
    const round = settings.get('tree-round-true'), size = settings.get('tree-branch-distance-size') + 'px';
    tree.eachBranchDistance((text, d) => {
      const length = d.target.data.length || 0;
      const label = round ? '' + Math.round(length) : intl.number(length, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
      if (text.textContent != label) text.textContent = label; // eslint-disable-line eqeqeq -- the label may be a number, and the DOM keeps text
      if (text.style.fontSize != size) text.style.fontSize = size; // eslint-disable-line eqeqeq -- the size may be a number, and the DOM keeps text like "12px"
    });
  }
  // An animated redraw resets the labels' text halfway through, after
  // style() has run: style them again whenever the tree changes
  let restyling = false;
  const labelWatcher = new MutationObserver(() => {
    if (restyling) return;
    restyling = true;
    requestAnimationFrame(() => {
      restyling = false;
      styleBranchDistances();
    });
  });
  labelWatcher.observe(container, { subtree: true, childList: true, characterData: true });

  // The leaves' size by default: just under half the usual space between
  // neighboring leaves, so they don't overlap
  function fittedRadius() {
    const circular = settings.get('tree-layout') === 'circular';
    const leaves = [];
    tree.eachLeafNode((circle, d) => leaves.push(d));
    leaves.sort((a, b) => a.x - b.x);
    // Across the layout's breadth: pixels, or for a circle, angle times radius
    const gaps = leaves.slice(1)
      .map((d, i) => (d.x - leaves[i].x) * (circular ? Math.min(d.y, leaves[i].y) : 1))
      .filter(gap => gap > 0)
      .sort((a, b) => a - b);
    const gap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 20;
    return Math.round(Math.max(1.5, Math.min(9, 0.45 * gap)) * 10) / 10;
  }

  // A leaf's radius: the size setting (or the fitted size, which its slider
  // shows), or scaled to it by the size variable
  function radiusOf(nodes) {
    const v = settings.get('tree-leaf-node-radius-variable');
    let cap = settings.get('tree-leaf-node-size');
    if (!cap) $('[data-setting="tree-leaf-node-size"]').value = cap = fittedRadius();
    if (!v || v === 'None') return () => cap;
    const value = (d, node) => treeVariables.includes(v) ? d.data[v] : node && node[v];
    const values = [];
    tree.eachLeafNode((circle, d) => {
      const x = parseFloat(value(d, nodes.get(d.data.id)));
      if (isFinite(x)) values.push(x);
    });
    const [min, max] = d3.extent(values);
    if (min === undefined || min === max) return () => cap;
    const least = Math.min(4, cap);
    const scale = d3.scaleLinear().domain([min, max]).range([least, cap]);
    return (d, node) => {
      const x = parseFloat(value(d, node));
      return isFinite(x) ? scale(x) : least;
    };
  }

  // Clicking a leaf selects its node alone (with Ctrl, adds or removes it)
  function select(args) {
    const e = eventOf(args), node = nodeOf(branchOf(args).data.id);
    e.preventDefault();
    if (!node) return;
    MT.clickSelect(node, e.ctrlKey);
    events.emit('node-selection-change', 'phylogenetic_tree');
  }

  function showTooltip(args) {
    if (!settings.get('tree-tooltip-show')) return;
    // The leaf's circle carries the tooltip variable (see styleNow); since 0.8
    // the event comes from the node's group around it
    const e = eventOf(args), circle = e.currentTarget && e.currentTarget.querySelector('circle');
    MT.tooltip(circle ? circle.getAttribute('title') : branchOf(args).data.id, e);
  }

  // The context menu: rotate, flip or reroot at a branch
  let target = null;
  let menuOpener = null;
  function openMenu(branch, x, y, opener) {
    const box = root.getBoundingClientRect();
    MT.tooltip(null);
    target = branch;
    menuOpener = opener || null;
    menu.classList.add('show');
    Object.assign(menu.style, { opacity: 1, zIndex: 1000, left: (x - box.left) + 'px', top: (y - box.top) + 'px' });
  }
  function showMenu(args) {
    const e = eventOf(args);
    e.preventDefault();
    openMenu(branchOf(args).data, e.clientX, e.clientY);
  }
  const hideMenu = () => { menu.classList.remove('show'); };
  // The same menu from the keyboard (#185): the leaves are a list to arrow
  // through (one tab stop), Enter, the menu key or Shift+F10 opens the menu
  // for the one in focus, and so does the Tree menu button (for the root if no
  // leaf has been chosen)
  const leafCircles = () => Array.from(container.querySelectorAll('svg circle')).filter(c => { const d = d3.select(c).datum(); return d && d.data; });
  const openMenuAt = (circle, opener) => {
    const box = (circle || opener).getBoundingClientRect();
    openMenu(circle ? d3.select(circle).datum().data : data, box.left, box.bottom, opener || circle);
    const first = menu.querySelector('[data-action]');
    if (first) first.focus();
  };
  container.addEventListener('keydown', e => {
    const circles = leafCircles(), at = circles.indexOf(e.target);
    if (at < 0) return;
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (step) {
      e.preventDefault();
      circles.forEach(c => c.setAttribute('tabindex', -1));
      const next = circles[(at + step + circles.length) % circles.length];
      next.setAttribute('tabindex', 0);
      next.focus();
    } else if (e.key === 'Enter' || e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      openMenuAt(e.target);
    }
  });
  $('.tree-menu-button').addEventListener('click', e => {
    const circle = leafCircles().find(c => c.getAttribute('tabindex') === '0' && c === document.activeElement) || null;
    openMenuAt(circle, e.currentTarget);
  });
  // (Taken in the capture phase, before the page's own keys: its Escape would close the pane)
  const menuKeys = e => {
    if (!menu.contains(e.target)) return;
    if (['ArrowDown', 'ArrowUp', 'Escape', 'Tab'].includes(e.key)) e.stopPropagation();
    const items = Array.from(menu.querySelectorAll('[data-action]')), at = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault();
      hideMenu();
      if (menuOpener) menuOpener.focus();
    }
  };
  window.addEventListener('keydown', menuKeys, true);
  menu.addEventListener('click', e => {
    const item = e.target.closest('[data-action]');
    if (!item || !target) return;
    e.preventDefault();
    const action = item.dataset.action;
    setData(action === 'reroot' ? target.reroot() : action === 'rotate' ? target.rotate().getRoot() : target.flip().getRoot());
    hideMenu();
  });
  container.addEventListener('click', hideMenu);

  function setData(newData) {
    data = newData;
    tree.setData(data);
    style();
  }
  $('.simplify-button').addEventListener('click', () => setData(data.simplify()));
  $('.consolidate-button').addEventListener('click', () => setData(data.consolidate()));
  $('.fit-button').addEventListener('click', () => tree && tree.recenter());

  // The Label and Tooltip menus also turn what they name on and off: None
  // hides it, anything else shows it (an older session's shown labels of
  // None show the ID)
  const menuToggles = [];
  [['tree-leaf-label-variable', 'tree-leaf-label-show'], ['tree-leaf-tooltip-variable', 'tree-tooltip-show']].forEach(([variable, show]) => {
    const sync = () => {
      if (settings.get(show) && settings.get(variable) === 'None') settings.set(variable, '_id');
      else if (!settings.get(show) && settings.get(variable) !== 'None') settings.set(variable, 'None');
    };
    sync();
    menuToggles.push(
      settings.subscribe(variable, value => { if (settings.get(show) != (value != 'None')) settings.set(show, value != 'None'); }), // eslint-disable-line eqeqeq -- the shown setting may be stored as 0 or 1 in a saved session
      settings.subscribe(show, sync)
    );
  });

  // Rows that only apply with some settings
  function showRows() {
    const rows = (selector, show) => root.querySelectorAll(selector).forEach(row => row.hidden = !show);
    rows('.hide-for-circular', settings.get('tree-layout') !== 'circular');
    rows('.tree-branch-distance-row', !settings.get('tree-branch-distances-hide'));
    rows('.tree-leaf-label-size-row', settings.get('tree-leaf-label-show'));
    rows('.tree-leaf-node-row', settings.get('tree-leaf-node-show'));
  }

  // A change to the tree, then restyling what it redrew
  const change = fn => value => {
    showRows();
    if (!tree) return;
    fn(value);
    style();
  };
  // The redraw reads the animation time in the next frame, so it is put back then
  const instantly = fn => value => {
    const animation = tree.animation;
    tree.setAnimation(0);
    fn(value);
    requestAnimationFrame(() => tree && !destroyed && tree.setAnimation(animation));
  };

  const setBackground = () => { paintBackground(container, settings.get('background-color')); };

  MT.paneToggle($('.settings-toggle'), pane);
  MT.svgExport(root, () => {
    hideRingForExport(container);
    return container.querySelector('svg');
  }, settings, {
    nwk: filename => MT.exportBlob(data.toNewick(), 'application/newick', filename + '.nwk'),
    // TAXA and TREES blocks, the tips numbered through a TRANSLATE table, as FigTree opens (#315)
    nexus: filename => {
      const out = nexusTree(data.toNewick());
      MT.exportBlob(out.text, 'text/plain', filename + '.nex');
      if (out.changed.length) MT.toast.warning(nexusChanges(out.changed));
    }
  });

  const stop = [
    MTBind(pane, settings),
    ...Object.keys(choices).map(key => settings.subscribe(key, syncChoice(key))),
    ...menuToggles,
    settings.subscribe('tree-layout', change(v => tree.setLayout(v).recenter())),
    settings.subscribe('tree-mode', change(v => tree.setMode(v))),
    settings.subscribe('tree-type', change(v => tree.setType(v))),
    settings.subscribe('tree-vertical-stretch', change(instantly(v => tree.setVStretch(v)))),
    settings.subscribe('tree-horizontal-stretch', change(instantly(v => tree.setHStretch(v)))),
    settings.subscribe('tree-ruler-show', change(v => tree.setRuler(v))),
    settings.subscribe('tree-animation-on', change(v => tree.setAnimation(v ? 1200 : 0))),
    settings.subscribe('tree-branch-nodes-show', change(v => tree.setBranchNodes(v))),
    settings.subscribe('tree-branch-distances-hide', change(v => tree.setBranchDistances(!v))),
    settings.subscribe('tree-leaf-label-show', change(v => tree.setLeafLabels(v))),
    settings.subscribe('tree-leaf-node-show', change(v => tree.setLeafNodes(v))),
    settings.subscribe(['tree-round-true', 'tree-branch-distance-size', 'tree-leaf-label-size', 'tree-leaf-node-size',
      'tree-leaf-node-radius-variable', 'tree-leaf-label-variable', 'tree-leaf-tooltip-variable'], style),
    ...['node-color-change', 'selected-color-change', 'node-selection-change'].map(type => events.on(type, style)),
    events.on('background-color-change', setBackground),
    onSearchMatch(events, showMatch),
    // Laid out again when the docked table comes, goes or grows
    MT.onDockChange(root, draw)
  ];
  showRows();
  setBackground();

  // The tree: the one given as a newick file, or one computed from the distances.
  // Computing it shows in the view, which can cancel it (#293).
  computing.run((scope, onProgress) => {
    if (ctx.temp.tree) return;
    const only = ctx.session.files.length === 1 ? ctx.session.files[0] : null;
    if (only && only.format === 'newick') ctx.temp.tree = patristic.parseNewick(only.contents);
    else {
      // A Nexus file's tree, read again when a saved session opens (#316)
      const nexus = only && only.format === 'nexus' ? readNexus(only.contents) : null;
      if (nexus && nexus.tree) ctx.temp.tree = patristic.parseNewick(nexus.tree);
      // With nothing to build a tree from, the view's note says what to add, and there is
      // no computation to start (#606)
      else if (MT.viewNeeds.phylogenetic_tree()) return;
      else return MT.computeTree({ scope, onProgress, holder: root });
    }
  }, () => {
    // No tree when there was nothing to build one from (#606)
    if (!ctx.temp.tree) return;
    data = ctx.temp.tree.clone();
    draw();
  });

  const handle = ctx.temp.phylogeneticTree = { get tree() { return tree; }, get size() { return size; } };
  return {
    // The page's floating panels this view shows (see MT.placePanels)
    panels: ['node-colors'],
    // TidyTree lays the tree out for the size it's drawn at
    resize() {
      if (!size || size[0] !== root.clientWidth || size[1] !== root.clientHeight) draw();
      // (A match found while the view was hidden is brought into view now it is shown)
      else if (revealPending) reveal();
    },
    destroy() {
      destroyed = true;
      computing.destroy();
      labelWatcher.disconnect();
      clearTimeout(ringTimer);
      stop.forEach(fn => fn());
      window.removeEventListener('keydown', menuKeys, true);
      MT.tooltip(null);
      stopTree();
      // The matrix goes with the last view that holds it (#619)
      MT.releaseDM(root);
      if (ctx.temp.phylogeneticTree === handle) delete ctx.temp.phylogeneticTree;
    }
  };
}

// @ts-check
// The bubbles view, loaded as an ES module by src/views.js (#339). Library globals (d3) stay
// globals; MT, the session and temp come from ctx.

import { MTBind } from '../src/binder.js';
import { paintBackground } from '../src/view-background.js';
import { onSearchMatch, placeRing, removeRing, hideRingForExport } from '../src/view-search.js';

// d3-force is a lazy bundle, loaded before the view is set up (#354)
export const libraries = ['force'];

// The settings each open copy of this view keeps to itself (#365)
export const settingsPrefix = 'bubble-';

// Where each value's group goes along an axis length long (#512): values are the values in
// order, and of, each bubble's value. Each group gets room for its bubbles, packed (as circles
// of radius r) in a block no deeper than across, so a big group no longer spreads over its
// neighbours' places; the room left over is shared out between them, so groups of one size are
// evenly spaced. When there isn't room for them all as round groups, each is a band across the
// axis, and when not even for that, each gets its share of what there is.
// Returns value => the middle of its group, with .squeezed true for bands.
export function placesOf(values, of, length, across, r) {
  const counts = new Map(values.map(v => [v, 0]));
  for (const v of of) if (counts.has(v)) counts.set(v, counts.get(v) + 1);
  // A bubble in a group takes about 4 r^2: the layout packs them less tightly than a
  // hexagonal packing (2 sqrt(3) r^2), as about 78% of the area. A group is a round blob, or a
  // band as deep as the view (less a margin) when a blob that size would not fit
  const depth = Math.max(2 * r, across - 4 * r);
  const areas = values.map(v => Math.PI * r * r / 0.78 * counts.get(v));
  const sum = list => list.reduce((a, b) => a + b, 0);
  let room = areas.map(area => Math.max(2 * Math.sqrt(area / Math.PI), area / depth) + 2 * r);
  // Short of room for round groups, each is held to a band across the axis, and spreads
  // across it (mount() pulls harder along the axis then)
  const squeezed = sum(room) > length;
  if (squeezed) room = areas.map(area => Math.max(2 * r, area / depth) + 2 * r);
  const total = sum(room);
  const scale = total > length ? length / total : 1;
  const gap = total > length ? 0 : (length - total) / (values.length + 1);
  const middles = new Map();
  let at = gap;
  values.forEach((v, i) => {
    middles.set(v, at + room[i] * scale / 2);
    at += room[i] * scale + gap;
  });
  return Object.assign(/** @param {any} v */ v => middles.has(v) ? middles.get(v) : length / 2, { squeezed });
}

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const pane = $('.left-pane');
  const svg = d3.select($('.bubbles'));
  let width = 0, height = 0, bubbles = [];
  // The circles, kept rather than searched for on each tick of the layout
  let circles = svg.selectAll('circle');

  const simulation = d3.forceSimulation()
    .velocityDecay(0.2)
    .on('tick', () => {
      passThrough();
      keepInView();
      circles.attr('cx', d => d.x).attr('cy', d => d.y);
      followGroups();
      ringMatch();
    });

  // The view's edges are walls: when the groups need more room than there is, the outer
  // ones press against them rather than going out of sight (#512)
  // (Clear of the headers: the x axis's along the top, the y axis's down the left)
  const HEADERS = 60;
  function keepInView() {
    if (!(width > 0 && height > 0)) return;
    const r = radius();
    const left = headers.y ? HEADERS + r : r, top = headers.x ? HEADERS + r : r;
    for (const b of bubbles) {
      b.x = Math.max(left, Math.min(width - r, b.x));
      b.y = Math.max(top, Math.min(height - r, b.y));
    }
  }

  // The bubbles' radius: the size setting, or by default one at which they
  // pack a circle about half the view's height. The size slider shows it.
  const sizeInput = $('[data-setting="bubble-size"]');
  function radius() {
    const size = settings.get('bubble-size');
    if (size) return size;
    const fit = 0.33 * Math.min(width, height) * Math.sqrt(0.6 / Math.max(bubbles.length, 1)) - 1;
    return Math.round(Math.max(2, Math.min(30, fit)) * 10) / 10;
  }
  // They don't overlap, whatever their size
  const collide = d3.forceCollide().iterations(4);
  simulation.force('collide', collide);
  function resizeBubbles() {
    const r = radius();
    circles.attr('r', r);
    collide.radius(r + 1);
    sizeInput.value = r;
  }

  // When the groups move, bubbles pass through each other on the way to their own, and push
  // each other apart only as they arrive (#512): otherwise a big group stood in the way, and
  // a smaller group's bubbles caught in it stayed there, held by those around them. The
  // collisions come back over the first quarter of the layout's cooling
  let passing = false;
  function passThrough() {
    if (!passing) return;
    const settled = Math.min(1, Math.max(0, (0.8 - simulation.alpha()) / 0.4));
    collide.strength(settled);
    if (settled === 1) passing = false;
  }

  // A bubble per visible node, keeping the places of those already drawn. New ones start at
  // their own group's place (group() puts them there)
  function update() {
    const before = new Map(bubbles.map(b => [b._id, b]));
    bubbles = MT.getVisibleNodes().map(d => {
      const old = before.get(d._id);
      return old ? { _id: d._id, node: d, x: old.x, y: old.y } : { _id: d._id, node: d, x: width / 2, y: height / 2, fresh: true };
    });
    circles = svg.selectAll('circle')
      .data(bubbles, b => b._id)
      .join(enter => enter.append('circle')
        .attr('stroke-width', 2)
        .attr('cx', b => b.x)
        .attr('cy', b => b.y)
        .on('click', (event, b) => {
          b.node.selected = !b.node.selected;
          events.emit('node-selection-change', 'bubbles');
        }));
    simulation.nodes(bubbles);
    resizeBubbles();
    setColors();
    group();
  }

  // The search's current match (#654): every bubble is in view already, so its bubble is only
  // ringed, and the ring follows it as the layout moves. A node not drawn (hidden) has none.
  let matchId = null;
  function ringMatch() {
    const b = matchId === null ? null : bubbles.find(b => String(b._id) === matchId);
    if (!b || !b.node.selected) return removeRing(svg.node());
    placeRing(svg.node(), b.x, b.y, radius());
  }
  function showMatch(id) {
    matchId = id;
    ringMatch();
  }

  function setColors() {
    const variable = settings.get('node-color-variable'), color = settings.get('node-color'), selected = settings.get('selected-color');
    circles
      .attr('stroke', b => b.node.selected ? selected : '#ffffff')
      .attr('fill', b => variable === 'None' ? color : ctx.temp.style.nodeColorMap(b.node[variable]));
    ringMatch();
  }

  // The headers of each grouped axis, and their values' places
  const headers = { x: null, y: null };

  // Each axis spreads the bubbles over the values of its variable, labelled,
  // or pulls them to the middle
  function group() {
    const fields = { x: settings.get('bubble-x'), y: settings.get('bubble-y') };
    const grouped = axis => !!fields[axis] && fields[axis] !== 'None';
    const valuesOf = axis => {
      const field = fields[axis];
      const values = Array.from(new Set(bubbles.map(b => b.node[field])));
      if (values.every(v => typeof v === 'number')) values.sort((a, b) => axis === 'x' ? a - b : b - a);
      else values.sort();
      return values;
    };
    const values = { x: grouped('x') ? valuesOf('x') : [], y: grouped('y') ? valuesOf('y') : [] };
    /** @type {[string, number, number][]} */ ([['x', width, height], ['y', height, width]]).forEach(([axis, length, across]) => {
      const field = fields[axis];
      const label = svg.select(`.${axis}-label`);
      const force = axis === 'x' ? d3.forceX() : d3.forceY();
      if (!grouped(axis)) {
        label.text('');
        svg.selectAll(`.${axis}title`).remove();
        headers[axis] = null;
        simulation.force(axis, force.strength(0.03)[axis](length / 2));
        return;
      }
      label.text(MT.titleize(field));
      const other = values[axis === 'x' ? 'y' : 'x'].length;
      // (Less the other axis's headers, across; and this axis's headers stay clear of its start)
      const start = grouped(axis === 'x' ? 'y' : 'x') ? HEADERS : 0;
      const room = placesOf(values[axis], bubbles.map(b => b.node[field]), length - start,
        (across - (grouped(axis) ? HEADERS : 0)) / Math.max(1, other), radius() + 1);
      const place = Object.assign(/** @param {any} v */ v => start + room(v), { squeezed: room.squeezed });
      const titles = svg.selectAll(`.${axis}title`)
        .data(values[axis])
        .join('text')
        .attr('class', `${axis}title`)
        .attr('text-anchor', 'middle')
        .text(v => v);
      headers[axis] = { field, titles, place };
      placeHeaders(axis, v => place(v));
      // (Held harder to its place when the groups are squeezed into bands, so they spread across)
      simulation.force(axis, force.strength(place.squeezed ? 0.2 : 0.03)[axis](b => place(b.node[field])));
    });
    // New bubbles start at their own groups' places, a little apart
    bubbles.filter(b => b.fresh).forEach(b => {
      b.x = (headers.x ? headers.x.place(b.node[headers.x.field]) : width / 2) + (Math.random() - 0.5) * 20;
      b.y = (headers.y ? headers.y.place(b.node[headers.y.field]) : height / 2) + (Math.random() - 0.5) * 20;
      delete b.fresh;
    });
    simulation.force('charge', d3.forceManyBody().strength(-settings.get('bubble-charge')));
    passing = true;
    collide.strength(0);
    heat(1);
  }

  function placeHeaders(axis, at) {
    headers[axis].titles.each(function (v) {
      const title = d3.select(this), p = at(v);
      if (axis === 'x') title.attr('x', p).attr('y', 50).attr('transform', null);
      else title.attr('x', 50).attr('y', p).attr('transform', `rotate(270, 50, ${p})`);
    });
  }

  // Each header stays over (or beside) its group as it settles, where its bubbles are rather
  // than where they were sent: a big group can push its neighbours a little aside (#512)
  function followGroups() {
    for (const axis of ['x', 'y']) {
      const header = headers[axis];
      if (!header) continue;
      const sums = new Map();
      for (const b of bubbles) {
        const v = b.node[header.field], s = sums.get(v) || [0, 0];
        s[0] += b[axis];
        s[1]++;
        sums.set(v, s);
      }
      placeHeaders(axis, v => {
        const s = sums.get(v);
        return s ? s[0] / s[1] : header.place(v);
      });
    }
  }

  // Starts the layout moving; with reduced motion preferred it is settled at once
  function heat(alpha) {
    simulation.alpha(alpha);
    if (MT.reducedMotion()) {
      simulation.stop();
      // (A tick at a time: tick() sends no events, and collisions come back as it cools)
      for (let i = 0; i < 300; i++) {
        simulation.tick();
        passThrough();
        keepInView();
      }
      circles.attr('cx', d => d.x).attr('cy', d => d.y);
      followGroups();
      ringMatch();
    } else {
      simulation.restart();
    }
  }

  function resize() {
    width = MT.viewWidth(root);
    height = root.clientHeight;
    svg.attr('width', width).attr('height', height);
    svg.select('.x-label').attr('x', width / 2);
    svg.select('.y-label').attr('x', 20).attr('y', height / 2).attr('transform', `rotate(270, 20, ${height / 2})`);
    resizeBubbles();
    group();
  }

  function setBackground() {
    paintBackground(svg.node(), settings.get('background-color'), { textProperty: 'fill', textColor: settings.get('background-color-contrast') });
  }

  MT.paneToggle($('.settings-toggle'), pane, false, { beside: svg.node(), resize });
  MT.svgExport(root, () => {
    hideRingForExport(svg.node());
    return svg.node();
  }, settings);

  const stop = [
    MTBind(pane, settings),
    settings.subscribe(['bubble-x', 'bubble-y', 'bubble-charge'], group),
    settings.subscribe('bubble-size', () => {
      resizeBubbles();
      heat(0.3);
    }),
    events.on('background-color-change', setBackground),
    ...['node-color-change', 'selected-color-change', 'node-selection-change'].map(type => events.on(type, setColors)),
    ...['node-visibility-change', 'cluster-visibility-change'].map(type => events.on(type, update)),
    onSearchMatch(events, showMatch)
  ];
  width = MT.viewWidth(root);
  height = root.clientHeight;
  update();
  resize();
  setBackground();

  return {
    // The page's floating panels this view shows (see MT.placePanels)
    panels: ['node-colors'],
    resize,
    destroy() {
      stop.forEach(fn => fn());
      simulation.stop();
    }
  };
}

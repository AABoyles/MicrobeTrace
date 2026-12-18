// @ts-check
// The heatmap view, loaded as an ES module by src/views.js (#339). Library globals (d3, XLSX)
// stay globals; MT comes from ctx.

import { MTBind } from '../src/binder.js';
import * as intl from '../src/format.js';
import { clusterOrder, treeOrder, similarityOrder } from '../workers/heatmap-order.js';

// The settings each open copy of this view keeps to itself (#365)
export const settingsPrefix = 'heatmap-';

const MISSING = '#d0d0d0';
// The matrix is drawn as a picture of a pixel a cell, which is quick to make up to
// about this many nodes
const MAX_NODES = 3000;
const ids = list => list.map(String);

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const plot = $('.heatmap-plot');
  const pane = $('.left-pane');
  const svg = d3.select(plot).append('svg').attr('class', 'heatmap-svg').attr('font-family', 'sans-serif').attr('hidden', '');
  const note = document.createElement('p');
  note.className = 'heatmap-note';
  note.hidden = true;
  plot.append(note);

  // The distance matrix and its labels as last drawn, for export; and the least and
  // greatest distances in it
  let labels = [], matrix = new Float64Array(0), extent = [0, 1], missing = false;
  // The link field the matrix shows (#376)
  let shown = '';
  // Where its cells are in the view
  let area = null;
  // The cells are drawn on this canvas, which place() puts in the view's SVG. A canvas takes
  // its pixels as they are; a PNG of them, as before, was encoded on every repaint (#620).
  const cellCanvas = document.createElement('canvas');
  // The matrix is computed in a worker, shown in the view as it is (#293)
  const computing = MT.viewComputing(root, 'the distance matrix');

  const hasSize = () => MT.viewWidth(root) > 0 && root.clientHeight > 0;

  // The link field to show: the one chosen, if the data still has it, or else the network's own
  // distance metric (#376)
  function variable() {
    const chosen = settings.get('heatmap-variable');
    return chosen && MT.numericLinkFields().includes(chosen) ? chosen : settings.get('link-sort-variable');
  }

  // The variable menu: the default, then every number field of the links (#376)
  function fillVariables() {
    const select = $('[data-setting="heatmap-variable"]');
    const option = document.createElement('option');
    option.value = '';
    option.textContent = `Network distance (${MT.titleize(settings.get('link-sort-variable'))})`;
    select.replaceChildren(option);
    MT.fillSelect(select, MT.numericLinkFields(), { append: true });
    select.value = settings.get('heatmap-variable');
    if (select.value !== settings.get('heatmap-variable')) select.value = '';
  }

  // The positions of the nodes in the order the Order setting names, or null for as loaded (#375).
  // Similarity is worked out in a worker when there are enough nodes to take a while.
  async function orderOf(dm, rowLabels, scope) {
    const method = settings.get('heatmap-order'), n = rowLabels.length;
    if (method === 'cluster') return clusterOrder(dm, n, ctx.session.data.nodes.map(d => d.cluster));
    if (method === 'tree') {
      if (!ctx.temp.tree) await MT.computeTree({ scope, holder: root });
      return ctx.temp.tree ? treeOrder(ctx.temp.tree, rowLabels) : null;
    }
    if (method === 'similarity') {
      if (n < 300) return similarityOrder(dm, n);
      const copy = dm.slice();
      const reply = await MT.runWorker('workers/heatmap-order.js', { matrix: copy, n }, { transfer: [copy.buffer], name: 'The heatmap order', scope });
      return Array.from(reply.order);
    }
    return null;
  }

  function draw() {
    // A view in a background tab has no size; it draws when it's shown
    if (!hasSize()) return;
    // Too many nodes: say so where the heatmap would be
    const tooLarge = MT.dmTooLargeMessage(MAX_NODES);
    if (tooLarge) {
      computing.stop();
      labels = [];
      matrix = new Float64Array(0);
      svg.attr('hidden', '');
      note.textContent = tooLarge;
      note.hidden = false;
      return;
    }
    // (A draw that starts while another waits replaces it: see MT.viewComputing)
    const rowLabels = MT.getDMLabels();
    const field = variable();
    computing.run(async (scope, onProgress) => {
      // (The view holds the matrix until it closes, #619)
      const dm = await MT.getDM(MAX_NODES, { scope, onProgress, metric: field, holder: root });
      return { dm, order: await orderOf(dm, rowLabels, scope) };
    }, ({ dm: raw, order }) => {
      let dm = raw;
      shown = field;
      labels = rowLabels;
      if (order) {
        const n = order.length;
        dm = new Float64Array(n * n);
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) dm[i * n + j] = raw[order[i] * n + order[j]];
        labels = order.map(i => rowLabels[i]);
      }
      matrix = dm;
      note.hidden = true;
      // Pairs without a distance show the grey behind the cells, said in a note.
      // (Saturated distances are Infinity, and take the highest color.)
      let low = Infinity, high = -Infinity;
      missing = false;
      for (let i = 0; i < dm.length; i++) {
        const v = dm[i];
        if (v !== v) missing = true;
        else if (v !== Infinity && v !== -Infinity) {
          if (v < low) low = v;
          if (v > high) high = v;
        }
      }
      extent = low <= high ? [low, high] : [0, 1];
      paint();
      place();
    });
  }

  // The color at each of 256 steps from the smallest distance to the largest
  function palette() {
    const scale = d3.scaleLinear([0, 127.5, 255], ['low', 'medium', 'high'].map(level => settings.get('heatmap-color-' + level)));
    return d3.range(256).map(i => (d3.color(scale(i)) || d3.color(MISSING)).rgb());
  }

  // Draws the matrix on the canvas, from its first row down, with its missing cells clear
  function paint() {
    const n = labels.length;
    if (!n) return;
    cellCanvas.width = cellCanvas.height = n;
    const context = cellCanvas.getContext('2d'), image = context.createImageData(n, n), pixels = new Uint32Array(image.data.buffer);
    // (The bytes of a pixel are red, green, blue and alpha in order, on every
    // machine browsers run on)
    const colors = Uint32Array.from(palette(), c => (255 << 24 | Math.round(c.b) << 16 | Math.round(c.g) << 8 | Math.round(c.r)) >>> 0);
    const [low, high] = extent, per = high > low ? 255 / (high - low) : 0;
    for (let i = 0; i < matrix.length; i++) {
      const v = matrix[i];
      if (v === v) pixels[i] = colors[v >= high && per ? 255 : v <= low ? 0 : Math.round((v - low) * per)];
    }
    context.putImageData(image, 0, 0);
  }

  // Draws the axes and the color scale for the view's size, around the cells
  function place() {
    const n = labels.length;
    if (!hasSize() || !n) return;
    const width = MT.viewWidth(root), height = root.clientHeight;
    const showLabels = settings.get('heatmap-axislabels-show') === true;
    const names = ids(labels);
    const room = showLabels ? Math.min(150, 7 * d3.max(names, name => name.length) + 20) : 20;
    const metric = MT.titleize(shown);
    area = {
      left: room, top: 55,
      width: Math.max(10, width - room - 110 - MT.dockRoom(root)),
      height: Math.max(10, height - 55 - (showLabels ? room * 0.75 + 10 : 20)),
      invertX: settings.get('heatmap-invertX') === true, invertY: settings.get('heatmap-invertY') === true
    };
    const { left, top } = area;
    svg.selectAll('*').remove();
    svg.attr('width', width).attr('height', height).attr('hidden', null).style('color', settings.get('background-color-contrast'));
    plot.style.background = settings.get('background-color');

    svg.append('rect').attr('x', left).attr('y', top).attr('width', area.width).attr('height', area.height).attr('fill', MISSING);
    // The cells: the canvas in a foreignObject, so the SVG keeps its `cells` element. Pointer
    // events pass through to the SVG, which answers for the whole plot.
    const cells = svg.append('foreignObject').attr('class', 'cells').attr('x', left).attr('y', top)
      .attr('width', area.width).attr('height', area.height).attr('pointer-events', 'none');
    cells.node().append(cellCanvas);
    // The canvas is drawn from its first row down, and the first row is at the bottom, unless
    // inverted: so the flips are CSS transforms about the middle of the canvas
    Object.assign(cellCanvas.style, {
      // (Layout, not visibility: a block canvas leaves no line-height gap below it, #694)
      // eslint-disable-next-line no-restricted-syntax
      display: 'block', width: '100%', height: '100%', pointerEvents: 'none',
      transform: `scale(${area.invertX ? -1 : 1}, ${area.invertY ? 1 : -1})`,
      // Cells larger than a pixel keep their edges
      imageRendering: Math.min(area.width, area.height) >= n ? 'pixelated' : ''
    });

    if (showLabels) {
      const axis = (scale, side, length) => {
        const domain = scale.domain(), every = Math.max(1, Math.ceil(domain.length * 13 / length));
        return side(scale).tickValues(domain.filter((name, i) => i % every === 0)).tickSizeOuter(0)
          .tickFormat(name => name.length > 20 ? name.slice(0, 19) + '…' : name);
      };
      svg.append('g').attr('class', 'axis axis--x').attr('transform', `translate(${left},${top + area.height})`)
        .call(axis(d3.scaleBand(names, area.invertX ? [area.width, 0] : [0, area.width]), d3.axisBottom, area.width))
        .selectAll('.tick text').attr('transform', 'rotate(-45)').attr('text-anchor', 'end').attr('dx', '-0.6em').attr('dy', '0.3em');
      svg.append('g').attr('class', 'axis axis--y').attr('transform', `translate(${left},${top})`)
        .call(axis(d3.scaleBand(names, area.invertY ? [0, area.height] : [area.height, 0]), d3.axisLeft, area.height));
    }

    // The color scale
    const bar = svg.append('g').attr('class', 'color-scale').attr('transform', `translate(${left + area.width + 25},${top + 20})`);
    const barHeight = Math.max(10, area.height - 20);
    bar.selectAll('rect').data(palette()).join('rect').attr('width', 18).attr('height', barHeight / 256 + 0.5)
      .attr('y', (c, i) => barHeight * (255 - i) / 256).attr('fill', c => c + '');
    bar.append('g').attr('transform', 'translate(18,0)')
      .call(d3.axisRight(d3.scaleLinear(extent[0] < extent[1] ? extent : [extent[0], extent[0] + 1], [barHeight, 0])).ticks(Math.max(2, Math.floor(barHeight / 50))));
    bar.append('text').attr('y', -8).attr('font-size', 12).attr('fill', 'currentColor').text(metric);

    if (missing) {
      const key = svg.append('text').attr('class', 'missing-note').attr('x', left + area.width).attr('y', top - 8).attr('text-anchor', 'end')
        .attr('font-size', 12).attr('fill', 'currentColor');
      key.append('tspan').attr('fill', MISSING).text('■');
      key.append('tspan').text(' No ' + (MT.fieldMetric(shown) ? metric : metric.toLowerCase()));
    }
  }

  // SVG can't hold a canvas, so while an SVG export is written the cells' foreignObject is
  // swapped for a picture of them. The picture is encoded then, and not on every repaint (#620).
  let swapped = null;
  const exportSVG = () => {
    const holder = svg.select('.cells');
    if (!holder.empty() && area) {
      const { left, top, width, height, invertX, invertY } = area;
      const image = svg.append('image').attr('class', 'export-cells').attr('width', 1).attr('height', 1).attr('preserveAspectRatio', 'none')
        .attr('transform', `translate(${left + (invertX ? width : 0)},${top + (invertY ? 0 : height)}) ` +
          `scale(${width * (invertX ? -1 : 1)},${height * (invertY ? 1 : -1)})`)
        .style('image-rendering', Math.min(width, height) >= labels.length ? 'pixelated' : null)
        .attr('href', cellCanvas.toDataURL('image/png'));
      swapped = { holder: holder.node(), image: image.node() };
      swapped.holder.replaceWith(swapped.image);
    }
    return svg.node();
  };
  const exportDone = () => {
    if (!swapped) return;
    swapped.image.replaceWith(swapped.holder);
    swapped = null;
  };

  svg.on('pointermove', event => {
    const n = labels.length;
    if (!n || !area) return;
    const [px, py] = d3.pointer(event);
    const fx = (px - area.left) / area.width, fy = 1 - (py - area.top) / area.height;
    if (!(fx >= 0 && fx < 1 && fy >= 0 && fy < 1)) return MT.tooltip(null);
    const column = Math.floor((area.invertX ? 1 - fx : fx) * n), row = Math.floor((area.invertY ? 1 - fy : fy) * n);
    const value = matrix[row * n + column];
    MT.tooltip(value === value ? `${labels[row]} and ${labels[column]}: ${value}` : null, event);
  }).on('pointerleave', () => MT.tooltip(null));

  // A new size needs no new matrix
  const resize = () => labels.length ? place() : draw();

  const table = () => {
    const n = labels.length;
    return [[''].concat(labels)].concat(labels.map((label, i) =>
      [label].concat(Array.from(matrix.subarray(i * n, (i + 1) * n), v => v === v ? v : null))));
  };
  MT.paneToggle($('.settings-toggle'), pane, false, { beside: plot, resize });
  // The PHYLIP choices show only for the PHYLIP format (#313)
  const phylipOptions = root.querySelector('.phylip-options');
  root.querySelector('[name="export-filetype"]').addEventListener('change', e => { phylipOptions.hidden = e.target.value !== 'phylip'; });
  const phylipChoice = name => root.querySelector(`[name="${name}"]`).value;

  // Until the matrix is computed there is nothing to write: say so, rather than save an empty
  // file (as the CSV and Excel exports did, #180)
  const noMatrix = () => {
    if (labels.length) return false;
    MT.toast.error('There is no distance matrix to export yet.');
    return true;
  };

  MT.svgExport(root, exportSVG, settings, {
    // The distances as the view has them, for the nodes shown, under the distance metric the
    // Files settings name. Names that had to change, and distances written as nan or inf, are said.
    // (The writers load when an export runs, not with the view (Refs #421))
    phylip: async filename => {
      if (noMatrix()) return;
      const { writeMatrix, describeChanges } = await import('../src/formats/phylip-write.js');
      const strict = phylipChoice('phylip-names') === 'strict';
      const out = writeMatrix(labels, matrix, { layout: phylipChoice('phylip-layout'), strict });
      MT.exportBlob(out.text, 'text/plain', filename + '.phy');
      const notes = [`Saved ${intl.count(labels.length)} nodes' ${MT.titleize(shown)} values.`, describeChanges(out.changed, strict)];
      if (out.special) notes.push(`${intl.count(out.special)} distance${out.special === 1 ? ' is' : 's are'} written as nan (no comparable sites) or inf (saturated); PHYLIP's own programs do not read those.`);
      (out.changed.length || out.special ? MT.toast.warning : MT.toast.success)(notes.filter(Boolean).join(' '));
    },
    // TAXA and DISTANCES blocks (the lower triangle), as SplitsTree reads them (#315). Nexus
    // has no word for a distance that is not a number or infinite, so those are written as
    // missing, and said to be.
    nexus: async filename => {
      if (noMatrix()) return;
      const { writeDistances, describeChanges: nexusChanges } = await import('../src/formats/nexus.js');
      const out = writeDistances(labels, matrix);
      MT.exportBlob(out.text, 'text/plain', filename + '.nex');
      const notes = [`Saved ${intl.count(labels.length)} nodes' ${MT.titleize(shown)} values.`, nexusChanges(out.changed)];
      if (out.special) notes.push(`${intl.count(out.special)} distance${out.special === 1 ? ' has' : 's have'} no comparable sites or ${out.special === 1 ? 'is' : 'are'} saturated, and ${out.special === 1 ? 'is' : 'are'} written as missing ("?").`);
      (out.changed.length || out.special ? MT.toast.warning : MT.toast.success)(notes.filter(Boolean).join(' '));
    },
    csv: filename => {
      if (noMatrix()) return;
      MT.exportBlob(MT.toCSV(table()), 'text/csv', filename + '.csv');
    },
    xlsx: async filename => {
      if (noMatrix()) return;
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(table()), 'Distances');
      XLSX.writeFile(workbook, filename + '.xlsx');
    }
  }, exportDone);

  fillVariables();
  const stop = [
    MTBind(pane, settings),
    settings.subscribe(['heatmap-order', 'heatmap-variable'], draw),
    events.on('session-data-change', fillVariables),
    settings.subscribe(['heatmap-invertX', 'heatmap-invertY', 'heatmap-axislabels-show'], place),
    settings.subscribe(['heatmap-color-high', 'heatmap-color-medium', 'heatmap-color-low'], () => {
      paint();
      place();
    }),
    events.on('background-color-change', place)
  ];
  draw();

  return {
    resize,
    destroy() {
      stop.forEach(fn => fn());
      computing.destroy();
      MT.tooltip(null);
      // The matrix goes with the last view that holds it (#619)
      MT.releaseDM(root);
    }
  };
}

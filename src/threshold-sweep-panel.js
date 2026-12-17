// @ts-check
// The threshold sweep in Settings > Link Filtering (#452): a chart and a table of the links,
// clusters, largest cluster and singletons at each threshold of a range, the current one
// marked, and a click on either setting the threshold. It sits under the threshold's
// histogram, where the threshold is chosen, rather than in a view of its own: it answers
// "which threshold?", and a view would be one more thing to find and keep open beside
// the dialog. It is computed (in a worker, src/threshold-sweep.js) only while it is open,
// and that module is loaded the first time it opens, so it isn't in the app shell (#356).
import { debounce } from './debounce.js';
import * as intl from './format.js';

const WIDTH = 560, HEIGHT = 160, MARGIN = { top: 8, right: 8, bottom: 22, left: 44 };

/**
 * The swept threshold nearest a value (the first, when two are as near; the first row if none are)
 * @param {{ threshold: number }[]} rows
 * @param {number} at
 */
export function nearestRow(rows, at) {
  let best = rows[0];
  rows.forEach(r => { if (Math.abs(r.threshold - at) < Math.abs(best.threshold - at)) best = r; });
  return best;
}

/**
 * The chart's accessible name: where the curves start and end (#616, moved out for tests)
 * @param {any[]} rows
 * @param {(v: number) => string} fmt
 */
export function chartLabel(rows, fmt) {
  const first = rows[0], end = rows[rows.length - 1];
  return `Threshold sweep chart: from ${fmt(first.threshold)} to ${fmt(end.threshold)}, clusters go from ${fmt(first.clusters)} to ${fmt(end.clusters)}, the largest cluster from ${fmt(first.largest_cluster)} to ${fmt(end.largest_cluster)} nodes, and singletons from ${fmt(first.singletons)} to ${fmt(end.singletons)}.`;
}

/**
 * The line under the table: what was swept, and what the counts leave out
 * @param {any} result
 * @param {(v: number) => string} fmt
 */
export function sweepNotes(result, fmt) {
  const notes = [`${fmt(result.nodes)} nodes, filtered on ${result.field}${result.pruned ? ', pruned (' + (result.pruned === 'mst' ? 'MST' : 'nearest neighbor') + ')' : ''}.`];
  if (result.unmeasured) notes.push(`${fmt(result.unmeasured)} link${result.unmeasured === 1 ? ' has' : 's have'} no distance and count at every threshold.`);
  if (result.storedUpTo != null) notes.push(`Only links up to ${fmt(result.storedUpTo)} were kept, so the counts above it are too low.`);
  return notes.join(' ');
}

export function installThresholdSweepPanel(MT, _env) {
  const settings = MT.settings, events = MT.events;
  const byId = id => document.getElementById(id);
  const box = /** @type {HTMLDetailsElement | null} */ (byId('threshold-sweep'));
  if (!box) return;
  const chart = byId('threshold-sweep-chart'), status = byId('threshold-sweep-status');
  const body = byId('threshold-sweep-table').querySelector('tbody');
  const session = () => /** @type {any} */ (self).session;
  const hasData = () => !!(session() && session().data.nodes.length);
  let last = null, x = null, run = 0;

  const fmt = v => intl.number(v, { maximumFractionDigits: 10 });
  const setThreshold = t => settings.set('link-threshold', t);

  // The empty boxes show the range they stand for
  const sweeper = () => import('./threshold-sweep.js');
  let loaded = null;
  const showPlaceholders = () => {
    if (!loaded) return;
    const auto = hasData() ? loaded.automaticRange(MT, session(), settings.get('link-sort-variable')) : null;
    ['from', 'to', 'step'].forEach(k => { /** @type {HTMLInputElement} */ (byId('threshold-sweep-' + k)).placeholder = auto ? String(auto[k]) : ''; });
  };

  const mark = () => {
    const t = Number(settings.get('link-threshold'));
    d3.select(chart).select('line.threshold-mark')
      .attr('x1', x ? x(t) : -10).attr('x2', x ? x(t) : -10)
      .attr('visibility', x && t >= x.domain()[0] && t <= x.domain()[1] ? 'visible' : 'hidden');
    Array.from(body.rows).forEach(row => {
      const current = Number(row.dataset.threshold) === t;
      row.classList.toggle('table-active', current);
      if (current) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    });
  };

  const draw = result => {
    const rows = result.rows;
    chart.replaceChildren();
    const svg = d3.select(chart).attr('viewBox', `0 0 ${WIDTH} ${HEIGHT}`).attr('preserveAspectRatio', 'none');
    x = d3.scaleLinear().domain([rows[0].threshold, rows[rows.length - 1].threshold || 1]).range([MARGIN.left, WIDTH - MARGIN.right]);
    const top = d3.max(rows, r => Math.max(r.clusters, r.largest_cluster, r.singletons)) || 1;
    const y = d3.scaleLinear().domain([0, top]).nice().range([HEIGHT - MARGIN.bottom, MARGIN.top]);
    svg.append('g').attr('transform', `translate(0,${HEIGHT - MARGIN.bottom})`).call(d3.axisBottom(x).ticks(6));
    svg.append('g').attr('transform', `translate(${MARGIN.left},0)`).call(d3.axisLeft(y).ticks(4));
    [['clusters', 'sweep-clusters'], ['largest_cluster', 'sweep-largest'], ['singletons', 'sweep-singletons']].forEach(([key, cls]) => {
      svg.append('path').datum(rows).attr('class', 'sweep-line ' + cls)
        .attr('d', d3.line().x(r => x(r.threshold)).y(r => y(r[key])));
    });
    svg.append('line').attr('class', 'threshold-mark').attr('y1', MARGIN.top).attr('y2', HEIGHT - MARGIN.bottom);
    // A click sets the threshold to the swept one nearest it
    svg.on('click', event => {
      const at = x.invert(d3.pointer(event, chart)[0]);
      setThreshold(nearestRow(rows, at).threshold);
    });
    chart.setAttribute('aria-label', chartLabel(rows, fmt));

    // The table: built from elements, as the values are numbers but the habit holds
    body.replaceChildren(...rows.map(r => {
      const tr = document.createElement('tr');
      tr.dataset.threshold = String(r.threshold);
      const cell = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-link btn-sm p-0';
      button.textContent = fmt(r.threshold);
      button.setAttribute('aria-label', 'Use link threshold ' + fmt(r.threshold));
      button.addEventListener('click', () => setThreshold(r.threshold));
      cell.append(button);
      tr.append(cell);
      [r.links, r.clusters, r.largest_cluster, r.singletons].forEach(v => {
        const td = document.createElement('td');
        td.textContent = fmt(v);
        tr.append(td);
      });
      return tr;
    }));
    mark();

    status.textContent = sweepNotes(result, fmt);
  };

  const clear = text => {
    chart.replaceChildren();
    x = null;
    body.replaceChildren();
    last = null;
    status.textContent = text;
  };

  const update = () => {
    showPlaceholders();
    if (!box.open) return;
    if (!hasData()) return clear('Load data to see the sweep.');
    const mine = ++run;
    status.textContent = 'Computing the sweep...';
    sweeper().then(module => {
      loaded = module;
      showPlaceholders();
      return module.runThresholdSweep(MT, session(), {});
    }).then(result => {
      if (mine !== run) return;
      last = result;
      draw(result);
    }, error => {
      if (mine !== run) return;
      clear("Couldn't compute the sweep: " + ((error && error.message) || error));
    });
  };
  const soon = debounce(update, 150);

  box.addEventListener('toggle', () => { if (box.open) update(); });
  settings.subscribe(['link-sort-variable', 'link-prune', 'threshold-sweep-from', 'threshold-sweep-to', 'threshold-sweep-step'], soon);
  settings.subscribe('link-threshold', () => { showPlaceholders(); mark(); });
  // Pruning flags and new data arrive with the network's next redraw (the sweep is kept
  // while the graph hasn't changed, so this costs nothing when it hasn't)
  events.on('link-visibility-change', soon);
  events.on('session-loaded', soon);

  byId('threshold-sweep-export').addEventListener('click', () => {
    const save = result => MT.exportBlob(MT.toCSV(result.rows), 'text/csv', 'threshold_sweep.csv');
    if (last) return save(last);
    if (!hasData()) return MT.toast.warning('Load data to export the sweep.');
    sweeper().then(module => module.runThresholdSweep(MT, session(), {})).then(save, error => MT.toast.error("Couldn't compute the sweep: " + error.message));
  });
}

// @ts-check
// The Network Statistics view (#572), loaded as an ES module by src/views.js. It describes the
// visible network (the nodes shown and the links between them) in four sections: a summary, the
// degree distribution, each node's centrality and each cluster's figures. Counts, degrees and
// densities are worked out here at once; betweenness, closeness, path lengths, diameters,
// eigenvector, PageRank and the clustering coefficient in a worker (workers/network-statistics.js),
// with progress and a Stop. On a large network an estimate from a sample of the nodes comes first
// and the exact values replace it. Everything is worked out again when the visible network
// changes (the threshold, a filter, a cluster hidden).
//
// Each per-node measure can be written to the nodes as a field (setting network-statistics-fields,
// saved with the session) through MT.session.setNodeValues, so Color By, Size By, the node filters
// and the Table can use it; it is written again with each new result while the view is open.
// Library globals (XLSX) stay globals; MT and the session come from ctx.
import * as intl from '../src/format.js';
import { plural } from '../src/format.js';
import { createTable } from '../src/table.js';
import { networkFromGraph, networkOfNodes } from '../src/network-algorithms.js';
import { toCSR, quickStatistics, clusterDiameters } from '../workers/network-statistics.js';

// Above this many connected nodes, an estimate from SAMPLE_SOURCES of them is shown first
export const SAMPLE_ABOVE = 1500;
export const SAMPLE_SOURCES = 150;

// The per-node measures, the field each is written to, and how it is shown
export const MEASURES = [
  { key: 'degree', title: 'Degree', field: 'network_degree' },
  { key: 'betweenness', title: 'Betweenness', field: 'network_betweenness' },
  { key: 'closeness', title: 'Closeness', field: 'network_closeness' },
  { key: 'eigenvector', title: 'Eigenvector', field: 'network_eigenvector' },
  { key: 'pageRank', title: 'PageRank', field: 'network_pagerank' },
  { key: 'clustering', title: 'Clustering Coefficient', field: 'network_clustering' }
];

const SVG = 'http://www.w3.org/2000/svg';
const fixed = (value, digits = 4) => value === null || value === undefined || Number.isNaN(value) ? '' : intl.number(value, { maximumFractionDigits: digits });
const rounded = (value, digits = 6) => value === null || value === undefined || !Number.isFinite(value) ? null : +value.toFixed(digits);

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;
  const $ = selector => root.querySelector(selector);
  const status = $('.network-statistics-status'), progress = /** @type {HTMLProgressElement} */ ($('.network-statistics-progress'));
  const stopButton = /** @type {HTMLButtonElement} */ ($('.network-statistics-stop'));

  // What is shown: the visible nodes, the quick figures, and the worker's result once it comes
  let nodes = [], quick = null, heavy = null, key = '', stale = true, scope = null;

  const outline = (tr, selected) => {
    tr.classList.toggle('mt-table-outlined', selected);
    if (selected) tr.style.setProperty('--mt-table-outline', settings.get('selected-color'));
    else tr.style.removeProperty('--mt-table-outline');
  };
  const selectionChanged = () => {
    nodeTable.refresh();
    clusterTable.refresh();
    events.emit('node-selection-change', 'network_statistics');
  };

  const degreeTable = createTable($('.network-statistics-degree-table'), {
    maxHeight: '16rem', placeholder: 'No nodes are shown.',
    columns: [
      { title: 'Degree', field: 'degree', align: 'right' },
      { title: 'Nodes', field: 'count', align: 'right' },
      { title: 'Share', field: 'share', align: 'right', format: value => intl.percent(value) }
    ]
  });

  const measureColumn = ({ key, title }) => ({ title, field: key, align: /** @type {'right'} */ ('right'), format: value => key === 'degree' ? String(value) : fixed(value, 6) });
  const nodeTable = createTable($('.network-statistics-node-table'), {
    maxHeight: '24rem', placeholder: 'No nodes are shown.',
    sort: { field: 'betweenness', dir: 'desc' },
    columns: [
      { title: 'ID', field: 'id' },
      { title: 'Cluster', field: 'cluster', align: 'right' },
      ...MEASURES.map(measureColumn)
    ],
    isSelected: row => !!row.node.selected,
    decorate: (tr, row) => outline(tr, !!row.node.selected),
    onRowClick: (e, row) => {
      row.node.selected = !row.node.selected;
      selectionChanged();
    }
  });

  const clusterTable = createTable($('.network-statistics-cluster-table'), {
    maxHeight: '20rem', placeholder: 'No clusters are shown.',
    sort: { field: 'nodes', dir: 'desc' },
    columns: [
      { title: 'Cluster', field: 'cluster', align: 'right' },
      { title: 'Nodes', field: 'nodes', align: 'right' },
      { title: 'Links', field: 'links', align: 'right' },
      { title: 'Density', field: 'density', align: 'right', format: value => fixed(value) },
      { title: 'Mean Degree', field: 'meanDegree', align: 'right', format: value => fixed(value, 2) },
      { title: 'Diameter', field: 'diameter', align: 'right', format: value => value === null ? '' : String(value) }
    ],
    isSelected: row => row.members.length > 0 && row.members.every(node => node.selected),
    decorate: (tr, row) => outline(tr, row.members.length > 0 && row.members.every(node => node.selected)),
    // Selects the cluster's nodes, or deselects them when all of them are selected
    onRowClick: (e, row) => {
      const all = row.members.every(node => node.selected);
      row.members.forEach(node => { node.selected = !all; });
      selectionChanged();
    }
  });

  // The checkboxes that write each measure to the nodes
  const fieldset = $('.network-statistics-fields');
  MEASURES.forEach(({ key, title, field }) => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = field;
    box.dataset.measure = key;
    label.append(box, ' ' + title);
    label.title = 'Write each node\'s ' + title.toLowerCase() + ' to the field ' + field;
    fieldset.append(label);
  });
  const boxes = () => /** @type {HTMLInputElement[]} */ (Array.from(fieldset.querySelectorAll('input')));
  const written = () => /** @type {string[]} */ ((settings.get('network-statistics-fields') || []).filter(f => MEASURES.some(m => m.field === f)));
  const showFields = () => { const on = written(); boxes().forEach(box => { box.checked = on.includes(box.value); }); };
  fieldset.addEventListener('change', event => {
    const box = /** @type {HTMLInputElement} */ (event.target);
    const on = written().filter(f => f !== box.value);
    if (box.checked) {
      // A field a file loaded is the user's: it isn't overwritten
      if (ctx.session.data.nodeFields.includes(box.value)) {
        box.checked = false;
        MT.toast.error('The nodes already have a field named ' + box.value + ', so it was not replaced.');
        return;
      }
      on.push(box.value);
    }
    settings.set('network-statistics-fields', on);
  });
  // The fields as the setting has them (a checkbox, a tool or a loaded session): those chosen
  // written, and those it named before and names no longer taken away (only those: a field of the
  // same name that a file loaded is left alone)
  let before = written();
  function syncFields() {
    showFields();
    const on = written();
    const off = before.filter(f => !on.includes(f) && ctx.session.data.nodeFields.includes(f));
    before = on;
    if (off.length) {
      MT.session.removeNodeFields(...off);
      if (MT.fillFieldMenus) MT.fillFieldMenus();
    }
    writeFields(on);
  }

  // A node's value of a measure: from the worker's result, or null before it comes
  const valueOf = (measure, i) => {
    if (measure === 'degree') return quick ? quick.degree[i] : null;
    return heavy ? heavy[measure][i] : null;
  };
  // Writes the fields named (all those chosen, by default) to the nodes: the hidden ones get none
  function writeFields(fields = written()) {
    if (!quick || !fields.length) return;
    const at = new Map(nodes.map((node, i) => [node, i]));
    fields.forEach(field => {
      const measure = MEASURES.find(m => m.field === field);
      // (A measure from the worker keeps its last values until the new ones come)
      if (!measure || (measure.key !== 'degree' && !heavy)) return;
      MT.session.setNodeValues(field, node => at.has(node) ? rounded(valueOf(measure.key, at.get(node)), 8) : null);
    });
    if (MT.fillFieldMenus) MT.fillFieldMenus();
  }

  // The summary, as label and value pairs; estimates say so
  function summaryRows() {
    if (!quick) return [];
    const estimated = heavy && !heavy.exact ? ' (estimated)' : '';
    const later = heavy ? '' : 'working it out...';
    const ds = quick.degreeSummary;
    return [
      ['Nodes', intl.count(quick.nodes)],
      ['Links', intl.count(quick.links)],
      ['Density', fixed(quick.density, 6)],
      ['Mean degree', fixed(quick.meanDegree, 2)],
      ['Median degree', fixed(ds.median, 1)],
      ['Highest degree', ds.max === null ? '' : intl.count(ds.max)],
      ['Nodes with no links', intl.count(quick.isolated)],
      ['Components', intl.count(quick.components)],
      ['Largest component', intl.count(quick.largestComponent) + (quick.largestComponent === 1 ? ' node' : ' nodes')],
      ['Clustering coefficient (mean of the nodes\')', heavy ? fixed(heavy.averageClustering) : later],
      ['Average path length', heavy ? (heavy.averagePathLength === null ? 'no connected pairs' : fixed(heavy.averagePathLength, 3) + estimated) : later],
      ['Diameter', heavy ? (heavy.diameter === null ? 'no connected pairs' : intl.count(heavy.diameter) + (heavy.exact ? '' : ' (at least)')) : later]
    ];
  }

  function drawSummary() {
    const list = $('.network-statistics-summary');
    list.replaceChildren();
    summaryRows().forEach(([label, value]) => {
      const div = document.createElement('div');
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      div.append(dt, dd);
      list.append(div);
    });
  }

  // The degree histogram, as bars of how many nodes have each degree
  function drawChart() {
    const svg = $('.network-statistics-chart');
    svg.replaceChildren();
    const dist = quick ? quick.degreeSummary.distribution : [];
    const width = Math.max(200, Math.min(600, svg.parentElement.clientWidth - 16 || 400)), height = 160;
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    if (!dist.length) return;
    const maxDegree = dist[dist.length - 1].degree, maxCount = Math.max(...dist.map(d => d.count));
    const left = 36, bottom = 22, plotW = width - left - 8, plotH = height - bottom - 8;
    const band = plotW / (maxDegree + 1);
    const text = (x, y, content, anchor) => {
      const t = document.createElementNS(SVG, 'text');
      t.setAttribute('x', String(x)); t.setAttribute('y', String(y));
      t.setAttribute('text-anchor', anchor);
      t.setAttribute('class', 'network-statistics-axis');
      t.textContent = content;
      svg.append(t);
    };
    dist.forEach(({ degree, count }) => {
      const rect = document.createElementNS(SVG, 'rect');
      const h = plotH * count / maxCount;
      rect.setAttribute('x', String(left + degree * band + band * 0.1));
      rect.setAttribute('y', String(8 + plotH - h));
      rect.setAttribute('width', String(Math.max(1, band * 0.8)));
      rect.setAttribute('height', String(h));
      rect.setAttribute('class', 'network-statistics-bar');
      const title = document.createElementNS(SVG, 'title');
      title.textContent = plural(count, 'node') + ' with ' + plural(degree, 'link');
      rect.append(title);
      svg.append(rect);
    });
    text(left - 4, 16, intl.count(maxCount), 'end');
    text(left - 4, 8 + plotH, '0', 'end');
    text(left + band / 2, height - 6, '0', 'middle');
    text(left + maxDegree * band + band / 2, height - 6, intl.count(maxDegree), 'middle');
    text(left + plotW / 2, height - 6, 'Degree', 'middle');
    svg.setAttribute('aria-label', 'Bar chart of how many nodes have each number of links, from 0 to ' + maxDegree +
      '; most often ' + dist.reduce((a, b) => b.count > a.count ? b : a).degree + '.');
  }

  function nodeRows() {
    return nodes.map((node, i) => {
      const row = { node, id: node._id, cluster: node.cluster };
      MEASURES.forEach(({ key }) => { row[key] = valueOf(key, i); });
      return row;
    });
  }
  function clusterRows() {
    if (!quick) return [];
    const clusterOf = nodes.map(node => node.cluster);
    const diameters = heavy ? clusterDiameters(heavy.eccentricity, clusterOf) : new Map();
    const members = new Map();
    nodes.forEach(node => {
      if (node.cluster === null || node.cluster === undefined) return;
      if (!members.has(node.cluster)) members.set(node.cluster, []);
      members.get(node.cluster).push(node);
    });
    return quick.clusters.map(c => ({ ...c, diameter: diameters.has(c.cluster) ? diameters.get(c.cluster) : null, members: members.get(c.cluster) || [] }));
  }
  function degreeRows() {
    if (!quick) return [];
    return quick.degreeSummary.distribution.map(({ degree, count }) => ({ degree, count, share: quick.nodes ? count / quick.nodes : 0 }));
  }

  function draw() {
    drawSummary();
    drawChart();
    degreeTable.setRows(degreeRows());
    nodeTable.setRows(nodeRows());
    clusterTable.setRows(clusterRows());
  }

  const busy = (text, fraction) => {
    status.textContent = text;
    progress.hidden = fraction === null;
    stopButton.hidden = fraction === null;
    if (fraction !== null) progress.value = Math.round(100 * fraction);
  };

  // The visible network, and a key that changes when it does
  function visibleNetwork() {
    const g = ctx.session.data.graph;
    const shown = ctx.session.data.nodes.filter(d => d.visible !== false);
    let hash = 0;
    shown.forEach(d => { hash = (Math.imul(hash, 31) + (g.index.get('' + d._id) ?? -1)) | 0; });
    const visibleKey = [g.edgeCount, g.visibleVersion, g.visibleCount, shown.length, hash].join(':');
    return { g, shown, visibleKey };
  }

  // Works everything out again, if the visible network has changed (or always, with force)
  let graphSeen = null;
  function compute(force = false) {
    if (MT.viewWidth(root) <= 0) { stale = true; return; }
    stale = false;
    const { g, shown, visibleKey } = visibleNetwork();
    if (!force && g === graphSeen && visibleKey === key) return;
    graphSeen = g;
    key = visibleKey;
    if (scope) scope.cancel();
    nodes = shown;
    const net = networkOfNodes(shown, networkFromGraph(g), d => g.index.get('' + d._id));
    quick = quickStatistics(net, shown.map(d => d.cluster));
    heavy = null;
    draw();
    writeFields();
    const connected = quick.nodes - quick.isolated;
    const run = MT.workScope();
    scope = run;
    const job = (sample, what) => {
      const { offsets, targets } = toCSR(net);
      return MT.runWorker('workers/network-statistics.js', { offsets, targets, sample }, {
        transfer: [offsets.buffer, targets.buffer], name: 'The network statistics', scope: run,
        onProgress: fraction => { if (scope === run) busy(what + ' (' + Math.round(100 * fraction) + '%)...', fraction); }
      });
    };
    const show = result => {
      if (scope !== run) return;
      heavy = result;
      draw();
      writeFields();
    };
    const large = connected > SAMPLE_ABOVE;
    busy(large ? 'Estimating from ' + intl.count(SAMPLE_SOURCES) + ' nodes...' : 'Working out the centralities and path lengths...', 0);
    (large ? job(SAMPLE_SOURCES, 'Estimating from ' + intl.count(SAMPLE_SOURCES) + ' nodes').then(result => {
      show(result);
      if (scope !== run) return null;
      busy('Shown: estimates from ' + intl.count(SAMPLE_SOURCES) + ' of ' + intl.count(connected) + ' connected nodes. Working out the exact values...', 0);
      return job(0, 'Shown: estimates. Working out the exact values');
    }) : job(0, 'Working out the centralities and path lengths')).then(result => {
      if (!result) return;
      show(result);
      if (scope === run) { scope = null; busy('Exact values for ' + plural(quick.nodes, 'node') + ' and ' + plural(quick.links, 'link') + '.', null); }
    }).catch(error => {
      if (scope !== run) return;
      scope = null;
      if (error && error.cancelled) {
        busy(heavy ? 'Stopped: the values shown are estimates from a sample of the nodes.' : 'Stopped before the centralities and path lengths were worked out.', null);
        return;
      }
      console.error(error);
      busy('Couldn\'t work out the centralities: ' + ((error && error.message) || error) + '.', null);
    });
  }
  stopButton.addEventListener('click', () => { if (scope) scope.cancel(); });

  // The workbook's sheets, one for each section
  function sheets() {
    const measureRows = nodeRows().map(row => {
      const out = { ID: row.id, Cluster: row.cluster ?? '' };
      MEASURES.forEach(({ key, title }) => { out[title] = rounded(row[key], 8); });
      return out;
    });
    return {
      Summary: summaryRows().map(([Measure, Value]) => ({ Measure, Value })),
      Degrees: degreeRows().map(r => ({ Degree: r.degree, Nodes: r.count, Share: rounded(r.share, 6) })),
      Nodes: measureRows,
      Clusters: clusterRows().map(r => ({ Cluster: r.cluster, Nodes: r.nodes, Links: r.links, Density: rounded(r.density, 6), 'Mean Degree': rounded(r.meanDegree, 6), Diameter: r.diameter }))
    };
  }
  MT.tableExport(root, {
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      Object.entries(sheets()).forEach(([title, rows]) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), title));
      XLSX.writeFile(workbook, name + '.xlsx');
    },
    json: name => MT.exportBlob(JSON.stringify(sheets()), 'application/json', name + '.json')
  });

  // A frame after a change, once: a threshold's change comes as several events
  let frame = 0;
  const soon = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => compute());
  };
  const restyle = () => { nodeTable.refresh(); clusterTable.refresh(); };
  const stop = [
    settings.subscribe('network-statistics-fields', syncFields),
    events.on('node-visibility-change', soon),
    events.on('link-visibility-change', soon),
    events.on('cluster-visibility-change', soon),
    events.on('session-loaded', () => { key = ''; before = written(); showFields(); soon(); }),
    events.on('session-data-change', what => { if (what.includes('reset') || what.includes('links') || what.includes('nodes')) soon(); }),
    events.on('node-selection-change', view => { if (view !== 'network_statistics') restyle(); }),
    events.on('selected-color-change', restyle)
  ];
  showFields();
  compute(true);

  return {
    resize() {
      if (stale) compute();
      else drawChart();
    },
    destroy() {
      stop.forEach(fn => fn());
      cancelAnimationFrame(frame);
      if (scope) scope.cancel();
      [degreeTable, nodeTable, clusterTable].forEach(table => table.destroy());
    }
  };
}

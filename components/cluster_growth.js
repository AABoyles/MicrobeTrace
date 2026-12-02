// @ts-check
// The cluster growth view (#455): each cluster of two or more visible nodes with its size, first
// and last dates, members in two recent windows, and growth per year, flagged by criteria the user
// sets. The sums are in src/cluster-growth.js. Loaded as an ES module by src/views.js.
import { MTBind } from '../src/binder.js';
import * as intl from '../src/format.js';
import { computeClusterGrowth, growthField } from '../src/cluster-growth.js';

export const libraries = ['table'];
export const settingsPrefix = 'cluster-growth-';

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;
  const $ = selector => root.querySelector(selector);
  const grid = $('.cluster-growth-grid'), message = $('.cluster-growth-message'), summary = $('.cluster-growth-summary');
  const fieldSelect = $('.cluster-growth-field');
  let result = null, built = false;

  const fieldsOnOffer = () => {
    const fields = MT.dateFields(ctx.session.data.nodes, ctx.session.data.nodeFields);
    const timeline = settings.get('timeline-date-field');
    if (timeline && timeline !== 'None' && !fields.includes(timeline) && ctx.session.data.nodeFields.includes(timeline)) fields.push(timeline);
    return fields;
  };
  const chosenField = () => growthField(MT, ctx.session, settings.get('cluster-growth-field'), settings.get('timeline-date-field'));
  function fillFields() {
    MT.fillSelect(fieldSelect, fieldsOnOffer(), { none: true, selected: chosenField() });
    fieldSelect.value = chosenField();
  }
  fieldSelect.addEventListener('change', () => { settings.set('cluster-growth-field', fieldSelect.value); });

  const options = () => ({
    field: chosenField(),
    reference: settings.get('cluster-growth-reference'),
    referenceDate: settings.get('cluster-growth-reference-date'),
    windows: [settings.get('cluster-growth-short'), settings.get('cluster-growth-long')],
    flagWindow: settings.get('cluster-growth-flag-window') === 'long' ? 1 : 0,
    minRecent: settings.get('cluster-growth-min-recent'),
    minGrowth: settings.get('cluster-growth-min-growth')
  });

  const months = n => `${n} month${n === 1 ? '' : 's'}`;
  // Column titles name the windows and the reference date, so an export says what it measured
  const titles = () => {
    const [short, long] = result.windows, to = result.reference ? ' to ' + result.reference : '';
    return {
      shortTitle: `Members in the last ${months(short)}${to}`,
      longTitle: `Members in the last ${months(long)}${to}`,
      growthTitle: `Growth per year (members in the last ${months(result.windows[result.flagWindow])}, per year)`
    };
  };

  const flagLabel = row => row.flagged ? 'Yes' : 'No';
  const highlight = row => {
    const data = row.getData();
    const all = data.nodeIds.every(id => { const n = MT.nodeById(id); return n && n.selected; });
    row.getElement().style.background = all ? settings.get('selected-color') : '';
  };

  const table = MT.table(grid, {
    maxHeight: '100%',
    layout: 'fitDataStretch',
    data: [],
    columns: [],
    rowFormatter: highlight
  });
  const ready = new Promise(resolve => table.on('tableBuilt', resolve));

  // Clicking a row selects the cluster's nodes, as a click on a node selects it: alone, or with Ctrl
  // or Cmd added to (or taken from) the selection (#437)
  table.on('rowClick', (e, row) => {
    const members = new Set(row.getData().nodeIds);
    const nodes = ctx.session.data.nodes;
    const mine = nodes.filter(n => members.has('' + n._id));
    const add = !!(e && (e.ctrlKey || e.metaKey));
    const was = mine.every(n => n.selected);
    if (!add) {
      const others = nodes.some(n => n.selected && !members.has('' + n._id));
      nodes.forEach(n => { n.selected = false; });
      mine.forEach(n => { n.selected = !(was && !others); });
    } else {
      mine.forEach(n => { n.selected = !was; });
    }
    table.getRows().forEach(highlight);
    events.emit('node-selected', 'cluster_growth');
  });

  async function show() {
    await ready;
    const field = chosenField();
    if (field === 'None') {
      result = null;
      message.hidden = false;
      message.textContent = 'No column of dates was found in the nodes. Add a node list with a date column.';
      summary.textContent = '';
      await table.replaceData([]);
      return;
    }
    result = computeClusterGrowth(MT.getVisibleNodes(), options());
    message.hidden = result.clusters > 0;
    message.textContent = result.clusters ? '' : 'No cluster of two or more visible nodes to list.';
    const t = titles();
    const num = { hozAlign: 'right', headerHozAlign: 'right', sorter: 'number' };
    table.setColumns([
      MT.columnTitle('Cluster', { field: 'cluster', sorter: 'number' }),
      MT.columnTitle('Size', { field: 'size', ...num }),
      MT.columnTitle('Nodes without a date', { field: 'undated', ...num }),
      MT.columnTitle('First date', { field: 'first' }),
      MT.columnTitle('Last date', { field: 'last' }),
      MT.columnTitle(t.shortTitle, { field: 'recentShort', ...num }),
      MT.columnTitle(t.longTitle, { field: 'recentLong', ...num }),
      MT.columnTitle(t.growthTitle, { field: 'growthPerYear', ...num }),
      MT.columnTitle('Meets your criteria', { field: 'flagged', formatter: cell => document.createTextNode(cell.getValue() ? 'Yes' : 'No') })
    ]);
    await table.replaceData([...result.rows].sort((a, b) => b.size - a.size || a.cluster - b.cluster));
    const parts = [`${result.clusters} cluster${result.clusters === 1 ? '' : 's'}, ${result.flagged} meeting your criteria.`];
    parts.push(result.reference ? `Measured back from ${result.reference} (${{ latest: 'the latest date in the data', today: 'today', date: 'the date you chose' }[result.referenceMode]}).` :
      'There is no reference date: no member of a listed cluster has a date, or the date you chose could not be read.');
    if (result.undatedNodes) parts.push(`${intl.count(result.undatedNodes)} node${result.undatedNodes === 1 ? ' has' : 's have'} no date in ${MT.titleize(field)}: counted in the size, in no window.`);
    if (result.afterReferenceNodes) parts.push(`${intl.count(result.afterReferenceNodes)} node${result.afterReferenceNodes === 1 ? ' is' : 's are'} dated after the reference date: counted in the size, in no window.`);
    summary.textContent = parts.join(' ');
    built = true;
  }

  const stop = [
    MTBind(root, settings),
    settings.subscribe(['cluster-growth-field', 'cluster-growth-reference', 'cluster-growth-reference-date', 'cluster-growth-short', 'cluster-growth-long',
      'cluster-growth-flag-window', 'cluster-growth-min-recent', 'cluster-growth-min-growth'], () => show()),
    // The timeline's field and the nodes shown can change what is measured
    settings.subscribe('timeline-date-field', () => { fillFields(); show(); }),
    ...['node-visibility', 'cluster-visibility', 'node-values-change'].map(type => events.on(type, show)),
    events.on('node-selected', view => { if (view !== 'cluster_growth' && built) table.getRows().forEach(highlight); }),
    events.on('selected-color-change', () => table.getRows().forEach(highlight))
  ];
  // Data written outside a load changes the rows and may bring new date columns (#435)
  let dataTimer;
  stop.push(events.on('session-data-change', what => {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(() => {
      if (Array.isArray(what) && (what.includes('fields') || what.includes('reset'))) fillFields();
      show();
    }, 0);
  }));

  // What the rows hold, with the titles an exported file should have
  const exportRows = () => {
    if (!result) return [];
    const t = titles();
    return result.rows.map(r => ({
      Cluster: r.cluster, Size: r.size, 'Nodes without a date': r.undated, 'First date': r.first, 'Last date': r.last,
      [t.shortTitle]: r.recentShort, [t.longTitle]: r.recentLong, [t.growthTitle]: r.growthPerYear,
      'Meets your criteria': flagLabel(r)
    }));
  };
  MT.tableExport(root, {
    csv: name => MT.exportBlob(MT.toCSV(exportRows()), 'text/csv', name + '.csv'),
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(exportRows()), 'Cluster growth');
      XLSX.writeFile(workbook, name + '.xlsx');
    }
  });

  fillFields();
  show();

  return {
    resize() { if (built) table.redraw(); },
    destroy() {
      stop.forEach(fn => fn());
      clearTimeout(dataTimer);
      table.destroy();
    }
  };
}

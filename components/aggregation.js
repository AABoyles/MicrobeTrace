// @ts-check
// The aggregation view, loaded as an ES module by src/views.js (#339). Library globals (JSZip, XLSX) stay globals; MT and the session come from ctx.
import { html } from '../src/trusted.js';
import { createTable } from '../src/table.js';

export function mount(root, ctx) {
  const { MT, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const grid = $('.aggregation-grid'), list = $('.aggregation-variables');
  // One table per variable, and the counts they show (for export)
  let tables = [], data = [];

  const datasets = { node: 'nodeFields', link: 'linkFields', cluster: 'clusterFields' };
  const fill = (select, value) => Object.entries(datasets).forEach(([dataset, fields], i) =>
    MT.fillSelect(select, ctx.session.data[fields], { prefix: dataset + ' ', label: MT.titleize(dataset) + ' ', selected: value, append: i > 0 }));

  function addVariable(value) {
    const item = document.createElement('li');
    item.className = 'd-inline-flex aggregation-items';
    item.append(html`<span class="bi bi-x pt-2 aggregation-remove" title="Remove this table"></span>
      <select class="flex-grow-1 form-select form-select-sm aggregation-variable" aria-label="Table variable"></select>
      <span class="pt-2 bi bi-grip-vertical" title="Drag to reorder"></span>`);
    fill(item.querySelector('select'), value);
    list.appendChild(item);
    MT.sortable(list, 'reload');
  }

  // How many of the visible items have each value of a variable
  function count(dataset, column) {
    const items = MT['getVisible' + dataset[0].toUpperCase() + dataset.slice(1) + 's']();
    const counts = new Map();
    items.forEach(d => {
      const value = MT.valueLabel(d[column]) === '(Empty)' ? '(Empty)' : d[column];
      counts.set(value, (counts.get(value) || 0) + 1);
    });
    // Most common first (ties in the values' order), each a share to one decimal
    const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
    return Array.from(counts, ([value, n]) => ({ [column]: value, n, percent: (n / items.length * 100).toFixed(1) + '%' }))
      .sort((a, b) => b.n - a.n || natural(a[column], b[column]));
  }

  // The columns in the order last dragged to, in any of the tables: the value, its count and
  // its share, as 'value', 'n' and 'percent'
  let columnOrder = ['value', 'n', 'percent'];
  const keyOf = field => field === 'n' || field === 'percent' ? field : 'value';
  const columnsFor = (dataset, column) => {
    const byKey = {
      // (Sorted naturally, so numbers, cluster IDs say, don't sort as text)
      value: { title: MT.titleize(dataset) + ' ' + MT.titleize(column), field: column },
      n: { title: `Number of ${MT.titleize(dataset)}s`, field: 'n', align: 'right' },
      percent: { title: 'Percentage', field: 'percent', sort: false, align: 'right' }
    };
    return columnOrder.map(key => byKey[key]);
  };

  function update() {
    tables.forEach(table => table.destroy());
    grid.replaceChildren();
    tables = [];
    data = Array.from(list.querySelectorAll('select'), select => {
      const [dataset, ...rest] = select.value.split(' ');
      const column = rest.join(' ');
      const rows = count(dataset, column);
      const element = document.createElement('div');
      element.className = 'aggregation-tables';
      grid.appendChild(element);
      tables.push(createTable(element, {
        fit: 'fill',
        columns: columnsFor(dataset, column),
        rows,
        // A column moved in one table moves in them all (each keeping its sort)
        onColumnsMove: fields => {
          columnOrder = fields.map(keyOf);
          tables.forEach((other, i) => {
            if (other.columns.map(c => keyOf(c.field)).join() !== columnOrder.join()) other.setColumns(columnsFor(data[i].dataset, data[i].column));
          });
        },
        // One sort, by the count (rows come in that order already)
        sort: { field: 'n', dir: 'desc' }
      }));
      return { dataset, column, data: rows };
    });
  }

  $('.aggregation-add-variable').addEventListener('click', () => {
    addVariable('node cluster');
    update();
  });
  list.addEventListener('change', update);
  list.addEventListener('click', e => {
    if (!e.target.classList.contains('aggregation-remove')) return;
    e.target.closest('li').remove();
    update();
  });
  MT.sortable(list, { forcePlaceholderSize: true });
  list.addEventListener('sortupdate', update);

  MT.paneToggle($('.settings-toggle'), $('.left-pane'), false, { beside: $('.aggregation-grid') });

  const title = t => MT.titleize(t.dataset) + ' ' + MT.titleize(t.column);
  MT.tableExport(root, {
    'csv.zip': async name => {
      await MT.loadLibrary('xlsx');
      const zip = new JSZip();
      data.forEach(t => zip.file(t.dataset + '_' + t.column + '.csv', MT.toCSV(t.data)));
      zip.generateAsync({ type: 'blob' }).then(content => MT.saveAs(content, name + '.zip'));
    },
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      // Sheet names must be unique and at most 31 characters
      data.forEach((t, i) => XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(t.data), (i + 1) + ' ' + title(t).slice(0, 27)));
      XLSX.writeFile(workbook, name + '.xlsx');
    },
    json: name => MT.exportBlob(JSON.stringify(data), 'application/json', name + '.json')
  });

  // The tables scroll down the view when they're taller than it, with no scrollbar when they aren't
  root.style.overflowY = 'auto';

  addVariable('node cluster');
  update();
  const stop = ['link-visibility', 'node-visibility'].map(type => events.on(type, update));
  // Data written outside a load changes the counts, and a new field the variables on offer (#435).
  // Writes come in bunches, so redraw once.
  let dataTimer;
  stop.push(events.on('session-data-change', what => {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(() => {
      if (Array.isArray(what) && (what.includes('fields') || what.includes('reset'))) {
        list.querySelectorAll('select').forEach(select => fill(select, select.value));
      }
      update();
    }, 0);
  }));

  return {
    destroy() {
      stop.forEach(fn => fn());
      clearTimeout(dataTimer);
      MT.sortable(list, 'destroy');
      tables.forEach(table => table.destroy());
    }
  };
}

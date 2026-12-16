// @ts-check
// The crosstab view, loaded as an ES module by src/views.js (#339). Library globals (XLSX) stay globals; MT and the session come from ctx.
import { createTable } from '../src/table.js';

export function mount(root, ctx) {
  const { MT, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const fieldX = $('.crosstab-x'), fieldY = $('.crosstab-y'), show = $('.crosstab-show');
  // data: a row per Y value; headers and rows: the same for export
  let dataset = 'nodes', data = [], headers = [], rows = [], chosen = false;

  // The X values' columns can be dragged into another order, kept for that X variable while the
  // view is open (and followed by exports); the row headings stay first
  const arranged = new Map();
  let shownX = [];
  const table = createTable($('.crosstab-grid'), {
    fit: 'fill',
    maxHeight: '100%',
    onColumnsMove: fields => {
      const byField = new Map(shownX.map(x => [x.field, x.value]));
      arranged.set(fieldX.value, fields.filter(f => byField.has(f)).map(f => byField.get(f)));
      update();
    }
  });

  const items = () => MT['getVisible' + dataset[0].toUpperCase() + dataset.slice(1)]();

  // The menus offer the dataset's fields, starting on its first two
  // categorical fields. Without any, the table waits for a choice.
  function showFields() {
    const fields = ctx.session.data[dataset.slice(0, -1) + 'Fields'];
    MT.fillSelect(fieldX, fields);
    MT.fillSelect(fieldY, fields);
    const [x, y = x] = MT.categoricalFields(items(), fields);
    chosen = !!x;
    if (chosen) [fieldX.value, fieldY.value] = [x, y];
  }

  // Values in natural order (2 before 10), missing ones last
  const missing = v => MT.valueLabel(v) === '(Empty)';
  const natural = (a, b) => (Number(missing(a)) - Number(missing(b))) || a.localeCompare(b, undefined, { numeric: true });

  // A cell as the Show menu asks: its count, its share of everything counted (to one decimal,
  // as the aggregation shows shares), or both, as "12 (3.4%)" or "3.4% (12)". The cells hold the counts, so
  // they sort by count whichever is shown.
  let total = 0;
  const cell = n => {
    const percent = (total ? n / total * 100 : 0).toFixed(1) + '%';
    return show.value === 'percent' ? percent : show.value === 'both' ? `${n} (${percent})` : show.value === 'percent-count' ? `${percent} (${n})` : n;
  };

  // One row per Y value, headed by the Y variable, and one column per X value,
  // under a heading naming the X variable, counting the visible items. The
  // columns are v0, v1… (a value, with a dot say, may not be a usable field).
  function update() {
    if (!chosen) {
      data = headers = rows = [];
      table.setColumns([], []);
      return;
    }
    const xVar = fieldX.value, yVar = fieldY.value;
    const visible = items();
    total = visible.length;
    const sorted = Array.from(new Set(visible.map(d => String(d[xVar])))).sort(natural);
    // Each value's column is named for its place in natural order (v0, v1…), so it keeps its name,
    // and its sort, wherever it's dragged
    const column = new Map(sorted.map((x, i) => [x, 'v' + i]));
    let xValues = sorted;
    // (As the user arranged them, with any value new since at the end)
    if (arranged.has(xVar)) {
      const before = arranged.get(xVar).filter(x => column.has(x));
      xValues = before.concat(sorted.filter(x => !before.includes(x)));
    }
    shownX = xValues.map(value => ({ value, field: column.get(value) }));
    const byY = new Map();
    visible.forEach(d => {
      const y = String(d[yVar]);
      if (!byY.has(y)) {
        const row = { col: MT.valueLabel(y) };
        column.forEach(field => row[field] = 0);
        byY.set(y, row);
      }
      byY.get(y)[column.get(String(d[xVar]))]++;
    });
    data = Array.from(byY.keys()).sort(natural).map(y => byY.get(y));
    headers = [MT.titleize(yVar)].concat(xValues.map(MT.valueLabel));
    // (Exported as shown)
    rows = data.map(row => [row.col].concat(xValues.map(x => cell(row[column.get(x)]))));
    table.setColumns([
      { title: MT.titleize(yVar), field: 'col', className: 'crosstab-row', movable: false },
      { title: MT.titleize(xVar), columns: xValues.map(x => ({ title: MT.valueLabel(x), field: column.get(x), align: 'right', format: n => String(cell(n)) })) }
    ], data);
  }

  root.querySelectorAll('input[type="radio"]').forEach(input => input.addEventListener('change', () => {
    if (!input.checked) return;
    dataset = input.value;
    showFields();
    update();
  }));
  show.addEventListener('change', update);
  [fieldX, fieldY].forEach(select => select.addEventListener('change', () => {
    chosen = true;
    update();
  }));
  $('.crosstab-pivot').addEventListener('click', () => {
    [fieldX.value, fieldY.value] = [fieldY.value, fieldX.value];
    update();
  });

  showFields();
  // The settings start open when there's nothing to show until a choice
  MT.paneToggle($('.settings-toggle'), $('.left-pane'), !chosen, { beside: $('.crosstab-grid') });

  const title = () => MT.titleize(fieldX.value) + ' by ' + MT.titleize(fieldY.value);
  MT.tableExport(root, {
    csv: name => MT.exportBlob(MT.toCSV({ fields: headers, data: rows }), 'text/csv', name + '.csv'),
    xlsx: async name => {
      await MT.loadLibrary('xlsx');
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([headers].concat(rows)), title().slice(0, 31));
      XLSX.writeFile(workbook, name + '.xlsx');
    },
    json: name => {
      const objects = rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
      MT.exportBlob(JSON.stringify(objects), 'application/json', name + '.json');
    }
  });


  update();
  const stop = ['link-visibility', 'node-visibility'].map(type => events.on(type, update));

  return {
    destroy() {
      stop.forEach(fn => fn());
      table.destroy();
    }
  };
}

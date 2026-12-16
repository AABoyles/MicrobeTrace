// @ts-check
// The Aggregation view: counts of the items by two variables, or by one with the other None. It
// was the Crosstab, and took the place of the old Aggregation view, which counted by one. Loaded
// as an ES module by src/views.js (#339). Library globals (XLSX) stay globals; MT and the session
// come from ctx.
import { createTable, textOn } from '../src/table.js';

export function mount(root, ctx) {
  const { MT, events, settings } = ctx;

  const $ = selector => root.querySelector(selector);
  const fieldX = $('.aggregation-x'), fieldY = $('.aggregation-y'), show = $('.aggregation-show');
  // A Total column adds up each row, and a Total row each column (and the whole), when checked
  const totalColumn = /** @type {HTMLInputElement} */ ($('.aggregation-total-column'));
  const totalRow = /** @type {HTMLInputElement} */ ($('.aggregation-total-row'));
  // data: a row per Y value; headers and rows: the same for export
  let dataset = 'nodes', data = [], headers = [], rows = [], chosen = false;
  // Either variable can be None: with one of them, the table counts the items by its values
  // alone, a row (or a column) for each, as the old Aggregation view did
  const NONE = 'None';

  // The X values' columns can be dragged into another order, kept for that X variable while the
  // view is open (and followed by exports); the row headings stay first
  const arranged = new Map();
  let shownX = [];
  // (Each row's color, as update() last worked them out)
  let paintRows = _row => null;
  const table = createTable($('.aggregation-grid'), {
    fit: 'fill',
    decorate: (tr, row) => paintWith(tr, paintRows(row)),
    maxHeight: '100%',
    placeholder: 'Choose a column or a row variable to count by.',
    onColumnsMove: fields => {
      const byField = new Map(shownX.map(x => [x.field, x.value]));
      arranged.set(fieldX.value, fields.filter(f => byField.has(f)).map(f => byField.get(f)));
      update();
    }
  });

  const items = () => MT['getVisible' + dataset[0].toUpperCase() + dataset.slice(1)]();

  // The variable the other views color the dataset's items by (Color Nodes By, or Color Links
  // By; clusters by their ID, when nodes are colored by cluster), if any. When it is one of the
  // table's variables, its rows or columns take the colors of their values, with black or white
  // text, whichever reads better (#553).
  const colorVariable = () => {
    const style = ctx.temp.style;
    if (dataset === 'links') {
      const v = settings.get('link-color-variable');
      return v && v !== NONE && style.linkColorMap ? v : null;
    }
    const v = settings.get('node-color-variable');
    if (!v || v === NONE || !style.nodeColorMap) return null;
    return dataset === 'clusters' ? (v === 'cluster' ? 'id' : null) : v;
  };
  // The color of an item's value of the variable (an item stands for its value)
  const colorOf = (item, variable) => {
    const style = ctx.temp.style;
    const color = dataset === 'links' ? style.linkColorMap(MT.linkColorValue(item, variable)) : style.nodeColorMap(item[variable]);
    const parsed = color ? d3.color(color) : null;
    return parsed ? { background: parsed.formatHex(), text: textOn(parsed.rgb()) } : null;
  };
  const paintWith = (element, colors) => {
    element.style.backgroundColor = colors ? colors.background : '';
    element.style.color = colors ? colors.text : '';
  };

  // The menus offer None and the dataset's fields, starting on its first two categorical fields
  // (or, with one, counting by it down the rows). Without any, the table waits for a choice.
  // Refilled when fields come and go, they keep the choices still on offer.
  function showFields(keep = false) {
    const fields = ctx.session.data[dataset.slice(0, -1) + 'Fields'];
    const was = [fieldX.value, fieldY.value];
    MT.fillSelect(fieldX, fields, { none: true });
    MT.fillSelect(fieldY, fields, { none: true });
    if (keep) {
      [fieldX, fieldY].forEach((select, i) => { select.value = fields.includes(was[i]) ? was[i] : NONE; });
      return;
    }
    const [x, y] = MT.categoricalFields(items(), fields);
    chosen = !!x;
    [fieldX.value, fieldY.value] = !x ? [NONE, NONE] : y ? [x, y] : [NONE, x];
  }

  // Values in natural order (2 before 10), missing ones last
  const missing = v => MT.valueLabel(v) === '(Empty)';
  const natural = (a, b) => (Number(missing(a)) - Number(missing(b))) || a.localeCompare(b, undefined, { numeric: true });

  // A cell as the Show menu asks: its count, its share of everything counted (to one decimal),
  // or both, as "12 (3.4%)" or "3.4% (12)". The cells hold the counts, so they sort by count
  // whichever is shown.
  let total = 0;
  const cell = n => {
    const percent = (total ? n / total * 100 : 0).toFixed(1) + '%';
    return show.value === 'percent' ? percent : show.value === 'both' ? `${n} (${percent})` : show.value === 'percent-count' ? `${percent} (${n})` : n;
  };

  // One row per value of the row variable (Y), headed by its name, and one column per value of the
  // column variable (X), under a heading naming it, counting the visible items. The columns are v0, v1… (a value, with a
  // dot say, may not be a usable field). Without an X variable there is one column, the count
  // (sorted by, largest first, to start with); without a Y variable, one row, of all the items.
  // A Total column (field total) and a Total row (the table's footer) add them up when asked.
  function update() {
    const xVar = fieldX.value, yVar = fieldY.value;
    const byX = xVar !== NONE, byY = yVar !== NONE;
    // A total of one column, or of one row, adds nothing: its checkbox is hidden (and kept as it
    // was, for when it's back), and the Totals with it when both are
    $('.aggregation-total-column-check').hidden = !byX;
    $('.aggregation-total-row-check').hidden = !byY;
    $('.aggregation-totals').hidden = !byX && !byY;
    const withTotalColumn = byX && totalColumn.checked, withTotalRow = byY && totalRow.checked;
    if (!chosen || (!byX && !byY)) {
      data = headers = rows = shownX = [];
      table.setFooter([]);
      table.setColumns([], []);
      return;
    }
    const visible = items();
    total = visible.length;
    const what = MT.titleize(dataset), count = 'Number of ' + what;
    const xOf = d => byX ? String(d[xVar]) : '';
    const yOf = d => byY ? String(d[yVar]) : '';
    const sorted = byX ? Array.from(new Set(visible.map(xOf))).sort(natural) : [''];
    // Each value's column is named for its place in natural order (v0, v1…), so it keeps its name,
    // and its sort, wherever it's dragged
    const column = new Map(sorted.map((x, i) => [x, byX ? 'v' + i : 'n']));
    let xValues = sorted;
    // (As the user arranged them, with any value new since at the end)
    if (byX && arranged.has(xVar)) {
      const before = arranged.get(xVar).filter(x => column.has(x));
      xValues = before.concat(sorted.filter(x => !before.includes(x)));
    }
    shownX = byX ? xValues.map(value => ({ value, field: column.get(value) })) : [];
    const rowsByY = new Map();
    // An item for each value, to color it by
    const firstX = new Map(), rowItem = new WeakMap();
    visible.forEach(d => {
      const y = yOf(d);
      if (!rowsByY.has(y)) {
        const row = { col: byY ? MT.valueLabel(y) : 'All' };
        column.forEach(field => row[field] = 0);
        rowsByY.set(y, row);
        rowItem.set(row, d);
      }
      if (!firstX.has(xOf(d))) firstX.set(xOf(d), d);
      rowsByY.get(y)[column.get(xOf(d))]++;
    });
    // Rows colored when the Y variable is the one items are colored by, or else columns when the
    // X variable is; the totals stay plain
    const colorBy = colorVariable();
    const rowColor = new WeakMap();
    if (byY && colorBy === yVar) rowsByY.forEach(row => rowColor.set(row, colorOf(rowItem.get(row), yVar)));
    const columnColors = byX && colorBy === xVar && !(byY && colorBy === yVar);
    const paintColumn = x => {
      const colors = columnColors ? colorOf(firstX.get(x), xVar) : null;
      return colors ? (cell, row) => { if (!row || rowItem.has(row)) paintWith(cell, colors); } : undefined;
    };
    data = Array.from(rowsByY.keys()).sort(natural).map(y => rowsByY.get(y));
    const fields = xValues.map(x => column.get(x));
    const sum = list => list.reduce((a, b) => a + b, 0);
    if (withTotalColumn) data.forEach(row => { row.total = sum(fields.map(f => row[f])); });
    // (Not one of the rows, so it stays last whatever they're sorted by)
    const footer = [];
    if (withTotalRow) {
      const totals = { col: 'Total', total: total };
      fields.forEach(f => { totals[f] = sum(data.map(row => row[f])); });
      footer.push(totals);
    }
    headers = [byY ? MT.titleize(yVar) : what].concat(byX ? xValues.map(MT.valueLabel) : [count], withTotalColumn ? ['Total'] : []);
    // (Exported as shown, totals and all)
    const exported = row => [row.col].concat(fields.map(f => cell(row[f])), withTotalColumn ? [cell(row.total)] : []);
    rows = data.map(exported).concat(footer.map(exported));
    const format = n => String(cell(n));
    paintRows = row => rowColor.get(row) || null;
    table.setFooter(footer);
    table.setColumns([
      { title: byY ? MT.titleize(yVar) : what, field: 'col', className: 'aggregation-row', movable: false },
      byX
        ? { title: MT.titleize(xVar), columns: xValues.map(x => ({ title: MT.valueLabel(x), field: column.get(x), align: 'right', format, paint: paintColumn(x) })) }
        : { title: count, field: 'n', align: 'right', format, movable: false },
      ...(withTotalColumn ? [{ title: 'Total', field: 'total', align: /** @type {'right'} */ ('right'), format, className: 'aggregation-total', movable: false }] : [])
    ], data);
    if (!byX && !table.sorted) table.sort('n', 'desc');
  }

  root.querySelectorAll('input[type="radio"]').forEach(input => input.addEventListener('change', () => {
    if (!input.checked) return;
    dataset = input.value;
    showFields();
    update();
  }));
  [show, totalColumn, totalRow].forEach(control => control.addEventListener('change', update));
  [fieldX, fieldY].forEach(select => select.addEventListener('change', () => {
    chosen = true;
    update();
  }));
  $('.aggregation-pivot').addEventListener('click', () => {
    [fieldX.value, fieldY.value] = [fieldY.value, fieldX.value];
    update();
  });

  showFields();
  // The settings start open when there's nothing to show until a choice
  MT.paneToggle($('.settings-toggle'), $('.left-pane'), !chosen, { beside: $('.aggregation-grid') });

  const title = () => [fieldX.value, fieldY.value].filter(v => v !== NONE).map(MT.titleize).join(' by ') || 'Aggregation';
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
  // (The colors change with the variable items are colored by, and with the colors chosen)
  const stop = ['link-visibility', 'node-visibility', 'node-color-change', 'link-color-change'].map(type => events.on(type, update));
  // Data written outside a load changes the counts, and a new field the variables on offer (#435).
  // Writes come in bunches, so redraw once.
  let dataTimer;
  stop.push(events.on('session-data-change', what => {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(() => {
      if (Array.isArray(what) && (what.includes('fields') || what.includes('reset'))) showFields(true);
      update();
    }, 0);
  }));

  return {
    destroy() {
      stop.forEach(fn => fn());
      clearTimeout(dataTimer);
      table.destroy();
    }
  };
}

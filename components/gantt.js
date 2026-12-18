// @ts-check
// The gantt view, loaded as an ES module by src/views.js (#339). Library globals (d3)
// stay globals; MT, the session and temp come from ctx.
import { MTBind } from '../src/binder.js';
import { MTDates } from '../src/dates.js';
import { html } from '../src/trusted.js';
import { paintBackground } from '../src/view-background.js';
import { onSearchMatch, hideRingForExport } from '../src/view-search.js';

// The settings each open copy of this view keeps to itself (#365)
export const settingsPrefix = 'gantt-';

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const pane = $('.left-pane');
  const list = $('.gantt-dates');
  const tickFormat = d3.timeFormat('%Y-%m-%d');
  const margin = { top: 40, right: 20, bottom: 30, left: 80 };
  const svg = d3.select($('.gantt')).append('svg');
  const chart = svg.append('g').attr('class', 'gantt-chart');
  const xAxis = svg.append('g').attr('class', 'x-axis');
  const yAxis = svg.append('g').attr('class', 'y-axis');
  const hover = svg.append('g').attr('class', 'mouse-over-effects').style('opacity', 0);
  const hoverLine = hover.append('path').attr('class', 'mouse-line').style('stroke', 'black').style('stroke-width', '1px');
  const hoverDate = hover.append('text').attr('y', margin.top - 5).attr('text-anchor', 'middle');
  // (The box only measures the pointer; the svg listens, so rows under it
  // still say their dates on hover)
  const hoverBox = svg.append('rect').attr('fill', 'none').attr('pointer-events', 'none');
  hover.attr('pointer-events', 'none');
  // The axis stays at the bottom of the view while the rows scroll behind it
  const scroller = $('.gantt');
  // (over the rows and their labels, down to the view's bottom edge)
  const axisBackground = xAxis.append('rect').attr('class', 'axis-background').attr('y', 0).attr('height', margin.bottom + 10);
  [xAxis, hover, hoverBox].forEach(g => g.raise());
  /** @type {(whole?: boolean) => void} */
  let placeAxis = () => {};
  scroller.addEventListener('scroll', () => placeAxis());
  // Rows are never shorter than their labels, which are 12px: more rows than fit scroll rather than shrink (#429)
  const minRow = 18;

  // The dates drawn: each a start field, an end field (or None), a color and
  // a transparency, and the name the key gives it, if it was renamed there (#555)
  const dates = () => settings.get('gantt-dates') || [];
  const setDates = value => settings.set('gantt-dates', value);
  const update = (i, change) => setDates(dates().map((d, j) => j === i ? { ...d, ...change } : d));

  // A node's date: anything MT.parseDate reads in the order its field's dates
  // are written in. Years (2020) and yyyymmdd numbers (20200314) are read as
  // MT.parseDate reads them (#407); other numbers are spreadsheet day numbers.
  const dateOf = (value, order) => MT.parseDate(typeof value === 'number' && !MTDates.isDateNumber(value) ? (value - 25567) * 24 * 60 * 60 * 1000 : value, order);
  const orderOf = field => MTDates.dateOrderOf(ctx.session.data.nodes.map(d => d[field])).order;

  function bars() {
    const nodes = ctx.session.data.nodes.filter(d => d.visible);
    const out = [];
    dates().forEach((date, i) => {
      if (!date.start || date.start === 'None') return;
      const endField = date.end && date.end !== 'None' ? date.end : date.start;
      const startOrder = orderOf(date.start), endOrder = orderOf(endField);
      nodes.forEach(d => {
        const start = dateOf(d[date.start], startOrder), end = dateOf(d[endField], endOrder);
        if (!start && !end) return;
        out.push({ start: start || end, end: end || start, row: '' + d._id, date: i, id: `${d._id}-${i}` });
      });
    });
    return out;
  }

  function draw() {
    const all = bars();
    showKey(all);
    // Without dates, a note saying what to choose instead of an empty chart
    $('.view-message').hidden = all.length > 0;
    svg.style('display', all.length ? null : 'none');
    // Room for the longest label
    const context = document.createElement('canvas').getContext('2d');
    context.font = '12px ' + getComputedStyle(document.body).fontFamily;
    margin.left = Math.max(30, ...all.map(b => Math.ceil(context.measureText(b.row).width))) + 15;
    const visibleHeight = root.clientHeight - margin.top - margin.bottom - 5;
    // A view in a background tab has no size; it draws when it's shown
    if (root.clientWidth <= 0 || visibleHeight <= 0) return;

    // Rows in order of their first date, each tall enough for its label;
    // more than fit scroll
    const first = d3.rollup(all, bs => d3.min(bs, b => b.start), b => b.row);
    const rows = Array.from(first.keys()).sort((a, b) => first.get(a) - first.get(b) || a.localeCompare(b, undefined, { numeric: true }));
    const height = Math.max(visibleHeight, rows.length * minRow);
    svg.attr('height', height + margin.top + margin.bottom);
    // (Measured once the height says whether there's a scrollbar)
    // (Clear of the key at the right, as the network fits clear of its tables, while that leaves
    // the chart most of the view; in a narrow view the key sits over the chart instead)
    const room = MT.dockRoom(root);
    margin.right = 20 + (room && room < scroller.clientWidth / 3 ? room : 0);
    const width = scroller.clientWidth - margin.left - margin.right - 5;
    if (width <= 0) return;
    svg.attr('width', width + margin.left + margin.right);
    [chart, yAxis, hoverBox].forEach(g => g.attr('transform', `translate(${margin.left},${margin.top})`));

    const y = d3.scaleBand().domain(rows).range([0, height]).padding(0.1);
    // (Inset by half a row, so dots at either end show whole)
    const inset = y.bandwidth() / 2;
    const x = d3.scaleTime().range([inset, width - inset]).clamp(true)
      .domain(all.length ? [d3.min(all, b => b.start), d3.max(all, b => b.end)] : [new Date(2000, 0, 1), new Date()]);

    xAxis.call(d3.axisBottom(x).tickFormat(tickFormat).tickSize(8).tickPadding(8));
    axisBackground.attr('x', -margin.left).attr('width', width + margin.left + margin.right).lower();
    // At the bottom of what's in view (or, given true, of the whole chart)
    placeAxis = whole => {
      const bottom = whole ? height : Math.min(height, scroller.scrollTop + visibleHeight);
      xAxis.attr('transform', `translate(${margin.left},${margin.top + bottom})`);
      hoverDate.attr('y', (whole ? 0 : scroller.scrollTop) + margin.top - 5);
    };
    placeAxis();
    yAxis.call(d3.axisLeft(y).tickSize(0));

    // The search's current match (#654): its row is marked, under its bars, and its label is bold
    rowAt = row => rows.includes(row) ? margin.top + /** @type {number} */ (y(row)) + y.bandwidth() / 2 : null;
    const matched = matchId !== null && rows.includes(matchId) && MT.nodeById(matchId)?.selected ? [matchId] : [];
    chart.selectAll('rect.gantt-search-match').data(matched)
      .join(enter => enter.insert('rect', ':first-child').attr('class', 'gantt-search-match search-halo'))
      .attr('x', -4).attr('width', width + 8)
      .attr('y', row => /** @type {number} */ (y(row)) - y.step() * y.paddingInner() / 2).attr('height', y.step())
      .style('color', settings.get('background-color-contrast'));
    yAxis.selectAll('.tick text').attr('font-weight', row => matched.includes(row) ? 'bold' : null);

    const list = dates();
    // A single day is a dot, a span a bar
    const band = y.bandwidth();
    const dot = b => x(b.end) - x(b.start) < band;
    chart.selectAll('rect:not(.gantt-search-match)')
      .data(all, b => b.id)
      .join(enter => enter.append('rect').call(rect => rect.append('title')))
      .attr('class', b => 'date-' + b.date + (dot(b) ? ' dot' : ''))
      .attr('rx', b => dot(b) ? band / 2 : Math.min(5, band / 2))
      .attr('ry', b => dot(b) ? band / 2 : Math.min(5, band / 2))
      .attr('x', b => dot(b) ? (x(b.start) + x(b.end) - band) / 2 : x(b.start))
      .attr('y', b => y(b.row))
      .attr('height', band)
      .attr('width', b => dot(b) ? band : x(b.end) - x(b.start))
      .attr('fill', b => list[b.date].color)
      .attr('fill-opacity', b => 1 - list[b.date].transparency)
      .select('title')
      .text(b => b.row + ': ' + tickFormat(b.start) + (+b.end !== +b.start ? ' to ' + tickFormat(b.end) : ''));

    hoverBox.attr('width', width).attr('height', height);
    svg
      .on('mouseleave', () => hover.style('opacity', 0))
      .on('mousemove', event => {
        const [px, py] = d3.pointer(event, hoverBox.node());
        const inside = px >= 0 && px <= width && py >= 0 && py <= height;
        hover.style('opacity', inside ? 1 : 0);
        if (!inside) return;
        const sx = px + margin.left;
        const top = scroller.scrollTop + margin.top;
        hoverLine.attr('d', `M${sx},${Math.min(height, scroller.scrollTop + visibleHeight) + margin.top} ${sx},${top}`);
        hoverDate.attr('x', Math.min(Math.max(sx, 60), width + margin.left - 40)).text(tickFormat(x.invert(px)));
      });
    setBackground();
  }

  // The search's current match (#654): its row is scrolled to the middle of the view (smoothly,
  // unless reduced motion is preferred) and marked. A node without a date has no row, and a
  // hidden view scrolls once it is shown.
  let matchId = null, revealPending = false;
  /** @type {(row: string) => number | null} the middle of a node's row, down the chart */
  let rowAt = () => null;
  function reveal() {
    revealPending = false;
    if (matchId === null) return;
    if (!scroller.clientHeight) return void (revealPending = true);
    const middle = rowAt(matchId);
    if (middle === null) return;
    const top = Math.max(0, middle - scroller.clientHeight / 2);
    if (Math.abs(top - scroller.scrollTop) < 1) return;
    scroller.scrollTo({ top, behavior: MT.reducedMotion() ? 'instant' : 'smooth' });
  }
  function showMatch(id) {
    matchId = id;
    draw();
    reveal();
  }

  // The key (#555): a card in the view's panel dock, in the style of the node color table, with
  // a row for each date drawn: its swatch, which opens the color popover to change its color and
  // transparency there and then, its name (the fields it runs between, or what it was renamed
  // to) and how many nodes it draws. The colors are the dates' own, not the node colors, which is
  // why the view needs a key of its own.
  const keyWrapper = $('.gantt-key-wrapper'), keyTable = $('.gantt-key');
  const keyName = date => date.label || (date.end && date.end !== 'None' && date.end !== date.start
    ? MT.titleize(date.start) + ' to ' + MT.titleize(date.end) : MT.titleize(date.start));
  const shownDates = () => dates().map((date, i) => ({ date, i })).filter(({ date }) => date.start && date.start !== 'None');
  // What the rows show but their colors: while only colors change (from the key's popover, or
  // the pane), the rows stay and their swatches are repainted, so the popover keeps its opener
  let keyShape = '';
  /** @type {Array<() => void>} */
  let repaints = [];
  function showKey(all) {
    const shown = shownDates(), counts = settings.get('gantt-key-counts');
    keyWrapper.hidden = !settings.get('gantt-key-show') || !shown.length;
    // The nodes each date draws
    const drawn = d3.rollup(all, bs => new Set(bs.map(b => b.row)).size, b => b.date);
    const shape = JSON.stringify([counts, shown.map(({ date, i }) => [i, keyName(date), drawn.get(i) || 0])]);
    if (shape === keyShape) return repaints.forEach(fn => fn());
    keyShape = shape;
    keyTable.replaceChildren(html`<thead><tr><th scope="col" class="legend-mark"><span class="visually-hidden">Color</span></th><th scope="col">Date</th></tr></thead><tbody></tbody>`);
    if (counts) keyTable.querySelector('tr').append(html`<th scope="col" class="legend-number">Nodes</th>`);
    const body = keyTable.querySelector('tbody');
    repaints = shown.map(({ date, i }) => {
      const row = document.createElement('tr');
      const mark = row.appendChild(document.createElement('td'));
      mark.className = 'legend-mark';
      const swatch = MT.legendSwatch({
        value: keyName(date),
        color: () => (dates()[i] || date).color,
        alpha: () => 1 - (dates()[i] || date).transparency,
        palette: () => MT.extendPalette(MT.COLOR_BLIND_SAFE, Math.max(8, dates().length)),
        onColor: color => update(i, { color }),
        onAlpha: alpha => update(i, { transparency: 1 - alpha })
      });
      mark.append(swatch);
      row.append(html`<td data-value="${i}">${keyName(date)}</td>`);
      if (counts) row.append(html`<td class="legend-number">${drawn.get(i) || 0}</td>`);
      MT.nameRow(row, keyName(date));
      // Double-click a date's name (or press F2 or Enter on it) to rename it, here and in an export
      const name = /** @type {HTMLElement} */ (row.querySelector('td[data-value]'));
      MT.renamable(name);
      name.addEventListener('focusout', () => {
        name.contentEditable = 'false';
        const label = (name.textContent || '').trim();
        const current = dates()[i];
        if (!current) return;
        // (Emptied, it goes back to the fields' names)
        const next = label && label !== keyName({ ...current, label: '' }) ? label : '';
        if (next !== (current.label || '')) update(i, { label: next });
        else name.textContent = keyName(current);
      });
      body.append(row);
      return () => {
        const d = dates()[i];
        if (!d) return;
        swatch.style.backgroundColor = d.color;
        swatch.style.opacity = String(1 - d.transparency);
      };
    });
    MT.legendHead(keyWrapper, 'Gantt Key', shown.length);
    keyWrapper.querySelector('.legend-count').textContent = shown.length === 1 ? '1 date' : shown.length + ' dates';
  }
  MT.floatingTable(keyWrapper, $('.gantt-key-menu'), {
    label: 'Gantt key',
    onHide: () => settings.set('gantt-key-show', false),
    onCounts: () => settings.set('gantt-key-counts', !settings.get('gantt-key-counts')),
    checked: action => action === 'counts' && !!settings.get('gantt-key-counts')
  });
  MT.panelDock(root).append(keyWrapper);

  // The key in an exported image or SVG: a row of swatches and names across the top, in the
  // room over the chart, so a picture says what its colors mean too. Removed once it's copied.
  function exportKey() {
    if (!settings.get('gantt-key-show')) return () => {};
    const key = svg.append('g').attr('class', 'gantt-key-export').attr('font-size', 12)
      .attr('fill', settings.get('background-color-contrast'));
    let x = margin.left;
    shownDates().forEach(({ date }) => {
      const item = key.append('g').attr('transform', `translate(${x},8)`);
      item.append('rect').attr('width', 12).attr('height', 12).attr('rx', 2)
        .attr('fill', date.color).attr('fill-opacity', 1 - date.transparency);
      const text = item.append('text').attr('x', 16).attr('y', 10).text(keyName(date));
      x += 16 + Math.ceil(/** @type {SVGTextElement} */ (text.node()).getComputedTextLength()) + 16;
    });
    return () => key.remove();
  }

  // The settings for each date
  function showDates() {
    list.replaceChildren();
    dates().forEach((date, i) => {
      const row = document.createElement('div');
      row.className = 'form-group gantt-date';
      row.append(html`
        <div class="d-flex justify-content-between align-items-center mb-1">
          <strong>Date ${i + 1}</strong>
          <a href="#" class="icon-action" title="Remove this date"><span class="bi bi-x-circle"></span> Remove</a>
        </div>
        <div class="row">
          <div class="col-4">Start</div>
          <div class="col-8"><select class="form-select form-select-sm" name="start" aria-label="Start"></select></div>
        </div>
        <div class="row">
          <div class="col-4">End</div>
          <div class="col-8"><select class="form-select form-select-sm" name="end" aria-label="End"></select></div>
        </div>
        <div class="row">
          <div class="col-4">Color</div>
          <div class="col-8"><input class="form-control form-control-sm" type="color" name="color" aria-label="Color"></div>
        </div>
        <div class="row">
          <div class="col-4">Transparency</div>
          <div class="col-8"><input type="range" class="form-range" name="transparency" aria-label="Transparency" min="0" max="1" step="0.01"></div>
        </div>`);
      const field = name => /** @type {HTMLInputElement} */ (row.querySelector(`[name="${name}"]`));
      ['start', 'end'].forEach(name => MT.fillSelect(field(name), ctx.session.data.nodeFields, { none: true }));
      field('start').value = date.start;
      field('end').value = date.end;
      field('color').value = date.color;
      field('transparency').value = date.transparency;
      // (A new field drops the name the key gave the old one)
      field('start').addEventListener('change', e => update(i, { start: /** @type {HTMLInputElement} */ (e.target).value, label: '' }));
      field('end').addEventListener('change', e => update(i, { end: /** @type {HTMLInputElement} */ (e.target).value, label: '' }));
      field('color').addEventListener('input', e => update(i, { color: /** @type {HTMLInputElement} */ (e.target).value }));
      field('transparency').addEventListener('input', e => update(i, { transparency: parseFloat(/** @type {HTMLInputElement} */ (e.target).value) }));
      row.querySelector('a').addEventListener('click', e => {
        e.preventDefault();
        setDates(dates().filter((d, j) => j !== i));
        showDates();
      });
      list.append(row);
    });
  }

  $('.add-date').addEventListener('click', () => {
    // The colour-blind-safe default palette (#294), in shades beyond its own colours
    const colors = MT.extendPalette(MT.COLOR_BLIND_SAFE, dates().length + 1);
    setDates(dates().concat([{ start: 'None', end: 'None', color: colors[dates().length], transparency: 0.4 }]));
    showDates();
  });

  function setBackground() {
    paintBackground($('.gantt'), settings.get('background-color'), { property: 'background' });
    const contrast = settings.get('background-color-contrast');
    xAxis.style('color', contrast);
    axisBackground.attr('fill', settings.get('background-color'));
    yAxis.style('color', contrast);
    hoverDate.attr('fill', contrast);
    hoverLine.style('stroke', contrast);
  }

  // With no dates chosen, it starts on the data's first field of dates
  if (!dates().length) {
    const [field] = MT.dateFields(ctx.session.data.nodes, ctx.session.data.nodeFields);
    if (field) setDates([{ start: field, end: 'None', color: MT.COLOR_BLIND_SAFE[0], transparency: 0.4 }]);
  }

  // The settings start open when there's nothing to draw
  MT.paneToggle($('.settings-toggle'), pane, !dates().length, { beside: scroller, resize: draw });
  // (Exported whole, with the axis under the last row; it returns to the view's
  // bottom once the copy is made)
  MT.svgExport(root, () => {
    placeAxis(true);
    hideRingForExport(svg.node());
    const removeKey = exportKey();
    setTimeout(() => { placeAxis(); removeKey(); });
    return svg.node();
  }, settings);

  // The pane's colors and transparencies follow changes made in the key
  const showPaneColors = () => list.querySelectorAll('.gantt-date').forEach((row, i) => {
    const date = dates()[i];
    if (!date) return;
    const color = /** @type {HTMLInputElement} */ (row.querySelector('[name="color"]'));
    const transparency = /** @type {HTMLInputElement} */ (row.querySelector('[name="transparency"]'));
    if (color.value !== date.color) color.value = date.color;
    if (parseFloat(transparency.value) !== date.transparency) transparency.value = String(date.transparency);
  });
  const stop = [
    MTBind(pane, settings),
    settings.subscribe('gantt-dates', () => { showPaneColors(); draw(); }),
    settings.subscribe(['gantt-key-show', 'gantt-key-counts'], () => showKey(bars())),
    MT.onDockChange(root, draw),
    events.on('background-color-change', setBackground),
    ...['node-visibility-change', 'cluster-visibility-change'].map(type => events.on(type, draw)),
    // (The row is marked only while its node is selected)
    events.on('node-selection-change', () => { if (matchId !== null) draw(); }),
    onSearchMatch(events, showMatch)
  ];
  showDates();
  draw();

  return {
    resize() {
      draw();
      if (revealPending) reveal();
    },
    destroy: () => stop.forEach(fn => fn())
  };
}

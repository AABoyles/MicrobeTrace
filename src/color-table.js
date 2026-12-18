// @ts-check
// The color tables: a legend of the colors of each value of the node and link color variables,
// in which each color, transparency and name can be changed, and the suggestion to show a
// many-valued color as shapes too. Moved out of src/index.js (#614). MT.showColorTable draws one.
import * as intl from './format.js';
import { html } from './trusted.js';
import { RAMP_SCHEMES } from './color-ramp.js';

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session and temp
 */
export function installColorTables(MT, env) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const settings = MT.settings, events = MT.events;
  const get = key => settings.get(key);

  // The color tables ----------------------------------------------------------

  // The color table's heading row: the swatches' column, then Value and Count, which sort
  // it, and Frequency. The table's title is in its header (MT.floatingTable), where it can
  // be renamed and is kept for the variable (#295).
  function colorTableHeader(kind, header, counts, frequencies) {
    const widget = name => kind + "-color-table-" + name;
    // (Sorted by name and then by count, the count decides the order, so only its arrow shows)
    const bycount = counts && !!get(widget("counts-sort"));
    // The column it's sorted by flips; the other sorts ascending
    const sortBy = (key, other) => () => {
      const sorted = (key === "counts") === bycount;
      settings.set(widget(other + "-sort"), "");
      settings.set(widget(key + "-sort"), sorted && get(widget(key + "-sort")) === "ASC" ? "DESC" : "ASC");
      showColorTable(kind);
    };
    header.append(html`<th scope="col" class="legend-mark"><span class="visually-hidden">Color</span></th>`);
    header.append(MT.sortHeader("Value", bycount ? "" : get(widget("name-sort")), sortBy("name", "counts")));
    if (counts) header.append(MT.sortHeader("Count", get(widget("counts-sort")), sortBy("counts", "name")));
    if (frequencies) header.append(html`<th scope="col" class="legend-number">Frequency</th>`);
  }

  // The table's title: the variable's name, or the one it was renamed to (#295)
  function colorTableTitle(kind, variable) {
    const overwrite = env.session.style.overwrite || {};
    return overwrite[kind + "ColorHeaderVariable"] == variable ? overwrite[kind + "ColorHeaderTitle"] : (kind === "node" ? "Node " : "Link ") + MT.titleize(variable); // eslint-disable-line eqeqeq -- variable names may come from a saved session, where they may be stored as numbers
  }

  // A value's new color, kept in the session's table for the variable (or the
  // timeline's copy of it, while the timeline is on)
  function setValueColor(kind, variable, value, color) {
    // The maps and their saved values: nodeColorMap, nodeColorsTable and so on
    const colorMap = kind + "ColorMap", savedColors = kind + "ColorsTable", savedKeys = kind + "ColorsTableKeys";
    // During the timeline the colors are kept separately (as linkColorsKeys, for links)
    const timelineColors = kind + "Color", timelineKeys = kind === "node" ? "nodeColorKeys" : "linkColorsKeys";
    const key = env.session.style[savedKeys][variable].findIndex(k => k === value);
    env.session.style[savedColors][variable].splice(key, 1, color);
    if (get("node-timeline-variable") === "None") {
      env.temp.style[colorMap] = MT.colorScale(env.session.style[savedColors][variable], env.session.style[savedKeys][variable]);
    } else {
      const timelineKey = env.temp.style[timelineKeys].findIndex(k => k === value);
      env.temp.style[timelineColors].splice(timelineKey, 1, color);
      env.temp.style[colorMap] = MT.colorScale(env.temp.style[timelineColors], env.temp.style[timelineKeys]);
    }
    events.emit(kind + "-color-change");
  }

  // A value's new transparency. The alphas are kept in the order the color map gives the
  // values (order), which is not the table's sorted order, so the value's place is found in order (#623)
  function setValueAlpha(kind, order, value, alpha) {
    env.session.style[kind + "Alphas"].splice(order.indexOf(value), 1, alpha);
    env.temp.style[kind + "AlphaMap"] = MT.colorScale(env.session.style[kind + "Alphas"], order);
    events.emit(kind + "-color-change");
  }

  // The color table's row for the ith of values: its swatch (which sets its color and
  // transparency), name, count and frequency; the name can be changed too
  function colorTableRow(kind, variable, order, value, { names, aggregates, total, counts, frequencies }) {
    const row = document.createElement("tr");
    const mark = row.appendChild(document.createElement("td"));
    mark.className = "legend-mark";
    mark.append(MT.legendSwatch({
      value: names[value] || MT.valueLabel(value),
      color: () => env.temp.style[kind + "ColorMap"](value),
      alpha: () => env.temp.style[kind + "AlphaMap"](value),
      palette: () => env.session.style[kind + "Colors"] || MT.COLOR_BLIND_SAFE,
      onColor: color => setValueColor(kind, variable, value, color),
      onAlpha: alpha => setValueAlpha(kind, order, value, alpha)
    }));
    row.append(html`<td data-value="${value}">${names[value] || MT.valueLabel(value)}</td>`);
    if (counts) row.append(html`<td class="legend-number">${aggregates[value]}</td>`);
    if (frequencies) row.append(html`<td class="legend-number">${intl.count((aggregates[value] / total))}</td>`);
    MT.nameRow(row, names[value] || MT.valueLabel(value));
    // Double-click a value (or press F2 or Enter on it) to rename it
    const name = /** @type {HTMLElement} */ (row.querySelector("td[data-value]"));
    MT.renamable(name);
    name.addEventListener("focusout", () => {
      name.contentEditable = "false";
      names[value] = name.textContent;
      MT.nameRow(row, name.textContent);
    });
    return row;
  }

  // A table of the colors of each value of the node (or link) color variable,
  // in which each color, transparency and name can be changed
  function showColorTable(kind) {
    const variable = get(kind + "-color-variable");
    const table = byId(kind + "-color-table"), wrapper = byId(kind + "-color-table-wrapper");
    const widget = name => kind + "-color-table-" + name;
    if (variable === "None") {
      table.replaceChildren();
      wrapper.style.display = "none";
      events.emit(kind + "-color-change");
      return;
    }
    const counts = get(widget("counts")), frequencies = get(widget("frequencies"));
    table.replaceChildren(html`<thead><tr></tr></thead><tbody></tbody>`);
    colorTableHeader(kind, table.querySelector("tr"), counts, frequencies);

    const names = env.session.style[kind + "ValueNames"] = env.session.style[kind + "ValueNames"] || {};
    const aggregates = kind === "node" ? MT.createNodeColorMap() : MT.createLinkColorMap();
    const total = (kind === "node" ? MT.getVisibleNodes() : MT.getVisibleLinks()).length;
    if (kind === "node") showRampRows();
    const ramp = kind === "node" && env.temp.style.nodeColorRamp;
    if (ramp) {
      table.replaceChildren(rampLegend(ramp, aggregates, { total, counts, frequencies }));
      MT.legendHead(wrapper, colorTableTitle(kind, variable), Object.keys(aggregates).length);
      wrapper.style.display = get(widget("show")) ? "" : "none";
      events.emit(kind + "-color-change");
      return;
    }
    // The colors and transparencies are kept in the order the map gives (order); the table lists them sorted (#623)
    const order = Object.keys(aggregates);
    const values = MT.sortColorValues(order.slice(), aggregates, get(widget("name-sort")), get(widget("counts-sort")));
    const body = table.querySelector("tbody");
    values.forEach(value => {
      body.append(colorTableRow(kind, variable, order, value, { names, aggregates, total, counts, frequencies }));
    });
    MT.legendHead(wrapper, colorTableTitle(kind, variable), values.length);

    MT.sortableLegend(body);
    wrapper.style.display = get(widget("show")) ? "" : "none";
    events.emit(kind + "-color-change");
  }

  MT.showColorTable = showColorTable;

  // The legend of a ramp (#571): the ramp as a gradient with its values labelled beneath, and a
  // row for the nodes with no value, whose swatch sets their color. Its rows are the nodes with
  // a value and those without, counted as the table's rows are.
  function rampLegend(ramp, aggregates, { total, counts, frequencies }) {
    const fragment = html`<thead><tr></tr></thead><tbody></tbody>`;
    const header = fragment.querySelector("tr"), body = fragment.querySelector("tbody");
    header.append(html`<th scope="col" class="legend-mark"><span class="visually-hidden">Color</span></th><th scope="col">Value</th>`);
    if (counts) header.append(html`<th scope="col" class="legend-number">Count</th>`);
    if (frequencies) header.append(html`<th scope="col" class="legend-number">Frequency</th>`);
    let present = 0, missing = 0;
    for (const value of Object.keys(aggregates)) {
      if (Number.isNaN(ramp.position(value))) missing += aggregates[value];
      else present += aggregates[value];
    }
    const cells = (row, n) => {
      if (counts) row.append(html`<td class="legend-number">${intl.count(n)}</td>`);
      if (frequencies) row.append(html`<td class="legend-number">${intl.count(total ? n / total : 0)}</td>`);
    };

    const row = body.appendChild(document.createElement("tr"));
    row.className = "legend-ramp-row";
    const cell = row.appendChild(document.createElement("td"));
    cell.colSpan = 2;
    const ticks = ramp.ticks();
    const bar = cell.appendChild(document.createElement("div"));
    bar.className = "legend-ramp";
    bar.setAttribute("role", "img");
    const ends = ramp.domain ? `from ${tickLabel(ramp.domain[0])} to ${tickLabel(ramp.domain[1])}` : "with no values";
    bar.setAttribute("aria-label", `${RAMP_NAMES[ramp.scheme] || "Color"} ramp, ${RAMP_SCALE_NAMES[ramp.scale]}, ${ends}`);
    // (Set as a property: the CSP allows it, as it would not a style attribute)
    bar.style.backgroundImage = ramp.gradient();
    const labels = cell.appendChild(document.createElement("div"));
    labels.className = "legend-ramp-ticks";
    labels.setAttribute("aria-hidden", "true");
    for (const tick of ticks) {
      const label = labels.appendChild(document.createElement("span"));
      label.textContent = tickLabel(tick.value);
      label.style.left = tick.position * 100 + "%";
      if (tick.position <= 0) label.classList.add("legend-ramp-first");
      else if (tick.position >= 1) label.classList.add("legend-ramp-last");
    }
    cells(row, present);

    if (missing) {
      const empty = body.appendChild(document.createElement("tr"));
      const mark = empty.appendChild(document.createElement("td"));
      mark.className = "legend-mark";
      mark.append(MT.legendSwatch({
        value: "(Empty)",
        color: () => get("node-color-missing"),
        alpha: () => 1,
        palette: () => env.session.style.nodeColors || MT.COLOR_BLIND_SAFE,
        onColor: color => settings.set("node-color-missing", color),
        onAlpha: () => {}
      }));
      empty.append(html`<td>(Empty)</td>`);
      cells(empty, missing);
    }
    return fragment;
  }

  // The scheme and scale as the legend's description names them
  const RAMP_NAMES = Object.fromEntries(Object.entries(RAMP_SCHEMES).map(([key, scheme]) => [key, key === "stops" ? "Low, medium and high" : scheme.label]));
  const RAMP_SCALE_NAMES = { linear: "linear", quantile: "by rank", log: "log scale" };
  // A ramp's value as its legend labels it: few digits, as the ends of a range need no more
  const tickLabel = value => intl.number(value, { maximumSignificantDigits: 4 });

  // The ramp's settings show only for a numeric field, and its colors only for its scheme
  function showRampRows() {
    const variable = get("node-color-variable");
    const numeric = variable !== "None" && MT.numericFields(env.session.data.nodes, [variable]).length === 1;
    const ramped = numeric && get("node-color-numeric") !== "categories";
    document.querySelectorAll(".node-color-numeric-row").forEach(row => { /** @type {HTMLElement} */ (row).hidden = !numeric; });
    document.querySelectorAll(".node-color-ramp-row").forEach(row => { /** @type {HTMLElement} */ (row).hidden = !ramped; });
    document.querySelectorAll(".node-color-stops-row").forEach(row => { /** @type {HTMLElement} */ (row).hidden = !ramped || get("node-color-scheme") !== "stops"; });
  }
  settings.subscribe(["node-color-numeric", "node-color-scheme", "node-color-ramp-scale", "node-color-low", "node-color-medium", "node-color-high", "node-color-missing"],
    () => showColorTable("node"));
  showRampRows();

  ["node", "link"].forEach(kind => {
    const wrapper = byId(kind + "-color-table-wrapper");
    const toggle = key => () => {
      settings.set(key, !get(key));
      showColorTable(kind);
    };
    MT.floatingTable(wrapper, byId(kind + "-color-table-context"), {
      label: kind === "node" ? "Node color legend" : "Link color legend",
      onHide: () => settings.set(kind + "-color-table-show", false),
      onCounts: toggle(kind + "-color-table-counts"),
      onFrequencies: toggle(kind + "-color-table-frequencies"),
      checked: action => !!get(kind + "-color-table-" + action),
      onSelect: kind === "node" ? selectNodesOfRow : undefined,
      //#295
      onTitle: title => {
        env.session.style.overwrite[kind + "ColorHeaderVariable"] = get(kind + "-color-variable");
        env.session.style.overwrite[kind + "ColorHeaderTitle"] = title;
      }
    });
    settings.subscribe(kind + "-color-variable", () => showColorTable(kind));
    const showWrapper = () => {
      wrapper.style.display = get(kind + "-color-table-show") && get(kind + "-color-variable") !== "None" ? "" : "none";
    };
    settings.subscribe(kind + "-color-table-show", showWrapper, { reload: true });
    // And at startup: until then a table with no color variable showed as an empty sliver with
    // just its options button, and an export copied it (#387)
    showWrapper();
  });

  // Selects the visible nodes whose color value is a row's value, in place of
  // the selection (#295): the menu's Select These Nodes, for keyboard users too.
  // The selection's announcement comes from node-selection-change, as for any change.
  function selectNodesOfRow(cell) {
    if (!cell) return MT.announce("Choose a value in the table first.");
    const variable = get("node-color-variable"), value = cell.dataset.value;
    env.session.data.nodes.forEach(d => { d.selected = !!d.visible && String(d[variable]) === value; });
    events.emit("node-selection-change");
  }

  // A categorical node color with more values than a few is hard to tell apart
  // by color alone, so once per variable (#294) the page suggests showing it as
  // shapes too, in a toast the user can take or leave. Only when the variable is
  // chosen, not when a session that already has it is opened.
  const shapeSuggested = new Set();
  settings.subscribe("node-color-variable", variable => {
    if (variable === "None" || shapeSuggested.has(variable) || get("node-symbol-variable") !== "None") return;
    // (A ramp tells its values apart by their place on it, so shapes would not help, #571)
    if (MT.nodeColorRamped(variable)) return;
    const values = new Set(env.session.data.nodes.filter(d => d.visible).map(d => String(d[variable]))).size;
    // (Up to six values, or seven with (Empty), are still told apart by color)
    if (values <= 6) return;
    shapeSuggested.add(variable);
    // (A toast is text, so the name needs no escaping, #398)
    const name = MT.titleize(variable);
    MT.toast.info(`${intl.count(values)} values of ${name} are hard to tell apart by color alone. Show ${name} as shapes too?`,
      taken => { if (taken && get("node-color-variable") === variable) settings.set("node-symbol-variable", variable); },
      { action: "Show as shapes" });
  });
}

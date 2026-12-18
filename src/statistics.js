// @ts-check
// The network summary along the bottom of the page: its figures, the menu that chooses them,
// the announcement of selection changes, and MT.tabulate, which draws a table into an SVG
// export. Moved out of src/index.js (#614); d3 comes from the page's bundle.
import * as intl from './format.js';

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session
 * @param {{ fitBottom: () => void }} page `fitBottom` resizes the views above what the page shows along the bottom
 * @returns {{ note: (text: string) => void }} `note` is for what a search found, said with the next selection announcement
 */
export function installStatistics(MT, env, { fitBottom }) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const settings = MT.settings, events = MT.events;
  const get = key => settings.get(key);

  // The summary is one line along the bottom of the page, under every view
  // (#529). It shows (when it's set to) once there's a network, and the View
  // menu turns it on and off.
  const statistics = byId("network-statistics");
  const summaryToggle = byId("network-summary-toggle");
  MT.showStatistics = () => {
    const on = !!get("network-statistics-show");
    summaryToggle.setAttribute("aria-pressed", String(on));
    statistics.hidden = !(on && env.session.data.nodes.length > 0);
    fitBottom();
    if (!statistics.hidden) MT.updateStatistics();
  };
  settings.subscribe("network-statistics-show", MT.showStatistics, { reload: true });
  summaryToggle.addEventListener("click", () => settings.set("network-statistics-show", !get("network-statistics-show")));

  // Which figures it shows, chosen in its menu. A group with none shown goes,
  // with the dot before it; and the last figure shown can't be turned off, as
  // hiding the summary is the menu's first item.
  const summaryMenu = byId("network-statistics-context");
  const statItems = () => /** @type {HTMLElement[]} */ (Array.from(summaryMenu.querySelectorAll("[data-stat]")));
  const shownStats = () => {
    const chosen = get("network-statistics-items");
    return Array.isArray(chosen) ? chosen : MT.defaultWidgets["network-statistics-items"];
  };
  const showStatItems = () => {
    const shown = shownStats();
    statistics.querySelectorAll(".stat").forEach(stat => {
      /** @type {HTMLElement} */ (stat).hidden = !shown.includes(/** @type {HTMLElement} */ (stat).dataset.stat);
    });
    let firstGroup = true;
    statistics.querySelectorAll(".stat-group").forEach(group => {
      const stats = /** @type {HTMLElement[]} */ (Array.from(group.querySelectorAll(".stat:not([hidden])")));
      /** @type {HTMLElement} */ (group).hidden = !stats.length;
      // (No comma before a group's first figure, and no dot before the first group)
      stats.forEach((stat, i) => { /** @type {HTMLElement} */ (stat.querySelector(".stat-sep")).hidden = i === 0; });
      /** @type {HTMLElement} */ (group.querySelector(".group-sep")).hidden = firstGroup || !stats.length;
      if (stats.length) firstGroup = false;
    });
    const last = statItems().filter(item => shown.includes(item.dataset.stat || "")).length === 1;
    statItems().forEach(item => {
      const on = shown.includes(item.dataset.stat || "");
      item.setAttribute("aria-checked", String(on));
      item.toggleAttribute("disabled", on && last);
    });
  };
  settings.subscribe("network-statistics-items", showStatItems, { reload: true });
  showStatItems();
  // What it says, as text: the figures shown, with their commas and dots (for
  // the network's image export)
  MT.networkSummaryText = () => Array.from(statistics.querySelectorAll(".stat-group:not([hidden])"), group =>
    Array.from(group.querySelectorAll(".stat:not([hidden])"), stat => Array.from(stat.childNodes)
      .filter(part => !(part instanceof HTMLElement && part.classList.contains("stat-sep")))
      .map(part => part.textContent).join("").replace(/\s+/g, " ").trim()).join(", ")
  ).join(" \u00b7 ");

  // Its menu: right-click it, or press the menu key or Shift+F10 on it. The menu
  // takes the focus, the arrows move between its items, and Escape closes it and
  // gives the focus back. A figure's item turns it on or off and leaves the menu
  // open, to choose several.
  const menuItems = () => /** @type {HTMLElement[]} */ (Array.from(summaryMenu.querySelectorAll(".dropdown-item:not(:disabled)")));
  const closeSummaryMenu = (refocus = false) => {
    if (!summaryMenu.classList.contains("show")) return;
    summaryMenu.classList.remove("show");
    if (refocus && !statistics.hidden) statistics.focus();
  };
  const openSummaryMenu = (x, y, focus) => {
    // Bootstrap's .show is what shows a .dropdown-menu (#694)
    summaryMenu.classList.add("show");
    Object.assign(summaryMenu.style, { position: "fixed", left: "0px", top: "0px", zIndex: "1060" });
    // At the point, or above it where it wouldn't fit below (the summary is at the
    // bottom of the page), and inside the window
    const box = summaryMenu.getBoundingClientRect();
    summaryMenu.style.left = Math.max(0, Math.min(x, innerWidth - box.width)) + "px";
    summaryMenu.style.top = Math.max(0, y + box.height > innerHeight ? y - box.height : y) + "px";
    if (focus) menuItems()[0]?.focus();
  };
  statistics.addEventListener("contextmenu", e => {
    e.preventDefault();
    openSummaryMenu(e.clientX, e.clientY, false);
  });
  statistics.addEventListener("keydown", e => {
    if (e.key !== "ContextMenu" && !(e.key === "F10" && e.shiftKey)) return;
    e.preventDefault();
    const box = statistics.getBoundingClientRect();
    openSummaryMenu(box.left, box.top, true);
  });
  // (Taken in the capture phase, before the keys of the page's menus and views)
  window.addEventListener("keydown", e => {
    if (!summaryMenu.contains(/** @type {Node} */ (e.target))) return;
    const list = menuItems(), at = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    if (["ArrowDown", "ArrowUp", "Escape", "Tab"].includes(e.key)) e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      list[(at + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      closeSummaryMenu(true);
    }
  }, true);
  document.addEventListener("click", e => { if (!summaryMenu.contains(/** @type {Node} */ (e.target))) closeSummaryMenu(); });
  summaryMenu.addEventListener("click", e => {
    const item = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest(".dropdown-item"));
    if (!item || item.matches(":disabled")) return;
    if (item.dataset.action === "hide") {
      closeSummaryMenu();
      settings.set("network-statistics-show", false);
      return;
    }
    const stat = item.dataset.stat;
    if (!stat) return;
    const shown = shownStats();
    // (Kept in the order the summary shows them)
    const next = statItems().map(i => i.dataset.stat || "").filter(s => s === stat ? !shown.includes(s) : shown.includes(s));
    settings.set("network-statistics-items", next);
  });
  // Selection changes are announced (with the search's count, when a search made
  // them, so one message says both)
  let searchNote = "", announcedSelection = 0;

  events.on("node-selection-change", () => {
    const selected = env.session.data.nodes.filter(d => d.selected).length;
    byId("number-of-selected-nodes").textContent = intl.count(selected);
    const parts = [searchNote];
    if (selected !== announcedSelection || searchNote) {
      parts.push(selected ? `${intl.count(selected)} node${selected === 1 ? "" : "s"} selected` : "No nodes selected");
    }
    announcedSelection = selected;
    searchNote = "";
    const message = parts.filter(Boolean).join(". ");
    if (message) MT.announce(message);
  });

  // An SVG copy of a table, for exports, where the table sits over origin (the
  // element the SVG is a picture of). Cell values are written as text, never as
  // markup (they can come from loaded files); a value {swatch: color} makes a
  // color swatch, its color set through the style API, which ignores anything
  // that isn't a valid color.
  MT.tabulate = (data, columns, wrapper, container, origin) => {
    const box = wrapper.getBoundingClientRect(), at = origin.getBoundingClientRect();
    let foreignObj = d3.select(container).append("svg:foreignObject")
      .attr("x", box.left - at.left)
      .attr("y", box.top - at.top)
      .attr("width", box.width)
      .attr("height", box.height);
    let body = foreignObj
      .append("xhtml:body")
      .append("table")
      .style('position', 'absolute')
      .style('top', '0')
      .style('width', '100%')
      .style('height', '100%')
      .attr('cellpadding', '1px')
      .attr("class", "table-bordered");
    let thead = body.append("thead"),
        tbody = body.append("tbody");
    thead.append("tr")
      .selectAll("th")
      .data(columns)
      .enter()
      .append("th")
      .text(column => column);
    tbody.selectAll("tr")
      .data(data)
      .enter()
      .append("tr")
      .selectAll("td")
      .data(row => columns.map(column => ({ column: column, value: row[column.split(" ")[0]] })))
      .enter()
      .append("td")
      .each(function(d) {
        const cell = d3.select(this);
        if (d.value !== null && typeof d.value === "object" && "swatch" in d.value) {
          cell.append("div")
            .style("margin-left", "5px")
            .style("width", "40px")
            .style("height", "12px")
            .style("background", String(d.value.swatch));
        } else if (d.value !== undefined && d.value !== null) {
          cell.text(String(d.value));
        }
      });
    return foreignObj;
  };

  return { note: text => { searchNote = text; } };
}

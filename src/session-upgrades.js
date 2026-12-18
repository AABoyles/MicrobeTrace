// @ts-check
// Session upgrades: what a session or style file saved by an older MicrobeTrace needs changed
// before it is applied (src/apply-session.js). Each is a plain function of the saved settings, so
// the unit tests run them in Node (#667). They write the settings directly, as they run before
// anything subscribes to them.
//
// A saved session is hostile input: each reads only plain values and own keys.

/**
 * Sessions saved before the Crosstab took the Aggregation's name (#553) have no Aggregation
 * settings. Their Aggregation views counted the nodes by cluster, so each reopens counting
 * them that way: a row per cluster, and no column variable. (A Crosstab in them opens as the new
 * Aggregation does, with the first two categorical fields.) A saved session is hostile input:
 * only plain layout items are read, and only whole copy numbers name settings.
 * @param {Record<string, any>} widgets the saved session's settings, changed in place
 * @param {any} layout the saved session's layout (MT.cacheLayout's)
 * @returns {boolean} whether any were upgraded
 */
/* eslint-disable no-restricted-syntax -- session upgrade, run before anything subscribes (#553) */
export function upgradeAggregation(widgets, layout) {
  if (!widgets || typeof widgets !== 'object' || Object.hasOwn(widgets, 'aggregation-show')) return false;
  const copies = [];
  const visit = item => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item.content)) return item.content.forEach(visit);
    if (item.type !== 'aggregation') return;
    copies.push(Number.isInteger(item.instance) && item.instance > 1 && item.instance < 100 ? item.instance : 1);
  };
  visit(layout);
  copies.forEach(instance => {
    const suffix = instance > 1 ? '@' + instance : '';
    widgets['aggregation-data' + suffix] = 'nodes';
    widgets['aggregation-column-variable' + suffix] = 'None';
    widgets['aggregation-row-variable' + suffix] = 'cluster';
  });
  return copies.length > 0;
}
/* eslint-enable no-restricted-syntax */

/**
 * Sessions from before 0.8.0 hid the nodes after a date with the epi curve's brush; the global
 * timeline does that now (#366): a session saved with nodes hidden so has the timeline at that
 * date, where it can be moved or turned off.
 * @param {any} session the session being opened, its settings and network changed in place
 * @param {(value: any) => any} parseDate MT.parseDate
 * @param {(field: string) => number[]} nodeTimes MT.nodeTimes: the times of the nodes' values of a field
 */
export function keepBrushedDates(session, parseDate, nodeTimes) {
  const widgets = session.style.widgets, field = widgets["timeline-date-field"];
  if (!field || field === "None" || (widgets["node-timeline-variable"] || "None") !== "None") return;
  const until = +parseDate(session.state.timeEnd);
  const hides = until > 0 && session.data.nodeFields.includes(field) && nodeTimes(field).some(time => time > until);
  /* eslint-disable no-restricted-syntax -- session upgrade, before anything subscribes (#366) */
  if (hides) {
    widgets["node-timeline-variable"] = field;
    session.network.timelinePinned = session.network.allPinned;
    session.network.timelineNodes = (session.network.nodes || []).map(node => Object.assign({}, node));
  } else {
    widgets["timeline-date-field"] = "None";
  }
  /* eslint-enable no-restricted-syntax */
}

// The settings a session file gives, as own, plain keys only. A file is hostile
// input: a "__proto__" key must not reach the merge, where it would set the
// prototype of the widgets (#403).
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);
/**
 * @param {any} widgets
 * @returns {Record<string, any>}
 */
export function safeWidgets(widgets) {
  const out = {};
  if (!widgets || typeof widgets !== 'object') return out;
  for (const key of Object.keys(widgets)) {
    if (!unsafeKeys.has(key)) out[key] = widgets[key];
  }
  return out;
}

/**
 * The settings of a style (or a session's style) saved before settings it has were renamed: the
 * pruning (#236) and the tree's layout and branch mode.
 * @param {any} widgets the saved settings, changed in place
 */
export function upgradeStyleWidgets(widgets) {
  // Sessions from before there were two ways to prune (#236) had an on/off
  // link-show-nn, which ran the minimum spanning tree
  const old = widgets && widgets["link-show-nn"];
  if (old !== undefined) {
    // eslint-disable-next-line no-restricted-syntax -- session upgrade, before anything subscribes (#236)
    if (widgets["link-prune"] === undefined) widgets["link-prune"] = (old === true || old === "true") ? "mst" : "none";
    delete widgets["link-show-nn"];
  }
  // Sessions from before the tree's layout and branch mode were one setting each kept an on/off
  // setting per choice (tree-layout-vertical, ...): the one that's on is the setting, so the
  // defaults don't take its place
  const choices = { "tree-layout": ["vertical", "horizontal", "circular"], "tree-mode": ["square", "smooth", "straight"] };
  Object.entries(choices).forEach(([key, values]) => {
    if (!widgets || typeof widgets !== "object" || widgets[key] !== undefined) return;
    const on = values.find(v => widgets[key + "-" + v] === true || widgets[key + "-" + v] === "true");
    // eslint-disable-next-line no-restricted-syntax -- session upgrade, before anything subscribes (#236)
    if (on) widgets[key] = on;
  });
}

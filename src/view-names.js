// @ts-check
// The names a view can have, and the names that were renamed to one of them (#597).
//
// A session, a layout and a setting all name views by a string they were saved with, so any
// of them can name anything. A name is a view only if it is listed here: it is then the name
// of a file in components/, and nothing else is ever fetched or imported for it. MT.views is
// keyed by these names, and views.js checks against it. The list is a fixed one, not the
// directory's, because the page can't read the directory; test/unit/view-names.test.mjs checks
// it against components/.

/** Renamed views, and the view that opens in their place (see MT.viewAliases in views.js) */
export const VIEW_ALIASES = Object.freeze({
  '2d_network': 'network', 'pixi': 'network', '3d_network': 'network', 'globe': 'geo_map', 'choropleth': 'geo_map',
  'histogram': 'graph', 'scatterplot': 'graph', 'timeline': 'graph', 'flow_diagram': 'sankey_diagram', 'crosstab': 'aggregation'
});

/** Every view, by its name (the files of components/NAME.html and components/NAME.js) */
export const VIEW_NAMES = Object.freeze([
  'files', 'network', 'graph', 'bubbles', 'sankey_diagram', 'heatmap', 'gantt', 'table', 'aggregation',
  'waterfall', 'cluster_growth', 'conflicts', 'cluster_changes', 'geo_map', 'phylogenetic_tree', 'sequences',
  'network_statistics'
]);

/**
 * The view a name stands for: a renamed view's new name, or else the name itself. Only an own
 * property counts, so 'constructor' or '__proto__' stays as it is (#597).
 * @param {string} name
 * @returns {string}
 */
export function viewNameOf(name) {
  return Object.hasOwn(VIEW_ALIASES, name) ? VIEW_ALIASES[/** @type {keyof typeof VIEW_ALIASES} */ (name)] : name;
}

/**
 * Whether a name, after its alias is resolved, is one of the views. Anything else (a path, an
 * inherited property name, a non-string) is refused before anything is fetched (#597).
 * @param {unknown} name
 * @returns {boolean}
 */
export function isViewName(name) {
  return typeof name === 'string' && VIEW_NAMES.some(view => view === viewNameOf(name));
}

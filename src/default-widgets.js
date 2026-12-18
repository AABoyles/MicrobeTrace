// @ts-check
// The settings' defaults (MT.defaultWidgets), split from common.js (#667).
//
// A new or reset session starts with a copy of these in session.style.widgets, a saved session's
// settings are laid over them, and a view's own copy of a setting falls back to them. Every
// setting needs one here (test/unit/control-defaults.test.mjs checks the controls' own).
// Pure data: a leaf module with no imports, so it can be read in Node.

// A new object each call: createMT gives each MT its own (so a test or a page that changes one
// leaves the others alone).
export function defaultWidgets() {
  return {
    // Which floating tables and panels are shown
    "link-color-table-show": true,
    "link-dash-table-show": true,
    "network-statistics-show": true,
    // The figures the network summary shows, of those its menu lists (#529)
    "network-statistics-items": ["total-nodes", "visible-nodes", "singletons", "selected", "total-links", "visible-links", "clusters"],
    "node-color-table-show": true,
    "node-symbol-table-show": true,
    "polygon-color-table-show": true,
    "network-gridlines-show": false,
    "node-label-orientation": "Right",
    "align-sw": false,
    "align-none": true,
    "ambiguity-resolution-strategy": "AVERAGE",
    "ambiguity-threshold": 0.015,
    "background-color": "auto", // the theme's page color (#427); a hex color is the user's own
    "background-color-contrast": "#000000",
    // The cluster growth view (#455). The field "None" means the timeline's, else the first date column.
    "cluster-growth-field": "None",
    "cluster-growth-reference": "latest",
    "cluster-growth-reference-date": "",
    "cluster-growth-short": 12,
    "cluster-growth-long": 36,
    "cluster-growth-flag-window": "short",
    "cluster-growth-min-recent": 3,
    "cluster-growth-min-growth": 0,
    "bubble-x": "None",
    "bubble-y": "None",
    "bubble-charge": 1.5,
    "bubble-size": null, // fits the view
    "cluster-minimum-size": 1,
    // The Cluster Changes view finds the earlier run's clusters at its own saved threshold, or the current one (#454)
    "cluster-changes-threshold": "saved",
    // The Network Statistics view's measures written to the nodes as fields (#572)
    "network-statistics-fields": [],
    "default-distance-metric": "tn93",
    "distance-metrics-also": [],
    // Allele profiles (#305): a call missing from either profile is not compared ("pairwise"), or
    // a locus called in one and missing from the other is a difference ("absolute"); pairs that
    // compare fewer loci than the minimum have no distance
    "allele-missing": "pairwise",
    "allele-min-shared": 1,
    "default-view": "network",
    "filtering-epsilon": -8,
    // The Aggregation view's (each copy has its own): what it counts, by which variables (null: to
    // be chosen from the data; "None": not by one), how the cells read, its totals, and each column
    // variable's values in the order their columns were dragged to
    "aggregation-data": "nodes", // or "links" or "clusters"
    "aggregation-column-variable": null,
    "aggregation-row-variable": null,
    "aggregation-show": "count", // or "percent", "both" or "percent-count"
    "aggregation-total-column": false,
    "aggregation-total-row": false,
    "aggregation-order": {},
    // The Table view's (each copy has its own): its dataset, and for each dataset the columns
    // checked (none listed: its first five) and the order of its columns once one is moved
    "table-dataset": "nodes", // or "links" or "clusters"
    "table-columns": {},
    "table-order": {},
    // The Gantt view's key of its dates' colors (#555), and whether it counts the nodes of each
    "gantt-key-show": true,
    "gantt-key-counts": true,
    "graph-type": "histogram", // or "bar", "line", "scatter" or "rose"
    "graph-data": "links", // or "nodes" or "clusters"
    "graph-x": null, // chosen from the data
    "graph-y": null,
    "graph-horizontal": false,
    "graph-log": false,
    "graph-bin": "auto", // or the period of dates to count: "day", "week", "month" or "year"
    "graph-cumulative": false,
    "graph-stratify": "None",
    "heatmap-invertX": false,
    "heatmap-invertY": false,
    "heatmap-color-high": "#a50026",
    "heatmap-color-medium": "#ffffbf",
    "heatmap-color-low": "#313695",
    "heatmap-axislabels-show": false,
    "heatmap-order": "loaded", // or "cluster", "tree" or "similarity" (#375)
    "heatmap-variable": "", // a numeric link field; empty is the network's distance metric (#376)
    "infer-directionality-false": true,
    // What Generate makes up to go with its sequences (#513)
    "generate-demographics": false,
    "generate-places": false,
    "generate-dates": false,
    // A neutral gray, so links stand apart from the default blue nodes (#541): it is 3:1 or more
    // against white (the bar for graphics) and about 6:1 against black (#543), where the old light
    // blue was almost the node color's own lightness and hard to see on white
    "link-color": "#8c8c8c",
    "link-color-table-name-sort": "ASC",
    "link-color-table-counts-sort": "DESC",
    "link-color-table-counts": true,
    "link-color-table-frequencies": false,
    "link-color-variable": "None",
    // Links told apart by a dash pattern, as well as their color (#294)
    "link-dash-variable": "None",
    "link-directed": false,
    "link-label-variable": "None",
    "link-length": 0,
    // Above this many links within the threshold, a load asks before drawing them (#423)
    "link-draw-limit": 200000,
    "link-opacity": 0,
    "link-prune": "none",
    "link-sort-variable": "tn93",
    "link-storage": "auto",
    // The threshold each field's links were kept within, where only those were
    // kept (sparse storage); raising the threshold past it reveals no new links
    "link-stored-thresholds": {},
    "unmeasured-note-dismissed": false,
    "link-threshold": 0.015,
    "link-thresholds": {},
    "link-tooltip-variable": "None",
    "link-width": 3,
    "link-width-variable": "None",
    "link-width-max": 27,
    "link-width-min": 3,
    // The threshold sweep's range in Settings > Link Filtering (#452): null for the default,
    // 0 to twice the metric's default threshold (see src/threshold-sweep.js)
    "threshold-sweep-from": null,
    "threshold-sweep-to": null,
    "threshold-sweep-step": null,
    // Communities inside clusters (#586), in Settings > Link Filtering: the resolution (higher
    // finds more, smaller communities) and how links are weighted ("closeness" or "none")
    "community-resolution": 1,
    "community-weights": "closeness",
    // The detailed layers, drawn where geodata/ is installed (#504)
    "map-cities-show": true,
    "map-urban-show": true, // built-up areas (#526)
    "map-airports-show": false, // (#524)
    "map-ports-show": false,
    // The names of the countries, states and provinces, and seas (#523)
    "map-labels-countries-show": true,
    "map-labels-states-show": true,
    "map-labels-seas-show": true,
    "map-countries-show": true,
    "map-field-lat": "None",
    "map-field-lon": "None",
    "map-field-zipcode": "None",
    "map-field-county": "None",
    "map-field-city": "None", // places nodes by city name, worldwide (#520)
    "map-field-postcode": "None", // places nodes by postcode, in their country (#521)
    "map-field-district": "None", // places nodes by district, in their country (#522)
    "map-field-state": "None",
    "map-field-country": "None",
    "map-graticule-show": false,
    "map-link-show": true,
    "map-link-tooltip-variable": "None",
    "map-link-transparency": 0,
    "map-node-jitter-km": -2, // the farthest a node moves, in km, as a power of ten: -2 is off, 3 is 1,000 km (#530)
    "map-node-show": true,
    "map-node-tooltip-variable": "_id",
    "map-node-transparency": 0,
    "map-railways-show": false,
    "map-rivers-show": true,
    "map-roads-show": true,
    "map-projection": "mercator", // or "globe"
    "map-shade": "none", // or the regions to shade by their counts: "countries" or "states"
    "map-shade-measure": "count", // or "per100k": nodes per 100,000 people, for countries and states (#525)
    "map-shade-color-high": "#800026",
    "map-shade-color-low": "#ffffcc",
    "map-shade-color-medium": "#fd8d3c",
    "map-shade-transparency": 0.3,
    "map-states-show": true, // the US states, and zoomed in where geodata/ is installed, every country's provinces
    "network-friction": 0.4,
    "network-gravity": 0.05,
    "network-layout": "force", // or "components": the clusters arranged by size, singletons at the bottom (#574)
    "network-link-strength": 0.125,
    "node-charge": 200,
    "node-color": "#1f77b4",
    "node-color-table-name-sort": "ASC",
    "node-color-table-counts-sort": "DESC",
    "node-color-table-counts": true,
    "node-color-table-frequencies": false,
    "node-color-variable": "None",
    // A numeric node field is colored with a ramp (#571), unless its numbers are codes
    // ("categories"); the ramp's scheme ("viridis", "cividis", "plasma", "inferno", or "stops":
    // the low, medium and high colors below), its scale ("linear", "quantile" or "log"), and the
    // color of nodes with no value
    "node-color-numeric": "ramp",
    "node-color-scheme": "viridis",
    "node-color-ramp-scale": "linear",
    "node-color-low": "#313695",
    "node-color-medium": "#ffffbf",
    "node-color-high": "#a50026",
    "node-color-missing": "#bdbdbd",
    // Rules on node values and the network's structure that hide the nodes failing them, or select
    // those passing (#456, #588; see src/node-filters.js)
    "node-filters": { match: "all", rules: [], action: "filter" },
    // Node filters saved under a name, with the session: [{ name, filters }] (#588)
    "node-filter-presets": [],
    "node-highlight": false,
    "node-label-size": 16,
    "node-label-variable": "None",
    "node-radius": 250,
    "node-radius-variable": "None",
    "node-radius-min": 250,
    "node-radius-max": 4500,
    "node-symbol": "symbolCircle",
    "node-symbol-table-counts": true,
    "node-symbol-table-frequencies": false,
    "node-symbol-variable": "None",
    "node-timeline-variable": "None",
    "node-tooltip-variable": "_id",
    "polygon-color": "#bbccee",
    "polygon-color-table-name-sort": "ASC",
    "polygon-color-table-counts-sort": "DESC",
    "polygon-color-table-counts": true,
    "polygon-color-table-frequencies": false,
    "polygons-color-show": false,
    "polygons-foci": "cluster",
    "polygons-gather-force": 0,
    "polygons-show" : false,
    "reference-source-file": false,
    "reference-source-first": false,
    "reference-source-consensus": true,
    "sankey-showNodes": true,
    "search-field": "_id",
    "sequences-cell-height": 12,
    "sequences-cell-width": 2,
    "sequences-show-chars": true,
    //#298
    "search-case-sensitive": false,
    "search-whole-word" : false,
    "search-regex": false,
    "selected-color": "#ff8300",
    "selected-color-contrast": "#000000",
    "timeline-date-field": "None", // the global timeline's, while it's on
    "tree-animation-on": true,
    "tree-branch-distances-hide": true,
    "tree-branch-distance-size": 12,
    "tree-branch-nodes-show": false,
    "tree-horizontal-stretch": 1,
    "tree-layout": null, // horizontal in a view at least as wide as it is tall, vertical in a taller one; or "circular"
    "tree-leaf-label-show": false,
    "tree-leaf-label-size": 12,
    "tree-leaf-label-variable": "None",
    "tree-leaf-node-radius-variable": "None",
    "tree-leaf-node-show": true,
    "tree-leaf-node-size": null, // fits the leaf spacing
    "tree-leaf-tooltip-variable": "_id",
    "tree-mode": "square", // or "smooth" or "straight"
    "tree-round-true": false,
    "tree-ruler-show": true,
    "tree-tooltip-show": true,
    "tree-type": "weighted",
    "tree-vertical-stretch": 1
  };
}

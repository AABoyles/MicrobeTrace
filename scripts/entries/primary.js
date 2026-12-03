// The libraries the page needs before anything is drawn (#342). bundle.js builds
// this into dist/bundle.primary.js, and each import below is assigned to the global
// the app's modules read. Nothing here is a module for the app: src/ and
// components/ still read `d3`, `bootstrap` and the rest as globals.
//
// The other libraries are lazy bundles (xlsx, table, sankey, tree, alignment, geo,
// force): MT.loadLibrary fetches each when a feature first needs it (#324).
//
// d3 is imported one package at a time, and only for the functions the app calls, so
// that the ones nothing calls (brush, chord, hierarchy, ...) are left out of the bundle
// (#354). The map's d3-geo and the bubbles' d3-force are lazy bundles, as is d3.now
// and d3.timer, which only the map uses. A function the app looks up by a name built
// at run time (a symbol shape from the network's settings, a color scheme for
// set_palette) is found on d3 too, so those packages are imported whole.
import { select, pointer } from 'd3-selection';
import { active } from 'd3-transition';
import { zoom, zoomIdentity } from 'd3-zoom';
import { drag } from 'd3-drag';
import {
  max, min, extent, range, sum, group, rollup, bisectRight, histogram, tickIncrement
} from 'd3-array';
import { timeDay, timeMonday, timeMonth, timeYear } from 'd3-time';
import { timeFormat } from 'd3-time-format';
import { format } from 'd3-format';
import {
  scaleBand, scaleLinear, scaleLog, scaleOrdinal, scalePoint, scaleTime
} from 'd3-scale';
import { axisBottom, axisLeft, axisRight } from 'd3-axis';
import { color, rgb, hsl } from 'd3-color';
import { interpolateRgb } from 'd3-interpolate';
import {
  arc, line, curveNatural, symbol, symbolCircle, symbolCross, symbolDiamond, symbolSquare,
  symbolStar, symbolTriangle, symbolWye
} from 'd3-shape';
import { polygonHull } from 'd3-polygon';
import { quadtree } from 'd3-quadtree';
import * as symbolExtra from 'd3-symbol-extra';
import * as schemes from 'd3-scale-chromatic';
import * as goldenLayout from 'golden-layout/dist/esm/index.js';
// Only the parts of Bootstrap the page still uses: tabs, collapsing sections, toasts and
// dismissable alerts. Each wires its data-bs-* attributes when imported. Dialogs and menus
// are the browser's own <dialog> and popover (src/dialogs.js, #490), so neither Bootstrap's
// Modal and Dropdown nor Popper, which placed the menus, ship any more.
import Tab from 'bootstrap/js/src/tab.js';
import Collapse from 'bootstrap/js/src/collapse.js';
import Toast from 'bootstrap/js/src/toast.js';
import Alert from 'bootstrap/js/src/alert.js';
import TomSelect from 'tom-select';
import Papa from 'papaparse';
import sortable from 'html5sortable/dist/html5sortable.es.js';

// d3 is one mutable object, not the module namespace, because the extra symbol shapes
// the network offers for nodes go on it, and views read d3.* as one global.
globalThis.d3 = Object.assign({
  select, pointer, active, zoom, zoomIdentity, drag,
  max, min, extent, range, sum, group, rollup, bisectRight, histogram, tickIncrement,
  timeDay, timeMonday, timeMonth, timeYear, timeFormat, format,
  scaleBand, scaleLinear, scaleLog, scaleOrdinal, scalePoint, scaleTime,
  axisBottom, axisLeft, axisRight, color, rgb, hsl, interpolateRgb,
  arc, line, curveNatural, symbol, symbolCircle, symbolCross, symbolDiamond, symbolSquare,
  symbolStar, symbolTriangle, symbolWye, polygonHull, quadtree,
  ...schemes
}, symbolExtra);
globalThis.goldenLayout = goldenLayout;
globalThis.bootstrap = { Tab, Collapse, Toast, Alert };
globalThis.TomSelect = TomSelect;
globalThis.Papa = Papa;
globalThis.sortable = sortable;

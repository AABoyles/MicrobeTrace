// @ts-check
// The network view's controls and settings wiring: the rows that depend on settings, the tooltip
// variables menu, the buttons, the export dialog and floating tables, and every setting and event
// the view redraws from. Split out of components/network.js (#614). The view imports this; this
// never imports the view, so what it needs of the view comes in as `ops`.

import { MTBind } from '../../src/binder.js';

// Rows that only apply with some settings
export function showRows(view) {
  const rows = (selector, show) => view.root.querySelectorAll(selector).forEach(row => row.hidden = !show);
  const none = key => !view.get(key) || view.get(key) === 'None';
  rows('.node-label-row', !none('node-label-variable'));
  rows('.node-symbol-table-row', !none('node-symbol-variable'));
  rows('.node-symbol-row', none('node-symbol-variable'));
  rows('.node-max-radius-row, .node-min-radius-row', !none('node-radius-variable'));
  rows('.node-radius-row', none('node-radius-variable'));
  rows('.link-max-width-row, .link-min-width-row', !none('link-width-variable'));
  rows('.link-width-row', none('link-width-variable'));
  rows('.polygons-settings-row', view.get('polygons-show'));
  rows('.polygon-color-table-row', view.get('polygons-show') && view.get('polygons-color-show'));
  rows('.polygon-color-value-row', view.get('polygons-show') && !view.get('polygons-color-show'));
}

// The tooltip variables menu, the buttons, the export and the floating tables.
// Returns the floating tables (to be released with the settings' subscriptions)
// and the tooltip list's subscription.
export function bindControls(view, ops) {
  // The tooltip variables menu: up to three node variables
  const tooltipList = ops.app.MT.checkList(view.$('.node-tooltip-variable'), {
    name: 'node-tooltip-variable',
    max: 3,
    onChange: chosen => view.settings.set('node-tooltip-variable', chosen)
  });
  tooltipList.setOptions(ops.app.session.data.nodeFields.map(field => ({ value: field, text: ops.app.MT.titleize(field) })), ops.tooltipVariables(view));
  // A setting changed from elsewhere (a session, a WebMCP tool) shows in the boxes (#563)
  const stopTooltip = view.settings.subscribe('node-tooltip-variable', () => tooltipList.setValues(ops.tooltipVariables(view)));

  ops.showPinned(view);
  view.$('.pin-button').addEventListener('click', () => ops.pinAll(view));
  view.$('.fit-button').addEventListener('click', () => ops.fit(view));
  ops.app.MT.paneToggle(view.$('.settings-toggle'), view.pane);
  // GraphML (#314) is the visible network as data, for other graph tools: the nodes' fields
  // and the links' fields, without the index and visible flags, which only the view uses
  const graphmlOptions = view.$('.export-graphml-options');
  view.$('[name="export-filetype"]').addEventListener('change', e => { graphmlOptions.hidden = e.target.value !== 'graphml'; });
  ops.app.MT.svgExport(view.root, () => ops.buildExportSVG(view), view.settings, {
    graphml: name => ops.exportGraphML(view, name)
  }, () => {
    view.exportExtras.forEach(element => element.remove());
    view.exportExtras = [];
  });

  // The floating tables
  const toggle = key => () => view.settings.set(key, !view.get(key));
  const floaters = [
    ops.app.MT.floatingTable(view.symbolWrapper, view.$('.node-symbol-table-menu'), {
      label: 'Node shape legend',
      onHide: () => view.settings.set('node-symbol-table-show', false),
      onCounts: toggle('node-symbol-table-counts'),
      onFrequencies: toggle('node-symbol-table-frequencies'),
      checked: action => !!view.get('node-symbol-table-' + action),
      onTitle: title => { ops.app.session.style.overwrite.nodeSymbolHeaderTitle = title; }
    }),
    ops.app.MT.floatingTable(view.dashWrapper, view.$('.link-dash-table-menu'), {
      label: 'Link line legend',
      onHide: () => view.settings.set('link-dash-table-show', false)
    }),
    ops.app.MT.floatingTable(view.polygonWrapper, view.$('.polygon-color-table-menu'), {
      label: 'Polygon color legend',
      onHide: () => view.settings.set('polygon-color-table-show', false),
      onCounts: toggle('polygon-color-table-counts'),
      onFrequencies: toggle('polygon-color-table-frequencies'),
      checked: action => !!view.get('polygon-color-table-' + action),
      onTitle: title => {
        ops.app.session.style.overwrite.polygonColorHeaderVariable = view.get('polygons-foci');
        ops.app.session.style.overwrite.polygonColorHeaderTitle = title;
      }
    })
  ];

  // The global timeline replays itself when the window changes size
  // (once it stops: it's redrawn for every size it passes through otherwise)
  view.onWindowResize = () => {
    if (view.get('node-timeline-variable') === 'None') return;
    clearTimeout(view.resizeTimer);
    view.resizeTimer = setTimeout(() => {
      if (view.get('node-timeline-variable') === 'None') return;
      ops.app.MT.showTimeline();
      setTimeout(() => ops.fitSoon(view), 0);
    }, 150);
  };
  window.addEventListener('resize', view.onWindowResize);
  return { floaters, stopTooltip };
}

// Every setting and event the view redraws from, in the order they were made.
// Returns what undoes them.
export function subscribeSettings(view, floaters, ops) {
  const { pane, settings, events, symbolWrapper, polygonWrapper } = view;
  return [
    MTBind(pane, settings),
    settings.subscribe(['node-label-variable', 'node-symbol-variable', 'node-radius-variable', 'link-width-variable',
      'polygons-show', 'polygons-color-show'], () => showRows(view)),
    settings.subscribe(['node-label-variable', 'node-label-size', 'node-label-orientation'], () => ops.redrawLabels(view)),
    settings.subscribe(['node-symbol', 'node-radius', 'node-radius-max', 'node-radius-min', 'node-radius-variable'], () => ops.redrawNodes(view)),
    settings.subscribe(['node-symbol-variable', 'node-symbol-table-counts', 'node-symbol-table-frequencies'], () => ops.showSymbolTable(view)),
    settings.subscribe('node-symbol-table-show', show => { symbolWrapper.hidden = !show || view.get('node-symbol-variable') === 'None'; }),
    settings.subscribe(['node-charge', 'network-gravity', 'network-friction', 'network-link-strength', 'link-length'], () => ops.reheat(view)),
    settings.subscribe('network-layout', () => ops.rearrange(view)),
    settings.subscribe('link-directed', () => ops.updateArrows(view)),
    settings.subscribe('link-dash-variable', () => ops.updateLinkColor(view)),
    settings.subscribe('link-dash-table-show', () => ops.showDashTable(view)),
    settings.subscribe('link-label-variable', () => ops.drawOverlays(view)),
    settings.subscribe('link-opacity', () => ops.setLinkOpacity(view)),
    settings.subscribe(['link-width', 'link-width-max', 'link-width-min', 'link-width-variable'], () => ops.scaleLinkWidth(view)),
    settings.subscribe(['network-gridlines-show', 'polygon-color'], () => ops.drawOverlays(view)),
    settings.subscribe(['polygons-show', 'polygons-foci', 'polygons-gather-force'], () => ops.regroup(view)),
    settings.subscribe(['polygons-show', 'polygons-color-show', 'polygon-color-table-counts', 'polygon-color-table-frequencies'], () => ops.showPolygonTable(view)),
    settings.subscribe('polygon-color-table-show', show => { polygonWrapper.hidden = !show || !view.get('polygons-show') || !view.get('polygons-color-show'); }),
    events.on('background-color-change', () => ops.setBackground(view)),
    events.on('node-color-change', () => ops.updateNodeColors(view)),
    events.on('link-color-change', () => ops.updateLinkColor(view)),
    events.on('node-selection-change', () => ops.updateSelection(view)),
    ...['node-visibility-change', 'link-visibility-change', 'cluster-visibility-change'].map(type => events.on(type, () => ops.renderSoon(view))),
    events.on('stop-force-simulation', () => {
      if (!view.graph) return;
      view.graph.pause();
    }),
    ...floaters
  ];
}

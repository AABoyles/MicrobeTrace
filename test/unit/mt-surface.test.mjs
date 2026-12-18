// @ts-check
// A guard on the names createMT puts on MT (#665, #667). src/common.js and the modules split out
// of it install them, and moving code between those files must not drop or rename one: views,
// WebMCP tools, tests and people's scripts read them. The list is recorded, sorted.
//
// To change the surface on purpose (a name added, renamed or removed), edit NAMES below to match:
// the failing test's diff lists the names added (+) and missing (-). Say why in the commit.
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert';
import { createMT } from '../../src/common.js';

// createMT installs the views, which read document; a stand-in that accepts any use is enough here
// (as test/golden/harness.js does)
const stub = () => new Proxy(function () {}, {
  get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
  apply: () => stub(),
  construct: () => stub()
});
globalThis.document ??= /** @type {any} */ (stub());

const NAMES = [
  'COLOR_BLIND_SAFE', 'DM_MAX_NODES', 'align', 'alignSequences', 'analysisReport', 'announce',
  'applyGHOST', 'applyHIVTrace', 'applyNodeFilters', 'applySession', 'applyStyle', 'attachGraph',
  'cacheLayout', 'cancelWork', 'categoricalFields', 'checkList', 'cleanFilename', 'cleanID',
  'clickSelect', 'colorPopover', 'colorRamp', 'colorScale', 'computeAmbiguityCounts',
  'computeConsensus', 'computeConsensusDistances', 'computeDirectionality', 'computeLinks',
  'computeMST', 'computeNN', 'computeNNFlags', 'computePairwise', 'computeProfileLinks',
  'computePruning', 'computeTree', 'computedMetrics', 'consensusReference', 'contrastColor',
  'countLinkOrigins', 'createLayout', 'createLinkColorMap', 'createNodeColorMap',
  'createPolygonColorMap', 'dataSkeleton', 'dateColumn', 'dateFields', 'debug', 'debugging',
  'defaultFilename', 'defaultNode', 'defaultWidgets', 'demoAvailable', 'demoURL', 'describeView',
  'detectLocationFields', 'dialog', 'distanceMetrics', 'distanceStore', 'dmTooLargeMessage',
  'dockRoom', 'enableSearch', 'escape', 'events', 'exportBlob', 'exportHIVTRACE', 'exporterOf',
  'extendPalette', 'fieldMetric', 'fillFieldMenus', 'fillSelect', 'finishUp', 'fitToReference',
  'floatingTable', 'generateSeqs', 'generatedFileChars', 'generatedSeedLength',
  'generatedSubstitutionRate', 'geoJSONUpload', 'getAllLinks', 'getCondensedDM', 'getDM',
  'getDMLabels', 'getLink', 'getMapData', 'getNetworkNodes', 'getPostcodes', 'getSavedLinks',
  'getVisibleClusters', 'getVisibleLinks', 'getVisibleNeighbors', 'getVisibleNodes', 'gridColor',
  'hideModal', 'history', 'isCluster', 'isDate', 'isLinkVisible', 'jitterer', 'keptByNodeFilters',
  'launchView', 'legendHead', 'legendSwatch', 'lengthWarnings', 'linkColorValue', 'linkObject',
  'loadDemo', 'loadLayout', 'loadLibrary', 'loadScript', 'loadStoredLinks', 'locateNodes',
  'locationKinds', 'logAnalysis', 'logLaunch', 'looksLikeLocation', 'maxDenseLinks',
  'maxGeneratedSequences', 'metricHelp', 'metricSource', 'metricsFrom', 'minConsensusSequences',
  'minUnambiguousFraction', 'nameIconButtons', 'nameRow', 'networkCounts', 'noLinkNote', 'nodeById',
  'nodeColorRamp', 'nodeColorRamped', 'nodeConflicts', 'nodeTimes', 'numericFields',
  'numericLinkFields', 'onDockChange', 'paneToggle', 'panelDock', 'parseCSVMatrix', 'parseDate',
  'parseFASTA', 'parseViewId', 'pickLocationFields', 'pickReference', 'placeFinders', 'placePanels',
  'processJSON', 'processSVG', 'progress', 'progressDone', 'provenance', 'r01',
  'recomputeDistances', 'reducedMotion', 'releaseDM', 'renamable', 'reportDateColumns',
  'reportFacts', 'reset', 'restoreAnalysisLog', 'rowSplits', 'runHamsters', 'runWorker',
  'safeWidgets', 'saveAs', 'saveImage', 'saveReport', 'selectByNodeFilters', 'session',
  'sessionJSON', 'sessionSkeleton', 'setAutostash', 'setClusterVisibility', 'setLinkVisibility',
  'setNodeVisibility', 'settings', 'settingsHaveLocation', 'shapeGlyph', 'shapePopover',
  'showColorOptions', 'showModal', 'showOnline', 'singleViews', 'slidePane', 'sortColorValues',
  'sortHeader', 'sortable', 'sortableLegend', 'startWork', 'storedDistancesProblem',
  'storedLinksAvailable', 'storedThresholdBelow', 'storingDistances', 'svgExport', 'svgImage',
  'syncLayout', 'tableExport', 'tagClusters', 'tempSkeleton', 'themeBackground', 'thresholdStep',
  'time', 'titleize', 'toCSV', 'toast', 'today', 'tooltip', 'treeWarning', 'treeWarningFor',
  'uninformativeSequences', 'uniq', 'unparseSVG', 'updateAllViewNeeds', 'updateDemoButtons',
  'updatePinNodes', 'updateStatistics', 'updateViewNeeds', 'valueLabel', 'viewAliases',
  'viewComputing', 'viewGraphics', 'viewId', 'viewName', 'viewNeeds', 'viewTitle', 'viewWidth',
  'views', 'watchAnalysisSettings', 'workCancelled', 'workScope'
];

test('createMT puts the recorded names on MT, no more and no fewer (#665)', () => {
  const MT = createMT(/** @type {any} */ ({ temp: null, session: null }));
  assert.deepStrictEqual(Object.keys(MT).sort(), NAMES);
});

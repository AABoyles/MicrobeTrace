// @ts-check
// The analysis log (#453): how the network on screen was produced. Each launch of files, each
// session opened, and each change to a setting that decides which links and clusters there are
// (the metric, the ambiguity strategy, the alignment, the threshold, pruning, the cluster filter,
// the timeline) is an entry. It is kept in session.analysisLog, so it is saved and stashed with
// the session, and the analysis report (src/report.js) prints it.
//
// A log is plain data: [{ at: ISO time, kind, text, key? }]. A saved one is loaded data like any
// other, so cleanLog keeps only well-formed entries, as text, and no more of them than MAX_ENTRIES.
// Sessions saved before the log have none, and open with an empty one; older versions of
// MicrobeTrace ignore it, so it needed no new session format version.
//
// installAnalysisLog(MT, env) adds the functions the page logs with, and the report's, whose
// code (src/report.js) is imported only when a report is asked for, to keep it out of startup.

export const MAX_ENTRIES = 2000;
const MAX_TEXT = 1000;
const KINDS = new Set(['load', 'open', 'setting', 'exclude', 'note']);
// Changes to one setting this close together are one entry: a dragged slider sets the
// threshold many times, and only where it stopped matters
const MERGE_MS = 15000;

// The settings that change what the network is, and what to call them
export const TRACKED_SETTINGS = {
  'default-distance-metric': 'Distance metric',
  'distance-metrics-also': 'Other metrics computed',
  'ambiguity-resolution-strategy': 'Ambiguity strategy',
  'ambiguity-threshold': 'Ambiguity threshold',
  'allele-missing': 'Missing alleles',
  'allele-min-shared': 'Minimum shared loci',
  'align-sw': 'Alignment',
  'link-sort-variable': 'Link filter variable',
  'link-threshold': 'Link threshold',
  'link-prune': 'Pruning',
  'filtering-epsilon': 'Pruning tie tolerance',
  'cluster-minimum-size': 'Minimum cluster size',
  'timeline-date-field': 'Timeline date field'
};

const PRUNING = { none: 'None', nn: 'Nearest neighbor', mst: 'Minimum spanning tree' };
const STRATEGIES = { AVERAGE: 'Average', RESOLVE: 'Resolve', SKIP: 'Skip', GAPMM: 'GapMM', 'HIVTRACE-G': 'HIV-TRACE -g' };

// Whether the alignment setting says to align (it is a boolean, or its text from a radio button)
export const aligns = value => value === true || value === 'true';

// A setting's value in words
export function describeValue(key, value) {
  if (key === 'link-prune') return PRUNING[value] || String(value);
  if (key === 'ambiguity-resolution-strategy') return STRATEGIES[String(value).toUpperCase()] || String(value);
  if (key === 'allele-missing') return value === 'absolute' ? 'Count as differences' : 'Skip pairwise';
  if (key === 'align-sw') return aligns(value) ? 'Smith-Waterman' : 'None';
  if (key === 'filtering-epsilon') return '10^' + value;
  if (Array.isArray(value)) return value.length ? value.join(', ') : 'none';
  if (value === null || value === undefined || value === '') return 'none';
  return String(value);
}

// The text of an entry for a tracked setting set to value
export const describeSetting = (key, value) => (TRACKED_SETTINGS[key] || key) + ' set to ' + describeValue(key, value);

const cut = text => {
  const s = String(text);
  return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT - 1) + '…' : s;
};

// Adds an entry to log (in place) and returns it. A setting changed again soon after (the same
// key, the last entry) replaces that entry. The oldest entries go past MAX_ENTRIES.
export function addEntry(log, { kind, text, key }, now = new Date()) {
  const entry = { at: now.toISOString(), kind: KINDS.has(kind) ? kind : 'note', text: cut(text) };
  if (key) entry.key = String(key);
  const last = log[log.length - 1];
  if (key && last && last.key === entry.key && last.kind === entry.kind && now.getTime() - Date.parse(last.at) < MERGE_MS) {
    log[log.length - 1] = entry;
    return entry;
  }
  log.push(entry);
  if (log.length > MAX_ENTRIES) log.splice(0, log.length - MAX_ENTRIES);
  return entry;
}

// A saved log as it is kept: only its entries that are objects with a time and text, every
// field as a string, at most MAX_ENTRIES (the latest). Anything else is no log.
export function cleanLog(saved) {
  if (!Array.isArray(saved)) return [];
  const out = [];
  for (const e of saved.slice(-MAX_ENTRIES)) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    if (typeof e.at !== 'string' || Number.isNaN(Date.parse(e.at)) || e.text === undefined || e.text === null) continue;
    const entry = { at: new Date(Date.parse(e.at)).toISOString(), kind: KINDS.has(e.kind) ? e.kind : 'note', text: cut(e.text) };
    if (typeof e.key === 'string') entry.key = cut(e.key);
    out.push(entry);
  }
  return out;
}

export const plural = (n, one, many = one + 's') => Number(n).toLocaleString('en-US') + ' ' + (n === 1 ? one : many);

// The parameters that decide the network, in words, from the settings (widgets) and the data
export function parameterList(widgets, data, metricLabel = m => m) {
  const w = widgets || {};
  const strategy = String(w['ambiguity-resolution-strategy'] || 'SKIP').toUpperCase();
  const reference = w['reference-source-file'] ? 'A sequence from the files' : w['reference-source-first'] ? 'The first sequence' : 'Consensus of the sequences';
  const list = [
    ['Distance metric', metricLabel(w['default-distance-metric'])],
    ['Other metrics computed', (w['distance-metrics-also'] || []).map(metricLabel).join(', ') || 'none'],
    ['Ambiguity strategy', describeValue('ambiguity-resolution-strategy', strategy) +
      (strategy === 'RESOLVE' || strategy === 'HIVTRACE-G' ? ' (threshold ' + w['ambiguity-threshold'] + ')' : '')],
    ['Alignment', describeValue('align-sw', w['align-sw']) + (aligns(w['align-sw']) ? '; reference: ' + reference : '')],
    ['Link filter variable', describeValue('link-sort-variable', w['link-sort-variable'])],
    ['Link threshold', describeValue('link-threshold', w['link-threshold'])],
    ['Pruning', describeValue('link-prune', w['link-prune']) + (w['link-prune'] && w['link-prune'] !== 'none' ? ' (tie tolerance ' + describeValue('filtering-epsilon', w['filtering-epsilon']) + ')' : '')],
    ['Minimum cluster size', describeValue('cluster-minimum-size', w['cluster-minimum-size'])],
    ['Excluded sequences', data && data.nodeExclusions && data.nodeExclusions.length ? plural(data.nodeExclusions.length, 'sequence') : 'none']
  ];
  return list;
}


// Adds the log's functions to MT (createMT in common.js calls it, #341): MT.logAnalysis,
// MT.restoreAnalysisLog, MT.watchAnalysisSettings and MT.logLaunch, and the report's
// MT.reportFacts, MT.analysisReport and MT.saveReport
export function installAnalysisLog(MT, env) {
  // Adds an entry to the session's analysis log (see src/analysis-log.js)
  MT.logAnalysis = (kind, text, key) => {
    const session = env.session;
    if (!session) return null;
    if (!Array.isArray(session.analysisLog)) session.analysisLog = [];
    return addEntry(session.analysisLog, { kind, text, key });
  };

  // Keeps a saved session's log, cleaned (it is loaded data), as the session's own
  MT.restoreAnalysisLog = saved => { env.session.analysisLog = cleanLog(saved); };

  // Logs each change to a setting that changes the network, once there is a network to change
  // (before a launch, the launch's entry says what the settings were)
  MT.watchAnalysisSettings = () => MT.settings.subscribe(Object.keys(TRACKED_SETTINGS), (value, key) => {
    if (!env.session.data.nodes.length) return;
    const shown = key === 'default-distance-metric' ? metricLabel(value) : key === 'distance-metrics-also' ? [].concat(value || []).map(metricLabel) : value;
    MT.logAnalysis('setting', (TRACKED_SETTINGS[key] || key) + ' set to ' + describeValue(key, shown), key);
  });

  const metricLabel = m => MT.distanceMetrics && Object.hasOwn(MT.distanceMetrics, m) ? MT.distanceMetrics[m].label : String(m ?? '');
  // The entry a launch logs: the files and the parameters they were read with
  MT.logLaunch = () => {
    const files = env.session.files || [];
    const names = files.map(f => (typeof f.rawName === 'string' ? f.rawName : f.name) + (f.format ? ' (' + f.format + ')' : '')).join(', ');
    const params = parameterList(env.session.style.widgets, env.session.data, metricLabel)
      .filter(([label]) => label !== 'Excluded sequences').map(([label, value]) => label + ': ' + value).join('; ');
    const data = env.session.data;
    MT.logAnalysis('load', (files.length ? 'Launched ' + plural(files.length, 'file') + ': ' + names : 'Loaded a network') +
      '. ' + plural(data.nodes.length, 'node') + ', ' + plural(data.graph ? data.graph.edgeCount : 0, 'link') + '. ' + params + '.');
  };

  // The report (src/report.js, imported the first time it is asked for): its facts, its page,
  // and the page saved as name.html (html, else one made now), resolving to the file's name
  let gather = null;
  MT.reportFacts = async options => {
    if (!gather) gather = (await import('./report.js')).factsGatherer(MT, env);
    return gather(options);
  };
  MT.analysisReport = async options => (await import('./report.js')).buildReport(await MT.reportFacts(options));
  /** @param {{ name?: string, figures?: boolean, html?: string }} [options] */
  MT.saveReport = async ({ name, figures = true, html } = {}) => {
    const file = MT.cleanFilename(name, ['html', 'htm']) + '.html';
    MT.exportBlob(html || await MT.analysisReport({ figures }), 'text/html', file);
    return file;
  };
}

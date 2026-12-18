// @ts-check
// Opening a saved session or style: MT.applySession, MT.applyStyle, MT.safeWidgets and
// MT.recomputeDistances. The upgrades a file saved by an older version needs are plain functions
// in session-upgrades.js (#667).
//
// installApplySession(MT, env) adds them to MT; installLoading (src/loading.js) calls it. It uses
// these MT names from the other files at run time, through MT:
//   colors.js: createLinkColorMap, createNodeColorMap, createPolygonColorMap
//   common.js: defaultWidgets, events, parseDate, reset, settings
//   links-clusters.js: finishUp, computeConsensus, computeConsensusDistances, computeLinks, ...
// It reads the session from env when used, as a loaded session replaces it.
import * as intl from './format.js';
import { decodeFiles } from './file-bytes.js';
import { MTSessionFormat } from './session-format.js';
import { layoutViews, upgradeMapSettings } from './geo.js';
import { upgradeGraphs } from './charts.js';
import { upgradeAggregation, keepBrushedDates, safeWidgets, upgradeStyleWidgets } from './session-upgrades.js';

/**
 * @param {any} MT
 * @param {any} env
 */
export function installApplySession(MT, env) {
  // Returns true if the session opened. A file that is not a valid session is
  // refused before anything is reset, so the current session stays as it is.
  MT.applySession = oldSession => {
    //If anything here seems eccentric, assume it's to maintain compatibility with
    //session files from older versions of MicrobeTrace.
    const check = MTSessionFormat.validate(oldSession);
    if (!check.ok) {
      MT.toast.error(check.error);
      console.error(check.error);
      return false;
    }
    // A stash's sequences are put back before it is applied (src/stashes.js, #469), so a
    // session still without them is a stash's text copied into a file
    if (oldSession.stored !== undefined) {
      const error = "This session's sequences are kept in another browser's storage, so it can't be opened here. Save the session to a file from the browser that stashed it.";
      MT.toast.error(error);
      console.error(error);
      return false;
    }

    MT.events.emit("stop-force-simulation"); // stop previous network ticks so previous polygon won't show up

    MT.reset();
    const launch = /** @type {HTMLButtonElement | null} */ (document.getElementById("launch"));
    if (launch) launch.disabled = true;
    env.session.files = decodeFiles(oldSession.files || []);
    env.session.state = oldSession.state || env.session.state;
    env.session.style = Object.assign({},
      env.session.style,
      oldSession.style
    );
    if (oldSession.layout) env.session.layout = oldSession.layout;
    // Sessions from when the globe and the choropleth were views of their own
    // keep their settings, as the map's
    upgradeMapSettings(env.session.style.widgets, [...layoutViews(env.session.layout), env.session.style.widgets['default-view']]);
    // As do those from when the histogram, scatterplot and epi curve were
    upgradeGraphs(env.session.style.widgets, env.session.layout);
    // And those from before the Crosstab became the Aggregation (#553)
    upgradeAggregation(env.session.style.widgets, env.session.layout);
    env.session.meta.startTime = Date.now();
    const realigned = MT.session.restoreData(oldSession.data);
    // The saved session's analysis log, and that it was opened (#453)
    MT.restoreAnalysisLog(oldSession.analysisLog);
    MT.logAnalysis('open', 'Opened a saved session (' + env.session.data.nodes.length.toLocaleString('en-US') + ' nodes).');
    if(oldSession.network) env.session.network = oldSession.network;
    // Where every distance is kept on disk, if it still is (src/distance-store.js, #468): used only
    // once the nodes' sequences are found to hash to its name
    if (oldSession.distanceCache !== undefined) env.session.distanceCache = oldSession.distanceCache;
    keepBrushedDates(env.session, value => MT.parseDate(value), field => MT.nodeTimes(field));
    // Sessions from before distances were kept under their metric's name (#249)
    // kept the distance metric's as distance: they filter on that
    const widgets = env.session.style.widgets;
    if (!env.session.data.linkFields.includes(widgets['link-sort-variable']) && env.session.data.linkFields.includes('distance')) {
      // eslint-disable-next-line no-restricted-syntax -- session upgrade, before anything subscribes (#249)
      widgets['link-sort-variable'] = 'distance';
    }
    MT.applyStyle(env.session.style);
    // (Its stale distances are computed again before the views are drawn from them, #462)
    if (realigned) MT.recomputeDistances(realigned).finally(() => MT.finishUp(true));
    else MT.finishUp(true);
    return true;
  };

  // A session saved before #462 aligned its sequences but computed its distances from the
  // sequences as loaded. It opens with the aligned sequences (MT.session.restoreData), so
  // its distances are computed again from those, with the session's own settings, rather
  // than kept: the result is then what loading the files again would give.
  MT.recomputeDistances = async realigned => {
    const nodes = env.session.data.nodes;
    // As a fresh load does: the nodes that had a sequence, not the gap-only filler
    const subset = nodes.filter(d => typeof d.seq === 'string' && /[^-]/.test(d.seq));
    const text = `This session was saved before aligned sequences were used for distances, so its distances are being computed again from the ${intl.count(realigned)} aligned sequence${realigned === 1 ? '' : 's'}.`;
    MT.toast.info(text, 10);
    MT.logAnalysis('recompute', text);
    try {
      MT.progress('Computing distances');
      MT.session.setConsensus(await MT.computeConsensus(subset));
      await MT.computeConsensusDistances();
      subset.sort((a, b) => a._diff - b._diff);
      if (MT.settings.get('ambiguity-resolution-strategy')) await MT.computeAmbiguityCounts();
      await MT.computeLinks(subset);
    } catch (error) {
      console.error(error);
      MT.toast.error("Couldn't compute this session's distances again. Load its files again to compute them.");
    }
  };

  MT.safeWidgets = safeWidgets;

  MT.applyStyle = style => {
    env.session.style = style;
    upgradeStyleWidgets(style.widgets);
    // A style file saved before the map's settings changed (the jitter a distance, #530; the
    // retired projection and outlines) gets them as a session does
    if (style.widgets && typeof style.widgets === "object") upgradeMapSettings(style.widgets);
    env.session.style.widgets = Object.assign({}, MT.defaultWidgets, MT.safeWidgets(style.widgets));
    MT.createLinkColorMap();
    MT.createNodeColorMap();
    MT.createPolygonColorMap();
    MT.settings.reload();
  };
}

// @ts-check
// Filtering the network by the link settings: applying them and telling the views (MT.updateNetwork),
// the threshold with its stored range, its unit and the note about links with no distance,
// pruning, the settings rows that only apply with some settings, and MT.revealAll. Moved out of
// src/index.js (#614).
import * as intl from './format.js';
import { debounce } from './debounce.js';
import { emptyFilters } from './node-filters.js';

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session
 * @returns {{ showRows: () => void }} `showRows` shows the settings rows that apply, which the page does once it is ready
 */
export function installLinkFiltering(MT, env) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const all = selector => Array.from(document.querySelectorAll(selector));
  const settings = MT.settings, events = MT.events;
  const get = key => settings.get(key);

    // Applies the link settings to the network, then tells the views
  const hiddenClusters = () => env.session.data.clusters.some(cluster => !cluster.visible);
  const applyFilters = () => {
    // Links are filtered by the clusters as they were (and, below, as they
    // are): with every one shown, the second pass would find the first's links
    const filtered = hiddenClusters();
    MT.setLinkVisibility(true);
    MT.tagClusters().then(() => {
      MT.setClusterVisibility(true);
      //To catch links that should be filtered out based on cluster size:
      if (filtered || hiddenClusters()) MT.setLinkVisibility(true);
      MT.setNodeVisibility(true);
      //Because the network isn't robust to the order in which these operations
      //take place, we just do them all silently and then react as though we did
      //them each after all of them are already done.
      events.emitTogether(["cluster-visibility-change", "link-visibility-change", "node-visibility-change"]);
      MT.updateStatistics();
    });
  };
  // Changes that come close together (the arrow keys held on the threshold, a
  // setting changed twice) are applied once, with the last values, a frame later
  let updateQueued = false;
  // The threshold the last update applied, read when it ran rather than when it
  // was asked for: a run of changes made at once has all landed by then
  let appliedThreshold;
  const updateNetwork = () => {
    if (updateQueued) return;
    updateQueued = true;
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      updateQueued = false;
      appliedThreshold = get("link-threshold");
      applyFilters();
    };
    // (A tab in the background draws no frames)
    requestAnimationFrame(run);
    setTimeout(run, 100);
  };
  MT.updateNetwork = updateNetwork;

  // The box shows the stored setting, not the slider: the slider clamps to its range, and a value outside
  // it (a session from elsewhere) would otherwise be reported as the clamped one (#463). String() keeps
  // small values exact (toLocaleString rounds 1e-8 to 0).
  const showEpsilon = exponent => {
    const e = typeof exponent === "number" ? exponent : parseFloat(get("filtering-epsilon"));
    byId("filtering-epsilon-copy").value = String(Math.pow(10, e));
  };
  // While dragging, the setting isn't stored yet (it is on release), so show the slider's value
  byId("filtering-epsilon").addEventListener("input", e => showEpsilon(parseFloat(e.target.value)));
  showEpsilon();

  // Pruning that fails (a worker that throws) leaves the links as they were, and says so (#222)
  const pruningFailed = error => {
    console.error(error);
    MT.toast.error("Couldn't prune the links: " + ((error && error.message) || "" + error) + ". They are shown unpruned.", 10);
    updateNetwork();
  };
  settings.subscribe("link-prune", prune => {
    if (prune !== "none") showEpsilon();
    MT.computePruning().then(updateNetwork, pruningFailed);
  });
  settings.subscribe("filtering-epsilon", () => {
    showEpsilon();
    if (get("link-prune") !== "none") MT.computePruning().then(updateNetwork, pruningFailed);
  });
  settings.subscribe("cluster-minimum-size", () => {
    MT.setClusterVisibility(true);
    MT.setLinkVisibility(true);
    MT.setNodeVisibility(true);
    events.emitTogether(["cluster-visibility-change", "link-visibility-change", "node-visibility-change"]);
    MT.updateStatistics();
  });
  // Each link field keeps its own threshold: filtering on another brings back
  // the threshold last used with it or, for a computed distance metric (TN93,
  // SNPs…), that metric's default
  settings.subscribe("link-sort-variable", field => {
    const metric = MT.distanceMetrics[MT.fieldMetric(field)];
    // Own properties only: a field named "constructor" has no saved threshold (#386)
    const savedAll = get("link-thresholds") || {};
    const saved = Object.hasOwn(savedAll, field) ? savedAll[field] : undefined;
    const threshold = saved != null ? saved : metric ? metric.threshold : null;
    if (metric) byId("link-threshold").step = MT.thresholdStep(metric);
    MT.updateThresholdHistogram();
    // Pruning is by the filter variable, so its flags are recomputed first
    const pruned = get("link-prune") !== "none" ? MT.computePruning() : Promise.resolve();
    pruned.then(() => {
      if (threshold != null && threshold != get("link-threshold")) settings.set("link-threshold", threshold); // eslint-disable-line eqeqeq -- the threshold may be stored as a number or as text in a saved session
      else updateNetwork();
    }, pruningFailed);
  });
  // With sparse storage, only links within the threshold at load were kept:
  // say so beside the threshold, and when it's raised past that (#228). Where
  // every distance is kept on disk (#468), raising it reads the links from there.
  let warnedStored = null;
  const showStoredRange = warn => {
    const note = byId("link-threshold-note");
    if (!note) return;
    const field = get("link-sort-variable"), storedAll = get("link-stored-thresholds") || {};
    // Own properties only, as above (#386)
    const stored = Object.hasOwn(storedAll, field) ? storedAll[field] : undefined;
    if (stored == null) {
      note.hidden = true;
      warnedStored = null;
      return;
    }
    const over = MT.storedThresholdBelow(field, get("link-threshold")) != null;
    note.hidden = false;
    if (MT.storedLinksAvailable(field)) {
      note.classList.remove("text-danger");
      warnedStored = null;
      if (!over) {
        note.textContent = `Links up to ${stored} are loaded. Every distance is stored in this browser, so a higher threshold loads more.`;
        return;
      }
      const threshold = parseFloat(get("link-threshold"));
      note.textContent = `Loading the links up to ${threshold} from this browser's storage...`;
      MT.loadStoredLinks(field, threshold).then(loaded => {
        // Gone (the browser cleared its storage): as if they had never been kept
        if (!loaded) return showStoredRange(true);
        MT.updateThresholdHistogram();
        updateNetwork();
      });
      return;
    }
    const storing = MT.storingDistances(), problem = MT.storedDistancesProblem();
    note.classList.toggle("text-danger", over);
    note.textContent = storing
      ? (over
        ? `Only links up to ${stored} are loaded. Every distance is being stored in this browser, and a higher threshold shows more links once that is done.`
        : `Only links up to ${stored} were kept (Keep Links: Within Link Threshold). Every distance is being stored in this browser, so a higher threshold can show more links soon.`)
      : over
        ? `Only links up to ${stored} were kept, so a higher threshold shows no more. Reload with a higher threshold, or Keep Links: All Pairs.`
        : `Only links up to ${stored} were kept (Keep Links: Within Link Threshold).`;
    if (problem) note.textContent += " " + problem;
    if (over && warn && !storing && warnedStored !== stored) {
      warnedStored = stored;
      MT.toast.warning(`This threshold is above ${stored}, the one the links were computed with, so no new links appear. Reload the data with a higher threshold, or Keep Links: All Pairs.`, 10);
    } else if (!over) warnedStored = null;
  };
  // A run of threshold changes (the arrow keys or the spinner, a step at a
  // time) redraws the network at its first change and its last, not at every
  // step: each took seconds at 10,000 nodes (#416)
  // The end of the run is skipped when the update at its start already applied
  // its last value, as when the whole run came at once
  const thresholdChanged = debounce(() => {
    if (updateQueued || get("link-threshold") !== appliedThreshold) updateNetwork();
  }, 300);
  settings.subscribe("link-threshold", threshold => {
    settings.set("link-thresholds", Object.assign({}, get("link-thresholds"), { [get("link-sort-variable")]: threshold }));
    MT.markThreshold(threshold);
    showStoredRange(true);
    thresholdChanged();
  });
  settings.subscribe(["link-sort-variable", "link-stored-thresholds"], () => showStoredRange(false));
  // Once every distance is stored, a threshold already raised past the stored one loads its links
  events.on("stored-distances-change", () => showStoredRange(false));
  // Links from a file with no distance column show at any threshold. A note
  // beside the threshold says so until it is dismissed; a toast covered the
  // summary and vanished (#426). Loading a file like that again brings it back
  // (see reportDistances in components/files.js).
  const showUnmeasured = () => {
    const note = byId("unmeasured-links-note");
    if (!note) return;
    const n = env.session.data.graph.unmeasuredCount;
    note.hidden = !n || !!get("unmeasured-note-dismissed");
    if (!note.hidden) byId("unmeasured-links-text").textContent = `${intl.count(n)} link${n === 1 ? ' has' : 's have'} no distance, because no distance column was chosen for ${n === 1 ? 'its' : 'their'} file, so ${n === 1 ? 'it shows' : 'they show'} at any link threshold.`;
  };
  byId("unmeasured-links-dismiss")?.addEventListener("click", () => settings.set("unmeasured-note-dismissed", true));
  const showUnmeasuredSoon = debounce(showUnmeasured, 100);
  settings.subscribe("unmeasured-note-dismissed", showUnmeasured);
  events.on("session-data-change", showUnmeasuredSoon);
  // The threshold's unit follows what links are filtered on (#272)
  const showThresholdUnit = () => {
    const help = MT.metricHelp[MT.fieldMetric(get("link-sort-variable"))];
    const el = byId("link-threshold-unit");
    if (el) el.textContent = help ? "In " + help[1] + ". Same setting as Link Threshold when loading files." : "In the units of the field. Same setting as Link Threshold when loading files.";
  };
  settings.subscribe("link-sort-variable", showThresholdUnit);
  showThresholdUnit();

  // Rows of the settings that only apply with some settings
  const showRows = () => {
    const rows = (selector, show) => all(selector).forEach(row => row.hidden = !show);
    rows(".filtering-epsilon-row", get("link-prune") !== "none");
    ["node", "link"].forEach(kind => {
      const none = get(kind + "-color-variable") === "None";
      rows(`.${kind}-color-table-row`, !none);
      rows(`.${kind}-color-value-row`, none);
    });
    // Links' transparency is set here only when they are all one color (#546)
    rows(".link-opacity-value-row", get("link-color-variable") === "None");
  };
  settings.subscribe(["link-prune", "node-color-variable", "link-color-variable"], showRows, { reload: true });

  // Shows every cluster, node and link again, for WebMCP's reveal_all. It
  // clears the node filters too, which hide nodes as well (#456).
  MT.revealAll = () => {
    settings.set("cluster-minimum-size", 1);
    const rules = (get("node-filters") || {}).rules;
    if (Array.isArray(rules) && rules.length) settings.set("node-filters", emptyFilters());
    MT.setClusterVisibility();
    MT.setNodeVisibility();
    MT.setLinkVisibility();
    MT.updateStatistics();
  };

  return { showRows };
}

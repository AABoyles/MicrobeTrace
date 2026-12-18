// @ts-check
// Keeps the Network Statistics fields (setting network-statistics-fields, #572) current while the
// view is closed (#662). The view rewrites them itself when the visible network changes, but
// closing it stopped that, so a field written earlier kept the values of a network no longer shown
// (Color By, the Table and the filters read it as if it were current). This listener runs outside
// the view: when the visible network changes, no view is open and fields are written, it works the
// measures out again with the view's worker and writes them. While the view is open it only
// notes the network, as the view recomputes by itself.

// The per-node measures and the fields they are written to (the view's MEASURES)
export const FIELD_MEASURES = [
  ['degree', 'network_degree'], ['betweenness', 'network_betweenness'], ['closeness', 'network_closeness'],
  ['eigenvector', 'network_eigenvector'], ['pageRank', 'network_pagerank'], ['clustering', 'network_clustering']
];

/**
 * Whether the fields need working out again: some are written, the view isn't doing it, and the
 * visible network isn't the one they were last worked out for.
 * @param {{ fields: string[], viewOpen: boolean, key: string, lastKey: string | null }} state
 */
export function shouldRecompute({ fields, viewOpen, key, lastKey }) {
  if (viewOpen || !fields.some(f => FIELD_MEASURES.some(m => m[1] === f))) return false;
  return key !== lastKey;
}

/**
 * The visible network, and a key that changes when it does
 * @param {any} session
 */
export function visibleNetwork(session) {
  const g = session.data.graph;
  /** @type {any[]} */
  const shown = session.data.nodes.filter((/** @type {any} */ d) => d.visible !== false);
  let hash = 0;
  shown.forEach(d => { hash = (Math.imul(hash, 31) + (g.index.get('' + d._id) ?? -1)) | 0; });
  const key = [g.edgeCount, g.visibleVersion, g.visibleCount, shown.length, hash].join(':');
  return { g, shown, key };
}

const rounded = (/** @type {number | null | undefined} */ value) => value === null || value === undefined || !Number.isFinite(value) ? null : +value.toFixed(8);

/**
 * @param {any} MT
 * @param {any} env self on the page
 */
export function installNetworkStatisticsFields(MT, env) {
  /** @type {string | null} */
  let lastKey = null;
  /** @type {{ cancel: () => void } | null} */
  let scope = null;
  const fields = () => /** @type {string[]} */ (MT.settings.get('network-statistics-fields') || []);
  const viewOpen = () => !!env.layout?.contentItems?.some((/** @type {any} */ item) => item.componentType === 'network_statistics');
  const ready = () => !!env.session?.data?.graph?.index && env.session.data.nodes.length > 0;

  async function check() {
    if (!ready()) return;
    const { g, shown, key } = visibleNetwork(env.session);
    const open = viewOpen();
    const needed = shouldRecompute({ fields: fields(), viewOpen: open, key, lastKey });
    if (!needed) { if (open) lastKey = key; return; }
    lastKey = key;
    if (scope) scope.cancel();
    // (Loaded now, not at startup: most sessions never write these fields)
    const [{ networkFromGraph, networkOfNodes }, { toCSR, quickStatistics }] = await Promise.all([import('./network-algorithms.js'), import('../workers/network-statistics.js')]);
    const net = networkOfNodes(shown, networkFromGraph(g), (/** @type {any} */ d) => g.index.get('' + d._id));
    const quick = quickStatistics(net, shown.map(d => d.cluster));
    const run = MT.workScope();
    scope = run;
    const { offsets, targets } = toCSR(net);
    const write = (/** @type {any} */ heavy) => {
      const at = new Map(shown.map((node, i) => [node, i]));
      fields().forEach(field => {
        const measure = FIELD_MEASURES.find(m => m[1] === field);
        if (!measure) return;
        const values = measure[0] === 'degree' ? quick.degree : heavy[measure[0]];
        MT.session.setNodeValues(field, (/** @type {any} */ node) => at.has(node) ? rounded(values[at.get(node)]) : null);
      });
      if (MT.fillFieldMenus) MT.fillFieldMenus();
    };
    MT.runWorker('workers/network-statistics.js', { offsets, targets, sample: 0 }, {
      transfer: [offsets.buffer, targets.buffer], name: 'The network statistics', scope: run
    }).then((/** @type {any} */ heavy) => {
      if (scope !== run) return;
      scope = null;
      // The network may have changed again while the worker ran; that change ran its own check
      write(heavy);
    }).catch((/** @type {any} */ error) => {
      if (scope !== run) return;
      scope = null;
      lastKey = null;
      if (!(error && error.cancelled)) console.error(error);
    });
  }

  let frame = 0;
  const soon = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(check); };
  ['node-visibility-change', 'link-visibility-change', 'cluster-visibility-change'].forEach(name => MT.events.on(name, soon));
  MT.events.on('session-data-change', (/** @type {string[]} */ what) => { if (what.includes('reset') || what.includes('links') || what.includes('nodes')) soon(); });
  // A loaded session's fields were saved with its network: they are current
  MT.events.on('session-loaded', () => { lastKey = ready() ? visibleNetwork(env.session).key : null; });
}

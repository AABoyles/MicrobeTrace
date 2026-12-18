// @ts-check
// The Files view's loading settings (#667, after #614), moved out of components/files.js: the
// settings pane and the sequence controls' bindings, the distance metric (with its threshold,
// help and the other metrics to compute too), the ambiguity strategy's help, the default view and
// autostashing, and what the browser keeps of them. The view passes in its ctx (whose session is
// read when used), MT, the settings, its queries and show(), and the sequence controls.

import { MTBind } from '../../src/binder.js';
import { db } from '../../src/db.js';

/** @type {Record<string, string>} */
export const AMBIGUITY_HELP = {
  AVERAGE: 'Ambiguous bases (N, R, Y...) count as the average over every base they could be.',
  RESOLVE: 'Ambiguous bases are taken as whichever base they could be that matches the other sequence.',
  SKIP: 'Sites with an ambiguous base are left out of the comparison.',
  GAPMM: 'Like Average, but a gap facing a base counts as an N, so mostly as a mismatch (the original MicrobeTrace way).',
  'HIVTRACE-G': 'As HIV-TRACE does: resolve ambiguities, unless too many sites in a pair are ambiguous (see Ambiguity Threshold), then average.'
};

/**
 * The other metrics to compute too, of those chosen: any known one but the distance metric.
 * Own properties only: a session can name any metric, and "constructor" is not one (#386).
 * @param {string[] | null | undefined} chosen
 * @param {string} metric the distance metric
 * @param {Record<string, unknown>} metrics MT.distanceMetrics
 */
export const alsoChosen = (chosen, metric, metrics) => (chosen || []).filter(m => m !== metric && Object.hasOwn(metrics, m));

/**
 * The metric's help, and the note under the threshold that says its unit (#272).
 * Own properties only, as above (#386).
 * @param {Record<string, [string, string]>} metricHelp MT.metricHelp
 * @param {string} metric
 */
export function metricHelpText(metricHelp, metric) {
  const help = Object.hasOwn(metricHelp, metric) ? metricHelp[metric] : null;
  return {
    help: help ? help[0] : '',
    unit: help ? 'In ' + help[1] + '. Same setting as Link Threshold in Settings.' : ''
  };
}

/**
 * @param {object} env
 * @param {any} env.app the view's ctx
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {(selector: string) => any} env.$ a query in the view
 * @param {(selector: string) => any[]} env.$$
 * @param {(elements: any, visible: boolean) => void} env.show
 * @param {HTMLElement} env.pane the settings pane
 * @param {HTMLElement} env.modal the sequence controls
 * @param {() => void} env.showAlignmentRows
 * @param {() => void} env.alignChanged
 * @returns {{ refresh: () => void, stop: (() => void)[] }}
 */
export function createLoadSettings({ app, MT, settings, $, $$, show, pane, modal, showAlignmentRows, alignChanged }) {
  const get = key => settings.get(key);

  // Autostashing is kept by the browser
  $$('input[name="stash-auto"]').forEach(input => input.addEventListener('change', () => {
    if (input.checked) MT.setAutostash(input.value === 'true');
  }));
  db.getItem('stash-auto').then(autostash => {
    if (autostash === 'true') $('input[name="stash-auto"][value="true"]').click();
  });

  // A distance metric brings its own link threshold
  const thresholdInput = $('[data-setting="link-threshold"]');
  function applyMetric(resetThreshold) {
    // Own properties only, as above (#386)
    const metric = get('default-distance-metric'), m = Object.hasOwn(MT.distanceMetrics, metric) ? MT.distanceMetrics[metric] : null;
    if (!m) return;
    const step = MT.thresholdStep(m);
    [thresholdInput, document.getElementById('link-threshold')].forEach(input => {
      if (!input) return;
      input.step = step;
      if (resetThreshold) input.value = m.threshold;
    });
    if (resetThreshold) settings.set('link-threshold', m.threshold);
  }
  const showAmbiguityRows = () => show($('.ambiguity-threshold-row'), get('ambiguity-resolution-strategy') === 'HIVTRACE-G');

  // The saved layout may not include this view yet (golden-layout saves it
  // shortly after each change)
  const setDefaultView = view => {
    const first = app.session.layout.content && app.session.layout.content[0];
    if (first) first.type = view;
  };

  // Other metrics to compute too: any but the distance metric
  const alsoList = MT.checkList($('#distance-metrics-also'), {
    name: 'distance-metrics-also',
    onChange: chosen => {
      settings.set('distance-metrics-also', chosen);
      db.setItem('distance-metrics-also', chosen);
    }
  });
  const showAlso = () => {
    const metric = get('default-distance-metric');
    const chosen = alsoChosen(get('distance-metrics-also'), metric, MT.distanceMetrics);
    alsoList.setOptions(Array.from($('#default-distance-metric').options)
      .filter(o => o.value !== metric)
      .map(o => ({ value: o.value, text: o.text })), chosen);
  };

  // The metric menu shows short names; its tooltip, the chosen one's full name
  const metricMenu = $('#default-distance-metric');
  const showMetricName = () => {
    const option = metricMenu.selectedOptions[0];
    metricMenu.title = option ? option.title || option.text : '';
    // Visible help, not only the tooltip (#272)
    const { help, unit } = metricHelpText(MT.metricHelp, get('default-distance-metric'));
    $('#distance-metric-help').textContent = help;
    $('#default-distance-threshold-unit').textContent = unit;
  };
  const showAmbiguityHelp = () => { $('#ambiguity-help').textContent = AMBIGUITY_HELP[get('ambiguity-resolution-strategy')] || ''; };

  MT.paneToggle($('.settings-toggle'), pane, false, { push: [$('.file-panel'), $('.file-footer')] });
  const stop = [
    MTBind(pane, settings),
    MTBind(modal, settings),
    settings.subscribe('default-distance-metric', metric => {
      db.setItem('default-distance-metric', metric);
      // Links are filtered on the distance metric's values
      settings.set('link-sort-variable', metric);
      applyMetric(true);
      showMetricName();
      showAlso();
    }),
    settings.subscribe('ambiguity-resolution-strategy', () => {
      showAmbiguityHelp();
      showAmbiguityRows();
    }),
    settings.subscribe('default-view', view => {
      db.setItem('default-view', view);
      setDefaultView(view);
    }),
    // A change from elsewhere (the cache, a WebMCP tool) shows in the boxes (#563)
    settings.subscribe('distance-metrics-also', showAlso),
    settings.subscribe('align-sw', alignChanged)
  ];
  applyMetric(false);
  showMetricName();
  showAmbiguityHelp();
  showAlso();
  showAmbiguityRows();
  showAlignmentRows();
  db.getItem('default-distance-metric').then(cached => {
    if (cached && Object.hasOwn(MT.distanceMetrics, cached)) settings.set('default-distance-metric', cached);
  });
  db.getItem('distance-metrics-also').then(cached => {
    if (!Array.isArray(cached)) return;
    settings.set('distance-metrics-also', cached.filter(m => Object.hasOwn(MT.distanceMetrics, m)));
    showAlso();
  });
  db.getItem('default-view').then(cached => {
    const view = MT.viewName(cached || get('default-view'));
    settings.set('default-view', view);
    setDefaultView(view);
  });

  // Redraws the controls that follow other settings, after those were set
  function refresh() {
    showMetricName();
    showAmbiguityHelp();
    showAlso();
    showAmbiguityRows();
    showAlignmentRows();
  }

  return { refresh, stop };
}

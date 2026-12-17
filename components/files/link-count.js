// @ts-check
// The Files view's too-many-links check (#614), moved out of components/files.js unchanged. It
// runs inside the load, once the distances are known. What it needs from the view comes in as
// arguments: the view's ctx (whose session is read when used), MT, the settings and the
// loading log's message.

import * as intl from '../../src/format.js';
import { thresholdCut, withinCut } from '../../src/threshold.js';
import { linkCountText, countAtMost, suggestThreshold } from '../../src/link-limit.js';

/**
 * @param {object} env
 * @param {any} env.app
 * @param {any} env.MT
 * @param {any} env.settings
 * @param {(text: string) => void} env.message
 */
// Too many links to draw quickly: drawing a million froze the page for
// 18 seconds with no way out (#423). The distances are known by now, so the
// links within the threshold are counted before anything is drawn, and above
// the limit (link-draw-limit) the loading dialog asks whether to lower the
// threshold (to one it suggests, which draws no more than the limit) or to
// draw them all. Its Cancel stops the load as at any other step.
export async function checkLinkCount({ app, MT, settings, message }) {
  const get = key => settings.get(key);
  const limit = get('link-draw-limit');
  // Pruned links (nearest neighbours, a spanning tree) are few whatever the threshold
  if (!(limit > 0) || get('link-prune') !== 'none') return;
  const g = app.session.data.graph, field = get('link-sort-variable');
  const threshold = parseFloat(get('link-threshold'));
  // As the network will count them (finishUp recomputes this list)
  const shown = g.computeVisible(field, threshold, false, () => true).length;
  if (shown <= limit) return;
  // The distances within the threshold, sorted, to suggest a threshold and to
  // count the links at another, judged as the network judges them (#623)
  const t = thresholdCut(threshold);
  let values = new Float64Array(shown), k = 0;
  g.forEachValue(field, v => {
    if (typeof v !== 'number') v = parseFloat(v); // XLSX link files give strings
    if (withinCut(v, t) && k < values.length) values[k++] = Math.fround(v);
  });
  values = values.subarray(0, k).sort();
  // Links from files with no distance column show at any threshold
  const always = shown - k;
  const suggested = suggestThreshold(values, limit, always);
  const linksAt = x => always + countAtMost(values, thresholdCut(x));
  message(` - ${intl.count(shown)} links are within the link threshold, more than the ${intl.count(limit)} that draw quickly.`);

  /** @returns {any} */
  const byId = id => document.getElementById(id);
  const box = byId('too-many-links'), input = byId('too-many-links-threshold'), count = byId('too-many-links-count');
  const lower = byId('too-many-links-lower'), all = byId('too-many-links-all'), cancel = byId('loading-cancel');
  byId('too-many-links-text').textContent = `${linkCountText(shown)} links are within the link threshold (${threshold}). ` +
    'Drawing that many can freeze the page for a while. Lower the threshold, or draw them all anyway?';
  input.value = String(suggested ?? threshold);
  const showCount = () => {
    const x = parseFloat(input.value);
    lower.disabled = !(x >= 0);
    count.textContent = !(x >= 0) ? 'Enter a threshold of 0 or more.' :
      x > threshold ? `More than ${linkCountText(shown)} links at this threshold.` :
        `${linkCountText(linksAt(x))} links at this threshold.`;
  };
  showCount();
  const progress = byId('loading-progress');
  progress.hidden = true;
  [box, lower, all].forEach(el => { el.hidden = false; });
  lower.focus();

  // (Cancel's own handler, set up above, has dropped the load by the time this hears it)
  const listening = new AbortController(), signal = listening.signal;
  const choice = await new Promise(resolve => {
    lower.addEventListener('click', () => resolve('lower'), { signal });
    all.addEventListener('click', () => resolve('all'), { signal });
    cancel.addEventListener('click', () => resolve('cancel'), { signal });
    input.addEventListener('input', showCount, { signal });
    input.addEventListener('keydown', event => { if (event.key === 'Enter' && !lower.disabled) resolve('lower'); }, { signal });
  });
  listening.abort();
  [box, lower, all].forEach(el => { el.hidden = true; });
  if (choice === 'cancel' || MT.workCancelled()) throw Object.assign(new Error('it was cancelled'), { cancelled: true });
  if (choice === 'all') {
    message(` - Drawing all ${intl.count(shown)} links, as asked.`);
    return;
  }
  const chosen = parseFloat(input.value);
  settings.set('link-threshold', chosen);
  message(` - Lowered the link threshold to ${chosen}, which shows ${intl.count(linksAt(chosen))} links.`);
  // The new threshold is applied a frame later (MT.updateNetwork); that is let
  // happen before the network is put together, rather than during it
  await new Promise(resolve => setTimeout(resolve, 150));
}

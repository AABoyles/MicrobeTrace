// @ts-check
// The Communities panel in Settings > Link Filtering (#586), beside the threshold and the cluster
// options it divides further: the resolution, how links are weighted, a button that finds the
// communities and a line with the count and the modularity. The work (src/communities-run.js and
// its worker) is loaded on the first click, so only this small module is in the app shell (#356).
import * as intl from './format.js';

/**
 * The status line for a result
 * @param {{ communities: number, clusters: number, modularity: number, resolution: number }} result
 * @param {(v: number, options?: any) => string} [fmt]
 */
export function communitiesSummary(result, fmt = v => String(v)) {
  const plural = (k, one, many) => fmt(k) + ' ' + (k === 1 ? one : many);
  return `${plural(result.communities, 'community', 'communities')} in ${plural(result.clusters, 'cluster', 'clusters')} (resolution ${fmt(result.resolution)}). ` +
    `Modularity ${fmt(result.modularity, { maximumFractionDigits: 3 })}.`;
}

export function installCommunitiesPanel(MT, _env) {
  const byId = id => document.getElementById(id);
  const button = /** @type {HTMLButtonElement | null} */ (byId('communities-run'));
  const status = byId('communities-status');
  if (!button || !status) return;
  const session = () => /** @type {any} */ (self).session;
  const fmt = (v, options) => intl.number(v, options || { maximumFractionDigits: 10 });
  let summary = '', run = 0;

  button.addEventListener('click', () => {
    if (!(session() && session().data.nodes.length)) {
      status.textContent = 'Load data to find communities.';
      return;
    }
    const mine = ++run;
    button.disabled = true;
    status.textContent = 'Finding communities...';
    import('./communities-run.js')
      .then(module => module.findCommunities(MT, session()))
      .then(result => {
        if (mine !== run) return;
        summary = communitiesSummary(result, fmt);
        status.textContent = summary;
      }, error => {
        if (mine !== run) return;
        summary = '';
        status.textContent = "Couldn't find communities: " + ((error && error.message) || error);
      })
      .finally(() => { if (mine === run) button.disabled = false; });
  });

  // The communities are of the network as it was: say so once it changes
  MT.events.on('link-visibility-change', () => {
    if (summary) status.textContent = summary + ' The network has changed since: find them again to update.';
  });
  MT.events.on('session-loaded', () => {
    run++;
    summary = '';
    button.disabled = false;
    status.textContent = '';
  });
}

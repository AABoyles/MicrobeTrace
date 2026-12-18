// @ts-check
// The waterfall view, loaded as an ES module by src/views.js (#339). Library globals (d3)
// stay globals; MT, the session and temp come from ctx.

import { html } from '../src/trusted.js';
import * as intl from '../src/format.js';
import { paintBackground } from '../src/view-background.js';

export function mount(root, ctx) {
  const { MT, settings, events } = ctx;

  const $ = selector => root.querySelector(selector);
  const lists = { clusters: $('.waterfall-clusters'), nodes: $('.waterfall-nodes'), links: $('.waterfall-links') };
  const meta = ['index', 'id', 'visible', 'degree', '_diff', 'seq', 'cluster', 'directed', 'source', 'target'];
  const format = value => typeof value === 'number' ? intl.count(value) : value;
  // Lines of text, with a line break between each
  const lines = texts => texts.flatMap((text, i) => i ? [document.createElement('br'), text] : [text]);
  const details = item => lines(Object.keys(item).filter(k => !meta.includes(k)).map(k => MT.titleize(k) + ': ' + format(item[k])));

  // (A scrollbar only when the lists are taller than the view)
  root.style.overflowY = 'auto';

  // An item of a list: its name, its number and the details shown when it's
  // chosen. Choosing it again unchooses it; onChoose gets whether it's chosen.
  function item(list, name, number, detail, onChoose) {
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'list-group-item list-group-item-action';
    a.append(html`<div class="d-flex w-100 justify-content-between">
        <span class="ellipsis-to-fit">${name}</span>
        <small>${format(number)}</small>
      </div>
      <div class="hide-if-not-active">${detail}</div>`);
    a.addEventListener('click', e => {
      e.preventDefault();
      const chosen = !a.classList.contains('active');
      list.querySelectorAll('.active').forEach(el => el.classList.remove('active'));
      a.classList.toggle('active', chosen);
      if (onChoose) onChoose(chosen);
    });
    list.append(a);
  }

  // What's chosen, kept across redraws while it's still there
  let cluster, node;

  function showClusters() {
    lists.clusters.replaceChildren();
    const clusters = ctx.session.data.clusters.filter(c => c.visible && c.nodes > 1);
    // Single nodes aren't listed (they've no links to show): say how many
    const singles = ctx.session.data.clusters.filter(c => c.visible && c.nodes === 1).length;
    $('.waterfall-skipped').hidden = !singles;
    $('.waterfall-skipped').textContent = singles === 1 ? '1 cluster of a single node isn’t listed.' : `${intl.count(singles)} clusters of a single node aren’t listed.`;
    if (!clusters.some(c => c.id === cluster)) cluster = undefined;
    clusters.forEach(c => {
      item(lists.clusters, c.id, c.nodes, lines([`Links: ${c.links}`,
        `Links per Node: ${intl.count(c.links_per_node)}`,
        `Average Distance: ${intl.count(c.mean_genetic_distance)}`]), chosen => {
        cluster = chosen ? c.id : undefined;
        node = undefined;
        showNodes();
      });
      if (c.id === cluster) lists.clusters.lastChild.classList.add('active');
    });
    showNodes();
  }

  function showNodes() {
    lists.nodes.replaceChildren();
    const nodes = cluster === undefined ? [] : ctx.session.data.nodes.filter(d => d.cluster === cluster);
    $('.waterfall-nodes-hint').hidden = cluster !== undefined;
    if (!nodes.some(d => d._id === node)) node = undefined;
    nodes.forEach(d => {
      item(lists.nodes, d._id, d.degree, details(d), chosen => {
        node = chosen ? d._id : undefined;
        showLinks();
      });
      if (d._id === node) lists.nodes.lastChild.classList.add('active');
    });
    showLinks();
  }

  function showLinks() {
    lists.links.replaceChildren();
    $('.waterfall-links-hint').hidden = node !== undefined;
    if (node === undefined) return;
    const metric = settings.get('link-sort-variable');
    MT.getVisibleNeighbors(node).forEach(({ neighbor, link }) => item(lists.links, neighbor, link[metric], details(link)));
  }

  const setBackground = () => {
    paintBackground($('.waterfall'), settings.get('background-color'), { textProperty: 'color', textColor: settings.get('background-color-contrast') });
  };

  const stop = [
    events.on('background-color-change', setBackground),
    ...['link-visibility-change', 'node-visibility-change', 'cluster-visibility-change'].map(type => events.on(type, showClusters))
  ];
  showClusters();
  setBackground();

  return {
    destroy: () => stop.forEach(fn => fn())
  };
}

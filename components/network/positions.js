// @ts-check
// The network view's first positions: known places are kept, groups go on tight hex grids, linked
// nodes are put beside a placed neighbour, and the rest fall on a circle. Pure functions of the
// view's points, links and settings. Split out of components/network.js (#614).

const isNumber = a => typeof a === 'number';
// The side of cosmos.gl's simulation space
export const SPACE = 4096;

// Step 1 of initialPositions: preserve cached positions (from the previous
// render, and pinned nodes)
function keepKnownPositions(view, pos, placed) {
  view.points.forEach((d, i) => {
    const x = d.fixed && isNumber(d.fx) ? d.fx : d.x,
          y = d.fixed && isNumber(d.fy) ? d.fy : d.y;
    if (isNumber(x) && isNumber(y) && x === x && y === y) {
      pos[2 * i] = x;
      pos[2 * i + 1] = y;
      placed[i] = 1;
    }
  });
}

// Step 2: foci-based hex layout. Group nodes by the foci variable (same logic
// as updateGroups) and place same-foci nodes in a tight hex packing, then
// arrange group centers on a coarser grid.
function placeGroupsOnGrid(view, pos, placed, linkDist) {
  const fociVar = view.get('polygons-foci');
  const byKey = new Map();
  view.points.forEach((d, i) => {
    if (placed[i]) return;
    const key = '' + d[fociVar];
    if (!key || key === 'undefined' || key === 'null') return;
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(i);
  });

  // Place each group on a staggered grid, nodes within each group in a
  // golden-angle spiral (hex packing).
  const spacing = 3 * linkDist;
  const cols = Math.max(1, Math.ceil(Math.sqrt(byKey.size)));

  let groupIdx = 0;
  byKey.forEach(indices => {
    if (indices.length < 3) return; // too small — let BFS handle it

    const groupR = 3 * Math.sqrt(indices.length) + 10;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));

    for (let j = 0; j < indices.length; j++) {
      const i = indices[j];
      const r = groupR * Math.sqrt(j / indices.length);
      const a = j * goldenAngle;
      pos[2 * i] = r * Math.cos(a);
      pos[2 * i + 1] = r * Math.sin(a);
    }

    // Offset this group's positions by its grid position.
    const col = groupIdx % cols;
    const row = Math.floor(groupIdx / cols);
    const ox = (row % 2 === 1) ? spacing * 0.5 : 0;
    const cx = (col - cols / 2) * spacing + ox;
    const cy = (row - Math.ceil(byKey.size / cols) / 2) * spacing;
    const jitter = byKey.size > 3 ? spacing * 0.1 : 0;

    for (let j = 0; j < indices.length; j++) {
      const i = indices[j];
      pos[2 * i] += cx + (Math.random() - 0.5) * jitter;
      pos[2 * i + 1] += cy + (Math.random() - 0.5) * jitter;
      placed[i] = 1;
    }
    groupIdx++;
  });
}

// Step 3: BFS from placed nodes — each placed neighbor anchors its unplaced
// links nearby.
function placeBesideNeighbors(view, pos, placed) {
  for (let i = 0; i < view.links.length; i++) {
    const s = view.pointIndex.get(view.links[i].source),
          t = view.pointIndex.get(view.links[i].target);
    if (placed[s] && placed[t]) continue;
    if (placed[s]) {
      pos[2 * t] = pos[2 * s] + (Math.random() - 0.5) * 20;
      pos[2 * t + 1] = pos[2 * s + 1] + (Math.random() - 0.5) * 20;
      placed[t] = 1;
    } else if (placed[t]) {
      pos[2 * s] = pos[2 * t] + (Math.random() - 0.5) * 20;
      pos[2 * s + 1] = pos[2 * t + 1] + (Math.random() - 0.5) * 20;
      placed[s] = 1;
    }
  }
}

// Step 4: true orphans — random circle fallback.
function placeOnCircle(pos, placed) {
  const n = placed.length;
  const spread = 10 * Math.sqrt(n) + 50;
  for (let i = 0; i < n; i++) {
    if (placed[i]) continue;
    const r = spread * Math.sqrt(Math.random());
    const a = 2 * Math.PI * Math.random();
    pos[2 * i] = SPACE / 2 + r * Math.cos(a);
    pos[2 * i + 1] = SPACE / 2 + r * Math.sin(a);
  }
}

// Strategic initial positioning: known positions are kept, foci-based groups
// are placed on tight hex grids, connected components use BFS from highest-
// degree nodes, and true orphans fall back to a random circle. (Exported for
// its unit test, #434.) With the clusters arranged by size (#574), `arrangement` (from
// arrangeComponents) puts each new node in its component's place instead.
export function initialPositions(view, arrangement = null) {
  const n = view.points.length;
  const pos = new Float32Array(2 * n);
  const placed = new Uint8Array(n);
  const linkDist = 50 + 1.4 * parseFloat(view.get('link-length'));
  keepKnownPositions(view, pos, placed);
  if (arrangement) {
    for (let i = 0; i < n; i++) if (!placed[i]) {
      pos[2 * i] = arrangement.starts[2 * i];
      pos[2 * i + 1] = arrangement.starts[2 * i + 1];
    }
    return pos;
  }
  const fociVar = view.get('polygons-foci');
  if (view.get('polygons-show') && fociVar && fociVar !== 'None') placeGroupsOnGrid(view, pos, placed, linkDist);
  placeBesideNeighbors(view, pos, placed);
  placeOnCircle(pos, placed);
  return pos;
}

// Clusters arranged by size (#574) ------------------------------------------------------------
// A layout mode beside the plain force layout: the network's connected components are found
// here (a union-find over the visible links: the shared graph algorithms may come later), packed
// into rows from the largest at the top left down to the pairs, with every component of the same
// small size on rows of its own, and the singletons collected in a grid at the bottom. Each
// node is then pulled towards its component's place by cosmos.gl's per-point attractor force, so
// each component is still laid out by the forces, on its own, where the packing put it. All of
// this is linear in the nodes and links, so it costs nothing next to the GPU layout at thousands
// of nodes.

/**
 * The connected components of n points joined by links.
 * @param {number} n how many points
 * @param {ArrayLike<number>} pairs the links' ends, as [s0, t0, s1, t1, ...]
 * @returns {number[][]} each component's points, in index order; the components in the order of
 *   their first point
 */
export function connectedComponents(n, pairs) {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = i => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let k = 0; k + 1 < pairs.length; k += 2) {
    const s = pairs[k], t = pairs[k + 1];
    if (!(s >= 0 && s < n && t >= 0 && t < n)) continue;
    const a = find(s), b = find(t);
    // (The smaller root wins, so a component's root is its first point)
    if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
  }
  const byRoot = new Map();
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let list = byRoot.get(r);
    if (!list) {
      list = [];
      byRoot.set(r, list);
      out.push(list);
    }
    list.push(i);
  }
  return out;
}

// Components up to this size share rows only with others of the same size, so the pairs, the
// triples and so on can be counted off the screen (#574). Larger ones are packed together.
export const SIZE_BANDS = 8;
// How much wider than tall the packing aims to be
const ASPECT = 1.5;

/**
 * The room a component of `size` nodes is given: a disc whose area grows with the nodes.
 * @param {number} size
 * @param {number} spacing the distance between linked nodes
 */
export const componentRadius = (size, spacing) => size <= 1 ? spacing / 4 : spacing * (0.5 + 0.7 * Math.sqrt(size));

/**
 * Packs components into rows by size, the largest first.
 *
 * Components are ordered by size, largest first, and those of the same size by their first point
 * (so a threshold that leaves them as they were leaves their order too). Rows are filled left to
 * right up to a width that makes the whole somewhat wider than tall. Components larger than SIZE_BANDS share
 * rows; each smaller size starts rows of its own; singletons fill a grid at the bottom. The whole
 * is centred on `center` and, if it would not fit in `room`, scaled down to fit. The first row has
 * the largest y, which cosmos.gl draws at the top.
 *
 * @param {number[][]} components each component's points (as connectedComponents gives them)
 * @param {number} spacing the distance between linked nodes
 * @param {{ center?: number, room?: number }} [options]
 * @returns {{ order: number[], centers: Float32Array, radii: Float32Array, scale: number }}
 *   the components' indices in packing order, and each component's centre (x, y, by index) and
 *   radius, both after scaling
 */
export function packComponents(components, spacing, { center = SPACE / 2, room = 0.9 * SPACE } = {}) {
  const k = components.length;
  const order = components.map((c, i) => i).sort((a, b) =>
    components[b].length - components[a].length || components[a][0] - components[b][0]);
  const radii = new Float32Array(k);
  let area = 0, widest = 0;
  order.forEach(c => {
    const size = components[c].length;
    radii[c] = componentRadius(size, spacing);
    // (A singleton's grid cell is as wide as two of its radii plus a gap)
    const side = size <= 1 ? spacing / 2 : 2 * radii[c] + spacing;
    area += side * side;
    if (side > widest) widest = side;
  });
  // (Somewhat wider than tall, as most views are)
  const width = Math.max(widest, Math.sqrt(ASPECT * area));
  const centers = new Float32Array(2 * k);
  let x = 0, y = 0, rowHeight = 0, band = null, right = 0;
  const newRow = () => {
    y += rowHeight;
    x = 0;
    rowHeight = 0;
  };
  order.forEach(c => {
    const size = components[c].length;
    const thisBand = size > SIZE_BANDS ? 'large' : size;
    const side = size <= 1 ? spacing / 2 : 2 * radii[c] + spacing;
    if (band !== null && thisBand !== band) newRow();
    // (The singletons start a little apart from the rest)
    if (band !== null && size <= 1 && band !== 1) y += spacing;
    band = thisBand;
    if (x > 0 && x + side > width) newRow();
    centers[2 * c] = x + side / 2;
    centers[2 * c + 1] = y + side / 2;
    x += side;
    if (x > right) right = x;
    if (side > rowHeight) rowHeight = side;
  });
  const bottom = y + rowHeight;
  const extent = Math.max(right, bottom);
  const scale = extent > room ? room / extent : 1;
  // (cosmos.gl's y runs up the screen, so the rows, counted down from the top, are turned over)
  for (let c = 0; c < k; c++) {
    centers[2 * c] = center + (centers[2 * c] - right / 2) * scale;
    centers[2 * c + 1] = center - (centers[2 * c + 1] - bottom / 2) * scale;
    radii[c] *= scale;
  }
  return { order, centers, radii, scale };
}

/**
 * Where each point is pulled to, and a starting place for each, in the clusters-by-size layout.
 * @param {number} n how many points
 * @param {ArrayLike<number>} pairs the links' ends, as [s0, t0, s1, t1, ...]
 * @param {number} spacing the distance between linked nodes
 * @returns {{ components: number[][], attractors: Float32Array, starts: Float32Array, componentOf: Int32Array }}
 *   the components; each point's attractor (its component's centre); a place for each point on a
 *   golden-angle spiral round it (for points with no place yet); and each point's component
 */
export function arrangeComponents(n, pairs, spacing) {
  const components = connectedComponents(n, pairs);
  const { centers, radii } = packComponents(components, spacing);
  const attractors = new Float32Array(2 * n), starts = new Float32Array(2 * n);
  const componentOf = new Int32Array(n);
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  components.forEach((points, c) => {
    const cx = centers[2 * c], cy = centers[2 * c + 1], r = radii[c];
    points.forEach((i, j) => {
      componentOf[i] = c;
      attractors[2 * i] = cx;
      attractors[2 * i + 1] = cy;
      const d = points.length > 1 ? r * Math.sqrt((j + 0.5) / points.length) : 0;
      starts[2 * i] = cx + d * Math.cos(j * goldenAngle);
      starts[2 * i + 1] = cy + d * Math.sin(j * goldenAngle);
    });
  });
  return { components, attractors, starts, componentOf };
}

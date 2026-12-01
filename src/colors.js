// @ts-check
// Colors: scales, palettes and the color maps.
//
// The color scales and palettes, the node, link and polygon color tables, and
// the color of the graphs' gridlines.
//
// An ES module (#323) that adds to MT: installX(MT, env), which createMT in common.js calls
// (#341). It uses these MT names from the other files at run time, through MT:
//   links-clusters.js: getVisibleLinks
//   views.js: dockRoom
// It reads the session and temp (and the layout) from env, which is self on the page and a
// fake in tests; the browser and library globals (document, Worker, d3, ...) it reads bare.
// The body of the installer is not indented, so that the diff of the change that wrapped it
// stays small.

import { buildPalette, readPalette, applyValues } from './palette.js';

// A color (or transparency) for each value, as the color tables list them.
// Their values are text ("0", "null"), so a value is looked up as text too:
// a d3 scale would give 0 or null a new color of its own, unlike its row's.

export function installColors(MT, env) {
MT.colorScale = (range, domain) => {
  const scale = d3.scaleOrdinal(range).domain(domain);
  const lookup = value => scale(String(value));
  lookup.domain = () => scale.domain();
  lookup.range = () => scale.range();
  return lookup;
};

// The value a link is colored by: for origin, the first of its files
MT.linkColorValue = (link, variable) => variable === 'origin' ? [].concat(link.origin)[0] : link[variable];

// A value as legends and tables show it: as it is in the data, or (Empty)
MT.valueLabel = value => value === undefined || value === null || value === '' || value === 'null' || value === 'undefined' ? '(Empty)' : '' + value;

// The default palette: Okabe-Ito, which stays distinguishable under the common
// colour-vision deficiencies (the last grey stands in for its black).
MT.COLOR_BLIND_SAFE = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#999999'];

// A palette stretched to n colours. Beyond its own colours, each further
// round is a lighter, then a darker, shade of them, so no two values look
// the same, and the user is told once that the later ones are only shades.
MT.extendPalette = (colors, n, kind, variable) => {
  if (n <= colors.length) return colors;
  const out = colors.slice();
  for (let i = colors.length; i < n; i++) {
    const round = Math.floor(i / colors.length), base = colors[i % colors.length];
    const mixed = d3.interpolateRgb(base, round % 2 ? '#ffffff' : '#000000')(Math.min(0.2 + 0.12 * Math.ceil(round / 2), 0.7));
    out.push(d3.color(mixed).formatHex());
  }
  if (kind) {
    const seen = env.temp.extendedPalettes || (env.temp.extendedPalettes = {});
    const key = kind + ':' + variable;
    if (!seen[key]) {
      seen[key] = true;
      if (MT.toast && MT.toast.warning) MT.toast.warning(`"${variable}" has ${n} values but the palette has ${colors.length} colours, so the extra values use lighter and darker shades. Edit the colours in the ${kind} colour table, or add a shape, to tell them apart.`, 12);
    }
  }
  return out;
};

MT.createNodeColorMap = () => {
  let variable = MT.settings.get("node-color-variable");
  if (variable === "None") {
    env.temp.style.nodeColorMap = () => MT.settings.get("node-color");
    return [];
  }
  
  let nodeColors;
  if(env.session.style.nodeColorsTable[variable]) {
    nodeColors = env.session.style.nodeColorsTable[variable];
  } else {
    nodeColors = env.session.style.nodeColorsTable[variable] = [...env.session.style.nodeColors];
  }
  
  let aggregates = Object.create(null); // no inherited keys: a value such as "constructor" or "__proto__" is a plain key (#403)
  let nodes = env.session.data.nodes;
  let n = nodes.length;
  for (let i = 0; i < n; i++) {
    let d = nodes[i];
    if (!d.visible) continue;
    let dv = d[variable];
    if (dv in aggregates) {
      aggregates[dv]++;
    } else {
      aggregates[dv] = 1;
    }
  }
  let values = Object.keys(aggregates);
  if (values.length > nodeColors.length) {
    nodeColors = MT.extendPalette(nodeColors, values.length, 'node', variable);
  }
  if(!env.session.style.nodeAlphas) env.session.style.nodeAlphas = new Array(values.length).fill(1);
  if (values.length > env.session.style.nodeAlphas.length) {
    env.session.style.nodeAlphas = env.session.style.nodeAlphas.concat(
      new Array(values.length - env.session.style.nodeAlphas.length).fill(1)
    );
  }

  if (MT.settings.get("node-timeline-variable") === 'None') {
    env.session.style.nodeColorsTableKeys[variable] = values;
    env.session.style.nodeColorsTable[variable] = nodeColors;
  } else {
    
    // During timeline mode, user Pause and switch to a different Node varaible but nodeColorsTableKeys[variable] is not available
    if(!env.session.style.nodeColorsTableKeys[variable]) {
      let aggregatesTL = Object.create(null); // no inherited keys: a value such as "constructor" or "__proto__" is a plain key (#403)
      let nodesTL = env.session.network.timelineNodes;
      let n = nodesTL.length;
      let nodeColorsTL = [...env.session.style.nodeColors];
      for (let i = 0; i < n; i++) {
        let d = nodesTL[i];
        if (!d.visible) continue;
        let dv = d[variable];
        if (dv in aggregatesTL) {
          aggregatesTL[dv]++;
        } else {
          aggregatesTL[dv] = 1;
        }
      }
      let valuesTL = Object.keys(aggregatesTL);
      if (valuesTL.length > nodeColorsTL.length) {
        nodeColorsTL = MT.extendPalette(nodeColorsTL, valuesTL.length);
      }
      env.session.style.nodeColorsTableKeys[variable] = valuesTL;
      env.session.style.nodeColorsTable[variable] = nodeColorsTL;
    }
        
    let key;
    let tempNodeColors=[];
    for(let v of values) {
      let table = env.session.style.nodeColorsTableKeys[variable];
      key = table.findIndex( k => k === v);
      // A value shown now but not in the keys (#384) is appended with the next colour, which then
      // stays with it: the colour table reads the keys and the table by index, so both get it
      if (key === -1) {
        table.push(v);
        key = table.length - 1;
        nodeColors = env.session.style.nodeColorsTable[variable] = MT.extendPalette(nodeColors, table.length, 'node', variable);
      }
      tempNodeColors.push(nodeColors[key]);
    }
    nodeColors = env.temp.style.nodeColor = tempNodeColors; // temp node color maps saved only under timeline
    env.temp.style.nodeColorKeys = [...values];
  }
    
  env.temp.style.nodeColorMap = MT.colorScale(nodeColors, values);
  env.temp.style.nodeAlphaMap = MT.colorScale(env.session.style.nodeAlphas, values);

  return Object.fromEntries(Object.entries(aggregates)); // a plain object again; own "__proto__" keys survive (#403)
};

MT.createLinkColorMap = () => {
  let variable = MT.settings.get("link-color-variable");
  if (variable === "None") {
    env.temp.style.linkColorMap = () => MT.settings.get("link-color");
    env.temp.style.linkAlphaMap = () => 1 - MT.settings.get("link-opacity");
    return [];
  }

  let linkColors;
  if(env.session.style.linkColorsTable[variable]) {
    linkColors = env.session.style.linkColorsTable[variable];
  } else {
    linkColors = env.session.style.linkColorsTable[variable] = [...env.session.style.linkColors];
  }

  // A node is found by either its _id or its id (as text, so 1 and "1" match);
  // the first node in the list wins, as it did with a linear search
  const byId = nodes => {
    const index = new Map();
    for (let k = 0; k < nodes.length; k++) {
      const d = nodes[k];
      if (d._id != null && !index.has(String(d._id))) index.set(String(d._id), d);
      if (d.id != null && !index.has(String(d.id))) index.set(String(d.id), d);
    }
    return index;
  };
  const find = (index, id) => id == null ? undefined : index.get(String(id));
  const nodeIndex = byId(env.session.data.nodes);

  let aggregates = Object.create(null); // no inherited keys: a value such as "constructor" or "__proto__" is a plain key (#403)
  let links = MT.getVisibleLinks();
  let i = 0,
    n = links.length,
    l;
  if (variable === "origin") {
    while (i < n) {
      l = links[i++];
      if (!l.visible) continue;

      let src = find(nodeIndex, l.source);
      let tgt = find(nodeIndex, l.target);
      if (src === undefined || src.visible === false) continue;
      if (tgt === undefined || tgt.visible === false) continue;
      
      l.origin.forEach(o => {
        if (o in aggregates) {
          aggregates[o]++;
        } else {
          aggregates[o] = 1;
        }
      });
    }
  } else {
    while (i < n) {
      l = links[i++];
      if (!l.visible) continue;
      
      let src = find(nodeIndex, l.source);
      let tgt = find(nodeIndex, l.target);
      if (src === undefined || src.visible === false) continue;
      if (tgt === undefined || tgt.visible === false) continue;  

      let lv = l[variable];
      if (lv in aggregates) {
        aggregates[lv]++;
      } else {
        aggregates[lv] = 1;
      }
    }
  }
  let values = Object.keys(aggregates);      
  if (values.length > linkColors.length) {
    linkColors = MT.extendPalette(linkColors, values.length, 'link', variable);
  }
  if(!env.session.style.linkAlphas) env.session.style.linkAlphas = new Array(values.length).fill(1);
  if (values.length > env.session.style.linkAlphas.length) {
    env.session.style.linkAlphas = env.session.style.linkAlphas.concat(
      new Array(values.length - env.session.style.linkAlphas.length).fill(1)
    );
  }

  if (MT.settings.get("node-timeline-variable") === 'None') {
    env.session.style.linkColorsTableKeys[variable] = values;
    env.session.style.linkColorsTable[variable] = linkColors;
  } else {

    // During timeline mode, user Pause and switch to a different link varaible but linkColorsTableKeys[variable] is not available
    if(!env.session.style.linkColorsTableKeys[variable]) {
      let aggregatesTL = Object.create(null); // no inherited keys: a value such as "constructor" or "__proto__" is a plain key (#403)
      // The timeline's nodes are found by ID as the links are, which is what
      // byId (above) is for; this branch is the only one that uses it
      const timelineIndex = byId(env.session.network.timelineNodes);
      let linksTL = MT.getVisibleLinks();
      let linkColorsTL = [...env.session.style.linkColors];
      let i = 0,
        n = linksTL.length,
        l;
      if (variable === "origin") {
        while (i < n) {
          l = linksTL[i++];
          if (!l.visible) continue;
          let src = find(timelineIndex, l.source);
          let tgt = find(timelineIndex, l.target);
          if (src === undefined || src.visible === false) continue;
          if (tgt === undefined || tgt.visible === false) continue;
          l.origin.forEach(o => {
            if (o in aggregatesTL) {
              aggregatesTL[o]++;
            } else {
              aggregatesTL[o] = 1;
            }
          });
        }
      } else {
        while (i < n) {
          l = linksTL[i++];
          if (!l.visible) continue;
          let src = find(timelineIndex, l.source);
          let tgt = find(timelineIndex, l.target);
          if (src === undefined || src.visible === false) continue;
          if (tgt === undefined || tgt.visible === false) continue;  
          let lv = l[variable];
          if (lv in aggregatesTL) {
            aggregatesTL[lv]++;
          } else {
            aggregatesTL[lv] = 1;
          }
        }
      }       
      let valuesTL = Object.keys(aggregatesTL);      
      if (valuesTL.length > linkColorsTL.length) {
        linkColorsTL = MT.extendPalette(linkColorsTL, valuesTL.length);
      }
      env.session.style.linkColorsTableKeys[variable] = valuesTL;
      env.session.style.linkColorsTable[variable] = linkColorsTL;
    }

    let key;
    let tempLinkColors=[];
    for(let v of values) {
      let table = env.session.style.linkColorsTableKeys[variable];
      key = table.findIndex( k => k === v);
      // A value shown now but not in the keys (#384) is appended with the next colour, which then
      // stays with it: the colour table reads the keys and the table by index, so both get it
      if (key === -1) {
        table.push(v);
        key = table.length - 1;
        linkColors = env.session.style.linkColorsTable[variable] = MT.extendPalette(linkColors, table.length, 'link', variable);
      }
      tempLinkColors.push(linkColors[key]);
    }
    linkColors = env.temp.style.linkColor = tempLinkColors; // temp link color maps saved only under timeline
    env.temp.style.linkColorsKeys = [...values];
  }

  env.temp.style.linkColorMap = MT.colorScale(linkColors, values);
  env.temp.style.linkAlphaMap = MT.colorScale(env.session.style.linkAlphas, values);

  return Object.fromEntries(Object.entries(aggregates)); // a plain object again; own "__proto__" keys survive (#403)
};

MT.createPolygonColorMap = () => {
  if (!env.temp.polygonGroups || !MT.settings.get("polygons-color-show")) {
    env.temp.style.polygonColorMap = () => MT.settings.get("polygon-color");
    return [];
  }

  let aggregates = Object.create(null); // no inherited keys: a value such as "constructor" or "__proto__" is a plain key (#403)
  let groups = env.temp.polygonGroups;
  groups.forEach(d => aggregates[d.key] = d.values.length);
  // Names can be numbers written as text; the sorts below treat them as numbers (#433)
  /** @type {any[]} */
  let values = Object.keys(aggregates);

  if (MT.settings.get("polygon-color-table-counts-sort") === "ASC")
    values.sort(function(a, b) { return aggregates[a] - aggregates[b] });
  else if (MT.settings.get("polygon-color-table-counts-sort") === "DESC")
    values.sort(function(a, b) { return aggregates[b] - aggregates[a] });
  if (MT.settings.get("polygon-color-table-name-sort") === "ASC")
    values.sort(function(a, b) { return a - b });
  else if (MT.settings.get("polygon-color-table-name-sort") === "DESC")
    values.sort(function(a, b) { return b - a });

  if (values.length > env.session.style.polygonColors.length) {
    let colors = [];
    let m = Math.ceil(values.length / env.session.style.polygonColors.length);
    while (m-- > 0) {
      colors = colors.concat(env.session.style.polygonColors);
    }
    env.session.style.polygonColors = colors;
  }
  if(!env.session.style.polygonAlphas) env.session.style.polygonAlphas = new Array(values.length).fill(1);
  if (values.length > env.session.style.polygonAlphas.length) {
    env.session.style.polygonAlphas = env.session.style.polygonAlphas.concat(
      new Array(values.length - env.session.style.polygonAlphas.length).fill(0.5)
    );
  }
  if (env.temp.style.polygonColorMap.domain === undefined)
    env.temp.style.polygonColorMap = d3
      .scaleOrdinal(env.session.style.polygonColors)
      .domain(values);
  if (env.temp.style.polygonAlphaMap.domain === undefined)
    env.temp.style.polygonAlphaMap = d3
      .scaleOrdinal(env.session.style.polygonAlphas)
      .domain(values);
    
  return Object.fromEntries(Object.entries(aggregates)); // a plain object again; own "__proto__" keys survive (#403)
};

//Adapted from https://24ways.org/2010/calculating-color-contrast/
MT.contrastColor = hexcolor => {
  let r = parseInt(hexcolor.substr(1, 2), 16);
  let g = parseInt(hexcolor.substr(3, 2), 16);
  let b = parseInt(hexcolor.substr(5, 2), 16);
  let yiq = r * 299 + g * 587 + b * 114;
  return yiq >= 128000 ? "#000000" : "#ffffff";
};

// A plot's gridlines: the contrast color, faint enough to sit behind the data
MT.gridColor = (settings, opacity = 0.15) => {
  const color = d3.color(settings.get('background-color-contrast'));
  color.opacity = opacity;
  return color + '';
};

// Palettes (#451): the colors and shapes of each field's values, saved as a file with no data in
// it (the format is at the top of src/palette.js). Saving writes every table the session has.
// Loading gives the values of the field the views are colored (or shaped) by their palette
// entries, and leaves any value the palette does not name as it is.
MT.savePalette = () => {
  const palette = buildPalette(env.session.style);
  const fields = ['nodeColors', 'linkColors', 'nodeShapes'].reduce((n, s) => n + Object.keys(palette[s] || {}).length, 0);
  MT.exportBlob(JSON.stringify(palette, null, 2), 'application/json', 'microbetrace-palette.json');
  MT.toast.success(fields ? 'Saved a palette with the colors and shapes of ' + fields + ' field' + (fields === 1 ? '' : 's') + '.' : 'Saved a palette. It has no colors or shapes yet, because nothing is colored or shaped by a field.');
};

// Gives the values of the field a kind's color table shows the palette's colors. Returns what
// happened, as text for the user, and how many values got a color.
function applyPaletteColors(kind, palette) {
  const variable = MT.settings.get(kind + '-color-variable');
  const section = palette[kind === 'node' ? 'nodeColors' : 'linkColors'] || {};
  if (variable === 'None') return { applied: 0, text: 'Color the ' + kind + 's by a field, then load the palette again to color them.' };
  if (!Object.hasOwn(section, variable)) {
    const named = Object.keys(section);
    return { applied: 0, text: 'The palette has no ' + kind + ' colors for "' + variable + '"' + (named.length ? ', only for ' + named.join(', ') : '') + '.' };
  }
  // The table for the field, with its values, as the color map makes them
  if (kind === 'node') MT.createNodeColorMap(); else MT.createLinkColorMap();
  const keys = env.session.style[kind + 'ColorsTableKeys'][variable], table = env.session.style[kind + 'ColorsTable'][variable];
  const applied = applyValues(section[variable], keys, table);
  // Recomputed, so the views draw the new colors (as setValueColor does for one row)
  if (kind === 'node') MT.createNodeColorMap(); else MT.createLinkColorMap();
  if (typeof MT.showColorTable === 'function') MT.showColorTable(kind);
  MT.events.emit(kind + '-color-change');
  if (!applied) return { applied, text: 'None of the values of "' + variable + '" in this data are in the palette.' };
  return { applied, text: 'Loaded ' + applied + ' ' + kind + ' color' + (applied === 1 ? '' : 's') + ' for "' + variable + '".' };
}

// Gives the values of the node-shape field the palette's shapes. The network view builds its
// shape table when it is shown, so the table is made here too when it does not exist yet, in the
// view's order (most common first), and then the view is told to redraw from it.
function applyPaletteShapes(palette) {
  const variable = MT.settings.get('node-symbol-variable');
  const section = palette.nodeShapes || {};
  if (variable === 'None') return { applied: 0, text: 'Shape the nodes by a field, then load the palette again to shape them.' };
  if (!Object.hasOwn(section, variable)) {
    const named = Object.keys(section);
    return { applied: 0, text: 'The palette has no node shapes for "' + variable + '"' + (named.length ? ', only for ' + named.join(', ') : '') + '.' };
  }
  const style = env.session.style;
  if (!style.nodeSymbolsTableKeys[variable] || !style.nodeSymbolsTable[variable]) {
    const counts = new Map(), values = [];
    env.session.data.nodes.forEach(d => {
      if (!d.visible) return;
      const dv = d[variable];
      if (!counts.has(String(dv))) { counts.set(String(dv), 0); values.push(dv); }
      counts.set(String(dv), counts.get(String(dv)) + 1);
    });
    values.sort((a, b) => counts.get(String(b)) - counts.get(String(a)));
    let symbols = [...style.nodeSymbols];
    while (symbols.length < values.length && symbols.length) symbols = symbols.concat(style.nodeSymbols);
    style.nodeSymbolsTableKeys[variable] = style.nodeSymbolsTableKeys[variable] || values;
    style.nodeSymbolsTable[variable] = style.nodeSymbolsTable[variable] || symbols;
  }
  const applied = applyValues(section[variable], style.nodeSymbolsTableKeys[variable], style.nodeSymbolsTable[variable]);
  MT.settings.notify('node-symbol-variable'); // the network view redraws its shapes from the table when this is set
  if (!applied) return { applied, text: 'None of the values of "' + variable + '" in this data are in the palette.' };
  return { applied, text: 'Loaded ' + applied + ' node shape' + (applied === 1 ? '' : 's') + ' for "' + variable + '".' };
}

// Loads a palette file's text (see readPalette): a refusal is shown as it is, and otherwise each
// table is applied and the result is said in one toast. Nothing is applied from a refused file.
MT.loadPalette = text => {
  const read = readPalette(text, env.session.style.nodeSymbols);
  if (!read.ok) return MT.toast.error(read.message);
  const results = [applyPaletteColors('node', read.palette), applyPaletteColors('link', read.palette), applyPaletteShapes(read.palette)];
  const applied = results.reduce((n, r) => n + r.applied, 0);
  const message = results.map(r => r.text).join(' ');
  if (applied) MT.toast.success(message); else MT.toast.warning(message);
};
}

// @ts-check
// Loading: files, sessions, generated sequences, fields, geodata and the demo.
//
// Reads the files a user adds, applies a saved session or the HIVTRACE and
// GHOST formats, generates and aligns sequences, infers fields, and loads
// geodata and the demo.
//
// An ES module (#323) that adds to MT: installX(MT, env), which createMT in common.js calls
// (#341). It uses these MT names from the other files at run time, through MT:
//   colors.js: createLinkColorMap, createNodeColorMap, createPolygonColorMap
//   common.js: defaultWidgets, events,
//     parseDate, reset, runWorker, sessionSkeleton, settings, time, uniq
//   links-clusters.js: finishUp, runHamsters
// It reads the session and temp (and the layout) from env, which is self on the page and a
// fake in tests; the browser and library globals (document, Worker, d3, ...) it reads bare.
// The body of the installer is not indented, so that the diff of the change that wrapped it
// stays small.
/** @template {string} S @typedef {import('../workers/messages.js').WorkerReply<S>} Reply */
import { MTDates } from './dates.js';
import * as intl from './format.js';
import { plural } from './format.js';
import { decodeFiles } from './file-bytes.js';
import { sourceFor } from './file-source.js';
import { MTGraph } from './graph.js';
import { MTSessionFormat } from './session-format.js';
import { rewind, layoutViews, upgradeMapSettings, fiveDigitCode, jitterKm, moved } from './geo.js';
import { upgradeGraphs } from './charts.js';
import { parseInert } from './trusted.js';

/**
 * Sessions saved before the Crosstab took the Aggregation's name (#553) have no Aggregation
 * settings. Their Aggregation views counted the nodes by cluster, so each reopens counting
 * them that way: a row per cluster, and no column variable. (A Crosstab in them opens as the new
 * Aggregation does, with the first two categorical fields.) A saved session is hostile input:
 * only plain layout items are read, and only whole copy numbers name settings.
 * @param {Record<string, any>} widgets the saved session's settings, changed in place
 * @param {any} layout the saved session's layout (MT.cacheLayout's)
 * @returns {boolean} whether any were upgraded
 */
/* eslint-disable no-restricted-syntax -- session upgrade, run before anything subscribes (#553) */
export function upgradeAggregation(widgets, layout) {
  if (!widgets || typeof widgets !== 'object' || Object.hasOwn(widgets, 'aggregation-show')) return false;
  const copies = [];
  const visit = item => {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item.content)) return item.content.forEach(visit);
    if (item.type !== 'aggregation') return;
    copies.push(Number.isInteger(item.instance) && item.instance > 1 && item.instance < 100 ? item.instance : 1);
  };
  visit(layout);
  copies.forEach(instance => {
    const suffix = instance > 1 ? '@' + instance : '';
    widgets['aggregation-data' + suffix] = 'nodes';
    widgets['aggregation-column-variable' + suffix] = 'None';
    widgets['aggregation-row-variable' + suffix] = 'cluster';
  });
  return copies.length > 0;
}
/* eslint-enable no-restricted-syntax */

export function installLoading(MT, env) {

MT.processSVG = svg => {
  // (Parsed to read, never shown, so it needs no sanitizing, #486)
  const doc = parseInert(svg, "image/svg+xml");
  const all = selector => Array.from(doc.querySelectorAll(selector));
  let nodes = [];
  if (doc.querySelector("#edges")) {
    all("#nodes circle").forEach(node => {
      const gephid = node.getAttribute("class");
      nodes.push(gephid);
      MT.session.addNode(
        {
          id: gephid + "",
          color: node.getAttribute("fill"),
          size: parseFloat(node.getAttribute("r")),
          origin: ["Scraped Gephi SVG"]
        }
      );
    });
    MT.session.addNodeField("color", "size");
    all("#edges path").forEach(link => {
      const coords = link.getAttribute("class").split(" ");
      let base = {
        source: coords[0] + "",
        target: coords[1] + "",
        color: link.getAttribute("stroke"),
        origin: ["Scraped MicrobeTrace SVG"]
      };
      base[MT.settings.get('default-distance-metric')] = 0;
      MT.session.addLink(base);
    });
    MT.session.addLinkField("color");
  } else {
    all(".nodes g").forEach((node, i) => {
      nodes.push(node.getAttribute("transform").slice(10, -1).split(",").map(parseFloat));
      MT.session.addNode({ id: i + "", origin: ["Scraped SVG"] });
    });
    all("line").forEach(link => {
      const at = name => parseFloat(link.getAttribute(name));
      const source = nodes.findIndex(d => Math.abs(d[0] - at("x1")) < 0.0001 && Math.abs(d[1] - at("y1")) < 0.0001);
      const target = nodes.findIndex(d => Math.abs(d[0] - at("x2")) < 0.0001 && Math.abs(d[1] - at("y2")) < 0.0001);
      if (source < 0 || target < 0) return;
      let base = {
        source: source + "",
        target: target + "",
        origin: ["Scraped SVG"]
      };
      base[MT.settings.get('default-distance-metric')] = 0;
      MT.session.addLink(base);
    });
  }
  MT.runHamsters();
};

MT.processJSON = (json, extension) => {
  let data;
  try {
    data = JSON.parse(json);
  } catch (error) {
    MT.toast.error(
      "File Not Recognized! Are you certain this is a MicrobeTrace Session or HIV-TRACE Output File?"
    );
    console.error(error);
    return;
  }
  if (extension === "microbetrace") {
    MT.applySession(data);
  } else {
    if (data.version) {
      MT.applyGHOST(data);
    } else {
      MT.applyHIVTrace(data);
    }
  }
};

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
  keepBrushedDates();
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

// Sessions from before 0.8.0 hid the nodes after a date with the epi curve's brush; the global
// timeline does that now (#366): a session saved with nodes hidden so has the timeline at that date,
// where it can be moved or turned off.
const keepBrushedDates = () => {
  const widgets = env.session.style.widgets, field = widgets["timeline-date-field"];
  if (!field || field === "None" || (widgets["node-timeline-variable"] || "None") !== "None") return;
  const until = +MT.parseDate(env.session.state.timeEnd);
  const hides = until > 0 && env.session.data.nodeFields.includes(field) && MT.nodeTimes(field).some(time => time > until);
  /* eslint-disable no-restricted-syntax -- session upgrade, before anything subscribes (#366) */
  if (hides) {
    widgets["node-timeline-variable"] = field;
    env.session.network.timelinePinned = env.session.network.allPinned;
    env.session.network.timelineNodes = (env.session.network.nodes || []).map(node => Object.assign({}, node));
  } else {
    widgets["timeline-date-field"] = "None";
  }
  /* eslint-enable no-restricted-syntax */
};

// The settings a session file gives, as own, plain keys only. A file is hostile
// input: a "__proto__" key must not reach the merge, where it would set the
// prototype of the widgets (#403).
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype']);
MT.safeWidgets = widgets => {
  const out = {};
  if (!widgets || typeof widgets !== 'object') return out;
  for (const key of Object.keys(widgets)) {
    if (!unsafeKeys.has(key)) out[key] = widgets[key];
  }
  return out;
};

MT.applyStyle = style => {
  env.session.style = style;
  // Sessions from before there were two ways to prune (#236) had an on/off
  // link-show-nn, which ran the minimum spanning tree
  const old = style.widgets && style.widgets["link-show-nn"];
  if (old !== undefined) {
    // eslint-disable-next-line no-restricted-syntax -- session upgrade, before anything subscribes (#236)
    if (style.widgets["link-prune"] === undefined) style.widgets["link-prune"] = (old === true || old === "true") ? "mst" : "none";
    delete style.widgets["link-show-nn"];
  }
  // Sessions from before the tree's layout and branch mode were one setting each kept an on/off
  // setting per choice (tree-layout-vertical, ...): the one that's on is the setting, so the
  // defaults don't take its place
  const choices = { "tree-layout": ["vertical", "horizontal", "circular"], "tree-mode": ["square", "smooth", "straight"] };
  Object.entries(choices).forEach(([key, values]) => {
    const widgets = style.widgets;
    if (!widgets || typeof widgets !== "object" || widgets[key] !== undefined) return;
    const on = values.find(v => widgets[key + "-" + v] === true || widgets[key + "-" + v] === "true");
    // eslint-disable-next-line no-restricted-syntax -- session upgrade, before anything subscribes (#236)
    if (on) widgets[key] = on;
  });
  // A style file saved before the map's settings changed (the jitter a distance, #530; the
  // retired projection and outlines) gets them as a session does
  if (style.widgets && typeof style.widgets === "object") upgradeMapSettings(style.widgets);
  env.session.style.widgets = Object.assign({}, MT.defaultWidgets, MT.safeWidgets(style.widgets));
  MT.createLinkColorMap();
  MT.createNodeColorMap();
  MT.createPolygonColorMap();
  MT.settings.reload();
};

MT.applyHIVTrace = hivtrace => {
  MT.session.reset({ temp: false });
  env.session.meta.startTime = Date.now();
  hivtrace["trace_results"]["Nodes"].forEach(node => {
    let newNode = JSON.parse(JSON.stringify(node.patient_attributes));
    newNode._id = node._id;
    newNode.origin = "HIVTRACE Import";
    MT.session.addNode(newNode);
  });
  Object.keys(
    hivtrace["trace_results"]["Nodes"][0]["patient_attributes"]
  ).forEach(key => {
    MT.session.addNodeField(key);
  });
  let n = hivtrace["trace_results"]["Edges"].length;
  let metric = MT.settings.get('default-distance-metric');
  for (let i = 0; i < n; i++) {
    let link = hivtrace["trace_results"]["Edges"][i];
    let newLink = {
      source: "" + link.sequences[0],
      target: "" + link.sequences[1],
      origin: ["HIVTRACE Import"],
      visible: true
    };
    newLink[metric] = parseFloat(link.length);
    MT.session.addLink(newLink);
  }
  MT.session.addLinkField(metric);
  MT.runHamsters();
};

MT.applyGHOST = ghost => {
  MT.session.reset({ temp: false });   
  env.session.meta.startTime = Date.now();
  ghost["samples"].forEach(node => {     
    let newNode = JSON.parse(JSON.stringify(node));     
    newNode.origin = ["GHOST Import"];     
    newNode.genotypes = Object.keys(newNode.genotypes)[0];     
    newNode.id = "" + newNode.id;     
    MT.session.addNode(newNode);   
  });
  // (A sample's id is its ID, _id, so isn't listed as a field too)
  MT.session.addNodeField("genotypes", "group", "name");
  let links = ghost["links"];   
  let n = links.length;   
  for (let i = 0; i < n; i++) {     
    let link = links[i];     
    let newLink = Object.assign({}, link, { 
      source: "" + link.source, 
      target: "" + link.target, 
      [MT.settings.get('default-distance-metric')]: parseFloat(link.dist), 
      origin: ["GHOST Import"], visible: true });     
    MT.session.addLink(newLink);   
  }
  MT.session.addLinkField(MT.settings.get('default-distance-metric'), "density", "dist", "shared", "src_genotype", "src_haps", "tgt_genotype", "tgt_haps");
  MT.runHamsters();
}; 

// The records of FASTA text, or of a File or Blob, which the worker reads as a stream (#482)
MT.parseFASTA = text => MT.runWorker("workers/parse-fasta.js", text, { name: "The FASTA parser" }).then(/** @param {Reply<'workers/parse-fasta.js'>} data */ data => {
  MT.time('FASTA Transit', data.start);
  return data.nodes;
});

// Reads a distance matrix (CSV text in file.contents) into the graph. Rejects
// with an Error saying why when the file cannot be read as one.
MT.parseCSVMatrix = (file, source, nodeOrigin) => {
  return new Promise((resolve, reject) => {
    const origin = [file.name];
    let nn = 0,
        nl = 0;
    // (The worker is sent the File the text was read from, where there is one (#482))
    MT.runWorker("workers/parse-csv-matrix.js", sourceFor(file), { name: "The matrix parser" }).then(/** @param {Reply<'workers/parse-csv-matrix.js'>} response */ response => {
      const data = response.data;
      MT.time('CSV Matrix Transit', response.start);
      const start = Date.now();
      const nodes = data.nodes;
      const tn = nodes.length;
      nn += MT.session.addNodes(nodes.map(id => ({ _id: id, origin: nodeOrigin || ['Genetic Distance'] })), source);
      const links = data.links;
      const tl = links.length;
      // Distances go under the distance metric, which the threshold filters on (#213)
      const field = MT.settings.get("default-distance-metric");
      MT.session.addLinkField(field);
      // (A matrix can hold millions of links, so they are made as they are added)
      nl += MT.session.addLinks((function*() { for (const link of links) yield MTGraph.distanceLink(Object.assign(link, { origin: origin }), field); })());
      MT.time('CSV Matrix Merge', start);
      resolve({ nn, nl, tn, tl, ids: nodes, unparseable: data.unparseable || 0, example: data.example, asymmetric: data.asymmetric || 0, asymmetricExample: data.asymmetricExample || null });
    }).catch(reject);
  })
};

MT.r01 = Math.random;

// Random sequences for the Generate button, which evolve from one another
// (#472), made in a worker (workers/spawn-sequences.js) so the page stays
// responsive (#473).
// The most characters the Generate button puts in one node file (#301): a
// browser's longest string is about 500 million, and each is read whole
MT.generatedFileChars = 2e8;
// The most sequences the Generate button makes: 250,000 load in a few minutes;
// 300,000 and more run out of memory computing distances, as each distance
// worker gets its own copy of the sequences (#301)
MT.maxGeneratedSequences = 250000;

// How long generated sequences are, when no seed or reference is given
MT.generatedSeedLength = 2100;

// The mean number of substitutions a generation, per site (#472): about 9 in
// 2,100 bases, so that generated networks look much as they did when each
// sequence was up to 19 changes from another
MT.generatedSubstitutionRate = 0.0045;

// Resolves the generated files, [{ name, blob }]: count sequences, the first the
// reference (or a random sequence when there is none) and each of the others a
// descendant of one before it. The sequences are FASTA, generatedSequences.fasta (or
// generatedSequences-1.fasta, -2 and so on when there are too many for one file, #301),
// and the rest about each node is a CSV node list, generatedNodes.csv: its parent and
// generation, the true genealogy, and with data ({ demographics, places, dates }) made-up
// data about each case that follows the genealogy (#513). So the files look like what a
// person loads (#549). The worker's seed is drawn from MT.r01, so seeding that fixes the
// output. onProgress(fraction) hears how far it has got.
MT.generateSeqs = async (idPrefix, count, { onProgress, data } = /** @type {any} */ ({})) => {
  const start = Date.now();
  const reference = typeof env.session.data.reference === "string" ? env.session.data.reference : "";
  const length = reference.length || MT.generatedSeedLength;
  const perFile = Math.max(1, Math.floor(MT.generatedFileChars / (length + 50)));
  const message = {
    idPrefix, count, reference, length, perFile,
    rate: MT.generatedSubstitutionRate,
    seed: Math.floor(MT.r01() * 4294967296) | 0,
    data: data || null
  };
  const { files, nodes } = await MT.runWorker("workers/spawn-sequences.js", message, { name: "The sequence generator", onProgress });
  MT.time('Sequence spawn', start);
  const out = files.map((blob, i) => ({ name: files.length === 1 ? "generatedSequences.fasta" : `generatedSequences-${i + 1}.fasta`, blob }));
  return [...out, { name: "generatedNodes.csv", blob: nodes }];
};

// Puts aligned sequences (nodes with _seq and _padding) on the reference's
// length: leading gaps for the padding, then cut or padded with gaps at the
// end. Returns how many had no sequence, lost bases off the end (cut here,
// or by the aligner, which drops what overhangs the reference; originals
// are the sequences as they were before alignment, to tell), or were padded
// with trailing gaps.
MT.fitToReference = (nodes, referenceLength, minPadding = 0, originals = []) => {
  const fit = { empty: 0, truncated: 0, padded: 0, referenceLength };
  const bases = q => q.replace(/-/g, "").length;
  nodes.forEach((d, i) => {
    if (!d._seq) fit.empty++;
    d._seq = "-".repeat((d._padding || 0) - minPadding) + (d._seq || "");
    let cut = false;
    if (d._seq.length > referenceLength) {
      d._seq = d._seq.substring(0, referenceLength);
      cut = true;
    } else {
      d._seq = d._seq.padEnd(referenceLength, "-");
    }
    if (originals[i] && bases(originals[i]) > bases(d._seq)) cut = true;
    if (cut) fit.truncated++;
    else if (/-$/.test(d._seq) && bases(d._seq) > 0) fit.padded++;
  });
  return fit;
};

// Plain-text warnings for what MT.fitToReference reports, or for sequences
// of differing lengths when nothing aligned them (unaligned: array of lengths)
MT.lengthWarnings = (fit, unaligned) => {
  const warnings = [];
  if (fit) {
    if (fit.truncated) warnings.push(`${plural(fit.truncated, 'sequence')} extended past the end of the reference and had the excess cut off before distances were computed.`);
    if (fit.padded) warnings.push(`${plural(fit.padded, 'sequence')} did not reach the end of the reference; ${fit.padded === 1 ? 'its' : 'their'} end was filled with gaps.`);
  }
  if (unaligned && unaligned.length) {
    // (A loop: spreading hundreds of thousands of lengths into Math.min overflows the stack, #302)
    let min = Infinity, max = -Infinity;
    for (const length of unaligned) {
      if (length < min) min = length;
      if (length > max) max = length;
    }
    if (min !== max) warnings.push(`Alignment is off but the sequences differ in length (${intl.count(min)} to ${intl.count(max)}). Positions will not correspond between sequences, so distances may be wrong. Turn on alignment or align them beforehand.`);
  }
  return warnings;
};

// Aligns the nodes' sequences to the reference, in place: each node's seq becomes
// its aligned sequence, and it gets the aligner's _score, _padding and _cigar.
// scoring is the aligner's {match, gap, band}. Resolves to what MT.fitToReference
// reported, for MT.lengthWarnings.
MT.alignSequences = async (nodes, reference, scoring) => {
  const output = await MT.align({ reference, isLocal: false, ...scoring, nodes });
  const start = Date.now();
  for (let j = 0; j < nodes.length; j++) Object.assign(nodes[j], output[j]);
  MT.time('Alignment Merge', start);
  return output.fit;
};

MT.align = params => {
  return new Promise((resolve, reject) => {
    if (params.aligner === "none") {
      return resolve(params.nodes);
    }
    let n = params.nodes.length;
    let referenceLength = params.reference.length;
    const originals = params.nodes.map(d => d.seq || "");
    MT.runWorker("workers/align-sw.js", params, { name: "The aligner" }).then(/** @param {Reply<'workers/align-sw.js'>} response */ response => {
      let subset = response.nodes;
      MT.time('Alignment transit', response.start);
      let start = Date.now();
      let minPadding = Infinity,
      d = null;
      for (let i = 0; i < n; i++) {
        d = subset[i];
        if (!d._seq) d._seq = "";
        if (minPadding > d._padding) minPadding = d._padding;
      }
      const fit = MT.fitToReference(subset, referenceLength, minPadding, originals);
      // The aligned sequence becomes the sequence: the distances, the consensus, the
      // tree, the Sequences view and FASTA export all read seq, and a load re-reads
      // the files, so nothing needs the sequence as it was loaded (#462)
      for (let i = 0; i < n; i++) {
        subset[i].seq = subset[i]._seq;
        delete subset[i]._seq;
      }
      MT.session.addNodeField('_score', '_padding', '_cigar');
      MT.time('Alignment Padding', start);
      subset.fit = fit;
      resolve(subset);
    }).catch(reject);
  });
};

// The geodata in data/, fetched once (a request made while another is under way
// waits for it) and kept in temp.mapData by name. GeoJSON comes with its
// polygons wound as d3 needs them (see rewind in geo.js). A failed fetch is
// forgotten, so the next request tries again.
const mapRequests = {};
MT.getMapData = type => {
  const [name, format] = type.split(".");
  if (env.temp.mapData[name]) return Promise.resolve(env.temp.mapData[name]);
  if (!mapRequests[type]) {
    mapRequests[type] = fetch("data/" + type)
      .then(response => {
        if (!response.ok) throw new Error("Could not load data/" + type + " (HTTP " + response.status + ")");
        return format === "json" ? response.json() : response.text();
      })
      // Rewinding measures polygons with d3-geo, a lazy bundle (#354), so it waits for that
      .then(data => format === "csv" ? Papa.parse(data, { header: true }).data : MT.loadLibrary("geo").then(() => rewind(data)))
      .then(data => env.temp.mapData[name] = data)
      .finally(() => delete mapRequests[type]);
  }
  return mapRequests[type];
};

// Choosing a view's variables from the data. Fields that MicrobeTrace keeps
// for itself, or that identify items, are left out.
const ownFields = ['index', '_id', 'id', 'selected', 'visible', 'origin', 'seq', 'source', 'target', 'nn', 'directed'];
const choosable = fields => fields.filter(field => !ownFields.includes(field) && field[0] !== '_');
const valuesOf = (items, field) => items.map(d => d[field]).filter(v => v != null && v !== '');

// Fields that sort items into a few groups: text with 2 to 20 values
MT.categoricalFields = (items, fields) => choosable(fields).filter(field => {
  const values = valuesOf(items, field);
  if (!values.length || values.some(v => typeof v !== 'string')) return false;
  const distinct = new Set(values).size;
  return distinct >= 2 && distinct <= 20;
});

// Fields of measurements: numbers with at least 3 values (cluster IDs aren't)
MT.numericFields = (items, fields) => choosable(fields).filter(field => {
  if (field === 'cluster') return false;
  const values = valuesOf(items, field);
  return values.length > 0 && values.every(v => typeof v === 'number' && isFinite(v)) && new Set(values).size >= 3;
});

// Whether a value is a date: a Date, text that reads as one (in the given
// order, see MTDates.dateOrderOf), or a day written yyyymmdd as a number or as
// text (20200314, #407). Other numbers aren't, nor text that's just a number
// (as spreadsheets give), though MT.parseDate reads them: a column of years is
// also a column of numbers, so it's drawn as numbers, and the timeline and the
// Gantt chart still read it as years.
MT.isDate = (value, order) => value instanceof Date ? !isNaN(/** @type {any} */ (value)) : MTDates.isDayNumber(value) ||
  typeof value === 'string' && isNaN(/** @type {any} */ (value)) && !!MT.parseDate(value, order);

// A column's values read as dates: how many are present, how many read, and
// how many distinct dates they are, all in the column's order
MT.dateColumn = values => {
  const present = values.filter(v => v != null && v !== '');
  const { order, status } = MTDates.dateOrderOf(present);
  const dates = present.filter(v => MT.isDate(v, order));
  return { order, status, present: present.length, readable: dates.length, distinct: new Set(dates).size };
};

// Fields of dates: at least half the values are dates, with at least 2
// distinct. The rest are undated (see MT.reportDateColumns). Those named for
// dates come first.
MT.dateFields = (items, fields) => choosable(fields).filter(field => {
  const { present, readable, distinct } = MT.dateColumn(valuesOf(items, field));
  return readable > 0 && readable * 2 >= present && distinct >= 2;
}).sort((a, b) => Number(/date|time|day/i.test(b)) - Number(/date|time|day/i.test(a)));

// Says, when a file is read, how each date field was read: values that
// couldn't be (so are undated), and columns whose day-first and month-first
// dates are mixed or can't be told apart
MT.reportDateColumns = (items, fields) => {
  // Built from elements, the field name as text, so no loaded value becomes
  // HTML (#495)
  const lines = document.createDocumentFragment();
  MT.dateFields(items, fields).forEach(field => {
    const { status, present, readable } = MT.dateColumn(valuesOf(items, field));
    const notes = [];
    if (status === 'inconsistent') notes.push('mixes day-first and month-first dates, so it is read month-first');
    if (status === 'ambiguous') notes.push('has dates that could be day-first or month-first (such as 03/04/2020), so it is read month-first');
    const unreadable = present - readable;
    if (unreadable) notes.push(`${intl.count(unreadable)} value${unreadable === 1 ? ' could' : 's could'} not be read as ${unreadable === 1 ? 'a date' : 'dates'} and ${unreadable === 1 ? 'is' : 'are'} undated`);
    if (!notes.length) return;
    if (lines.childNodes.length) lines.appendChild(document.createElement('br'));
    lines.appendChild(document.createElement('strong')).textContent = field;
    lines.appendChild(document.createTextNode(`: ${notes.join('; ')}.`));
  });
  if (lines.childNodes.length) MT.toast.warning(lines, 15);
};

// Lets the user add GeoJSON files to a map: each file chosen with `input` is
// given to add(data, color), which draws it and returns { setColor(color),
// remove() }. Each is listed in `list` with a color picker and a remove
// button.
MT.geoJSONUpload = (input, list, add, color = '#000000') => {
  input.addEventListener('change', () => {
    Array.from(input.files).forEach(file => {
      if (!/\.(geo)?json$/i.test(file.name)) return MT.toast.error('"' + file.name + '" is not a GeoJSON file. Choose a file ending in .geojson or .json.');
      file.text().then(text => {
        const layer = add(JSON.parse(text), color);
        const name = document.createElement('div'), remove = document.createElement('a'), colorCell = document.createElement('div'), picker = document.createElement('input');
        name.className = 'col-9';
        name.textContent = file.name.split('.').slice(0, -1).join('.');
        remove.href = '#';
        remove.className = 'icon-action bi bi-x-circle align-middle p-1';
        remove.title = 'Remove this file';
        name.prepend(remove);
        colorCell.className = 'col-3';
        picker.type = 'color';
        picker.className = 'w-100';
        picker.value = color;
        colorCell.append(picker);
        picker.addEventListener('change', () => layer.setColor(picker.value));
        remove.addEventListener('click', e => {
          e.preventDefault();
          name.remove();
          colorCell.remove();
          layer.remove();
        });
        list.append(name, colorCell);
      }).catch(() => MT.toast.error('"' + file.name + '" could not be read as GeoJSON.'));
    });
    input.value = '';
  });
};

// Placing nodes on a map. The kinds of location field, from the least
// precise to the most: a node takes the most precise location it has.
MT.locationKinds = ['country', 'state', 'district', 'county', 'city', 'postcode', 'zipcode'];

// Names a column of places or coordinates is likely to have, by kind, once
// lowercased and stripped of anything but letters and digits (#425). The
// first match in a list wins, so the plainest name comes first.
const LOCATION_NAMES = {
  lat: ['lat', 'latitude', 'latdd', 'latdec', 'latdeg', 'ycoord'],
  lon: ['lon', 'long', 'lng', 'longitude', 'londd', 'londec', 'londeg', 'xcoord'],
  zipcode: ['zipcode', 'zip', 'zip5', 'zcta'],
  postcode: ['postcode', 'postalcode', 'postal', 'plz', 'cep', 'codigopostal', 'codepostal'],
  county: ['county', 'countyfips', 'countyname', 'fips', 'fipscode', 'countycode'],
  city: ['city', 'cityname', 'town', 'municipality', 'locality'],
  district: ['district', 'districtname', 'admin2', 'adm2', 'admin2name', 'subcounty', 'lga', 'departamento', 'municipio', 'kabupaten', 'regency'],
  state: ['state', 'stateabbr', 'statecode', 'statename', 'usstate', 'province', 'st'],
  country: ['country', 'countrycode', 'countryname', 'nation']
};

// Whether the values a column holds are plausible for a kind of location: most
// of the non-empty ones among the first few hundred must look right. Names of
// states, counties and countries are matched against the bundled files only
// when they are drawn, so those kinds are accepted by name alone.
const LOCATION_LOOKS = {
  lat: v => { const n = parseFloat(v); return isFinite(n) && Math.abs(n) <= 90; },
  lon: v => { const n = parseFloat(v); return isFinite(n) && Math.abs(n) <= 180; },
  zipcode: v => /^\d{3,5}(-\d{4})?$/.test(String(v).trim())
};
MT.looksLikeLocation = (kind, nodes, name) => {
  const looks = LOCATION_LOOKS[kind];
  if (!looks) return true;
  let seen = 0, good = 0;
  for (const d of nodes) {
    const v = d[name];
    if (v == null || v === '') continue;
    seen++;
    if (looks(v)) good++;
    if (seen >= 300) break;
  }
  return seen > 0 && good >= seen * 0.8;
};

// The node fields likely to hold each kind of location: an object of kind
// (country, state, district, county, city, postcode, zipcode, lat, lon) to the field's name. Found by
// name and by whether the values look right, so a "zip" column of text is
// not taken for ZIP codes. Latitude and longitude come together or not at all.
MT.detectLocationFields = (fields = env.session.data.nodeFields, nodes = env.session.data.nodes) => {
  const squash = name => String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
  const found = {};
  Object.entries(LOCATION_NAMES).forEach(([kind, names]) => {
    const candidates = fields.map(name => [names.indexOf(squash(name)), name]).filter(([rank]) => rank >= 0).sort((a, b) => a[0] - b[0]);
    const match = candidates.find(([, name]) => MT.looksLikeLocation(kind, nodes, name));
    if (match) found[kind] = match[1];
  });
  if (!found.lat || !found.lon) { delete found.lat; delete found.lon; }
  // A postcode needs its country (#521). A column of them with no country column, holding what
  // look like US ZIP codes, is taken for ZIP codes, as it was before there were postcodes.
  if (found.postcode && !found.country && !found.zipcode && MT.looksLikeLocation('zipcode', nodes, found.postcode)) {
    found.zipcode = found.postcode;
    delete found.postcode;
  }
  return found;
};

// With none of a view's location fields (prefix + kind) chosen, the node
// fields that look like them are used (#425)
MT.pickLocationFields = (settings, prefix) => {
  const kinds = [...MT.locationKinds, 'lat', 'lon'];
  if (kinds.some(kind => ![undefined, null, 'None'].includes(settings.get(prefix + kind)))) return;
  Object.entries(MT.detectLocationFields()).forEach(([kind, name]) => settings.set(prefix + kind, name));
};

// What each node is at, by kind of location: an object of functions, one for
// each kind whose field is chosen, each taking a node and returning the
// country or state (a GeoJSON feature) or county, city or zipcode (a row of
// counties.csv, cities.csv or zipcodes.csv) it names, or undefined. field(kind) is the node field
// holding that kind of location, or null. A county (a row of counties.csv) is matched by its
// FIPS code, or by name within the node's state. The map places nodes with these, and shades
// regions by them.
MT.placeFinders = async (field, nodes = []) => {
  const files = {
    countries: (field('country') || field('city') || field('postcode') || field('district')) && 'countries.json',
    districts: field('district') && 'districts.json',
    cities: field('city') && 'cities.csv',
    states: (field('state') || field('county')) && 'states.json',
    counties: field('county') && 'counties.csv',
    zipcodes: field('zipcode') && 'zipcodes.csv'
  };
  const data = {};
  await Promise.all(Object.entries(files).filter(([, file]) => file).map(([name, file]) => MT.getMapData(file).then(rows => data[name] = rows)));

  // Each map file, indexed by the values that match its places
  const index = (rows, keys) => {
    const index = new Map();
    rows.forEach(row => keys(row).forEach(k => {
      if (k != null && k === k && k !== '') index.set(String(k), row);
    }));
    return index;
  };
  const lookup = (index, value) => {
    if (value == null || value === '') return;
    const number = parseFloat(value);
    return index.get(String(value)) || (isFinite(number) && index.get(String(number))) || undefined;
  };

  const find = {};
  if (data.countries) {
    // By ISO code (the feature's id), name, or another name it goes by: Natural Earth's spellings,
    // and the ones countries.json used before it was remade from Natural Earth (#504)
    const i = index(data.countries.features, f => [f.id, f.properties.name, ...(Array.isArray(f.properties.aliases) ? f.properties.aliases : [])]);
    find.country = d => lookup(i, d[field('country')]);
  }
  if (data.states) {
    const i = index(data.states.features, f => [f.properties.usps, f.properties.name, f.properties.name.toLowerCase()]);
    const state = d => {
      const v = field('state') && d[field('state')];
      if (v == null || v === '') return;
      return lookup(i, v) || lookup(i, String(v).toUpperCase()) || lookup(i, String(v).toLowerCase());
    };
    if (field('state')) find.state = state;
    if (data.counties) {
      const counties = index(data.counties, c => [c.fips]);
      find.county = d => {
        const v = d[field('county')];
        const county = lookup(counties, v) || lookup(counties, fiveDigitCode(v));
        if (county || typeof v !== 'string' || !v) return county;
        // Otherwise by name ("Autauga County", or "Autauga"), within the node's state
        const s = state(d), name = v.toLowerCase();
        return s && data.counties.find(c => c.state === s.properties.usps && typeof c.name === 'string' &&
          (c.name.toLowerCase().includes(name) || name.includes(c.name.toLowerCase())));
      };
    }
  }
  // Cities, districts and postcodes are found by src/places.js, which loads only when one of
  // them is chosen, so the page's first download doesn't carry it (#356)
  if (data.cities || (find.country && (data.districts || field('postcode')))) {
    const places = await import('./places.js');
    if (data.cities) find.city = places.cityFinder(data.cities, data.countries, field);
    if (data.districts && find.country) find.district = await places.districtFinder(MT, data.districts, find.country, field, nodes);
    if (field('postcode') && find.country) find.postcode = await places.postcodeFinder(MT, find.country, field, nodes);
  }
  if (data.zipcodes) {
    const i = index(data.zipcodes, z => [z.zipcode]);
    // 2139 is 02139, whose leading zero was lost on the way (#410)
    find.zipcode = d => {
      const v = d[field('zipcode')];
      return lookup(i, v) || lookup(i, fiveDigitCode(v));
    };
  }
  return find;
};

// The postcodes of a country (#521), by its id in countries.json: rows of { postcode, _lat, _lon },
// or null if the map has none for it (see src/places.js). Each file is fetched once.
let postcodeLoader = null;
MT.getPostcodes = async id => {
  const places = await import('./places.js');
  postcodeLoader = postcodeLoader || places.postcodeLoader(MT);
  return postcodeLoader(id);
};

// Where each of `nodes` is, as a Map of _id to [lat, lon]: the most precise
// place it has (see MT.locationKinds), or its latitude and longitude. field is
// as for MT.placeFinders, and also gives the latitude ('lat') and longitude
// ('lon') fields.
MT.locateNodes = async (nodes, field) => {
  const find = await MT.placeFinders(field, nodes);
  const at = place => {
    const p = place && (place.properties || place);
    return p && [parseFloat(p._lat), parseFloat(p._lon)];
  };
  const coordinate = (value, negative) => typeof value === 'string' ? (value.toUpperCase().includes(negative) ? -1 : 1) * parseFloat(value) : value;
  const lat = field('lat'), lon = field('lon');
  const positions = new Map();
  nodes.forEach(d => {
    let position;
    MT.locationKinds.forEach(kind => {
      const p = find[kind] && at(find[kind](d));
      if (p && isFinite(p[0]) && isFinite(p[1])) position = p;
    });
    if (lat && lon) {
      const p = [coordinate(d[lat], 'S'), coordinate(d[lon], 'W')];
      if (typeof p[0] === 'number' && typeof p[1] === 'number' && isFinite(p[0]) && isFinite(p[1])) position = p;
    }
    if (position) positions.set(d._id, position);
  });
  return positions;
};

// Random offsets for map positions, as the jitter setting (the farthest a node
// moves, in km, as a power of ten, or -2 for none: see jitterKm, #530) says.
// at(id, [lat, lon]) moves a position; reroll() picks new offsets.
MT.jitterer = amount => {
  const offsets = new Map();
  return {
    at(id, [lat, lon]) {
      // (The setting is a distance, #530: see jitterKm)
      const km = jitterKm(amount());
      if (!km) return [lat, lon];
      if (!offsets.has(id)) offsets.set(id, [MT.r01() * Math.PI * 2, MT.r01()]);
      const [theta, j] = offsets.get(id);
      return moved([lat, lon], km * j, theta);
    },
    reroll: () => offsets.clear()
  };
};

// Loads the demo outbreak, as the #demo address does
MT.demoURL = "demo/Demo_outbreak_session.microbetrace";

// Whether the demo can load now: always online, and offline once the service
// worker has kept a copy (it caches the demo on first use, #296)
MT.demoAvailable = async () => {
  if (navigator.onLine) return true;
  try { return !!(env.caches && await caches.match(new URL(MT.demoURL, location.href).href)); }
  catch { return false; }
};

// The demo buttons say when they need a connection, rather than failing
MT.updateDemoButtons = async () => {
  const available = await MT.demoAvailable();
  document.querySelectorAll(".demo-button, .view-needs-demo").forEach((/** @type {any} */ button) => {
    button.disabled = !available;
    button.textContent = available ? "Try the demo data" : "Demo data needs a connection";
  });
};
// Only in a browser: the unit tests load this file in Node, without a DOM
if (typeof env.addEventListener === "function") {
  env.addEventListener("online", () => MT.updateDemoButtons());
  env.addEventListener("offline", () => MT.updateDemoButtons());
}

MT.loadDemo = () => fetch(MT.demoURL)
  .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
  .then(MT.applySession)
  .catch(error => {
    console.error(error);
    MT.toast.error(navigator.onLine ? "The demo data couldn't be loaded." : "The demo data couldn't be loaded. This browser is offline and hasn't saved it yet.");
  });
}

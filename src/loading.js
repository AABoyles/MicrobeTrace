// @ts-check
// Loading: the files a user adds, and the demo.
//
// Reads Gephi and MicrobeTrace SVGs, the HIVTRACE and GHOST formats, FASTA and distance matrices,
// and loads the demo. The rest of loading is split by concern (#667), each installed from here:
//   apply-session.js: opening a saved session or style (applySession, applyStyle, ...), with the
//     upgrades older files need in session-upgrades.js
//   sequences.js: generating sequences and aligning them (generateSeqs, align, fitToReference, ...)
//   field-kinds.js: which fields are categories, numbers or dates (categoricalFields, dateFields, ...)
//   locations.js: geodata and placing nodes on a map (getMapData, placeFinders, locateNodes, ...)
//
// An ES module (#323) that adds to MT: installX(MT, env), which createMT in common.js calls
// (#341). It uses these MT names from the other files at run time, through MT:
//   common.js: settings
//   work.js: runWorker, time
//   links-clusters.js: runHamsters
// It reads the session from env, which is self on the page and a fake in tests; the browser and
// library globals (document, Worker, d3, ...) it reads bare.
// The body of the installer is not indented, so that the diff of the change that wrapped it
// stays small.
/** @template {string} S @typedef {import('../workers/messages.js').WorkerReply<S>} Reply */
import { sourceFor } from './file-source.js';
import { MTGraph } from './graph.js';
import { parseInert } from './trusted.js';
import { installApplySession } from './apply-session.js';
import { installSequences } from './sequences.js';
import { installFieldKinds } from './field-kinds.js';
import { installLocations } from './locations.js';

export function installLoading(MT, env) {

installApplySession(MT, env);
installSequences(MT, env);
installFieldKinds(MT, env);
installLocations(MT, env);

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

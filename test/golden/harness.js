// Runs MicrobeTrace's own code in Node for the golden tests (#171): the workers in
// workers/ (bx-distance-models' WebAssembly included) and MT from src/common.js.
// Nothing here computes a result.
//
// The workers are ES modules that export `handle(message, post)` (workers/serve.js), so
// they are imported and called directly (#334); no worker is started and no browser
// global is faked for them. The one thing a browser does that Node cannot is fetch the
// WebAssembly by URL, so the .wasm is read from disk and handed to compute-links.js.

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createMT } = require('../../src/common.js');
const { MTGraph } = require('../../src/graph.js');

const root = path.join(__dirname, '../..');

// The worker's module, ready to run
async function workerModule(script) {
  // loadApp sets a stand-in document, which bx-distance-models' glue would take for a page
  // that loaded it with a script tag and then read `location`; a worker has no document
  const document = globalThis.document;
  delete globalThis.document;
  let module;
  try {
    module = await import(pathToFileURL(path.join(root, script)).href);
  } finally {
    if (document !== undefined) globalThis.document = document;
  }
  if (module.load) await module.load(fs.readFileSync(path.join(root, 'vendor/bx_distance_models_bg.wasm')));
  return module;
}

// Runs a worker's handle on a message, as a browser would deliver it: structured-cloned
// in and out. Resolves with the replies, in order.
async function replies(script, data) {
  const module = await workerModule(script);
  const out = [];
  await module.handle(structuredClone(data), message => { out.push(structuredClone(message)); });
  return out;
}

// A stand-in for the page's Worker (MT.runWorker makes one with `new Worker(script)`)
// that runs the real worker's logic in this thread. Like a browser's, it answers
// asynchronously and reports a failure to onerror.
class Worker {
  constructor(script) {
    this.script = script;
  }
  postMessage(data) {
    setImmediate(async () => {
      try {
        for (const reply of await replies(this.script, data)) {
          if (this.onmessage) this.onmessage({ data: reply });
        }
      } catch (error) {
        if (this.onerror) this.onerror(error); else throw error;
      }
    });
  }
  terminate() {}
}

// Posts one message to a worker and resolves with its last reply
const runWorker = async (script, data) => (await replies(script, data)).pop();

// MT built by createMT (src/common.js, #341) with real workers, a fresh session and the
// default settings, overridden by widgets. The session and temp live on the fake root it is
// given; the browser globals the functions read (document, Worker) are set on globalThis.
function loadApp(widgets = {}) {
  const stub = () => new Proxy(function() {}, {
    get: (t, k) => k === Symbol.toPrimitive ? () => '' : stub(),
    apply: () => stub(),
    construct: () => stub()
  });
  globalThis.document = stub();
  globalThis.Worker = Worker;
  const ctx = { temp: {} };
  const MT = createMT(ctx);
  ctx.session = {
    style: { widgets: Object.assign(JSON.parse(JSON.stringify(MT.defaultWidgets)), widgets) },
    data: { nodes: [], nodeFields: [], linkFields: [], clusters: [], graph: new MTGraph() }
  };
  return { ctx, MT, session: ctx.session };
}

// The sequences of a golden FASTA file, as workers/parse-fasta.js reads them
async function parseFasta(file) {
  const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
  const out = await runWorker('workers/parse-fasta.js', text);
  return out.nodes;
}

const expected = file => JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'));

module.exports = { Worker, runWorker, replies, loadApp, parseFasta, expected, root };

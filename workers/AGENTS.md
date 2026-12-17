# Workers (workers/)

ES-module Web Workers (#334), started through `MT.runWorker(script, message, options)` in
`src/common.js`, which makes each with `new Worker(url, { type: 'module' })`, one worker per call.

- A worker does one job per message: it exports `handle(message, post)`, which does the job and
  calls `post(reply, transfer)`, and ends with `serve(handle)` from `serve.js`. `serve` sets
  `self.onmessage` only inside a worker, replies through `postMessage` and calls `close()` when
  `handle` (which may return a promise) is done. Send large numeric results as typed-array buffers
  in the transfer list, not JSON. A reply of just `{ progress }` is a progress report; any other
  is the answer (`MT.runWorker` ends the worker on the first one), and `{ error }` fails the job.
- `workers/messages.js` holds JSDoc typedefs of each worker's request and reply (`WorkerProtocol`, keyed by
  script; #612). `MT.runWorker` is generic over them, so a script it lists has its message and answer typed
  (any other is `any`). Add an entry there for a new worker or a changed message, and annotate callers'
  `.then` with `WorkerReply<'workers/x.js'>`. It is types only and nothing loads it at run time. `{ progress }`
  and `{ error }` are not part of a reply type: `MT.runWorker` consumes them.
- `tsconfig.strict.json` checks `strictNullChecks` on the state modules in `src/` only, not on workers.
- Put the computation in plain exported functions that `handle` calls (`parseFasta`,
  `consensusOf`, ...), so a test imports and calls them: importing a worker starts nothing.
  Don't read `self` or `e.data` outside `handle` and `serve`.
- Libraries are ES modules in `vendor/` (`import Papa from '../vendor/papaparse.mjs'`), never
  from `dist/` or the network. A library a worker needs must be built into `vendor/` by
  `scripts/bundle.js`; see `vendor/README.md`. Workers import each other's helpers too
  (`flat-tree.js`, `serve.js`), and the page imports `flat-tree.js`.
- No DOM, and nothing from `MT`. Keep workers pure functions of their message. `compute-links.js`
  starts its WebAssembly with `load()`, which fetches it in a browser; a test calls
  `load(bytes)` first (`test/golden/harness.js` does).
- Tests import the worker modules directly, and `test/golden/harness.js` runs a worker's `handle`
  (no `vm`, no fake global scope). A new worker needs no setup there.
- Distances from `compute-links.js` (bx-distance-models) can be `NaN` or `Infinity` and can exceed
  1.
- A numerical change should be checked against `test/golden/`, whose expected values come from an
  independent implementation; don't regenerate them to match new output.
- After adding or renaming a worker, run `npm run cache` to refresh `sw.js` (generated, not committed).

# Unit Tests

Tests of the ES-module files in `src/` are `*.test.mjs` and `import` them (#323); the rest are `*.test.js`. `src/index.js` and `src/webmcp.js` are modules too (#358): `webmcp.test.js` and `webmcp-tools.test.js` `require` them (tools tests set `globalThis.self` to the mock page first, and replace the methods of the imported `db`), and `tabulate.test.js` and `menus.test.js` still slice `src/index.js` as text. Tests of the workers in `workers/` (ES modules, #334) `require` them (Node can require a synchronous ES module) and call their exported functions, or run a worker's `handle` through `test/golden/harness.js`; none uses a `vm` context. Tests that need a fresh `MT` for each test `require` `createMT` from `src/common.js` (#341) and call it with a fake `env` (`{ session, temp }`), setting any browser global they fake (`document`, `Worker`, `d3`) on `globalThis`.

This is where we're developing MicrobeTrace's unit tests.

`graph.test.mjs` checks `src/graph.js`, the network store, against the old link-object semantics.
`charts.test.mjs` checks `src/charts.js`: reading and binning the values the Graph view draws, and upgrading sessions from before it (#366).
`nodes.test.mjs` checks `src/nodes.js`, the values each file gives its nodes: which file wins where they disagree, provenance and conflicts.
`formats-detect.test.mjs` and `formats-parse.test.mjs` check the format modules in `src/formats/` (#337): which format a file's contents are, and the plain data each parses to (repeated and blank IDs, tab-separated, triangular and labelled matrices, cut-off and empty files, spreadsheets). They set the bundles' `Papa`, `patristic` and `XLSX` on `globalThis` first.
`menus.test.js` checks `MT.fillSelect`, which builds the variable menus as elements so a field name from a loaded session or HIV-TRACE file can't be markup (#204), with the files in `test/security/`.
`workers.test.js` checks that every worker is a module worker: no `importScripts`, an exported `handle`, and nothing started on import.
`webmcp.test.js` checks the shared helpers of `src/webmcp.js` for WebMCP tools: the filter, sort and paging language, the bounds on regexes, `define` and `call`, turning WebMCP on and off, and asking the user.
`webmcp-tools.test.js` loads every tool module under `src/webmcp/` (through `src/webmcp/index.js`) against a mocked `MT` and session, checking each tool's schema, annotations and handler.
`golden-distances.test.js` and `golden-graph.test.js` check the app's genetic distances (every metric and ambiguity strategy), minimum spanning trees, nearest neighbours, clusters, tree and alignment against reference answers derived independently of it, in `test/golden/` (#171). They run the real workers and `src/common.js` in Node; known discrepancies are `todo` tests.
`d3-bundles.test.mjs` checks the d3 split (#354): every `d3.NAME` the app calls is on d3 in the primary bundle or a lazy one (the map's d3-geo, the bubbles' d3-force), and a lazy function is called only by the view that loads its bundle.
`size-budget.test.js` sums the gzipped size of the app shell (what a first visit downloads) and fails when it is more than 5% over the figure in `test/size-budget.json` (#356). Lower the figure when a change shrinks the shell; raise it only on purpose.
`startup-preload.test.js` checks the `modulepreload` tags that `scripts/build-site.js` writes into the published `index.html` (#352): one per module the page imports at startup, none for the lazy views, WebMCP tools, bundles or fonts, all before the first module script. The committed `index.html` has none.
`bundle-names.test.js` checks the bundle file names (#355): a name holds a hash of its content, writing the bundles leaves no stale file, and `dist/bundles.json` lists exactly the files in `dist/`. `load-library.test.js` checks that `MT.loadLibrary` fetches each lazy bundle by the name the manifest gives it (#324, #355).

`icons.test.js` checks the Bootstrap Icons that `scripts/bundle.js` ships (#353): every `bi-*` icon the app draws, including the names it builds at run time, has a rule in the built CSS, only those icons are in it, the font is the subset woff2 and the full woff is gone.
Run them with `npm test` (Node 26, the version in `engines`).

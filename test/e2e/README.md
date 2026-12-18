# End-to-End (E2E) Tests

Browser tests of MicrobeTrace's UI, with [Playwright](https://playwright.dev). They start the
app (`node server.js`), load a small network from `fixtures/` (300 sequences plus a links file
and a nodes file) through the Files view, and drive it like a user would.

The page's `MT`, `session`, `temp`, `layout` and `MTWebMCP` are globals a spec may read in `page.evaluate`. The app's other modules are not: take one with `await import('/src/db.js')` (or `/src/nodes.js`, `/src/binder.js`, ...) inside the evaluate, which gets the page's own instance (#358).

Two helpers load that network (#177). `loadNetwork` really goes through the Files view and Launch: use it
in any spec that is about loading, or that reads the loading log, the file table or where values came from
(`files`, `loading`, `bad-files`, `provenance`, `words`, ...), or whose assertions depend on a freshly laid-out
network (`framing`). `loadNetworkFast` opens the same network from a saved session, about a second quicker per
test. Each worker makes that session once, by calling `loadNetwork` and saving it, so it follows the session
format and the defaults without a committed file to keep up to date. The two end with the same nodes, links,
clusters, fields, settings, statistics and open view.

```sh
npx playwright install chromium   # once
npm run test:e2e
npm run test:e2e -- test/e2e/graph.spec.js   # one file
```

### Other browsers

Every spec runs in Chromium. `smoke.spec.js` also runs in Firefox and WebKit (#177), for what
differs between browsers: WebGL, the WebAssembly engine, workers, IndexedDB and the private file
system, downloads and the service worker. CI runs it in its own job beside the Chromium shards,
against the site as published (`_site/`, with the app's scripts minified, #421): with `E2E_SITE`
set, the tests build `_site/` and serve that rather than the repository.

```sh
npx playwright install firefox webkit   # once
npm run test:e2e:browsers
E2E_SITE=1 npm run test:e2e:browsers   # as CI runs them, against the published build
```

Firefox needs a display for WebGL: with none (a server, or CI), headless Firefox finds no OpenGL
and the network can't draw. Run it under a virtual one, as CI does: `xvfb-run -a npm run
test:e2e:browsers`.

To use a Chromium that's already installed instead, point `PLAYWRIGHT_CHROMIUM_EXECUTABLE` at
it. WebGL runs in software (SwiftShader), so no GPU is needed.

### Running faster

Spec files run in parallel: half the machine's cores locally, two workers with `CI` set.
`E2E_WORKERS` changes that (`E2E_WORKERS=4`, `E2E_WORKERS=25%`). Each test has its own browser
context, so its own storage; the tests in one file still run in order. A spec must not depend on
another file having run first.

No spec runs in serial mode (#177, checked by `test/unit/e2e-specs.test.mjs`). Many share one
page from `beforeAll`, but when a test fails, Playwright starts a fresh worker that runs
`beforeAll` again and carries on with the next test, and a retry runs the failed test alone. So a
test must pass on its own, after `beforeAll` and nothing else: it opens the views and sets the
settings it needs rather than relying on the test above. Steps that only make sense in order
belong in one test, each a `test.step`. To check a test on its own, run it by its line:

```sh
npx playwright test test/e2e/graph.spec.js:60
```

Tests that take a long time and check performance or large inputs more than behaviour are
tagged `@slow`, and so are the slowest tests whose ground the fast tier covers in other ways
(every view's image through WebMCP, a stash's round trip through WebMCP, #644). Pull requests and
master run the other tests (the fast tier), split across six runners
(`.github/workflows/e2e.yml`); the `@slow` ones run every night, by hand from the Actions tab, and
on a pull request labelled `full-e2e` (`.github/workflows/e2e-full.yml`). A draft pull request
skips E2E until it's marked ready.

A test that takes more than about 20 seconds on CI is a candidate for `@slow`: the CI log's
list reporter prints each test's time. Rather than wait for the network's layout to settle
(up to 30 seconds on CI, #415), a test that only needs the nodes to stay still can hold it with
`temp.network.graph.pause()`; `network-idle.spec.js` is the test that the layout settles.

```sh
npx playwright test --grep-invert @slow   # the fast tier, as on a pull request
npx playwright test --grep @slow          # the slow tier
npx playwright test --last-failed         # only what failed last time
npx playwright test --only-changed=master # only the spec files changed since master
```

| File | Covers |
|---|---|
| `smoke.spec.js` | The smoke tests, in Chromium, Firefox and WebKit (#177): the page loads, the fixture network draws with WebGL, every view opens without errors, the WebAssembly engine gives the golden TN93 distances, a stash is recalled, a saved session opens again, and the service worker takes control |
| `export-roundtrip.spec.js` | Exports that go back in (#180): the node and link tables as CSV, the sequences as FASTA and the distance matrix as CSV, and a GML network's node table keeping its IDs (#634), each exported from its view, loaded into a fresh page and compared value by value with what went out |
| `old-sessions.spec.js` | Sessions saved by earlier releases (#180), from `fixtures/sessions/` (format 0 from 2019, format 1 from v0.8.0, format 2): each opens with every node and value it holds, shows the network it showed then, opens every view, and saves and opens again in today's format |
| `container-width.spec.js` | A view fits its panel's width, not the window's (#489): in a narrow panel beside another in a wide window, toolbars wrap inside the panel, labels shorten, nothing runs past the edge |
| `share.spec.js` | File > Share Without Identifiers: the not-anonymisation warning, a session with pseudonyms and a separate key file, no original ID anywhere in the shared file and the reference sequence and timeline left out (#598), a .zip for several files |
| `empty-views.spec.js` | Every view opened on an empty session (no data loaded) logs no page error, console error or warning, and no failed request (#606) |
| `data-check.spec.js` | The Files view's data check before Launch (#582, #624): IDs only in the links and nodes with no link with their files and full list, unreadable, ambiguous and future dates, repeated and near-identical IDs, number columns with outliers, odd sequences, loaded values shown as text, and Launch never blocked |
| `views.spec.js` | The network statistics, and every view opening and drawing without errors |
| `layout.spec.js` | Tabs, splitting a panel, resizing, saving and reloading the layout, New Session |
| `multiview.spec.js` | Opening more than one of a view: numbered copies with their own settings, IDs and radio groups, saved and reopened; views that open once; agents addressing copies |
| `ui.spec.js` | The license dialog, menus, the settings dialog, toggle buttons |
| `trusted-types.spec.js` | Trusted Types (#486): the header and the meta tag require them; a string given as HTML, a script URL or a worker URL throws and is reported, and no other policy can be made; the `html` tag in `src/trusted.js` puts values in as text and refuses them in handlers, URLs and styles; a hostile file loads with its values shown as text and no violation |
| `tabs.spec.js` | Tabs (#565): clicking a tab shows its pane, the tab events, arrow keys, Home and End moving the focus (skipping disabled tabs), and a second copy of a view switching its own tabs |
| `global.spec.js` | The page around the views: filtering, the color tables and colors, statistics, search, reading dates, the global timeline, saving and reopening sessions, stashes, New Session |
| `panels.spec.js` | The floating panels following the view in front without overlapping, the timeline bar below the views, settings panes closing, and dialog backdrops |
| `controls.spec.js` | How controls and text look: links, the chosen option in toggle groups, primary and secondary buttons and their focus ring, color settings, the color tables' icons and sorting, panel tabs, labels not wrapping, and the statistics |
| `csp-report.spec.js` | A content security policy violation is written to the loading log (#670): an inline script the policy blocks adds a line that names the directive and the source kind, and the page carries on |
| `dialogs.spec.js` | Dialogs and menus on the browser's `<dialog>` and popover (#490): Escape closes each dialog (not the license) and the focus goes back to what opened it, action dialogs are modal and close on a click outside, Settings leaves the page in use, and the menus' keys, placement and closing |
| `menus.spec.js` | The menus and the words in dialogs: search and its options, the File, View and Help menus, the license, the empty Files view and its rows, the loading dialog, and the names Save, Stash and Export suggest |
| `view-defaults.spec.js` | What views open on: variables chosen from the data (aggregation, Sankey diagram, graph), the first field of dates or a note saying what to choose (Gantt), sizes that fit the view (bubbles, tree leaves), and the network keeping its layout while the timeline has a date field |
| `recall.spec.js` | The Recall dialog: stashes listed newest first by name and when they were stashed, choosing one anywhere on its row, recalling one by double-clicking it, undoing a deletion, a stash that can't be read, and nothing stashed; its table in the color legends' type, in a frame |
| `stash-sequences.spec.js` | Stashes keep a dataset's sequences once, apart, in the browser's private file system (#469): stashing and recalling a sequence dataset, two stashes sharing one copy, deleting a stash removing its sequences only once no stash uses them, autostash and recovery, a stash whose sequences are gone, and Delete everything |
| `stash-tabs.spec.js` | A Recall list left open in one tab updates when another tab stashes or deletes a stash (#494) |
| `words.spec.js` | Tables and words: the aggregation by one variable sorted by count alone (as numbers), shares to one decimal and right-aligned; the Table and Aggregation views in the node color legend's type; the table opening without its internal Index, columns sized to fit and lists comma-separated; a loading log that counts node rows and says how many links are within the threshold; a file that isn't a table saying so while Launch waits; File > New saying what it clears and offering to save first; Save's and exports' formats by name; hover text without typos; one name for each view and setting; blue main actions and Done or Close; the View menu's network above lined-up columns; and the tree's Label and Tooltip menus turning them off with None |
| `shared-origin.spec.js` | Shared-origin safety (#397, #401): Delete everything keeps another site's localStorage key and cache while removing MicrobeTrace's own; a page on another origin sees only a link to open the app in its own tab, and a same-origin frame still runs it |
| `isolation.spec.js` | Cross-origin isolation (#481): under server.js the page is isolated and the distance workers share the sequences (a SharedArrayBuffer) and compute the distances a page without isolation does by copying them, and so do the allele profiles (#500); where the host sends no COOP, COEP or Permissions-Policy (a proxy the spec starts strips them, as GitHub Pages would), the service worker adds them from the second visit, without storing them, and the page stays isolated offline |
| `service-worker.spec.js` | The service worker (#194): it precaches the app shell (#343), then saves the rest of the app once the page has started, with the menu bar's indicator going from the network to a black draughts king, so every view opens offline on data read offline (#531); offline, the View menu marks the views that aren't saved, and they don't open (#532); with data saver on it caches files only when first used, and a format read once reads again offline. It carries data and bundles across updates, serves the page from its cache, and the server revalidates files rather than caching them for a year (#211, #355) |
| `framing.spec.js` | Views framed to their data: the network kept in view as its layout spreads (clear of the docked tables), its labels one size at any zoom and never overlapping; the map's shading opening on the regions with data under a titled legend; its globe zooming to the nodes, with a Fit button and Borders; plots below the toolbar and clear of the docked tables, with outlined scatterplot points; the heatmap naming its metric, greying missing pairs and labelling ids; the Sankey diagram naming its columns, values in order with empty last; the map and the tree clear of the docked tables; the timeline starting where the network is, with years, centered; and the waterfall saying what to choose and what it doesn't list |
| `lazy-libraries.spec.js` | The libraries load when first needed (#324): a fresh page requests only the primary bundle and stays under a byte budget, each view fetches its own library once, adding an Excel file fetches the spreadsheet bundle while opening a zipped session does not (#564), a fresh page fetches no format reader while reading a GenBank file or an allele profile table fetches its own (Refs #421), and every library `MT.loadLibrary` names has an entry module |
| `bench.spec.js` | Speed on 2,000 generated sequences: loading, a threshold change redrawing the network once (and soon), no position reads from the GPU while laying out once the user has zoomed, a hidden network paused and reading nothing, and opening a view; each time is logged to compare runs, and the time budgets are enforced only with `BENCH_STRICT=1` (see below) |
| `auspice.spec.js` | Auspice JSON files (#309): a Nextstrain v2 tree is recognised from its contents and loads its tips as nodes with their metadata and dates, and its tree for the Phylogenetic Tree view; look-alike JSON is not read as one |
| `graph-files.spec.js` | GraphML, GEXF and GML files (#306): each is recognised from its contents and loads its nodes with their attributes and its links with their distances and direction; a file that is not well-formed says so and loads nothing |
| `alleles.spec.js` | Allele profiles (#305): a chewBBACA-style cgMLST table is recognised from its contents and chooses the Allele Differences metric; isolates are linked by the loci that differ (missing calls skipped, or counted), with a minimum of shared loci, and the link threshold and clusters work in loci |
| `phyloviz.spec.js` | PHYLOViZ files (#311): a seven-locus profile keyed by ST is read as allele profiles and an auxiliary file keyed by ST adds node columns, repeated STs merged |
| `mega.spec.js` | MEGA files in the Files view (#303): a `#mega` file of sequences and one of distances are recognised from their header, shown as the MEGA kind, and loaded as nodes with sequences or as nodes and links |
| `microreact.spec.js` | Microreact projects in the Files view (#310): a `.microreact` file is recognised from its contents, shown as the Microreact kind, and loads its table as nodes (with coordinates) and its tree as the Newick tree; URL-only files are skipped with a warning |
| `grapetree.spec.js` | GrapeTree files in the Files view (#312): an MSTree Newick is read as links with their own branch lengths (not patristic distances), a plain `.nwk` still loads as a tree, the kind can be chosen on a Newick row, and the metadata TSV joins the nodes |
| `vcf.spec.js` | VCF and gzipped VCF files in the Files view (#306): recognised from their contents, loaded as nodes with SNP pseudo-sequences, the SNPs metric suggested, and what was skipped said |
| `genbank.spec.js` | GenBank and EMBL files in the Files view (#308): each is recognised from its contents and loaded as nodes with their sequences and source-feature fields |
| `bad-files.spec.js` | Files with duplicate IDs (a FASTA, a node list), and files cut off mid-record (a link list, a node list, a FASTA mid-sequence and after a header): each loads or says why, with a message, and Launch finishes |
| `view-memory.spec.js` | Closing views lets them go (#418, #419): each view's first copies, with or without its settings pane open, collected once closed; the heap and node count staying level over 30 open and close cycles (`@slow`); a view shown drawing once; and closing Files stopping its "still working" timer; a tree transition running when the tree closes not throwing (#498) |
| `large-heatmap.spec.js` | The Heatmap with 10,000 generated sequences (50 million pairs) saying at once that the matrix is too large, with the tab still alive (#460) |
| `too-many-links.spec.js` | A load with more links within the threshold than draw quickly (`link-draw-limit`) asking first, in the loading dialog: lowering the threshold to the one it suggests (with its count, and a count for any other), drawing them all, or cancelling; and a load within the limit not asking (#423) |
| `link-progress.spec.js` | A link run on 8,000 sequences: the loading dialog's distance percentage moves before the run finishes, the workers send progress reports, and Cancel mid-run adds no links, leaves the settings as they were and terminates every worker (#621) |
| `large-files.spec.js` | Large files in the Files view (#482): a 14 MB link list and a 5 MB FASTA file added with no long main-thread task, their kind found in a worker from the File, the link list's columns and preview read from its start, its whole text kept for the saved session, and the parse workers sent the File, as a small file's parser is too; after a launch a large file's text is let go and read back from its File to save, relaunch from the Files view and reopen (#502) |
| `large-fasta.spec.js` | 4,000 generated sequences (8 million pairs) load through the Files view within the test timeout, with every pair's distance computed |
| `large-session.spec.js` | A session of computed distances saves compactly from the Save dialog and reopens with the same links at the same threshold and more above it; 5,000 sequences (`@slow`) autostash, save and reopen (#414) |
| `distances.spec.js` | Several distance metrics for the same sequences: Also Compute offering every metric but the distance metric, with any ambiguity strategy; each chosen metric computed for every pair and kept under its own name, with the values computing it alone gives; filtering links on any of them, each with its own threshold; saved with the session; and, with only links within the threshold kept, each metric keeping those within its own default |
| `stored-distances.spec.js` | Every pairwise distance kept on disk (#468): with Keep Links: Within Link Threshold, raising the threshold shows the links keeping every pair gives, with no stored-range warning; loading the same sequences again reads the links without computing; a session opened again finds its stored distances, and warns as before once they are gone |
| `stored-allele-distances.spec.js` | Allele-profile distances kept on disk as the sequences' are (#468, #305): with Keep Links: Within Link Threshold, raising the threshold over a profile table shows the links keeping every pair gives, with no stored-range warning; loading the same profiles again reads the links without comparing them; a session opened again finds them, but not under other IDs |
| `a11y.spec.js` | Accessibility: every control named (color swatches for their rows, as in "G0 color", menus for their labels) and every dialog for its title; the settings panes' tabs wired to their panels; no listbox roles on draggable rows and a mended ARIA tree in tables; and [axe](https://github.com/dequelabs/axe-core) finding nothing against WCAG 2.0 to 2.2 A and AA and its best practices, in light and in dark, in each view with its pane open, the main dialogs (Settings, Save, Stash, Recall, Help, About and its delete confirmation, loading, licence, Sequence Settings and the rest), every view's export dialog, a toast with an action, a view's empty state and the narrow window with the menus open (and in light, the timeline's Play button and the alignment warning's links) |
| `view-transitions.spec.js` | The theme change crossfades in a view transition when the browser has them and motion is allowed, and applies the same, with no errors, with reduced motion or no `startViewTransition` (#491) |
| `dark.spec.js` | The interface light or dark as the system is, changing with it: in dark, the menu bar, menus, panel tabs, toolbars, settings panes, multi-selects, floating color tables, dialogs, the threshold histogram and the table views are dark with light text, while the views keep drawing in their own colors |
| `panes.spec.js` | Settings panes beside what they change: in the table and chart views, a pane opening moves the content aside and redraws it at its new width when the view is wide enough, and covers it in a narrower view (and moves it aside once the view widens), the Table view's included |
| `dates.spec.js` | Dates and sequences that can be read: the Graph's date histogram counting calendar weeks or months (a setting), with a count axis, hover counts and gaps between bars; the Gantt chart's rows tall enough for their labels, in order of date, scrolling under an axis that stays in view, with single dates as dots; and the sequences' ids beside the alignment, letters only in cells wide enough, four distinct base colors with a key, an alignment the browser failed to draw drawn again (#510), and the ids in the PNG export |
| `fit.spec.js` | Controls that fit: sliders filling their column in one style, labels on one line, toggle buttons inside their groups with dividers, the heatmap's colors, flow variables and Gantt dates held in their rows, padded color tables, pane sections that show whether they're open (with Colors as a link to its dialog), a search bar that stays put, the Files pane pushing its footer too, disabled toolbar buttons that stay solid, sort arrows beside their own titles, and one meaning per icon |
| `hidden.spec.js` | Nothing hidden, and nothing marked hidden shown (#694): the view tabs below a menu bar that wraps in a narrow window, the table views' and Sequence Settings' dialogs covering the menu bar, pinned selected rows in line, no-matches shown in the search box, and the link threshold's histogram in its column, marking the threshold |
| `legend-layout.spec.js` | A floating legend's header is clear of its options button, the network toolbar is clear of the legends at 360 px, and the Save dialog's Format menu shows its whole choice (bounding boxes, at 1366 and 360 px) |
| `color-ramp.spec.js` | A numeric node color drawn as a ramp: the views' color function giving the ramp's ends to the least and greatest values, the gradient legend with its labels, the scheme, rank and log settings, the missing-value color and its row, the ramp settings showing only for a numeric field, and numbers kept as categories (#571) |
| `color-table-order.spec.js` | A color table listed by count by default and by name when sorted by name, and a transparency set from a name-sorted table going to the value its row shows, still after the color maps are rebuilt (#623) |
| `legends.spec.js` | Colors and labels matching the data: numbers and empty values drawn in their legend rows' colors (with the timeline too), links on the map (flat and as a globe) and bars in the graph following the link legend those views dock, values shown as the data has them, the aggregation labelling empty values, axes and order (by two variables and by one), and a color table's menu selecting the nodes with a row's value from the keyboard |
| `link-patterns.spec.js` | Links told apart without color: a dash pattern by variable drawn per link and listed in the link legend (saved with the session, past three values repeating), and the shape suggestion for a categorical node color with more than six values, once per variable |
| `missing-values.spec.js` | Nodes missing values, from CSV and spreadsheets: missing dates filled with the earliest date, missing numbers (latitudes, counts) left missing, and which values count as dates |
| `conflicts.spec.js` | The Conflicts view: where files disagree, using another file's value for a node or another file's values for a field, the notice after launching, other views following, and sessions keeping the choices; and the View menu's Conflicts button unavailable, saying why, when no files disagree; its table in the color legends' type, in a frame |
| `collapse-toast-alert.spec.js` | The app's own collapsing sections, toasts and dismissable alerts (#565): a section opens and shuts by click and by key with its button's aria-expanded following, one at a time in an accordion; the narrow-window menu toggle; a toast shows, closes by its button, hides on its own and waits while the pointer is on it; an alert closes with its button |
| `cluster_changes.spec.js` | The Cluster Changes view (#454): an earlier session file or stash compared beside this one without replacing it, at its own saved threshold or this session's, the changes labelled and listed, nodes colored by them, the table exported, a file that isn't a session refused, and the compare_clusters tool; its table in the color legends' type, in a frame |
| `locale.spec.js` | Numbers shown on screen follow the browser language (1,234 in English, 1.234 in German) while the saved nodes and links are identical (#492) |
| `provenance.spec.js` | Where node values come from: files that disagree (the top file winning, others filling its gaps), tracing values to their files, reordering files, a node listed twice in a file, merging many nodes quickly, and keeping all this in saved and stashed sessions |
| `report.spec.js` | The analysis report (#453): File > Save as Analysis report downloads one page with the files' sizes and SHA-256 hashes, the parameters, versions, counts, a figure of the network and the analysis log, with a hostile file name shown as text and no script; the log is saved with the session and comes back on opening it; `get_analysis_report` gives the same facts |
| `binder.spec.js` | `src/binder.js` on every control type |
| `history.spec.js` | Undo and redo (Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y, Edit menu) of a color, the link threshold and a selection; text boxes keep their own undo; a reload clears the history |
| `heatmap.spec.js` | The heatmap's settings (Variable and Order too, with exports following them), drawing, restoring, and PNG, SVG and CSV export (the SVG holding the cells as a picture, #620); opening it without building an object for every link (#460) |
| `sankey_diagram.spec.js` | The Sankey diagram's variables, datasets, redraws, restoring and export |
| `graph.spec.js` | The Graph view: histograms, bar charts, line plots, scatterplots and wind roses of nodes, links and clusters, what they leave out, zooming and panning scatterplots and line plots, restoring and export; sessions from when its types were views of their own |
| `table.spec.js` | The table: its settings pane (dataset buttons and a checkbox per column in two columns, kept per dataset, following columns dragged to a new place or moved with Alt+arrows, filtered by name, checked or unchecked at once), its dataset, columns and their order saved with the session and read safely from a hostile one, a second copy with its own, sorting, virtual rows, row selection and pinning, row colors and outlines, and export as shown or with all columns |
| `threshold-sweep.spec.js` | The threshold sweep in Settings > Link Filtering (#452): its table and chart agreeing with the network, the current threshold marked, click-to-set from the table and chart, a new range, pruning respected, and the CSV export |
| `timeline.spec.js` | The global timeline (#551): the links among the nodes it shows staying drawn, each node in its pinned place, as it moves; its dates in dark mode; playing moving the handle every frame while showing the network only when a date is passed; a field of numbers refused; its handle a slider that Tab reaches and the arrows, Page Up/Down, Home and End move, with its date as text (#651); and its look, the theme's primary color, with axe finding nothing in light or dark |
| `node-filters.spec.js` | Settings > Node Filtering > Filter Nodes (#456): rules on node values hiding nodes in the Network, the Table and its CSV export, as chips with counts; Pass All and Pass Any; range and date rules; composing with the timeline and the minimum cluster size; reveal_all clearing them; the WebMCP tools; values shown as text. Rules on the structure (largest cluster, links, nearness to selected nodes), filters that select, and saved combinations (#588) |
| `aggregation.spec.js` | The Aggregation view (once the Crosstab): its Column and Row Variables, either of them None (counting by the other alone, sorted by count), pivot, datasets, redraws and export; its frame ending under the last row; cells shown as counts, percentages or both (either first), exported as shown; X values' columns dragged into another order, kept and exported; a second copy with its own variables; a Total column and a Total row (last whatever the sort, exported, each hidden while its variable is None); rows or columns of the color variable in its colors; an old layout's Crosstab opening it; and its choices as settings, followed when set, saved with the session for each copy, an old session's Aggregation reopening by cluster, and hostile ones read safely |
| `data-change.spec.js` | The table and aggregation redrawing when data is written through MT.session outside a load (new nodes, a new field), as a WebMCP edit does |
| `network.spec.js` | The network: sizes, shapes, colors, labels, tooltips, links, physics, polygons, selection, pinning, the node menu (including copying), restoring and export |
| `no-links.spec.js` | The network says why it has no links when every distance is above the threshold, offers the tree view for a lone Newick file, and a tree with no branch lengths is refused (#424, #408) |
| `network-components.spec.js` | The network's clusters-by-size layout (#574): the largest cluster at the top and the singletons at the bottom, each cluster by its own place, rearranged on a threshold change, shown at once with reduced motion, and the force layout back |
| `network_statistics.spec.js` | The Network Statistics view (#572): the summary, degree distribution, node centralities and clusters of the visible network, worked out again when the threshold changes; a row selecting its node; a measure written to the nodes as a field and taken away; the workbook with a sheet per section |
| `network-idle.spec.js` | A network left alone does no work: its layout stops once settled, positions are read back from the GPU only after they change (#415), and a run of threshold changes redraws it at its first and last (#416) |
| `demo-hints.spec.js` | The demo's map picks its `zip` column in each copy of the view, location columns are found by name and by their values, and links with no distance get a dismissible note beside the link threshold instead of a toast |
| `geo_map.spec.js` | The map (drawn with d3): placing nodes from coordinates and places (by city name and district too, #520, #522), links, outlines, transparency, jitter, selection, tooltips, redraws, zooming and panning by mouse and keyboard, the flat map looping round the antimeridian (zoomed out no further than one world, each node drawn once, fitting across it), the globe projection (turning, autorotation), sessions that chose the retired United States projection opening flat, switching projections animating and ending where an instant switch does (#506), the globe's space being dark in both themes (#507), the map, the globe, its notes and its image export taking a dark palette in the dark theme and following the theme as it changes (#558), a globe with every county shaded turning quickly and drawing the same once still (#508), and drawn in full again after a click and a zoom button while the wheel turns (#657), shading regions by their counts (the choropleth) under a legend, or by nodes per 100,000 people (#525), user GeoJSON, export, sessions from when the globe and the choropleth were views, and no requests to other servers |
| `geo_map-large.spec.js` | The map with 10,000 nodes and 70,000 links panning at several frames a second, where each frame took seconds (#528), timed as each move's frame is shown, not drawn (#658) (`@slow`) |
| `geodata.spec.js` | The map's detailed layers (#504), from a small tile set made by the build's own code and served by `page.route`: zoomed out it asks for only the layers that show there, postcodes come with it and place nodes in their country (#521), built-up areas show by default and airports and ports when turned on (#524, #526), zoomed in it loads the tiles in view and draws the finer land, coast, rivers and cities (a city named with markup is drawn as text), the layers can be turned off, and without the detailed data it says so once zoomed in |
| `waterfall.spec.js` | The waterfall: clusters, their nodes, a node's links, redraws and background; its lists looking like the app's tables (framed, in the legends' type, the chosen item tinted) |
| `communities.spec.js` | Communities inside clusters in Settings > Link Filtering (#586): the `community` field named within clusters, the count and modularity shown, names kept on a second run, a higher resolution finding more, the out-of-date note after a threshold change, and the find_communities tool |
| `cluster-growth.spec.js` | The Cluster Growth view: a row per cluster, the user's own flagging criteria (labelled as such), undated nodes reported, row clicks selecting the cluster, CSV export, and the WebMCP tool; its table in the color legends' type, in a frame |
| `sequences.spec.js` | The sequences: drawing, cell size, characters, restoring and export |
| `gantt.spec.js` | The Gantt chart: adding, changing and removing dates, colors, redraws, restoring and export; its key of the dates' colors, which changes a color and transparency, renames a date, counts its nodes, hides and shows, and goes into an SVG export (#555) |
| `alignment.spec.js` | Turning on alignment in the Files view computes the links from the aligned sequences, which the nodes keep as their sequences (#462) |
| `nexus.spec.js` | Nexus files (#316, #315): BEAST-, MrBayes- and PAUP*-shaped files recognised by their `#NEXUS` line and loaded as their first tree (tip values as fields), alignment and distances; a tree with no branch lengths left out with a warning; a broken file; the Phylogenetic Tree, Sequences and Heatmap Nexus exports reading back the same |
| `phylip.spec.js` | PHYLIP files (#304, #313): an alignment and a distance matrix detected from their contents and loaded; the Heatmap's and Sequences' PHYLIP exports loading again as the same matrix and alignment |
| `file-access.spec.js` | Saving in place and opening from the desktop (#493), with the File System Access API stubbed: the Save dialog's picker, File > Save and Ctrl+S writing the same file again (gzip too), a cancelled picker, File > Open's picker and saving back to it, files from launchQueue; and with the API removed, saves download and File > Open uses the file input |
| `files.spec.js` | The files view: adding files and their kinds and fields, the loading settings, generating sequences, alignment and audit, launching |
| `tree-choice.spec.js` | The Tree menu on a Nexus file of several trees, a number box for a long posterior, the choice saved with the session, and update_pending_file choosing a tree (#316, #310) |
| `generate.spec.js` | Generate's sequences: 50,000 made in a worker with no main-thread task over 300 ms and the button showing progress (#473), each sequence's true parent and generation loaded as node fields (#472), and the sequences made as FASTA with a CSV node list that the data check accepts (#549) |
| `file-preview.spec.js` | A file row's preview of its first rows (as text; a hundred rows that scroll under a fixed header, sorted and filtered, #552), an Excel workbook's sheet menu (hidden and empty sheets skipped, the choice saved with the session), and a composite format's parts merging with the top file winning (#292, #307) |
| `bubbles.spec.js` | The bubbles: grouping, size, selection, colors, redraws, restoring and export |
| `phylogenetic_tree.spec.js` | The tree: layout, type and branch settings, leaf sizes, colors, labels and tooltips, selection, the context menu, restoring (older sessions' size variable too), export, links directed by it, and each leaf drawn in its own node's color at its depth, rerooted too (#496) |
| `view-computing.spec.js` | The views that compute when opened or redrawn (the tree, the heatmap's distance matrix, the sequences' alignment): the computing state with its progress in a live region, Cancel (by keyboard too) stopping that view's workers and no others, closing a view stopping its own, and Retry computing it normally |
| `zip-limits.spec.js` | A zip that declares a huge unzipped size is refused with a plain message before it is read (#404) |
| `network-paths.spec.js` | The network's path tools (#589): the shortest path between two nodes from the node menu, S and S, or a click, with its length, summed distance and how many paths tie, drawn with the rest dimmed; links away from a node by H, coloured by step with the unreachable greyed and a legend; neither changes the color settings, and Escape, Clear or a background click clear them; with reduced motion the path is shown at once |
| `network-search.spec.js` | The network and the search: a found node is centred and ringed by a halo that pulses (still with reduced motion) and contrasts with its fill, Previous, Next, Enter and Shift+Enter step through the matches (#575); dragging a node warms the layout unless every node is pinned (#556) |
| `search-views.spec.js` | The search's current match in the other views (#654): the tree pans its leaf to the middle and rings it, the map pans (and the globe turns) to its place and rings it, the table scrolls its row into sight and marks it, the bubbles and the scatterplot ring it, the Gantt chart scrolls to its row and marks it, at once with reduced motion; a match with no place moves the map not at all |
| `search.spec.js` | The network search box: typed text is plain text unless the regex button is on, so a pattern that backtracks badly cannot freeze the page (#402) |
| `webmcp-optin.spec.js` | WebMCP's safety: off by default (the tool modules are not fetched until it is on, and list() gives the static index), the switch in Settings > AI Agents, per-tab persistence, registering and unregistering tools, a tool module that fails to load, and the dialog that asks the user before consequential tools run (allow, decline, Escape, script clicks, queueing) |
| `webmcp-session.spec.js` | The WebMCP session tools: adding, updating, reordering and removing files, loading options, sequence audits, launching, saving and reopening, stashes and autostash, the demo, and generated sequences |
| `webmcp-query.spec.js` | The WebMCP query tools: status, statistics and fields, node and link queries, neighbors and paths, clusters, aggregates, matrices, sequences and the tree |
| `webmcp-style.spec.js` | The WebMCP styling tools: settings, the link filter and cluster sizes, selection and search, node and link colors, sizes, shapes, labels and tooltips, the timeline, and reset_style |
| `webmcp-views.spec.js` | The WebMCP view tools: listing and opening views, placement, view settings and actions, the network's camera and layout, view images, exports, set_view_control, and the Table's column checkboxes found and checked by an agent |

`helpers.js` lists the errors that also happen on `master` (`KNOWN_ERRORS`), which don't fail a
test. Each one is a bug to fix: remove its pattern when it is.

A test also fails on any page error, console error, or request that fails or gets a status of
400 or more, whatever its URL. The app contacts no other host (its CSP allows none), so anything
that fails (a missing worker script, say) is a bug.

### Bench budgets

`bench.spec.js` logs each time it measures (`Benchmark: {...}`) and asserts only the exact
counts, such as the redraws per change and the edges. The time budgets (20 s to load, 5 s to
open a view, 30 s for a threshold change) are asserted only with `BENCH_STRICT=1`:

```sh
BENCH_STRICT=1 npx playwright test test/e2e/bench.spec.js
```

Software WebGL (CI, or a busy machine) varies too much for an absolute time to fail a build, so
the budgets are generous and off by default. `MT_PERF_BUDGET=1` holds the threshold change to
2 s, for a machine with a GPU.

Before changing how a view works, give it a spec like `graph.spec.js` first and run it
against the old version (the view contract is in `components/AGENTS.md`).

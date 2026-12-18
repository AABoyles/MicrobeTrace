# Changelog

The version is the `version` in `package.json`. Help > About shows it, with the commit the site was built from. Numbers in brackets are the pull requests that made each change.

## Unreleased

- The page's class names and element IDs are all lower case with hyphens, so scripts that find its elements need the new names: `#OpenTab` is now `#open-tab`, `#numberOfNodes` `#number-of-nodes`, `.ifOnline` `.if-online`, and so on for the 40 IDs and 11 classes that had capitals. The stylesheet styles by class rather than by ID, which nothing on screen shows (Fixes #695, #696)
- Settings rows no longer carry Bootstrap 4's `form-group` class, and the one-declaration helper classes (`mt-top-gap`, `mt-pad-15`, `mt-overflow-auto` and the like) are gone: the markup uses Bootstrap 5's spacing and layout utilities instead (`mb-3`, `p-3`, `overflow-auto`), so scripts that found settings by `.form-group` should look for `.row`. Some gaps move by a pixel or two. The interface colors that were copies of Bootstrap's are now Bootstrap's variables, so they follow it (Fixes #697, #698)
- Everything the page shows and hides now does it with the `hidden` attribute (or Bootstrap's `.show` for its menus), so a script can tell what is showing from `el.hidden` rather than `style.display`: the settings panes, the search's suggestions, the timeline bar, the color tables, the online-only links and the network's brush box start out `hidden`. With it, the Conflicts entry no longer says there are no conflicts when there are, the Find box no longer shows on short lists, and the About dialog's online links stay in their sentences rather than each on a line of its own (Fixes #694)
- The stylesheet `src/main.css` is now 38 smaller files in `src/css/`, linked in order from the most general to the most specific: the colors, resets, layout, each piece of the interface, each view, then the utility classes. Nothing looks different; a page or script that linked `src/main.css` should link the files `index.html` lists (Fixes #699)

## 0.11.0 (2026-12-18)

- The 2D network can show how two cases are connected and how far a case reaches. Choose Shortest Path from Here in a node's menu, then click another node (or choose Shortest Path to Here in its menu): the path is drawn over the network with the other nodes and links dimmed, and a note says its length in links, its summed distance and its nodes, and how many paths are as short when several tie. Show Links Away colours every node by how many links it is from the node, with the nodes it can't reach greyed, and a legend. Neither changes your color settings: a click on the background, Escape or the note's Clear button takes them away. From the keyboard, S on one node and then another shows the path, and H shows links away (Fixes #589)
- A Network Statistics view (View > Tables) describes the network shown: a summary (nodes, links, density, components, clustering coefficient, average path length, diameter), the degree distribution as a chart and a table, each node's degree, betweenness, closeness, eigenvector centrality, PageRank and clustering coefficient in a sortable table whose rows select their nodes, and each cluster's size, links, density, mean degree and diameter. It is worked out again when the threshold or a filter changes; the measures that search the whole network run in the background with progress and a Stop, and on a network of more than 1,500 linked nodes estimates from a sample come first. Any per-node measure can be added to the nodes as a field (`network_betweenness` and so on) for Color By, Size By, the filters and the Table, saved with the session (setting `network-statistics-fields`). Export writes every section to one Excel workbook, a sheet each, or JSON. Scripts can take computed fields away with `MT.session.removeNodeFields`; fields added to the nodes are worked out again when the visible network changes while the view is closed, so they never go stale (Fixes #572, #662)
- Communities inside clusters: Settings > Link Filtering > Communities finds groups of nodes more tightly linked to each other than to the rest of their cluster (by modularity, with the Leiden method, in the background), on the visible network, and writes each node's to a new column, `community` (cluster 3's are 3a, 3b and so on), to color, filter or tabulate by. Choose the resolution (higher finds more, smaller communities) and whether links weigh by closeness (1 / (1 + distance / threshold)) or all the same; it shows how many communities it found and the modularity. Running it again after a small change keeps the names, and so the colors. The new `find_communities` WebMCP tool does the same (Fixes #586)
- The 2D network can arrange its clusters by size: choose Clusters by size under Layout in its Physics settings. Each cluster is laid out on its own, the largest at the top left, clusters of the same small size (all the pairs, all the triples) on rows of their own, and the nodes with no link collected in a grid at the bottom, out of the way. A new threshold or filter rearranges the clusters without the nodes jumping, and the setting is saved with the session (`network-layout`) (Fixes #574)
- Coloring nodes by a numeric field (an age, a year, a count, a measurement) uses a continuous color ramp, so the colors keep the numbers' order, in every view that colors nodes. The legend is a gradient labelled with values rather than a row per value, with a row for nodes with no value, whose color you can change. Style settings choose the ramp (Viridis by default, which reads under color-vision deficiencies, Cividis, Plasma, Inferno, or low, medium and high colors of your own), whether values are placed linearly, by rank (for skewed values) or on a log scale, and Numbers As: Categories, which keeps a palette color per value for numbers that are codes. The `color_nodes` tool takes the same choices and its legend reports the ramp; scripts can make a ramp with `MT.colorRamp` (Fixes #571)
- Node filters can work on the network's structure as well as on values: keep the nodes within some links of the selected nodes (which lasts when the selection or threshold changes), with a number of links in a range, in the k-core, in the largest cluster, or in clusters of a range of sizes. Each is worked out on the links shown. The chips read as the combination, joined by "and" or "or"; the filters can select the nodes that pass instead of hiding the rest; and a combination can be saved under a name, with the session, and used again. WebMCP's `set_node_filters` takes the new rules and `action`, and the new `save_node_filters` and `use_node_filters` save and use combinations (Refs #588)
- Generate makes its sequences as FASTA, in `generatedSequences.fasta` (or `generatedSequences-1.fasta`, `-2` and so on when there are many), and the rest about each case as a node list, `generatedNodes.csv`: its `parent` and `generation`, and the made-up demographics, places and dates, which were in `generatedData.csv`. So the files look like what you would load yourself. The `generate_sequences` tool makes the same files (Fixes #549)
- A file's preview in the Files view shows its first hundred rows and up to a hundred columns, in a box that scrolls both ways under a header that stays in view, with striped rows. Click a column's heading to sort by it (numbers as numbers; again for the other way), and show only the rows containing some text, in any column or one. A file's column menus (ID, Sequence, Source, ...) are now tied to their labels, so a screen reader names them (Fixes #552)
- The Gantt view has a key, like the node color table, that names each date it draws (the field, or the two fields a bar runs between), shows its color and how many nodes it draws, and says what the bars and dots mean. Click a date's swatch to change its color and transparency without opening the settings, double-click its name to rename it, and hide it from its menu or bring it back with "Show the key" in its settings; image and SVG exports carry it across the top (Fixes #555)
- The map is drawn dark in the dark theme: a dark sea and land, lighter borders and outlines, light names on dark halos, a light casing under the globe's links, and dark notes and legend, in the view and in its image exports. It changes with the theme, and space behind the globe stays black (Fixes #558)
- The Files view checks the files before Launch and says what looks wrong, without stopping the launch: node IDs that only the links name (so they have no node values) and nodes with no link, with the files they came from; dates that can't be read, could be day first or month first, or are in the future; IDs given twice in a file, or that differ only by case or spaces; place values the map can't place (checked when you click Check the places, or as soon as the map has been opened, so listing files doesn't fetch the map's data); columns of numbers with a few values that are not; and sequences of very different lengths or mostly ambiguous bases. Each says how many, with a few examples, and opens to the full list, which can be copied. The loading log's note about nodes only in the links now names a few (Fixes #582, Fixes #624)
- A search in the 2D network brings the node it found to the middle of the view, zoomed in if it was too small to see, and rings it with a halo that pulses until you touch the view (still, with reduced motion preferred). The halo is black or white beside the node, whichever stands out against its colour, so it shows where the orange outline did not. With several matches, the search box says which one is shown ("2 of 11"), and its arrow buttons, Enter and Shift+Enter step through them, even when the view resizes during the glide (Fixes #575, #676)
- Stepping through a search's matches brings each into view in the other views too: the Phylogenetic Tree pans its leaf to the middle and rings it, the Map pans to its place (the globe turns to face it) and rings it, the Table scrolls its row into sight and marks it, the Bubbles and the scatterplot ring it, and the Gantt chart scrolls to its row and marks it. A node a view doesn't draw (no place, no date, hidden) moves nothing, and with reduced motion preferred each view moves at once rather than gliding (Fixes #654)
- Dragging a node in the 2D network moves its neighbours with it: the layout runs while you drag and settles after. It stays still when every node is pinned (Pin All, or the timeline) or reduced motion is preferred, and a pinned node you drag stays pinned where you drop it (Fixes #556)
- The timeline's slider can be moved from the keyboard: its handle is a slider that Tab reaches, Left and Right step to the previous and next date a node has, Page Up and Page Down move a tenth of the span, Home and End go to its ends, and a screen reader hears the date (Fixes #651). It also looks like the app's other sliders, a gray track filled up to a handle in the theme's blue, with a focus ring (Refs #551)
- The timeline no longer loses its links as it moves on: the 2D network put new nodes where the nodes drawn before them at the same place in its list had been, so nodes stacked up and their links were drawn between the wrong places. Its dates and title follow the dark theme, its Play button looks like the app's other buttons, it plays at a steady pace (showing the network again only when a node's date is passed), and Timeline By refuses a field of numbers or words, which it read as dates in 1970. The same fix stops the 2D network's nodes jumping when a filter changes which nodes are shown (Refs #551)
- A node or link list column named like one of MicrobeTrace's own fields (`cluster`, `selected`, `visible`, `degree`, `index`, `origin`, `_id`, `seq`, `_seq`, ...; for links also `source` and `target` when they are not the chosen columns, and the distance metric's name) is kept as `cluster (file)` and so on, and the loading log and a toast say so. Before, its values were overwritten or dropped, and a `selected` column of "no" selected every node (Fixes #581)
- A node table with both an `_id` and an `id` column, such as the Table's export of a GML network, loads with `_id` as the IDs, so a GML network's nodes keep their names after an export and reload (Fixes #634)
- The alignment preview in Sequence Settings draws again when alignment is turned on, or the reference or the scores change; before, turning on Smith-Waterman emptied the preview and it stayed empty until the empty box was clicked (Fixes #550)
- Loading thousands of sequences no longer crashes the tab: deciding whether to color links by file made an object for every pair of sequences, 50 million at 10,000 sequences; it now reads the files from the network's own lists (Fixes #642)
- The timeline no longer offers text such as "Site 1" or "1-2" as dates: text is a date only with a four-digit year or as numeric parts like 3/4/20 (Refs #551)
- Dragging a large map on a computer without a graphics card no longer stalls for 14 to 22 seconds: the map's nodes and links are drawn by the CPU there, and the flat map strokes a sample of its links while it moves (all of them once it stops) (Fixes #661)
- Switching between the flat map and the globe animates from where the places were, not shifted up and to the left by about half the view (Fixes #684)
- Reopening the Files view no longer adds another Cancel handler to the loading dialog, so one Cancel stops the load and says so once, not once per reopening (Fixes #681)
- File > Share Without Identifiers suggests the file name (`microbetrace-<date>`) the first time it opens, not only from the second time (Fixes #683)
- A content security policy violation is written to the loading log (shown in the loading dialog and kept in the analysis report), so a break of the policy in Firefox or Safari is visible. The line names the directive and the blocked source's kind or origin, and nothing is sent anywhere (Fixes #670)
- Breaking for scripts that listen on `MT.events`: four events are renamed to say they announce a change, `node-selected` is now `node-selection-change` (it also fires when the selection is cleared), `node-visibility` is now `node-visibility-change`, `link-visibility` is now `link-visibility-change` and `cluster-visibility` is now `cluster-visibility-change`; the old names throw "Unknown MicrobeTrace event" (Fixes #639)
- Breaking for scripts that write the session through `MT`: the shortcuts `MT.addNode`, `MT.addLink`, `MT.addNodeField`, `MT.preferSource`, `MT.pickSource` and `MT.resetSession` are gone; call `MT.session.addNode`, `addLink`, `addNodeField`, `preferSource`, `pickSource` and `reset`, which they forwarded to (Refs #615)
- The Sequences view sends the alignment from its worker as pixels and paints them in memory, rather than as an image the browser draws through the GPU's path, which WebKit without a GPU often dropped, leaving no alignment and a Retry; the smoke test checks the Sequences view in WebKit again (Fixes #518)
- Generate's made-up dates stay in the past however many sequences it makes: a deep genealogy used to date its later cases years ahead (to 2038 for 100,000), which the Files view's data check then reported. The gaps between generations shrink to fit a large run; the same seed still gives the same data (Fixes #656)
- The globe no longer stays drawn at low detail after a click, or a drag, and a zoom button or key while the wheel was still turning the map: the map lost track of when the zoom ended, so every later frame was drawn as if it were moving (Fixes #657)
- For developers: `geo_map-large.spec.js` times each move until its frame is shown, not only drawn, so without a GPU its budget counts the software renderer's work too (Fixes #658)
- For developers: the Docker image builds on Railway: it has no cache mount for npm's downloads (Railway requires its own service-specific prefix on a cache id; the install's layer is still reused until the lockfile changes), and the optional GitHub token for fetching the map's data is a build argument, `--build-arg GITHUB_TOKEN=...`, rather than a build secret (a build argument stays in the build's history, so pass a token that is cheap to revoke)
- For developers: the nightly E2E run no longer times out in `geodata.spec.js`: the large-map spec before it in the same worker left the software GPU half a minute of links to draw, which the next page waited for; it now closes the map and lets the drawing finish, and the geodata spec's setup fails by the name of the step that hangs (Fixes #650)
- For developers: `npm run lint` fails on any warning, the build fails if a dependency patch matches no file and removes stale files from `vendor/` and `fonts/`, the Docker image rebuilds less after a source edit, and a docs-only pull request still reports the CI checks (Fixes #610). The Firefox and WebKit smoke tests run again (Fixes #648), and the pull-request E2E tests run on six shards, with four heavy tests moved to the nightly tier (Fixes #644)
- For developers: `npm test` checks the built site against a fresh build of its own each run, rather than skipping when `_site/` is missing or older than the files it would publish (Fixes #655, #669)
- For developers: two ESLint rules, `mt/no-html-sinks` (no `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `DOMParser` or `document.write` outside `src/trusted.js`) and `mt/no-dom-in-workers` (no `document` or `window` in `workers/`), catch string sinks in every browser, not only where Trusted Types is enforced (Fixes #666)
- For developers: CI runs `scripts/measure-startup.js` on every pull request (job "Startup time", 3 runs on Fast 3G) and fails when the median ready time or LCP is above the budget in `test/startup-budget.json` (Fixes #664)
- Under the hood: the largest files are split by feature (`src/index.js` from 1,914 lines to 481, the network view from 2,050 to 702, and the Files view, the map and `src/links-clusters.js` likewise), the WebMCP tools no longer form an import cycle with the core and a unit test keeps cycles out (Fixes #613), the state modules are checked for nulls and the worker messages have types (Fixes #612), shared helpers replace copied ones (Refs #615), and more of the UI code has unit tests while the E2E specs wait on conditions, not fixed times (Refs #616). The startup download grows by about 18 KB gzipped (3%) for the extra modules (Fixes #614)

## 0.10.2 (2026-12-17)

- The distance matrix behind the Heatmap and the Phylogenetic Tree is let go when the last of those views closes, or the data is replaced, rather than kept for the session: about 70 MB less memory after closing the tree on 3,000 sequences (Fixes #619)
- The Heatmap draws its cells straight onto a canvas, not as a PNG encoded on every repaint, so a repaint at 3,000 nodes takes about 33 ms, not 350 ms; its SVG and PNG exports are unchanged (Fixes #620)
- Links kept sparse, past the dense limit, are added to the graph in one batch per metric rather than one at a time, so a load with millions of links blocks the page for about a third as long (Fixes #618)
- The distances kept on disk for a higher link threshold may take half the browser's storage quota, up to 16 GB, rather than a fixed 2 GB, so a dataset of about 50,000 sequences can keep its distances when the browser has the room (Refs #621)
- A link run reports its progress as each worker goes, every two million pairs, not only when a worker finishes, and Cancel stops it, terminates its workers and leaves the settings as they were (Fixes #621)

## 0.10.1 (2026-12-16)

- The Sequences view draws A, C, G and T in Okabe-Ito colours that stay apart under red-green and blue-yellow colour blindness, where the old green and red pair did not (Fixes #602)
- The server answers 405 with `Allow: GET, HEAD` for other methods, HSTS no longer asks for `preload`, and the service worker's cache writes no longer fail unhandled when storage is full (Fixes #609)
- Every view opens with no data and says what to add, instead of the phylogenetic tree throwing "parseMatrix needs at least one taxon" and the browser logging warnings (Fixes #606)
- Loaded rows and exported cells are guarded further: SVG animation attributes can't take a value, a `__proto__` key in a loaded row is left out and no longer changes a node's prototype, a formula after leading spaces is escaped in exports, and an AI agent's change to the excluded sequences asks the user first (Fixes #599)
- Share Without Identifiers leaves out the reference sequence and the timeline's position, keeps only the shape of the layout, and names a source by its place rather than its file, so no original ID is left in the shared file (Fixes #598)
- The Map view with no places to draw is blank under its note instead of over a live world map; the Conflicts menu item says why it is unavailable in the menu as well as its hover text; a file that isn't text no longer shows its first line as a column name; and the Settings button's label ends in an ellipsis, as the items that open dialogs do (Fixes #605)
- The Graph view's histogram ticks are 12 px, as the other views' labels are, and its legend sits above the plot in a narrow view instead of covering it (Fixes #604)
- The injection tests cover the other file formats (GEXF, GML, Newick, Nexus, VCF, MEGA, GenBank, Auspice, Microreact, workbooks and a session in a zip), the add_file tool and the SVG and CSV exports, with hostile IDs, names, values and formulas (Refs #600)
- The node and link color tables sort their values one way, as their headings show; a transparency set from a sorted table now goes to the value its row shows; and a distance within a threshold is judged in Float32 in every storage mode, so a link that rounds to the threshold shows in both (Fixes #623)
- The test suite covers more of the UI's own modules (dialogs, toasts, collapsible sections, sortable lists, the file descriptors) and waits on what it checks rather than on fixed times, so it runs faster and flakes less (Refs #616)
- On a phone, a view's settings pane has a text Close button in place of the icon-only X, clear of the toolbar, and the network summary along the bottom wraps its figures rather than cutting them off (Fixes #603)

## 0.10.0 (2026-12-16)

- A distance matrix whose top-left cell has a label (such as `ID`) is read with its header row, as format detection already did, instead of giving every distance to the wrong pair (Fixes #594)
- The Privacy section of the README says what is kept where, and what Delete everything clears: stashed sequences and every pairwise distance are kept in the origin-private file system, and the theme choice in localStorage; a unit test keeps that list in step with the code (Fixes #595)
- The service worker's cache name is a hash of the files as the published site serves them, minified scripts included, so a change in the minifier makes a new version and returning visitors get the update (Fixes #607)
- The Docker image fails to build when the release for its version exists but its detailed map data (counties, ZIP codes, districts) can't be fetched and checked, instead of shipping without it; an unreleased version still builds with the base map (Fixes #608)
- A workbook (.xlsx) that would inflate past the limits a .zip gets (256 MB a file, 512 MB in all) is refused before it is read, with the same message, instead of freezing the page (Fixes #596)
- A session or layout that names a pane which is not a view (a path to a module, or a name such as `constructor`) no longer imports that module: the pane is dropped with a warning in the console, and the rest of the layout opens (Fixes #597)
- The licence dialog focuses Accept when it opens, so Enter agrees rather than rejects; Reject is a plain button, and its message says the app stays closed, to leave close the tab, and to reconsider press Accept (Fixes #601)
- The Sankey Diagram's variables, the Files view's files and the legends' rows are dragged into another order by the app's own code, and Alt+Up and Alt+Down on anything focused in one moves it a place, announced to screen readers; the html5sortable library, mouse-only and in every page load, is gone (Fixes #562)
- Also Compute (in Files) and the network's tooltip variables are lists of checkboxes, like the Table view's columns, with Find when the list is long, instead of searchable menus; the tooltip's limit of three disables the other boxes, with a hover text that says why, and the settings are unchanged; Tom Select leaves the page's scripts and styles (Fixes #563)
- Tabs switch with the app's own small script in place of Bootstrap's, and follow the keyboard pattern for tabs: Tab key lands on the selected tab, and the arrow keys, Home and End move along the row and show the tab they land on, skipping disabled and hidden ones (Refs #565)
- Collapsing sections, toasts and dismissable alerts are the app's own small modules, not Bootstrap's JavaScript: a section's button keeps `aria-expanded` current, a toast is a status (an alert for a warning or an error) that stops its timer while the pointer or focus is in it, and the page no longer ships Bootstrap's Collapse, Toast and Alert (Refs #565)
- The server (`npm start` and the Docker image) runs on Node's own http module, so MicrobeTrace has no runtime dependency: Express is gone and the Docker image carries no `node_modules`. It sends the same headers, files, compressed copies and `/health` as before. Differences you might notice: the path of a file is looked up among the files found at startup, so a path with `..` in it, or a directory name with no `index.html`, is a 404 rather than a redirect or a file, the `.br` and `.gz` copies are not served under their own names, and a `Host` header that is not a host-name is refused (400) rather than redirected to; `TRUST_PROXY` takes a count, `true`, `false`, or addresses, subnets and `loopback`, `linklocal`, `uniquelocal` (Fixes #566)
- The Docker image is built on Node 26.15.0 (its hardened Alpine images, from 26.13.1)
- The Docker image includes the map's detailed data, taken from its version's release archive and checked against the digest GitHub records for it: #509 said it did, but that part never merged, so the image's map had only its base layer. `--build-arg GEODATA=none` leaves it out (Refs #504)
- The loading dialog's helix keeps its base pairs on the strands while the page is busy: the pairs were drawn by script each frame and froze while distances were computed, as the strands turned on, then jumped back (Fixes #527)
- The network summary along the bottom of the page is the menu bar's color
- The color, shape, line and polygon legends are redrawn as one kind of card: a header with the legend's title and how many values it has, a grip to move it by, a chevron that folds it to its header, and an options button; under it the values, without the grid of borders, in the app's own type. The Value and Count headings sort it, and only the column that decides the order shows an arrow. A value's swatch opens one popover with the palette, a custom color and its opacity, in place of the transparency button on every row and the slider it opened; a shape legend shows each shape and chooses one from a grid of them, in place of a drop-down list of names. The options menu opens beside its button and stays inside the window, where it could run off the right edge; Show Counts and Show Frequencies are ticked when on, Reset Position puts a moved legend back, and Drag, Pin and Expand are gone (the grip is always there, and folding takes Expand's place). The grip moves a legend with the arrow keys too (Fixes #542)
- The panels' tab strip, with its maximize and close buttons, is the menu bar's color, so the two read as one bar over the views; a tab and its panel share one border color, so they are outlined as one shape
- The views stay below the menu bar whenever its height changes, not only when the window is resized: a menu, the search form, zoom or a change to its padding used to leave them under the bar or leave a gap
- Opening the search no longer makes the menu bar taller: its box, buttons and field are as tall as the menus
- Settings' Background has Match the theme on from the first load, and the demo session keeps it on: the demo used to store white as its background, so opening it turned the match off and the background stayed white in dark mode (Fixes #540)
- In dark mode the page and the default drawing background are pure black, for OLED screens. The panel tabs' inactive tabs are a neutral gray in both themes, and the active tab takes the background color, with its text in the contrast color, so it joins the view under it (Fixes #543)
- In dark mode dialogs, menus, popovers and toasts are a dark gray, so they stand off the black page; the page and the default drawing background stay pure black (Refs #543)
- Links are gray by default, so they stand apart from the blue nodes; the old pale blue links were nearly the node color's lightness and hard to see (Fixes #541)
- The Node Border color and Border Width settings are gone: the network never drew node borders on screen, and its image and SVG exports now outline only the selected nodes, as the screen does. A session that saved them still opens (Fixes #544)
- Links are colored by their file only when they come from more than one file; with one file they keep the single link color, and the color table stays hidden (Fixes #545)
- Settings > Styling has a Link Transparency slider under the link color when Color Links By is None, so links of one color can be see-through (Fixes #546)
- Reopening the network keeps Color Links By as it was set, so links set to None stay one color; a loaded set of files still colors links by their file when they come from more than one, and a saved session opens with the setting it was saved with (Refs #545)
- The map's links take the Link Transparency in Settings > Styling as the network's do, so they are see-through with links of one color (Refs #546)
- Tables no longer get a border on every cell: only the tooltip's table draws cell borders again, and the threshold sweep, the Share Without Identifiers column list and the help's shortcuts keep theirs
- Settings labels take Bootstrap's column widths in the panes and dialogs, so a long label wraps onto a second line instead of narrowing its control; the Settings dialog is no longer widened to make room for them
- The tables (the Table, Aggregation, Crosstab, Cluster Growth, Cluster Changes and Conflicts views, and File > Recall's list) are the app's own, in place of the Tabulator library, so the table views no longer fetch a 500 KB library when they first open. They look and work as before: a header sorts its column (numbers as numbers, IDs with numbers in them naturally, empty values last), columns can be dragged wider, a long table draws only the rows in sight, and the Table view keeps selected rows at the top. Rows that can be clicked are reached with Tab and moved through with the arrow keys; Space chooses one and Enter recalls a stash. Screen readers hear them as tables, and a Conflicts value that can be picked is a button. Columns of the Crosstab fit its width, and its counts are right-aligned (Fixes #557)
- The Table view's rows take the color the network gives their nodes or links by Color Nodes By or Color Links By (clusters, when nodes are colored by cluster), with black or white text, whichever reads better; rows are plain when there is no variable. A selected node's row is outlined in the selected color, in place of being filled with it. The Table view has a settings pane, like the other views: it holds the Nodes, Links and Clusters buttons and a checkbox for each column (in place of the searchable menu), and each dataset keeps the columns checked while the view is open. The Text Size control is gone. Export Table asks for All columns (every field, as before) or As shown (the columns checked, in their order, and the rows in the order shown). The crosstab's frame ends under its last row rather than at the foot of the view, and each of the Aggregation view's tables is framed the same way; the Aggregation view shows a scrollbar only when its tables are taller than it. The Crosstab's settings have a Show menu: each cell as its count, its percentage of everything counted, or both, as 12 (3.9%); exports hold the cells as shown. The Table, Aggregation and Crosstab views' tables are set in the color legends' type: smaller values, and smaller medium-weight headings in the muted color, with counts in even-width figures. Their columns can be dragged into another order by their headers (or moved with Alt+Left and Alt+Right): the Table view's checkboxes follow, in two columns now, a column moved in one Aggregation table moves in them all, and the Crosstab keeps its order for each X variable and exports it. The Crosstab's Show menu offers Percentage (count) too, as 3.9% (12) (Fixes #553)
- The View menu's Conflicts is unavailable when no two files disagree about a node (with one file or none, or files that agree), and its hover text says "No disagreements about any nodes exist in the data." It becomes available once files disagree
- The Crosstab is now the Aggregation view, and the old Aggregation view is gone. Its variable menus are named Column Variable and Row Variable, and offer None: with one variable None it counts by the other alone, a row for each value with its count (largest first) or a single row of all of them, as the old Aggregation did; with both None it asks for a variable. Several aggregations at once are several copies of the view (View > Aggregation again), each with its own variables. A saved session or layout with a Crosstab or the old Aggregation opens the new Aggregation view. Its settings' Totals add a Total column, adding up each row, and a Total row, adding up each column and the whole (each offered only while its variable isn't None), which stays last whatever the sort and in sight as the table scrolls; both are shown as the cells are (as counts, percentages or both) and exported. When the X or Y variable is the one nodes (or links) are colored by, its columns or rows take their values' colors, with black or white text, whichever reads better; the totals stay plain. The Waterfall view's three lists look like the Table and Aggregation views' tables: each framed, headed and set in the color legends' type, with a rule between items, every other one striped, and the chosen item tinted rather than filled in blue; the view scrolls only when the lists are taller than it. The Cluster Growth, Cluster Changes and Conflicts views' tables and Recall's list of stashes take the same type, and are framed as the Aggregation's is
- A saved session keeps the Table and Aggregation views' choices, each copy's its own: the Table's dataset, and for each dataset the columns checked and their order; the Aggregation's dataset, variables, Show, totals and column orders. A session saved with the old Aggregation view reopens it counting the nodes by cluster, as it did. The Table's columns can be narrowed by name with Find, and those listed checked or unchecked at once with Check all and Uncheck all; a WebMCP agent finds each column's checkbox by its field's name
- The page behind the views, and the bars between views side by side (or one above another), are the menu bar's and the network summary's color, so each view stands apart and nothing past them breaks from the bars around them. In dark the views still draw on pure black; only the page around them is the bars' dark gray, as the global timeline bar is

## 0.9.0 (2026-12-15)

- The demo session and the map's data (its outlines and names, and the cities, counties, ZIP codes and districts nodes are placed by) are fetched fresh whenever the network is up, and from the browser's saved copy only offline. A copy saved before the file changed was kept for good, through updates and a hard refresh, so a browser that had the demo before it was rebuilt kept loading the old one
- The search box is hidden until Edit > Find or Ctrl+F opens it, with the focus in it; its close button hides it again
- The map's note of how many nodes it couldn't place has a close button; dismissed, it stays hidden until it has something different to say
- Settings has Node Filtering and Link Filtering tabs in place of Filtering and Timeline: Node Filtering holds Filter Nodes, Minimum Cluster Size and the timeline; Link Filtering holds Filter Links on, Link Threshold (with the threshold sweep), Prune With and Tie Tolerance. The Show All Hidden button is gone: Clear Filters and a Minimum Cluster Size of 1 show the nodes again. Filter Links on and Link Threshold stay in view whatever the Minimum Cluster Size, where they used to hide while it was above 1
- The app is called MicrobeTrace Classic in its page title, About, license and help text, and its install name
- Settings no longer saves or loads palette files (Save Palette and Load Palette are gone); sessions still keep their colors and shapes
- The network summary (nodes, selected, links, clusters, singletons) is one line along the bottom of the page instead of a box over the network, so it takes less room and shows under every view, not only the network. It reads "n total nodes, n visible nodes, n singletons, n selected · n total links, n visible links · n clusters", and right-clicking it (or Shift+F10 on it) opens a menu that hides it or turns each figure on and off. View > Network Summary turns it on and off too; the network's image export writes it as a line of text at the bottom. While the network's layout spreads, it is fitted with a little more room round it, so its edges stay in view (Fixes #529)
- Offline, the View menu dims the views that aren't saved in the browser, and hovering over one says why, instead of an error when it is chosen; they can be opened again once the browser is back online (Fixes #532)
- Installing MicrobeTrace in Chrome shows screenshots of the app, one for desktops and one for phones (Refs #531)
- MicrobeTrace saves all of itself for offline use, not only the views opened once online: after it has started, it fetches the other views, their libraries and the map's outlines and names in the background (about 1.2 MB), and every view then opens without a network connection. The detailed map data and the places nodes are placed by are still fetched when first used, and with data saver on nothing more is fetched in the background. An indicator in the menu bar shows where the app runs from: the network (🖧), part of it from the browser's cache (⛁), or all of it (⛃); hover over it for how many files are saved (Fixes #531)
- The globe draws large networks about twice as fast (with 10,000 nodes and 70,000 links, a frame takes about 115 ms where it took 200 to 230), and switching between the flat map and the globe animates in twice as many frames with them, by working out which nodes and links are in sight and drawing their curves without d3's slower general-purpose code (Refs #533, Refs #534)
- The map's Jitter is a distance: the slider goes from 10 m to 1,000 km, each power of ten an equal step, with 100 m, 1 km, 10 km and 100 km marked under it and the distance shown beside it ("Up to 2.5 km"). Its first step moved nodes about 28 km and now moves them about 10 m, and a node moves the same distance on the ground at any latitude. A session that set the jitter in degrees gets about the same distance (Fixes #530)
- The map pans and zooms smoothly with large networks: with 10,000 nodes and 70,000 links a frame took about 7 seconds, and now takes about 50 ms. The nodes and links are drawn by the GPU, on a canvas of their own over the map, and each link is drawn on its own, which is ten times faster where there is no GPU (Fixes #528)
- The map can shade countries and US states by nodes per 100,000 people instead of their counts (Shading > Measure): the legend and a region's tooltip give the rate, the count and the population, which come from Natural Earth (about 2019) and the US Census Bureau's 2025 estimates, and a region with no estimate or under 100,000 people is left unshaded (Fixes #525)
- The map shades built-up areas faintly under its roads, shown by default, so a cluster is plainly in a city, and can show airports (crosses, named by IATA code) and ports (squares), both off by default, from Natural Earth's urban areas, airports and ports (public domain); they come with the detailed map data, adding about 12 MB to it (Fixes #524, Fixes #526)
- The Map has a Postcode field under Data, used with Country: a node's postcode is matched among its country's postcodes, ignoring case, spaces and hyphens (and a French CEDEX suffix), and a number that lost its leading zeros gets them back. The postcodes outside the US come with the detailed map data (116 countries, 1.04 million codes, from GeoNames, CC BY 4.0), and where only an area of a code is known (the outward part of a UK postcode, the Dutch four digits, Canada's FSA, the major codes of Brazil, Chile and China) a node is placed in that area; without the detailed data, only US ZIP codes are placed (Fixes #521)
- The Map has a District field under Data, used with Country, which places nodes in the second administrative level outside the US (districts, departments, municipalities, counties) in 133 countries, about 33,500 districts, from geoBoundaries (gbOpen, admin level 2): a name is matched ignoring case, accents and punctuation, and a word such as County or Municipio at either end, the State field tells apart districts that share a name, and a name that still fits two districts is left unplaced rather than guessed. Only countries whose licence asks for no more than attribution are included, and each one's licence and source are listed in `data/districts.json` (Fixes #522)
- The map's Outlines settings have a Labels row, with Countries, States and Seas checkboxes, all on by default: country and sea names show zoomed out, state and province names as you zoom in, each from the zoom at which there is room for it, and seas are in blue italic; a name that would overlap another, or a city's dot, is left out, and no names are drawn while the map moves (Fixes #523)
- The Map has a City field under Data, which places nodes by city name from `data/cities.csv` (31,820 cities from GeoNames, CC BY 4.0): a name is matched ignoring case, accents and punctuation, and the other names a city goes by; same-named cities are told apart by the node's State and Country or by what follows a comma ("Springfield, IL"), and a city is more precise than a county, state or country (Fixes #520)
- The map's States and Provinces settings are one, States, shown by default: it draws the US states at any zoom and, zoomed in where the detailed map data is installed, every country's states and provinces, in the same lighter line. Sessions that showed provinces show them still
- A new phylogenetic tree grows along its view's longer side: left to right in a view at least as wide as it is tall, top to bottom in a taller one. The layout is chosen once, when the tree is first drawn, and kept; a session that chose one keeps it
- Every setting's control starts out showing the setting's default, and a test checks that it does: the link length slider shows the length in use (its default is now 0, which is the same 50 px), and the polygon color, the tree's branch distance and label sizes, the link threshold and the cluster growth windows no longer show other values until their view has opened. The tree's layout, branch mode, label and tooltip variables and the Sequences cell size have defaults, so a session that doesn't set them no longer leaves their controls blank
- The flat map goes round instead of ending at 180°: drag past the Pacific and it carries on, places either side of the antimeridian (Fiji and Samoa) are fitted and linked together the short way, and it zooms out no further than the whole world, so no node is shown twice
- The map places nodes by county and ZIP code from the US Census Bureau's 2025 points (public domain), replacing files of unknown source: counties missing before (Baltimore city and Fairfax County, VA among them) are found, Shannon County, SD and Wade Hampton, AK still are under their old names, and Connecticut's planning regions replace its old counties. ZIP codes for PO boxes alone, single organizations and the military are no longer placed. The map no longer draws or shades counties, and a session that did opens unshaded; the county file is 126 kB instead of 2.8 MB
- The map's Cities show about four times as many places (about 33,000), with GeoNames' cities of 15,000 people or more added to Natural Earth's, and its Highways, now shown by default, show the major highways when zoomed all the way out, not only from a region's zoom in
- The map's United States projection (Albers USA, with Alaska and Hawaii inset) is gone: the map is flat or a globe. Sessions saved with it open flat
- Generate can make up data to go with its sequences, in generatedData.csv: demographics (as in the Bubbles demo), places (a city, state and coordinates, mostly those of the case that infected them) and dates (risk, exposure after the infecting case, interview, treatment), chosen by checkboxes under Generate or the generate_sequences tool's demographics, places and dates (Fixes #513)
- Bubbles grouped by a variable give each group room for its size, so one big group no longer covers its neighbours or traps their bubbles: bubbles pass through other groups on the way to their own, groups too big to sit side by side become bands across the view, the bubbles stay in sight, and each header stays over its group (Fixes #512)
- The loading dialog's double helix turns rather than slides: its base pairs, colored as random bases and their complements, stay in place while their ends follow the strands, with new bases each time it opens, and stand still with reduced motion (Fixes #514)
- A first visit downloads about a fifth less (399 KB instead of 492 KB over a slow connection) and the page is ready about half a second sooner: the published site's own scripts and stylesheet are minified, file by file (Fixes #421)
- Re-importing exported tables gives back what was exported: a node table's IDs are found by its `_id` column rather than its row numbers, the `'` that guards a cell against being read as a formula is removed again on import, and an all-gap sequence (a placeholder) is no sequence; the heatmap no longer exports an empty matrix before it has one (Fixes #180)
- In Safari (WebKit), File > Recall no longer reports a ResizeObserver error, and the tree view's ruler no longer logs an invalid width (Refs #177)
- Every app, worker and build script file is type-checked, not 14 of them (Fixes #433)
- Dialogs and menus are the browser's own `<dialog>` and popover instead of Bootstrap's: dialogs dim and lock the page natively, Escape closes each one (the license excepted) and the focus returns to what opened it, menus are no longer clipped by views, and the first download is about 13 KB smaller without Bootstrap's modal and dropdown scripts and Popper (Fixes #490)
- The Sequences alignment is drawn again, or says it could not be, when the browser silently drops its drawing under load and leaves it blank (Fixes #510)
- Switching the map's projection now animates (about three quarters of a second, instantly with reduced motion) (Fixes #506)
- The globe floats in black space, with a faint atmosphere glow, in the light and the dark theme; stars, the Sun and the Moon are not drawn yet (Refs #507)
- The map redraws far faster on the globe: with the counties shown it turns at about 15 ms a frame instead of 220, by projecting only what is in sight, simplified while it moves, and drawn in full once still; recoloring or selecting nodes no longer redraws the outlines (Fixes #508)
- Help explains why a tree of generated sequences colored by generation looks mixed (neighbor joining's root is arbitrary; Set As Root on generation 0), and new tests check the tree against the true genealogy and the drawing against the tree (Fixes #496)
- Zoomed in, the map draws finer coasts and borders and, as its Outlines settings choose, provinces and states worldwide, cities, rivers, highways and railways, loading only what is in view; the data comes from Natural Earth (public domain) with the releases and the published site, and the countries and states are now Natural Earth's too, under their old names as well (Fixes #504)
- A Recall list left open in one tab now updates when another tab stashes or deletes a stash (Fixes #494)
- Numbers and dates on screen are written in the browser's language (1.234 in German) by one shared formatter, `src/format.js`; saved files and tool results are unchanged (Fixes #492)
- Changing the interface theme crossfades (a view transition) where the browser supports it, and not when the system asks for reduced motion (Fixes #491)
- Views fit the width of their own panel, not the window: in a narrow panel (even in a wide window) toolbars wrap, legends and keys stay inside the view, and some labels shorten (Fixes #489)
- Where the page is cross-origin isolated, the allele-profile distance workers read one shared copy of the profiles instead of one copy each: about 215 MB less memory for 10,000 isolates over 3,000 loci with 8 workers (Fixes #500)
- In Chromium browsers, File > Save writes the session back to the file it was saved to or opened from, File > Save As chooses another, and the installed app opens sessions and data files from the desktop; other browsers download as before (Fixes #493)
- A large added file's text is no longer kept on the page once launched (a 200 MB FASTA's session uses about 190 MB less); a save or stash reads it again from the file (Fixes #502)
- A tree's zoom transition still running when the view closed no longer throws an SVGLength error (Fixes #498)
- File > Save with Compress writes a gzip (`.microbetrace.gz`) with the browser's own compression, so it no longer loads the spreadsheet library and is about 4 times quicker; stashes are stored compressed too. Older .zip sessions, plain files and stashes still open, and a gzip that would inflate past 256 MB is refused (Fixes #483)
- Count metrics (SNPs, transitions, transversions, allele differences) are kept on disk as 16-bit integers, half the size of Float32 and read back exactly; other metrics and stores written earlier are unchanged (Fixes #501)
- The page is cross-origin isolated (server.js sends COEP; on GitHub Pages the service worker adds COOP, COEP and Permissions-Policy from the second visit), so the distance workers share the sequences instead of each getting a copy (Fixes #481)
- Adding a large file no longer holds the page: its text is read in slices, its kind found in a worker, and the parsers' workers read the file itself rather than a copy of its text (Fixes #482)
- The browser enforces that no HTML or script URL is made from a plain string (Trusted Types): the app's markup comes from one small policy that puts loaded values in as text (Fixes #486)
- The date-column warning is built from elements, with field names as text; toasts no longer take HTML (Fixes #495)
- server.js sends Cross-Origin-Opener-Policy, a Permissions-Policy that turns off unused browser features, and frame-ancestors and worker-src in the CSP (Fixes #487)
- The page's own markup carries no inline styles (spacing and layout are classes in main.css), ready for a style-src without 'unsafe-inline' (Refs #488)
- A Nexus or Microreact file that holds several trees has a Tree menu in the Files view (the first and last few of a long posterior, with a box for any tree's number); the choice is saved with the session and set by update_pending_file (Refs #316, #310)
- Allele profiles' distances are stored in the browser too: with Keep Links: Within Link Threshold, raising the threshold shows more allele links without reloading, and loading the same profiles again skips comparing them (Refs #468, #305)
- The first visit downloads 36 KB less (gzipped): the readers of the newer file formats, their exports, the allele distances and the stash store load when first used, and are then kept for offline use (Refs #421)
- Each release has a ready-made `microbetrace-<version>.zip` and `.tar.gz` build attached, and master builds are workflow artifacts, so a static host needs no npm (Fixes #394)
- The Heatmap has an Order setting (as loaded, by cluster, by tree, by similarity) so close nodes sit together, and a Variable setting to colour any numeric link field, not only the network's distance; exports follow both (Fixes #375, Fixes #376)
- Generated sequences evolve from one another, each descending from an earlier one, and record their true `parent` and `generation`, to compare with the inferred tree (Fixes #472)
- Generating sequences runs in the background, showing its progress on the button: 50,000 no longer freeze the page for over a second (Fixes #473)
- GrapeTree MSTree Newick files (`.mstree`, a name with "mstree" or "grapetree", or the GrapeTree MSTree kind) load as a network: each branch is a link with its length as the distance, not a patristic path sum; GrapeTree profile files (header starting with `#`) are read as allele profiles (Fixes #312)
- PHYLOViZ profile files (tab-separated, keyed by ST, even with only seven loci) are read as allele profiles, and a PHYLOViZ auxiliary file keyed by the same ST adds columns to the nodes (Fixes #311)
- The Files view reads VCF files (`.vcf`, `.vcf.gz`): each sample becomes a node with a pseudo-sequence over the SNP sites, compared with the SNPs metric; indels and filtered sites are skipped and counted (Refs #306)
- The Files view reads GraphML (`.graphml`), GEXF (`.gexf`) and GML (`.gml`) networks from Cytoscape, Gephi, NetworkX and igraph: nodes and their attributes become nodes with fields, edges become links (an edge `weight` or `distance` is the distance, and direction is kept) (Fixes #306)
- Allele profile tables (cgMLST/wgMLST from chewBBACA, BioNumerics, SeqSphere, EnteroBase or PubMLST) load in the Files view, and isolates are linked by the number of loci that differ, with their missing-call codes skipped pairwise or counted, so thresholds and clusters work in loci (Fixes #305)
- Microreact projects (`.microreact`) load in the Files view: their embedded data tables become nodes and their first tree the Newick tree; tables and trees given only by a URL are skipped with a warning (Fixes #310)
- The Files view reads GenBank (`.gb`, `.gbk`, `.gbff`) and EMBL (`.embl`) files: each record becomes a node with its sequence and the fields of its source feature (host, country and region, collection date, latitude and longitude, strain and so on) (Fixes #308)
- The Files view reads Nextstrain Auspice JSON (version 2, from `augur export v2`): the tips become nodes with their metadata (country, clade and so on), `num_date` also gives a `date` for the Timeline, and the tree, with branch lengths from the divergence, loads for the Phylogenetic Tree view (Fixes #309)
- The Phylogenetic Tree, Sequences and Heatmap views export Nexus (TAXA with TREES, DATA or DISTANCES blocks, names quoted as Nexus needs; missing or saturated distances written as "?" and flagged) (Fixes #315)
- The Files view reads Nexus files: the first tree (with its TRANSLATE table, and BEAST or MrBayes tip values as node columns), the alignment and the distances, in one file (Fixes #316)
- MEGA files (`.meg`, `.mega`, `.mas`: sequences or a distance matrix) load in the Files view, and the Sequences view's MEGA export now writes the `#mega` header and a title, so it reads back (Fixes #303)
- The network exports as GraphML from its Export dialog: the visible nodes and links, with their fields typed for Cytoscape, Gephi, yEd and NetworkX, named by their IDs, with the distance, and optionally the layout (x, y, color, size) and sequences (Fixes #314)
- The Heatmap exports its distances, and the Sequences view its alignment, as PHYLIP (relaxed or strict names, square or lower-triangular matrix); names PHYLIP readers could not take are changed and listed, and nan or inf distances are written as such and flagged (Fixes #313)
- The Files view reads PHYLIP alignments (sequential or interleaved, strict or relaxed names) as sequences and PHYLIP distance matrices (square or lower triangle) as distance matrices (Fixes #304)
- The Files view previews a file's first rows, and an Excel workbook with several sheets has a Sheet menu (hidden and empty sheets are skipped and named; the choice is saved with the session) instead of always reading the first (Fixes #292, #307)
- With Keep Links: Within Link Threshold, every distance is stored in the browser's private file storage, so raising the threshold shows more links without reloading, and loading the same sequences again skips computing them (Fixes #468)
- Stashes and autostash keep a dataset's sequences once, in the browser's private file storage, so stashes are smaller and autostash no longer copies the sequences each minute; saved files still hold everything (Fixes #469)
- Tie Tolerance shows the value actually used (default 1e-8, not 0.001); its slider now spans 10^-10 to 10^2 (Fixes #463)
- Turning on alignment now changes the distances: links, clusters, the tree, the Sequences view and FASTA export use the aligned sequences, not the ones as loaded (Fixes #462)
- Undo and redo (Edit menu, Ctrl+Z, Ctrl+Shift+Z or Ctrl+Y; Cmd on a Mac) for changes to settings and to the selection, up to 100 steps; loading data is not undoable (Fixes #457)
- Settings, Styling has Save Palette and Load Palette: a palette file holds the colors and shapes of each value (no data) and applies them to another dataset by value name (#451)
- Settings > Filtering has a Threshold Sweep: a chart and table of links, clusters, the largest cluster and singletons over a range of thresholds, with the current one marked, click to use one, CSV export, and a `get_threshold_sweep` WebMCP tool (Fixes #452)
- Settings > Filtering > Filter Nodes hides nodes by their values (is, one of, a number range, a date before or after, contains), combined with all or any, in every view and export, as chips with counts; WebMCP's set_node_filters and clear_node_filters set them (Fixes #456)
- New Cluster Changes view: compare this session's clusters with an earlier run's (a session file or a stash, read beside it) to see which are new, grown, shrunk, merged, split or dissolved, color the network by the change and export the table; WebMCP's compare_clusters does the same (#454)
- File > Save can write an analysis report: one page, ready to print to PDF, with the data files' sizes and SHA-256 hashes, the parameters, versions, counts, pictures of the views on screen and a log of how the network was made, which is now saved with the session (Fixes #453)
- The Graph view zooms and pans again in scatterplots and line plots (wheel, drag, + and - and the arrow keys, toolbar buttons with a reset); line plots zoom along the x axis only, and the SVG and PNG exports show what is on screen (Fixes #450)
- The search box takes text literally unless the new regex button is on, WebMCP's regex guard also refuses repeated groups with overlapping alternatives, zip files that would unzip to far too much are refused, and WebMCP can only be turned on by a user gesture, with results labelled as untrusted data (Fixes #402, #404, #405)
- File > Share Without Identifiers makes a session, node list or link list with random pseudonyms for IDs, chosen dates cut to a month or year and chosen columns left out, with a separate key file; it says it is not anonymisation (Fixes #458)
- Views and WebMCP share one node lookup, click selection, HTML escape and search function, and read settings through the store; a too-large save's message is no longer shown escaped (Fixes #437)
- A Cluster Growth view lists each cluster's size, first and last dates, members in the last 12 and 36 months (windows and reference date are settings) and growth per year, flagged by criteria you set (not an official classification), with a WebMCP get_cluster_growth tool (Fixes #455)

### Map and link notes

- The Map finds location columns by name and by their values (zip, lat/long, county, state, country, with variants) and uses them when none is chosen, so the demo shows a map (#425). Links with no distance get a dismissible note beside the link threshold instead of a toast (#426).


- The network, graph, sankey, tree and waterfall draw on the theme's background; Settings, Styling has a Light, Dark or System theme choice kept in this browser; an old session's saved white stays white (#427). Legend headers clear of their options button and the network toolbar, Save's Format menu in full, and Gantt labels at 12 px with scrolling rows (#428, #429).

- Closing a view frees its memory (about 0.1 to 0.4 MB a view before) and stops its observers and timers; a view brought to the front draws once, not twice; WebKit no longer reports a ResizeObserver loop error (#418, #419, #431).
### Safety on shared origins

- Delete everything removes only what MicrobeTrace keeps, not other sites' storage on the same origin (#397). Accepting an update reloads only that tab; others get a notice (#438). The app refuses to run in another site's frame (#401). The README and Stash dialog now name the shared-origin risk to stashes (Refs #396).


- Distance matrices with two different values for a pair keep the smaller and say so; decimal commas and Inf are read; a warning for near-empty sequences in resolve mode; singleton counts ignore links to hidden nodes; HIV-TRACE export counts only real clusters (#411, #413, #422)

### Saving

- **Sessions of thousands of sequences save, stash and autostash.** Computed distances are saved as one compact triangle per metric rather than a link object per pair (2,000 sequences: 20 MB instead of 411 MB, in 0.03 s instead of 2 s; 5,000 sequences, which failed, now save as 89 MB). Such files need this version to open; older files still open. A session too large to save says so, and autostash no longer reads the layout back from the GPU every minute. (#414)

- Years (2020) and yyyymmdd dates (20200314) in CSV files are read as dates, not as moments in 1970 (#407).
- ZIP codes and other codes keep their leading zeros, ZIP and county codes that lost them still find their places, and the Map says how many nodes it couldn't place (#410).
- A FASTA header's first word is the sequence's ID and the rest its `description` field, which FASTA exports write back (#412).

### Documentation

- The help wiki is rewritten for this version (#448): pages for every view and file format, the link threshold, alignment and the ten distance metrics, with the pages for removed features deleted. The Help menu's Troubleshoot Caching link, and the README's links for citing, deploying and developing, now reach pages that exist. The README's DOI badge cites the published paper rather than the preprint.

### Performance

- A load with more than 200,000 links within the threshold asks before drawing them: lower the threshold to one it suggests, or draw them all. A million links used to freeze the page for 15 to 35 seconds with no warning. (#423)
- Opening the Heatmap (or any view with a screen-reader summary) no longer builds an object for every pair of nodes; at 10,000 sequences that crashed the tab. (#460)
- A first visit downloads less and is ready sooner on a slow connection: the version is written into the page instead of fetched, the Files view's HTML is preloaded, and the service worker installs after the page has loaded and reuses what the page downloaded instead of fetching it all again (#421).

### Reliability and performance

- The network's layout stops once it has settled (or after 30 seconds), and its positions are read back from the GPU only when they have moved; it read them every 0.7 s for as long as the layout ran, which never ended at a few thousand nodes and slowed the page and every other view (#415).
- A run of threshold changes (the arrow keys or the spinner) redraws the network at its first and last change, not at every step (#416).

### Build, deployment and project

- `FORCE_HTTPS` no longer redirects forever behind a proxy that sends only `X-Forwarded-Proto`; new `TRUST_PROXY` and `CANONICAL_HOST` settings, and the `express-http-to-https` dependency is gone. The server answers errors with their own status (a bad `Range` is a 416) and shuts down on SIGTERM. The CSP in `index.html` now matches the server header. (#400, #442, #406)
- The GitHub Pages deploy builds the site in one job and deploys it in another, as GitHub's starter workflow does. In one job the deploy sometimes ran before the uploaded site could be found, and re-running it failed on a second copy; 4 of the last 13 deploys failed this way, the 0.8.0 release's among them.

## 0.8.0 (2026-11-30)

### Analysis

- Genetic distances agree with HIV-TRACE's tn93 in every ambiguity strategy (bx-distance-models 0.2.0). GapMM weighs a gap facing a base as one site, not 4/3 (#282), and works with every distance metric. MicrobeTrace no longer loads tn93.js.
- **Sequences with N are farther apart under Average, the default ambiguity strategy.** N and ? now count as any base when resolving or averaging, as tn93 does, instead of being skipped: under Average an N facing a base is three quarters of a mismatch, and under HIV-TRACE -g it counts toward the ambiguity fraction. Resolve barely changes (an N facing a base is a match, where it used to be left out). On the test data (300 sequences, most with a few N), TN93 links within 0.015 fall from 466 to 289 under Average and from 483 to 453 under HIV-TRACE -g. Resolve gives nearly the same links as before.
- Building a tree from distances takes less than half as long, with patristic 0.7.1 (it is the same tree). (#360)
- Inferring links' directions works again: since TidyTree 0.8 no link was ever turned around, as the tree was lost on its way to the worker. Sizing the tree's leaves by Representing works again too. (#360)
- **The tree no longer treats a pair with no distance as identical sequences.** A pair with no link between them, or with nothing to compare, counted as distance 0, and a saturated (infinite) distance made the tree join the wrong sequences or fail. Both are now put twice the largest distance apart, further than any measured pair, and a warning says how many pairs that was, with an example. With no finite distance at all, the tree says there is nothing to build from. `get_tree` returns the same warning. The Heatmap shows saturated distances in its highest color, not as missing. (#368)
- Trees thousands of levels deep (unbalanced trees of 2,000 or more sequences) can be drawn and used to infer directions; they used to overflow the stack on their way to or from a worker. (#369)

### Files and sessions

- A Newick tree loads together with a FASTA file of the same IDs; it used to fail with "source.add is not a function". When one file can't be read, the load is reported as failed only after the other files have finished.
- Newick trees can have quoted labels, and comments in square brackets are skipped. A malformed tree fails to load, saying what is wrong with it and where, rather than loading as some other tree. Very deep trees no longer overflow the stack when they are read. (#360)

### Views

- **One Graph view replaces the Histogram, Scatterplot and Epi Curve.** It draws nodes, links or clusters as a histogram, a bar or column chart, a line plot of counts, a scatterplot, or wind roses (columns around a center, one rose for each value of a variable), in the colors of the node or link legend. A variable of dates is counted by day, week, month or year, as the Epi Curve was. What can't be placed (undated nodes, missing or infinite distances) is left out, and the graph says how much. Saved sessions open a Graph for each of the old views they had, with its settings. (#366)
- **More than one of a view can be open**, each with its own settings: choose it again in the View menu. Files, Conflicts and the Network still open once. (#365)
- Epi Curve's brush is gone. To show the nodes up to a date, use Timeline in Settings. A saved session whose brush hid nodes opens with the timeline at that date. (#366)
- Flow Diagram is now called Sankey Diagram. (#363)
- The Graph, Heatmap and Sankey Diagram are drawn with d3. Plotly, the app's largest library (1.8 MB), is gone, and with it zooming and panning in these charts. (#363)
- The Clusters dataset works in Crosstab and Aggregation again.

### Maps

- **One map, drawn with d3, replaces the Map, Choropleth and Globe views.** Its Projection setting draws it flat, as the United States (with Alaska and Hawaii inset) or as a globe, which turns when dragged and is shaded to look round. Shading (under Layers) colors countries, states or counties by how many nodes each holds, counted by the Country, State or County field on the Data tab, under a legend. The arrow keys pan (or turn the globe), + and - zoom, and there are Zoom In and Zoom Out buttons. Sessions that had the globe or the choropleth open the map in that mode, with their settings.
- The map works offline and asks nothing of any other server: the street and satellite background tiles are gone, and the page's security policy allows no other hosts. Leaflet, its marker clusters and the `map` bundle are gone; nodes at the same place can still be spread apart with Jitter.
- `data/stars.json`, the globe's star background, of unrecorded source and licence, is gone.
- A GeoJSON file that can't be read says so, rather than failing silently.

### Removed

- PDF export from the Aggregation and Crosstab views. CSV and Excel export remain, and the browser can print a view to PDF. The 1.9 MB `pdfmake` bundle and its dependency are gone.
- Style-only files (`.microbetracestyle`): the Save dialog's "Style only" format, Settings > Styling > Apply Style, and the WebMCP `apply_style` tool. A saved session already holds its style.
- The Window menu (Reload and Toggle Full Screen), which did what the browser already does.
- Placing nodes on the Map and Globe by census tract, and `data/tracts.csv` (2.5 MB, of unrecorded source and licence). ZIP codes still work.
- Default settings that nothing read: the `physics-tree-*` settings of a view that no longer exists, and the old `tree-layout-*`, `tree-labels-*` and `tree-mode-*` switches.

### Reliability and performance

- **Exported SVGs and images keep their styles.** The export copied only the page's `body` rule (as a rule for text, with layout properties and unresolved CSS variables) and dropped every rule for the view's classes and elements, so legend and statistics tables lost their borders and spacing. It now copies the rules that apply to the view, matched by whole selector, with the page's CSS variables and font written into the file. (#383)
- Network exports carry only the legends and statistics shown on screen, without the panels' buttons and drag handles. The empty node colour table no longer shows as a sliver when the nodes have no colour variable. (#387, #388)
- Exporting an SVG leaves the view as it was. Views that export the SVG on screen kept each export's styles, so every later export repeated them. (#389)
- The HIV-TRACE export writes each cluster's size; it wrote `null` for every cluster. (#382)
- While the timeline is on, every node and link value gets a colour. A value missing from the colour table, as a link value often was, had none. (#384)
- A link field named like a JavaScript object property (`constructor`, `toString`) is no longer taken for a computed distance metric. (#386)
- The WebMCP `set_timeline` tool says the timeline isn't drawn yet instead of failing with a TypeError, and refuses a call before changing anything; the timeline tools report no dates, not 1970, until the timeline is drawn. (#385)
- The page loads faster. Its startup scripts are 1.6 MB instead of 4.9 MB: the spreadsheet, table, Plotly, map, tree and alignment libraries load the first time a feature needs them. (#324)
- The service worker stores the app's shell when it is installed, and the other files (the other views and the libraries) the first time they are used, so a first visit downloads less. Whatever has been opened still works offline. (#343)

### Build, deployment and project

- The page no longer sends itself to HTTPS from a script (`src/https.js`). GitHub Pages redirects on its own, and on the Docker image the script sent a page opened from another machine (`http://192.168.1.10:5000`) to the same host on port 443 with nothing there, losing the `#hash` on the way. Behind a proxy that terminates TLS, set `FORCE_HTTPS=1`, as before.
- Removed what nothing used: `img/Molecule.svg` and `img/favicon-16x16.png` (the service worker cached them at install), the `@eslint/js` dev dependency, and `docs/testingDoc.xlsx`, a manual test checklist from 2020 that the E2E tests replaced.
- `server.js` chooses between the `.br` and `.gz` copies itself, and the `express-static-gzip` dependency is gone. Compressed demo sessions, Newick trees and FASTA files are sent as `application/octet-stream`, not with the invalid header `Content-Type: false`; the client's `q=` values are honoured; and the development server no longer walks the whole repository (`node_modules` included) at startup looking for copies it never has. The GitHub Pages deploy leaves the copies out (`build-site.js --no-compress`), since Pages compresses on its own: they made its upload 45% bigger. (#350)
- The bundles' file names carry a hash of their content (`bundle.table.1a2b3c4d5e.js`), and the server sends those with `Cache-Control: immutable` for a year, so a browser that has them does not ask again. Every other file is still revalidated on each load. An update to the app fetches only the bundles it changed: the service worker keeps the rest. Hosted on GitHub Pages, the bundles get Pages' own, shorter caching (about ten minutes), as Pages sets its own headers. (#355)
- The bx-distance-models WebAssembly build comes from npm (0.2.1) like the other libraries, so all of `vendor/` is built and none of it is committed. `scripts/build-bx.sh` is gone. The engine is the same build as before, byte for byte. (#335)
- `dist/`, `vendor/`, `fonts/` and `sw.js` are no longer committed: CI, the Pages deploy and the Docker build bundle them from the lockfile, and `npm start` does when they are missing. A copy of the repository needs `npm ci && npm run bundle && npm run cache` before it can be deployed. (#325)
- `npm run bundle` is a Node script (`scripts/bundle.js`) instead of bash, so the bundles build on Windows. (#328)
- The core of the app (`src/common.js` and the files split from it, and the settings, events, graph, nodes, dates and database stores) loads as native ES modules, with no build step. The file loader and the network view are broken into named functions. (#323, #240)
- Views are ES modules loaded with `import()`, each exporting `mount`. File formats are one module each in `src/formats/`, WebMCP tools one file each under `src/webmcp/`, and the session's data is written through `MT.session`, which emits `session-data-change`; a lint rule rejects direct writes. (#337, #338, #339, #340)
- The page script (`src/index.js`) and the WebMCP core (`src/webmcp.js`) are ES modules too, and the leaf modules no longer set themselves on `globalThis`: everything that uses one imports it. Only the page's `MT`, `session`, `temp` and `layout`, the libraries from the bundles, and `MTWebMCP` (a public entry point for scripts) are globals. (#358)
- `createMT` builds `MT` for the page and for the tests, which import it instead of running the code in a `vm` context. `test/app-files.js` is gone. (#341)
- Bundles are built by esbuild from entry modules in `scripts/entries/`, and are rebuilt when a hash of their inputs changes, not when file times change. The Docker build installs dependencies once and prunes the dev dependencies before it finishes. (#342, #344, #345)
- Unit tests cover 81.6% of lines, up from 62.6%, and CI fails below 80%. The WebMCP query, style and session tools now run against a real `MT` in Node, as do `colors.js`, `export.js` and `links-clusters.js`. The bugs the new tests found are `todo` tests until they are fixed.
- ESLint reports no warnings: `no-unused-vars` and `eqeqeq` are errors, and `npm run typecheck` runs tsc over the JSDoc-annotated modules in CI. (#346)
- The Docker image sends files compressed. `server.js` only serves `.br` and `.gz` copies made in advance, and the image had none, so it sent every file in full (593 KB for `bundle.primary.js`, 157 KB as Brotli). `scripts/build-site.js` now writes the copies, so every built site has them. `npm run compress`, `npm run clean` and the `gzipper` dependency are gone, and `npm run build` runs `bundle`, `cache` and `site`. (#350)

## 0.7.1 (2026-11-20)

### Analysis

- Smith-Waterman alignment is much faster (bioseq 0.2.0), and has a Band Width setting: how far a gap may shift a sequence against the reference. A narrower band is faster; a blank band compares every position.

### Views and interface

- Links can be told apart by dash pattern as well as color (Dash By), and node shapes are suggested when a color variable has many values. (#294)
- In the network, G selects the focused node's neighbours and takes in one more link each press; Shift+G adds them to the selection. (#295)
- The tree, heatmap and sequences views compute in the background, with progress and a Cancel button. (#293)
- Toggle buttons work and show their state without a compatibility script, and the network's pin button shows when an AI agent pinned the nodes. (#326)

### Files and sessions

- A file cut off mid-row keeps its header, instead of reporting that no columns were found. (#172)
- A distance matrix with a repeated ID, or cut off before a node's row, is refused with a message naming the ID. (#172)
- The loading log says correctly that a repeated ID keeps its first row's values. (#172)
- Sequences that differ only in letter case are no longer reported as conflicting between files.
- The demo session uses the current field names and has all 88 nodes, and the demo files agree on their IDs. (#297)

### Reliability and performance

- The timeline no longer stops with an error when a variable's color table isn't cached. (#243)
- Changes the timeline and the color tables make to settings reach the views that follow them. (#327)
- WebMCP tools refuse arguments that don't match their schema before they run or ask you to allow them, and no longer depend on the page's markup. (#176, #242)
- Timing messages are printed only when debugging is on. (#239)

### Build, deployment and project

- ESLint runs in CI, and the code has no undefined names. (#243)
- `src/common.js` is split by subject into seven scripts. (#240)
- The unused triangulation and patristic-matrix workers and other dead code are removed. (#238)
- Unit-test coverage is reported in CI, and there are more tests for malformed input and the workers. End-to-end tests wait on page state instead of fixed delays, and fail on failed requests. (#170, #172, #175, #178)
- TidyTree 0.8.1 fixes the bugs that local patches worked around, and the d3 and Bootstrap compatibility shims are gone. (#326)
- Dependencies are updated, and `AGENTS.md` files describe the codebase for coding agents.

## 0.7.0 (2026-11-19)

Changes since 0.6.2 (June 2020).

### Analysis

- Distances are computed by bx-distance-models, a WebAssembly engine. The metrics are TN93, TN92, K2P, JC69, SNPs, Hamming, p-distance, transitions, transversions and the Ts/Tv ratio, each with its own default threshold. (#119)
- Several metrics can be computed for the same sequences, and links can be filtered on any of them, each with its own threshold. (#163)
- Ambiguous bases can be averaged, resolved, skipped, or handled as HIV-TRACE does with `-g`. (#119)
- Alignments use a consensus built from the loaded sequences as the default reference, instead of HXB2. (#322)
- The phylogenetic tree can be built from a Newick file. (#100)
- Results that could be wrong without telling you are fixed: TN92 and GapMM are corrected, and the app reports problems rather than hiding them. (#279, #285, #288)

### Views and interface

- The 2D network is drawn on the GPU with cosmos.gl and is now called Network. The Pixi and 3D views are removed. (#121, #130)
- Views open on what the data offers, at sizes that fit, and are framed to their data. (#145, #160)
- The Conflicts view shows where files disagree about a node, and lets you choose which value to use. (#148)
- Each file's node values are kept, and the file nearest the top wins where they disagree. Where values came from is saved with the session. (#146, #147)
- The network pauses while another view is in front, and redraws once per change. (#164)
- The WebMCP tools let AI agents use MicrobeTrace's features in the browser. It is off by default and applies to the current tab only. (#168, #285)
- The interface uses Bootstrap 5, Bootstrap Icons and golden-layout 2. Map base layers come from CARTO and Esri ArcGIS. (#123, #124, #140)
- The interface follows the system's dark mode. (#159)
- Menus, dialogs, controls, labels, dates and sequences are cleaned up, and several interface bugs are fixed. (#141, #143, #144, #150, #151, #155, #156, #157, #161)
- The floating panels stay in the view in front of them, without overlapping. (#142)
- The network can be reached from the keyboard. (#285)

### Accessibility

- Controls and dialogs have names, settings panes' tabs are wired to their panels, and faint text is darker. (#162)

### Files and sessions

- Sessions are versioned and validated before they replace the current session. A file that isn't a session leaves your work as it is. (#289)
- Stashes are committed, and recovery is offered after a failure. (#289)
- Empty files no longer hang the loading dialog, and a failed worker reports its error. (#289)
- Tables and aggregations sort, show their defaults and name their columns clearly. (#161)

### Reliability and performance

- Large datasets load and redraw faster: one redraw per change, with a benchmark that sets budgets. (#164, #300)
- Stashed sessions are committed as they are saved, and recovery is offered after a failure. (#289)

### Security and privacy

- Loaded data is written as text, not markup. (#280)
- The Content-Security-Policy no longer allows `unsafe-inline`, and the server serves only an allowlist of files. (#299)
- The app works offline through a service worker, which tells you when a new version is ready. (#194)

### Build, deployment and project

- Node 26 is used in CI, the Pages deploy and the Docker image. (#287)
- The Pages deploy publishes only the files the app loads. (#287)
- Bundles are reproducible: CI rebuilds `dist/` and `vendor/` from the lockfile and fails if they differ. (#200, #287)
- Every pull request runs the unit tests, the bundle check and the Playwright end-to-end suite. (#127, #284)
- The project is licensed under Apache-2.0. (#287, #290)
- The Docker image runs as an unprivileged user and serves the same files as the Pages site. (#299)

### Earlier changes (2020 to 2021)

- A global timeline in the settings, and polygons drawn from convex hulls. (#44, #253)
- Flow diagram variable names, Greenland on the map, patristic matrices on large trees, and files without sequence information. (#181, #247, #250, #249)
- Stashing is fixed. (#254)
- Offline help was removed in favour of the wiki. (2020)

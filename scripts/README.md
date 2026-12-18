# Scripts

_A directory for build scripts_

...Because I don't like writing Makefiles.

- [`bundle.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/bundle.js) -
  Takes all the JS and CSS dependencies and packages them into bundle files (see
  the contents of
  [`dist/`](https://github.com/aaboyles/MicrobeTrace/tree/master/dist)). Each script
  bundle is built by esbuild from an entry module in
  [`entries/`](https://github.com/aaboyles/MicrobeTrace/tree/master/scripts/entries)
  (`primary.js` for what the page needs at once, and one for each lazy bundle: `xlsx`, `table`, `sankey`, `tree`, `alignment`): it imports the npm packages and assigns the
  globals the app's modules read (`d3`, `bootstrap`, ...), so to add a
  library you import it there. Stylesheets are still
  joined and minified with cssnano.

  Each bundle is written as `dist/bundle.NAME.HASH.js` (or `.css`), where `HASH` is the first ten
  hex digits of the sha256 of its content, so a name always means the same bytes and a browser can
  keep it for good (#355). `dist/bundles.json` maps each name to its files, which `MT.loadLibrary`
  reads. `bundle-names.js` does the naming and writes that manifest, and removes any generated file
  the build no longer makes. The committed `index.html` names the page's bundle by its plain name
  (`dist/bundle.primary.js`), which is not built: the development server and the published site
  both serve it with the hashed names (`withBundleNames`), so the page loads the same files in both.

  It also writes `dist/versions.json` (via `write-versions.js`), which records the
  version of every library in `dist/` and `vendor/`, and `inputsHash`, a hash of
  everything the build reads besides `node_modules` (`inputs-hash.js`: the lockfile, the
  build scripts and the entry modules). Run it with `npm run
  bundle` after `npm ci`, then `npm run cache`. The output (`dist/`, `fonts/` and `vendor/`)
  is not committed: CI, the Docker build and the Pages
  deploy build it. It is plain Node, so it runs on Windows as well as Linux and macOS (#328).

  What it writes to `vendor/` (#335): the libraries that can't go in a bundle. The workers are
  module workers (#334), so the ones they `import` are ES modules: `bioseq.mjs` and `patristic.mjs`
  are those packages' own ESM builds (copied without their source map comments), and
  `papaparse.mjs` wraps Papa Parse, which ships only as UMD, in a module with a default export.
  `bx_distance_models.mjs` and `bx_distance_models_bg.wasm` are
  [bx-distance-models](https://github.com/AABoyles/bx-distance-models)' `--target web` build, copied
  from its npm package: the WebAssembly engine `workers/compute-links.js` uses for every genetic
  distance (TN93, TN92, K2P, JC69, SNPs, Hamming, p-distance, transitions, transversions and the Ts/Tv
  ratio). It implements every ambiguity mode of HIV-TRACE's `tn93 -a`, and its `-g` maximum
  ambiguity fraction. Its corrected distances can exceed 1, or be `Infinity` when the model saturates,
  and a pair with no comparable sites is `NaN`: consumers of distances have to tolerate both. Call
  its default export, `init({ module_or_path })`, first: with the `.wasm`'s URL in a browser (what
  `compute-links.js`'s `load()` does) or its bytes in Node, which can't fetch a `file:` URL (the tests
  do). `cosmos.min.js` is [cosmos.gl](https://github.com/cosmosgl/graph) (`@cosmos.gl/graph`), built
  by esbuild with one patch, from [`patch-cosmos.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/patch-cosmos.js),
  that starts watching its canvas's size outside a ResizeObserver callback (WebKit reported the
  observation made inside one as an error, #431); `components/network.js` adds a script element for it the first time a network
  view opens.

  Each `patch-*.js` is an esbuild plugin made by
  [`patch-plugin.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/patch-plugin.js). A
  patch fails the build if its text is not where it expects, and `bundle.js` also fails it if the
  patch matched no file at all, as when a dependency moves the file it patches (#610).
  `GENERATED_FILES` in `bundle.js` lists what it writes into `vendor/` and `fonts/`; a file there of
  the same kind that the build no longer makes (a library dropped or renamed) is removed, since
  `build-sw.js` and `build-site.js` serve and precache every file in those directories (#610).

- [`ensure-built.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/ensure-built.js) -
  Run by `npm start`, `npm test`, `npm run coverage` and the Playwright web server: runs `bundle.js`
  if the `inputsHash` in `dist/versions.json` differs from the current one (file times are not
  used, since a checkout changes them, #345), or if a bundle named in `dist/bundles.json`, `fonts/` or
  `vendor/cosmos.min.js` is missing, then `build-sw.js`.

- `npm run build` runs `bundle`, `cache` and `site` in that order.

- [`build-sw.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/build-sw.js) -
  (`npm run cache`) Writes `sw.js` (not committed) from
  [`sw.template.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/sw.template.js),
  filling in the precache list and cache name from the files that exist, so run it after
  `bundle`. The service worker's own code lives in the template. Only the app shell is
  precached (`shellList()`: `index.html` and what it loads, the modules those import, the
  primary bundle, the Files view, workers, vendor, fonts and images, #343, and the global dialogs in
  `src/fragments/`, which open offline as they did when they were part of `index.html`, #663). The rest of the app
  (`backgroundList()`: the other views, the lazy library bundles, cosmos.gl and the map's
  boundaries in `data/`) is fetched by the worker once the page has started and asks, so every
  view works offline, and the menu bar shows how much is saved (#531). Files in neither list (the
  map's places in `data/`, the detailed map data in `geodata/`, the install icons) are cached the
  first time they are fetched. A new file of the app goes in the background list unless
  `NOT_BACKGROUND` names it. `VIEWS` lists each view's files past the shell (`viewFiles()`: its markup and
  module, what it imports, its libraries' bundles and the scripts it loads), so that offline the
  worker can tell the page which views it can open, and the View menu marks the rest (#532).
  The cache name hashes all of the app's files, so a changed view is a new version too. It hashes the
  files as they are in the repository, which is what `npm start` serves. The published site is different
  (below), so `build-site.js` renders its own `sw.js` from the published bytes (#607).
  The precache lists the bundles by their hashed names, and `BUNDLES` lists this version's bundles:
  on an update the new cache takes a bundle an older cache has, rather than fetching it again (#355).
  The install revalidates the shell (`cache: "no-cache"`) rather than fetching it again, and the page
  registers the worker once it has loaded, so a first visit doesn't download the shell twice (#421).

- To deploy only the files the app needs (for example, to a static host), run
  [`node scripts/build-site.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/build-site.js).
  It copies exactly those files into `_site/` and leaves everything else in the repository behind.
  It also writes a Brotli (`.br`) and a gzip (`.gz`) copy of each text file of 1 KB or more,
  which `server.js` sends to browsers that accept them (#350); `server.js` compresses nothing
  itself, so serve the built site (`SITE_DIR=_site npm start`, as the Docker image does).
  `--no-compress` leaves the copies out: the Pages deploy uses it, as GitHub Pages compresses on its own.
  The site is self-contained: nothing in it depends on `server.js` (which only adds headers and
  the `.br`/`.gz` negotiation), so any static host can serve it.
- `.github/workflows/package.yml` builds that site the way the Pages deploy does (`--no-compress`)
  and, on every push to `master`, uploads it as a workflow artifact. When a release is published it
  also attaches `microbetrace-<version>.zip` and `.tar.gz` (one top-level folder each) to the
  release, with `gh release upload` in a separate job that alone has `contents: write` (#394).

- [`build-site.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/build-site.js) also
  writes a `<link rel="modulepreload">` for each module the page imports at startup into the published
  `index.html` (#352), so they download in parallel; the committed `index.html` has none.
  It names the page's bundles by their hashed names in the published `index.html` (#355). The committed
  `index.html` keeps the plain names. It also preloads the Files view's HTML, and writes the version
  and commit into Help > About's `<span id="version">`, so startup doesn't fetch `package.json` (#421);
  the development server writes the version in too. It minifies the app's own scripts (`src/`,
  `components/`, `workers/`) and the stylesheets in `src/css/` one file at a time as it copies them, keeping their
  names, imports and exports (#421); they were most of a first visit's download. Development serves
  them as written. `E2E_SITE=1 npm run test:e2e:browsers` tests this published build, as CI does.
  It does not copy the `sw.js` that `npm run cache` writes: it renders the worker itself from
  `sw.template.js` with the cache name hashed from the bytes it publishes (#607). Otherwise the name
  would hash the unminified files, and a new minifier (or esbuild) would change what visitors get
  without changing the name, so their browsers would keep the old cache. The published worker's
  name therefore changes with the minified files and the published `index.html` and `package.json`
  (which carry the build commit), so a deploy with a new commit is a new version. `npm run cache`
  still writes the development worker, from the repository's files, for `npm start`. The Docker
  image and the Pages and package workflows all publish through this script, so they all get the
  published name.

- [`fetch-geodata.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/fetch-geodata.js) -
  Puts `geodata/` in place from this version's release archive (`microbetrace-<version>.tar.gz`)
  instead of building it, so the data is made in one place only (the release workflow). The Docker
  image runs it. It checks the archive against the SHA-256 digest GitHub records for the asset and
  writes only plain files under the archive's `geodata/`. With no release for the version (unreleased
  code, as in CI), it leaves the placeholder manifest and the map uses its base layer. Where the release
  exists, `--strict` (the Docker image's `GEODATA=release`, #608) makes any failure to fetch or verify
  it an error: no digest, no archive, GitHub or the network unreachable, or a bad manifest. Without
  `--strict` (a development build) those are warnings, and the placeholder is left. A digest that
  doesn't match is always an error. The build-arg `GEODATA=none` skips the fetch, so a Docker build
  with no network or a release that is still being packaged needs it. Once `package.yml` has
  published a release, its archive is attached a few minutes later, so a Docker build started in
  between fails under `--strict` until the archive is there; run it again. A `GITHUB_TOKEN` or
  `GH_TOKEN` in the environment goes with the API call (not the download), so shared CI runners don't
  hit the limit on anonymous calls; the Docker build takes it as the optional build argument
  `GITHUB_TOKEN`, which CI passes.
- [`build-geodata.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/build-geodata.js) -
  Builds the map's detailed data (#504) into `geodata/` (not committed, like `dist/`): provinces and
  states worldwide, cities, rivers, lakes, highways, railways, built-up areas, airports, ports, and finer land, coasts and borders,
  from [Natural Earth](https://www.naturalearthdata.com/) (public domain) at the version pinned in
  `NE_VERSION`. It downloads each GeoJSON file from that release, refuses one whose SHA-256 isn't
  the one recorded in `FILES`, and keeps it in `.cache/natural-earth/`. The cities layer adds the
  places of [GeoNames](https://www.geonames.org/)' `cities15000` (CC BY 4.0) that Natural Earth
  lacks. GeoNames republishes it daily and keeps no old copies, so the build downloads a dated copy
  (`GEONAMES`: the `cities15000.txt` inside the zip, gzipped with `gzip -9n`) from this repository's
  release `data-geonames-DATE`, checks its SHA-256 and keeps it in `.cache/geonames/`. The release
  has two files, `cities15000-DATE.txt.gz` and `admin1CodesASCII-DATE.txt.gz`, both gzipped with
  `gzip -9n`; `GEONAMES.admin1` holds the second one's URL and SHA-256. To update them, download
  `cities15000.zip` and `admin1CodesASCII.txt` from https://download.geonames.org/export/dump/, gzip
  their text files that way, publish both in a new release tagged `data-geonames-DATE` (`package.yml`
  packages no release tagged `data-`), and change `GEONAMES` and `GEONAMES.admin1` to match. Each layer is simplified for
  each zoom level and cut into tiles 180/2^z degrees square (`geodata-transforms.js`, the geometry;
  the tile scheme is `src/geodata.js`'s, which the page uses to find them), written as
  `geodata/<version>/<layer>/<z>/<x>/<y>.json`, with `geodata/manifest.json` naming the version and,
  as bit sets, which tiles exist. The version includes a hash of the scripts, so a changed build is
  a new folder. It takes about ten seconds once downloaded; the whole is about 109 MB in about
  22,500 tiles. `--source DIR` reads the files from a folder, `--max-level N` and
  `--layers a,b` build less, `--force` builds again. `--base` instead rewrites the base layer the
  map has without it, `data/countries.json`, `data/states.json` and `data/labels.json` from Natural Earth, and the
  points it places nodes by county and ZIP code, `data/counties.csv` and `data/zipcodes.csv`,
  from the US Census Bureau's gazetteer (each file pinned by its SHA-256 in `CENSUS`, kept in
  `.cache/census/`; `read-zip.js` unpacks them), and `data/cities.csv` from GeoNames' two files
  (pinned in `GEONAMES` and `GEONAMES.admin1`), and `data/districts/` and `data/districts.json` from the
  geoBoundaries files pinned in `scripts/geoboundaries.json` (#522; each hash is checked, and the
  downloads are kept in `.cache/geoboundaries/`), see `data/README.md`. The postcodes
  (`geodata/<version>/postcodes/`, #521) are GeoNames' postal code export (`GEONAMES.postcodes`), built
  along with the tiles.
  The Pages deploy and the release archives (`package.yml`) build it, cached on the scripts' hash;
  someone deploying a release just unpacks the archive. Without it (a fresh clone), `ensure-built.js`
  and `build-site.js` write a placeholder `geodata/manifest.json`, and the map draws its base
  outlines and says the detailed data isn't installed. The service worker caches tiles as they are
  used, never ahead. The Docker image includes `geodata/` if it was built before `docker build`.

- [`pin-geoboundaries.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/pin-geoboundaries.js) -
  Writes `scripts/geoboundaries.json` (#522), which pins the geoBoundaries files the districts are built
  from: the URL and SHA-256 of each country's gbOpen administrative level 2 file in a geoBoundaries
  release. Run it to move to a newer release. `--api FILE` and `--from DIR` use a saved list and saved
  files instead of downloading them. `build-geodata.js --base` checks each file against its hash.

- [`screenshots.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/screenshots.js) -
  Makes the two screenshots `manifest.json` lists for Chrome's install dialog (#531),
  `img/screenshot-wide.png` (1280x800, for desktops) and `img/screenshot-narrow.png` (720x1280, for
  phones): the demo session with its nodes colored by transmission risk. Start a server, then
  `node scripts/screenshots.js http://localhost:5000`; run it again when the app's look changes.

- [`measure-startup.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/measure-startup.js) -
  Measures startup (#352) with Chromium on Chrome DevTools' "Fast 3G" preset: the time until the Files
  view's drop zone is visible, first paint, the largest contentful paint, DOMContentLoaded and load,
  and the requests and kilobytes until ready (#421), medianed over runs. Point it at a running
  server: `node scripts/measure-startup.js http://localhost:5057 15 label`. A fifth argument, a budget file
  such as `test/startup-budget.json`, makes it exit 1 when the median ready time or LCP is over the
  file's `readyMs` or `lcpMs`; the CI job "Startup time" does that (#664). Serve the published build with
  `SITE_DIR=_site node server.js` to measure what GitHub Pages serves.

- [`measure-float16.mjs`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/measure-float16.mjs) -
  The #485 experiment: what storing distances as Float16 instead of Float32 would change (links,
  clusters, the threshold sweep, nearest neighbours, the MST, bytes) on the demo outbreak and generated
  sequences. It changes nothing in the app. Needs Node 26: `node scripts/measure-float16.mjs --n 600`.

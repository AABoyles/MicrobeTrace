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
  bundle` after `npm ci`, then `npm run cache`. The output (`dist/`, `fonts/` and the
  generated files in `vendor/`) is not committed: CI, the Docker build and the Pages
  deploy build it. It is plain Node, so it runs on Windows as well as Linux and macOS (#328).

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
  primary bundle, the Files view, workers, vendor, fonts and images); every other file, such as the
  lazy library bundles and the other views, is cached the first time it is fetched (#343).
  The cache name hashes all of the app's files, so a changed view is a new version too.
  The precache lists the bundles by their hashed names, and `BUNDLES` lists this version's bundles:
  on an update the new cache takes a bundle an older cache has, rather than fetching it again (#355).

- To deploy only the files the app needs (for example, to a static host), run
  [`node scripts/build-site.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/build-site.js).
  It copies exactly those files into `_site/` and leaves everything else in the repository behind.
  It also writes a Brotli (`.br`) and a gzip (`.gz`) copy of each text file of 1 KB or more,
  which `server.js` sends to browsers that accept them (#350); `server.js` compresses nothing
  itself, so serve the built site (`SITE_DIR=_site npm start`, as the Docker image does).

- [`build-site.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/build-site.js) also
  writes a `<link rel="modulepreload">` for each module the page imports at startup into the published
  `index.html` (#352), so they download in parallel; the committed `index.html` has none.
  It names the page's bundles by their hashed names in the published `index.html` (#355). The committed
  `index.html` keeps the plain names.

- [`measure-startup.js`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/measure-startup.js) -
  Measures startup (#352) with Chromium on Chrome DevTools' "Fast 3G" preset: the time until the Files
  view's drop zone is visible, and DOMContentLoaded and load, medianed over runs. Point it at a running
  server: `node scripts/measure-startup.js http://localhost:5057 15 label`. Serve the published build with
  `SITE_DIR=_site node server.js` to measure what GitHub Pages serves.

- [`build-bx.sh`](https://github.com/aaboyles/MicrobeTrace/blob/master/scripts/build-bx.sh) -
  Rebuilds the [bx-distance-models](https://github.com/AABoyles/bx-distance-models)
  WebAssembly distance engine from a local checkout and copies it into
  [`vendor/`](https://github.com/aaboyles/MicrobeTrace/tree/master/vendor).

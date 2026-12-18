[![MicrobeTrace](https://raw.githubusercontent.com/aaboyles/MicrobeTrace/master/img/android-chrome-192x192.png "MicrobeTrace")](https://aaboyles.github.io/MicrobeTrace/)

# MicrobeTrace [![MicrobeTrace DOI](https://img.shields.io/badge/DOI-10.1371%2Fjournal.pcbi.1009300-blue)](https://doi.org/10.1371/journal.pcbi.1009300)

*The Visualization Multitool for Molecular Epidemiology and Bioinformatics*

MicrobeTrace began at the US Centers for Disease Control and Prevention (CDC), where it was developed by [some folks](https://github.com/aaboyles/MicrobeTrace/blob/master/humans.txt). This copy is maintained independently at <https://aaboyles.github.io/MicrobeTrace/>. CDC does not operate or endorse it.

## To Use MicrobeTrace:

* **[Launch MicrobeTrace](https://aaboyles.github.io/MicrobeTrace/)**
* [Download Sample Data](https://github.com/aaboyles/MicrobeTrace/raw/master/demo/MicrobetraceDemoData.zip)
* [View the Help Wiki](https://github.com/aaboyles/MicrobeTrace/wiki)
* [Watch and follow along with the webinar](https://www.youtube.com/watch?v=5E-_Kb7yvHU)
* [Watch how to use MicrobeTrace for COVID-19](https://www.youtube.com/watch?v=he0Yq5yvToc)

## Cite MicrobeTrace

Cite the paper in PLOS Computational Biology (2021) by its DOI: [10.1371/journal.pcbi.1009300](https://doi.org/10.1371/journal.pcbi.1009300). An earlier preprint is on bioRxiv: [10.1101/2020.07.22.216275](https://doi.org/10.1101/2020.07.22.216275).

## Relationship to CDC's MicrobeTrace

CDC's MicrobeTrace ([CDCgov/MicrobeTrace](https://github.com/CDCgov/MicrobeTrace)) shares an origin with this copy. It continues separately as an Angular app and has features this copy lacks. This copy works offline, sends no analytics, and has AI agent tools (WebMCP), which are opt-in and off by default. Both copies share the paper above, so cite its DOI for either, and name the copy you used.

## To Run Your Own Server:

```sh
npm ci && npm start                 # http://localhost:5000 (PORT sets the port)
docker build -t microbetrace . && docker run -p 5000:5000 microbetrace
```

`dist/`, `vendor/`, `fonts/` and `sw.js` are built from `node_modules`, not stored in the repository, so a copy of the repository does not run on its own: `npm start` builds them the first time (`scripts/ensure-built.js`, which needs the dev dependencies), the Docker image builds them (and takes the map's detailed data, `geodata/`, from this version's release archive, checked against GitHub's SHA-256 digest; with no release for the version, or `--build-arg GEODATA=none`, the map uses its base layer), and to deploy to a static host run `npm ci && npm run bundle && npm run cache && npm run site` and publish `_site/`.

**Download a ready-made build.** To deploy without running npm, download `microbetrace-<version>.zip` (or `.tar.gz`) from the [Releases](https://github.com/AABoyles/MicrobeTrace/releases) page, unpack it and copy the folder to any static web host (nginx, Apache, S3, `python3 -m http.server` for a try-out). It is the same site GitHub Pages publishes (`.github/workflows/package.yml`); the latest `master` build is also a workflow artifact on the Actions page. Notes for your host:

* Serve it over HTTPS (or from `localhost`): the service worker that makes the app work offline is not registered on plain HTTP elsewhere. The app still runs without it.
* `index.html` carries the Content-Security-Policy as a `<meta>` tag, so it applies on any host. `server.js` also sends it as a header, with `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, HSTS, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy: require-corp` (with COOP, the page is cross-origin isolated, so the distance workers share the sequences rather than each get a copy) and a `Permissions-Policy` that turns off the camera, microphone, location and other features the app doesn't use (it keeps `clipboard-write=(self)`); the header's CSP also has `frame-ancestors 'self'`. Replicate those if you can: a meta tag can't set them, so GitHub Pages, which allows no custom headers, gets only the meta CSP. There the service worker adds COOP, COEP and the `Permissions-Policy` to the pages it serves, from the second visit on (the first comes from the network before it is installed); without isolation the app copies the sequences to each worker, as before. The GitHub Pages deploy cannot send `frame-ancestors` (a meta CSP ignores it, and the service worker doesn't add it either), so it is one clickjacking header weaker than the server or Docker build: a host that can frame the page can't be stopped by the CSP there, unless a proxy in front of the site adds one. Trusted Types (`require-trusted-types-for 'script'`, which keeps strings out of the HTML and script sinks, #486) is enforced only in Chromium-based browsers; Firefox and Safari ignore it, and there the app's own checks in `src/trusted.js` (its default policy refuses any string with a `<`) are the only guard. The policy is therefore stronger on Chromium than elsewhere. A policy violation in any browser is written to the loading log (`src/csp-report.js`, #670); nothing is sent anywhere. Serve `.mjs` and `.js` as JavaScript and `.wasm` as `application/wasm`.
* Files in `dist/` have the content hash in their names, so they can be cached for good; `index.html` and `sw.js` should be revalidated (`Cache-Control: no-cache`).

The server serves only the files the app needs (the same list the GitHub Pages
deploy publishes, `scripts/build-site.js`); anything else is a 404. A method other
than GET or HEAD is a 405 with `Allow: GET, HEAD`. `/health`
answers `{"status":"ok"}`. By default it speaks plain HTTP. Behind a proxy or
load balancer that terminates TLS and sets `X-Forwarded-Proto`, set
`FORCE_HTTPS=1` to redirect HTTP requests to HTTPS (localhost is exempt).
`TRUST_PROXY` says how many proxies to believe for `X-Forwarded-Proto` (default
`1`; `true`, `false`, or addresses and subnets such as `loopback` or `10.0.0.0/8`
work too), and
`CANONICAL_HOST=maps.example.org` is the host the redirect goes to (otherwise the
request's `Host`). `SITE_DIR=_site` serves a
directory built by `npm run site` instead (the Docker image does this).

`FORCE_HTTPS=1` with `TRUST_PROXY` unset assumes one proxy in front. That default
is what lets a proxied request stop redirecting (#400), but on a host that clients reach
directly a client can send `X-Forwarded-Proto: https` and skip the redirect (the content is
plain HTTP either way). Set `TRUST_PROXY=false` when nothing is in front of the server, but
then the redirect goes to an HTTPS address nothing serves, so `FORCE_HTTPS` needs TLS terminated
in front of the server. The
`Strict-Transport-Security` header is `max-age=31536000; includeSubDomains` (no `preload`):
add `preload` only once the domain is submitted to the browser preload list.

## Development

MicrobeTrace needs **Node.js 26**, the version in `engines` in `package.json` and used by CI and the Docker image.

```sh
npm ci                            # install the locked dependencies
npm start                         # serve the app at http://localhost:5000
npm test                          # unit tests (no browser needed)
npx playwright install chromium   # once: the browser for the end-to-end tests
npm run test:e2e                  # end-to-end tests in Chromium (on a port of their own; E2E_PORT sets it)
```

The build scripts (see [scripts/README.md](scripts/README.md)):

* `npm run bundle` builds `dist/`, `fonts/` and the generated files in `vendor/` from `node_modules`. None of them is committed; `npm start`, `npm test`, `npm run coverage` and the E2E web server run it when `dist/` is missing or its inputs have changed (the hash in `dist/versions.json`, not file times), and CI, the Docker build and the Pages deploy run it. Run it yourself after changing a dependency or `scripts/bundle.js`.
* `npm run cache` writes `sw.js` (also not committed) from `scripts/sw.template.js`, filling in the precache list and cache name from the files that exist, so run it after `bundle`. Edit the template, not `sw.js`. The published site (`npm run site`) writes its own `sw.js` with the cache name of its minified files (#607).
* `npm run site` copies exactly the files the app needs into `_site/`, with a `.br` and a `.gz` copy of each text file, which `server.js` sends to browsers that accept them (`SITE_DIR=_site npm start` serves it; the Docker image does).
* `npm run build` runs `bundle`, `cache` and `site`. `npm run update` updates the dependencies and then runs `bundle` and `cache`.

**Deployment.** A push to `master` runs `.github/workflows/pages.yml`. It runs the CI workflow (`.github/workflows/ci.yml`: unit tests and the end-to-end tests, on a fresh `npm run bundle && npm run cache`) and, if those pass, bundles the app (`npm run bundle && npm run cache`) and publishes the output of `scripts/build-site.js` to GitHub Pages. Pull requests run the CI workflow alone.

**Browsers.** The app names Chrome, Firefox, Safari and Edge as the browsers to use. At startup it checks for WebAssembly, Web Workers and IndexedDB, and a browser without one of them gets a message saying which it lacks (`src/index.js`). The end-to-end tests run in Chromium only (`playwright.config.js`).

**How the code fits together.** `index.html` is the one page: its menus, dialogs and Content-Security-Policy, which allows no inline scripts. `src/index.js` starts the page (the menus, global settings, color tables and global timeline), `src/mt.js` builds the page's `MT` with `createMT` from `src/common.js` (the session model and the work pipeline, also an ES module). The other modules beside it hold what the views share: `src/loading.js` (reading files and sessions, with `src/apply-session.js`, `src/sequences.js`, `src/field-kinds.js` and `src/locations.js` beside it), `src/links-clusters.js`, `src/colors.js`, `src/export.js`, `src/views.js` (the layout and panels) and `src/ui.js`, each installed onto `MT`, and `src/graph.js`, `src/nodes.js` and `src/session.js` hold the network, the values each file gives its nodes, and the session's data (written through `MT.session`). File formats are one module each in `src/formats/`. Each view is an HTML fragment and an ES module in `components/`, which `src/views.js` imports and mounts in a golden-layout panel when the view opens. Heavy work runs in Web Workers in `workers/`, started with `MT.runWorker`: parsing, distances, alignment, trees and clustering. Third-party libraries are bundled into `dist/`, and those that workers must load are in `vendor/`. `sw.js` is the service worker that keeps the app working offline, and `server.js` serves the same files under `npm start`.

More detail is in the READMEs next to the code: [`src/webmcp/`](src/webmcp/README.md), [`workers/`](workers/README.md), [`scripts/`](scripts/README.md), [`data/`](data/README.md), [`demo/`](demo/README.md), [`test/unit/`](test/unit/README.md), [`test/e2e/`](test/e2e/README.md), [`test/golden/`](test/golden/README.md) and [`test/security/`](test/security/README.md).

## AI Agents (WebMCP)

MicrobeTrace offers its features as tools for AI agents through [WebMCP](https://webmachinelearning.github.io/webmcp/), a draft web standard for exposing tools to agents in the browser. An agent can load files, launch a network, query and style nodes and links, and draw views, using the same operations as the interface. The tools are described in [src/webmcp/README.md](src/webmcp/README.md), which also covers the filter language, an example workflow and how to add a tool. The tools work without WebMCP too, through `MTWebMCP.call` in the page.

## To Spread the Word:

* [Read our Reports](https://medium.com/microbetrace-reports/latest)
* [Connect with our User Community](https://www.reddit.com/r/MicrobeTrace/)

## To Help Us Build:

* [Report Bugs or Request Features](https://github.com/aaboyles/MicrobeTrace/issues)
* [Deploy Your Own Instance of MicrobeTrace](#to-run-your-own-server)
* [Help us Develop MicrobeTrace](CONTRIBUTING.md)
* To log timings and other developer messages to the browser console, open MicrobeTrace with `?debug` in the address, or run `localStorage.setItem('MT.debug', '1')` and reload. Both are off by default.

## License
MicrobeTrace is licensed under the [Apache License, Version 2.0](LICENSE).
See also the [NOTICE](NOTICE) file.

MicrobeTrace was originally developed at the US Centers for Disease Control and
Prevention; that original work was released into the public domain, and
subsequent work in this repository is licensed under Apache-2.0.

Unless required by applicable law or agreed to in writing, the software is
distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND.
See the [LICENSE](LICENSE) for the specific language governing permissions and
limitations.

## Privacy

* **Your data stays in your browser.** Files you load are processed on your computer by the page's own scripts and workers. They are not uploaded anywhere.
* **What is stored locally.** Nothing you load is uploaded, but this browser keeps copies of some of your data for this site. All of it stays on this computer, and it persists after the tab closes unless noted:
  - **Stashes** in IndexedDB (database `MicrobeTrace`). Each stash (File > Stash) is a complete session, sequences and case attributes included, kept unencrypted until you delete it. With Session Recovery on, an autostash copy is written each minute, but only when something has changed, and only the latest copy is kept. The sequences are kept apart (below), so a stash holds the rest of the session, which is usually much smaller. The database also holds your accepted license, the Session Recovery switch, and the default distance metric, default view and extra distance metrics that WebMCP sets.
  - **Sequences** in the origin-private file system, in the `microbetrace` folder's `stash-sequences` directory. Each dataset's sequences, and the text of the files they came from, are written once, when a session is first stashed, and removed once no stash refers to them. They take about as much space as that text.
  - **Distances** in the origin-private file system, in the `microbetrace` folder's `distances` directory. When links are kept only within the link threshold, or when the pairs of sequences times the number of distance metrics come to more than 50 million (about 10,000 sequences), every pairwise distance is computed again in the background once the network is shown, and written there: 4 bytes a pair for each metric, or 2 bytes for SNP and allele counts where they fit. So 10,000 sequences take about 200 MB a metric. The distances are kept to 2 GB in all, least recently used first, and only while the browser reports room for them. They are a cache, and the browser may clear them at any time.
  - **localStorage** holds the Light, Dark or System theme choice (`microbetrace-theme`, only when it isn't System) and the `MT.debug` switch, if you set it.
  - **sessionStorage** holds the WebMCP on/off choice (`microbetrace-webmcp`) for this tab only.
  - **Cache Storage** holds the service worker's offline copy of the app, in caches named `microbetrace-` and a hash, so the app works offline. That is the app's files and the map's base layer. Detailed map data (about 200 MB) is cached the first time it is used. The service worker is registered for this site.

  **On a shared origin this storage is shared too:** browser storage is per origin, so when MicrobeTrace is served from a host that serves other sites or projects from the same origin (for example `username.github.io`), any page there can read the IndexedDB stashes and the files. For sensitive data, use a copy hosted on an origin of your own, or don't stash. If stashes matter on a shared workstation, delete them.
* **Delete it all.** In the app, open Help > About and choose "Delete everything stored in this browser". After you confirm, it deletes the whole `MicrobeTrace` IndexedDB database (so your accepted license is asked for again), removes the following, and reloads the page. It leaves other sites' storage on the same origin alone.
  <!-- Checked against src/owned-storage.js and the stores by test/unit/owned-storage-readme.test.mjs -->
  - `MicrobeTrace` (IndexedDB database)
  - `MT.debug` and `microbetrace-theme` (localStorage)
  - `microbetrace-webmcp` (sessionStorage)
  - `microbetrace/stash-sequences` and `microbetrace/distances` (origin-private file system)
  - `microbetrace-*` (Cache Storage), and the service worker's registration
* **Third parties.** None. The map draws its countries and states, and places counties and ZIP codes, from files that come with MicrobeTrace, so nothing is sent to any third party, and there is no analytics or tracking (the Content-Security-Policy in `index.html` allows no other hosts). If you deploy your own copy, your web host will see ordinary access logs for the page itself.
* **AI agents.** If you switch on [WebMCP](src/webmcp/README.md) (off by default, and for the current tab only), AI agents running in your browser can read and change the whole session, including its data. Leave it off when you don't want that.

## Contributing
Anyone is encouraged to contribute to the project by [forking](https://help.github.com/articles/fork-a-repo)
and submitting a pull request. (If you are new to GitHub, you might start with a
[basic tutorial](https://help.github.com/articles/set-up-git).) By contributing
to this project, you agree that your contribution is submitted under the
[Apache License, Version 2.0](LICENSE), as described in section 5 of that
license (inbound = outbound).

Before you get started, please read [CONTRIBUTING.md](CONTRIBUTING.md), the [Development](#development) section above, and [AGENTS.md](AGENTS.md), which describes how the code is laid out and written.

## Origin and Disclaimer
MicrobeTrace began at the US Centers for Disease Control and Prevention (CDC).
This copy is maintained independently by its contributors. It is not operated,
supported or endorsed by CDC. Get help or report bugs through
[GitHub Issues](https://github.com/AABoyles/MicrobeTrace/issues), and report
security problems as described in [SECURITY.md](SECURITY.md). The software is
provided "as is", without warranty of any kind; see [DISCLAIMER.md](DISCLAIMER.md).

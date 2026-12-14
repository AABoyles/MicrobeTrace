# Third-party notices

MicrobeTrace redistributes the third-party code and fonts listed below in `dist/`, `vendor/`
and `fonts/`. This file gives each one's version, licence and upstream project. The project's own
licence (Apache-2.0) is in `LICENSE`, and `NOTICE` gives the project's copyright.

## How this was checked

- **Versions** come from each package's `package.json` in `node_modules`, which `npm ci` installs
  from `package-lock.json`. `dist/versions.json` (written by `scripts/bundle.js`) gives the same
  version for each package it lists.
- **Licences** come from each package's `license` field in its `package.json`, and from its
  licence file (`LICENSE`, `LICENSE.md` and similar) where it has one. Where a package has no
  licence file, the tables say so.
- **What goes into each bundle** comes from esbuild metafiles of the builds in `scripts/bundle.js`.
  Each of the bundles `primary`, `xlsx`, `table`, `sankey`, `tree` and `alignment` is
  built from an entry module in `scripts/entries/` (#342), and `vendor/cosmos.min.js` is built from
  `@cosmos.gl/graph`, and `vendor/papaparse.mjs` from `papaparse`. Each build was run with the options in `scripts/bundle.js` and
  `write: false`, and every input under `node_modules/` was mapped to its package. A nested copy
  (one under another package's `node_modules`) is listed with its own version. `vendor/bioseq.mjs`,
  `vendor/patristic.mjs` and `vendor/bx_distance_models.mjs` are copies of files, not builds, so the
  package is the one copied.
- **Copyright notices.** Every built or copied JavaScript file ends with a `/*! Third-party notices`
  comment that `scripts/legal-notices.js` writes (#439): each package inside the file, its version and
  licence, and the copyright line from its `LICENSE` file. esbuild's own `legalComments: 'eof'` is set
  too, but it keeps only `/*!` and `@license` comments, and D3, Tabulator, d3-sankey and others have
  none, so on its own it left those bundles without a copyright line.
- **Upstream URLs** come from each package's `repository` or `homepage` field. Where the field
  is missing, the URL is marked.
- **Marks.** "Not verified" means the item could not be checked from the repository or
  `node_modules`.

Only the licence name is given here. The full licence texts are in the `LICENSE` file of each
package in `node_modules`, and the copyright lines are in the same files. They are not copied here.

## Top-level libraries

The `primary` bundle is loaded with the page. The other bundles are lazy: each is fetched the first
time a feature needs it. `xlsx` holds SheetJS and JSZip, `table` Tabulator, `sankey` d3-sankey,
`tree` TidyTree (with D3) and `alignment` alignment-viewer.

### `dist/` (JavaScript and CSS)

| Library | Version | Licence | Upstream | Where it appears |
|---|---|---|---|---|
| Bootstrap | 5.3.9 | MIT | https://github.com/twbs/bootstrap | `bundle.primary.<hash>.js` (its tab, collapse, toast and alert scripts), `bundle.primary.<hash>.css` |
| Bootstrap Icons (CSS) | 1.13.2 | MIT | https://github.com/twbs/icons | `bundle.primary.<hash>.css` (its CSS, with font paths rewritten to `../fonts/`) |
| golden-layout | 2.6.0 | MIT | https://github.com/golden-layout/golden-layout | `bundle.primary.<hash>.js`, `bundle.primary.<hash>.css` (base and light theme CSS) |
| tom-select | 2.7.0 | Apache-2.0 | https://github.com/orchidjs/tom-select | `bundle.primary.<hash>.js`, `bundle.primary.<hash>.css`. Embeds the two `@orchidjs` packages below. |
| PapaParse | 5.7.1 | MIT | https://github.com/mholt/PapaParse | `bundle.primary.<hash>.js`, `vendor/papaparse.mjs` |
| JSZip | 3.10.2 | MIT OR GPL-3.0-or-later (dual; upstream offers either, and MIT is the one named here) | https://github.com/Stuk/jszip | `bundle.xlsx.<hash>.js` |
| SheetJS (`xlsx`, core build, from npm as `@e965/xlsx`, an unchanged republish of the SheetJS CDN release) | 0.20.3 | Apache-2.0 | https://git.sheetjs.com/SheetJS/sheetjs | `bundle.xlsx.<hash>.js` |
| D3 | 7.9.2 | ISC | https://github.com/d3/d3 | `bundle.tree.<hash>.js` embeds all of D3 (TidyTree imports it). `bundle.primary.<hash>.js`, `bundle.geo.<hash>.js` and `bundle.force.<hash>.js` embed only the `d3-*` modules they use, which are direct dependencies (#354). |
| Tabulator (`tabulator-tables`) | 6.7.1 | MIT | https://github.com/tabulator-tables/tabulator | `bundle.table.<hash>.js`, `bundle.table.<hash>.css` |
| d3-symbol-extra | 0.1.0 | BSD-3-Clause | https://github.com/YellowTugboat/d3-symbol-extra | `bundle.primary.<hash>.js` |
| d3-sankey | 0.12.3 | BSD-3-Clause | https://github.com/d3/d3-sankey | `bundle.sankey.<hash>.js`. Embeds the `d3-*` modules below. |
| TidyTree | 0.8.1 | Apache-2.0 | https://github.com/cdcgov/TidyTree | `bundle.tree.<hash>.js`, built from its TypeScript source (`tidytree/src/main.ts`). Embeds its own Patristic (below). |
| html5sortable | 0.14.0 | MIT | https://github.com/lukasoppermann/html5sortable | `bundle.primary.<hash>.js` |
| alignment-viewer | 0.5.0 | Apache-2.0 | https://github.com/CDCgov/AlignmentViewer | `bundle.alignment.<hash>.js` |

### `vendor/` (JavaScript and WebAssembly)

| File | Library | Version | Licence | Upstream |
|---|---|---|---|---|
| `vendor/bioseq.mjs` | bioseq | 0.2.0 | Apache-2.0 | https://github.com/CDCgov/bioseq-js |
| `vendor/cosmos.min.js` | @cosmos.gl/graph (built with esbuild; see the packages it includes below) | 3.6.1 | MIT | https://github.com/cosmosgl/graph |
| `vendor/papaparse.mjs` | PapaParse | 5.7.1 | MIT | https://github.com/mholt/PapaParse |
| `vendor/patristic.mjs` | Patristic | 0.7.1 | Apache-2.0 | https://github.com/CDCgov/patristic |
| `vendor/bx_distance_models.mjs`, `vendor/bx_distance_models_bg.wasm` | bx-distance-models (its npm package's `--target web` build, copied by `scripts/bundle.js`, #335) | 0.2.1 | MIT | https://github.com/AABoyles/bx-distance-models |

### `fonts/`

| File | Font | Version | Licence | Upstream |
|---|---|---|---|---|
| `fonts/bootstrap-icons.woff2` | Bootstrap Icons (subset to the icons the app uses, #353) | 1.13.2 | MIT | https://github.com/twbs/icons |

The file is `node_modules/bootstrap-icons/font/fonts/bootstrap-icons.woff2` cut down to the glyphs the app draws (`scripts/bundle.js`), and the icon rules in `dist/bundle.primary.<hash>.css` are cut down the same way.

## Packages inside the bundles

Some bundled files contain code from packages that are not top-level dependencies here. The
tables below are read from the esbuild metafiles, except where a section says otherwise.

### Packages inside D3 (`dist/bundle.primary.<hash>.js` and `dist/bundle.tree.<hash>.js`)

D3 is imported whole, so every module it depends on is in both bundles. `d3-polygon` is not listed
in `package.json`, but D3 depends on it, so it is still shipped.

| Package | Version | Licence | Upstream |
|---|---|---|---|
| d3-array | 3.2.5 | ISC | https://github.com/d3/d3-array |
| d3-axis | 3.0.1 | ISC | https://github.com/d3/d3-axis |
| d3-brush | 3.0.1 | ISC | https://github.com/d3/d3-brush |
| d3-chord | 3.0.2 | ISC | https://github.com/d3/d3-chord |
| d3-color | 3.1.1 | ISC | https://github.com/d3/d3-color |
| d3-contour | 4.0.3 | ISC | https://github.com/d3/d3-contour |
| d3-delaunay | 6.0.6 | ISC | https://github.com/d3/d3-delaunay |
| d3-dispatch | 3.0.2 | ISC | https://github.com/d3/d3-dispatch |
| d3-drag | 3.0.1 | ISC | https://github.com/d3/d3-drag |
| d3-dsv | 3.0.2 | ISC | https://github.com/d3/d3-dsv |
| d3-ease | 3.0.2 | BSD-3-Clause | https://github.com/d3/d3-ease |
| d3-fetch | 3.0.2 | ISC | https://github.com/d3/d3-fetch |
| d3-force | 3.0.1 | ISC | https://github.com/d3/d3-force |
| d3-format | 3.1.3 | ISC | https://github.com/d3/d3-format |
| d3-geo | 3.1.2 | ISC | https://github.com/d3/d3-geo |
| d3-hierarchy | 3.1.3 | ISC | https://github.com/d3/d3-hierarchy |
| d3-interpolate | 3.0.2 | ISC | https://github.com/d3/d3-interpolate |
| d3-path | 3.1.1 | ISC | https://github.com/d3/d3-path |
| d3-polygon | 3.0.2 | ISC | https://github.com/d3/d3-polygon |
| d3-quadtree | 3.0.2 | ISC | https://github.com/d3/d3-quadtree |
| d3-random | 3.0.2 | ISC | https://github.com/d3/d3-random |
| d3-scale | 4.0.3 | ISC | https://github.com/d3/d3-scale |
| d3-scale-chromatic | 3.1.1 | ISC | https://github.com/d3/d3-scale-chromatic |
| d3-selection | 3.0.1 | ISC | https://github.com/d3/d3-selection |
| d3-shape | 3.2.1 | ISC | https://github.com/d3/d3-shape |
| d3-time | 3.1.1 | ISC | https://github.com/d3/d3-time |
| d3-time-format | 4.1.1 | ISC | https://github.com/d3/d3-time-format |
| d3-timer | 3.0.2 | ISC | https://github.com/d3/d3-timer |
| d3-transition | 3.0.2 | ISC | https://github.com/d3/d3-transition |
| d3-zoom | 3.0.1 | ISC | https://github.com/d3/d3-zoom |

### Packages inside tom-select (`dist/bundle.primary.<hash>.js`)

| Package | Version | Licence | Upstream |
|---|---|---|---|
| @orchidjs/sifter | 1.2.0 | Apache-2.0 (no licence file in package) | https://github.com/orchidjs/sifter.js |
| @orchidjs/unicode-variants | 1.2.2 | Apache-2.0 | https://github.com/orchidjs/unicode-variants |

### Packages inside TidyTree (`dist/bundle.tree.<hash>.js`)

| Package | Version | Licence | Upstream |
|---|---|---|---|
| patristic | 0.7.1 | Apache-2.0 | https://github.com/CDCgov/patristic |

TidyTree declares Patristic as its own dependency, and shares the top-level `patristic` that
`vendor/patristic.mjs` is copied from.

### Packages inside d3-sankey (`dist/bundle.sankey.<hash>.js`)

d3-sankey has older copies of these nested under it.

| Package | Version | Licence | Upstream |
|---|---|---|---|
| d3-array (nested in d3-sankey) | 2.12.1 | BSD-3-Clause | https://github.com/d3/d3-array |
| d3-path (nested in d3-sankey) | 1.0.9 | BSD-3-Clause | https://github.com/d3/d3-path |
| d3-shape (nested in d3-sankey) | 1.3.7 | BSD-3-Clause | https://github.com/d3/d3-shape |
| internmap (nested in d3-sankey) | 1.0.1 | ISC | https://github.com/mbostock/internmap |

### Packages inside cosmos.gl (`vendor/cosmos.min.js`)

Read from the esbuild metafile. The DOMPurify licence comment is kept at the end of the file, and it
names both Apache-2.0 and MPL-2.0. A comment for regenerator-runtime (MIT) sits in the same file, in
DOMPurify's source.

| Package | Version | Licence | Upstream |
|---|---|---|---|
| @luma.gl/core | 9.3.6 | MIT | https://github.com/visgl/luma.gl |
| @luma.gl/engine | 9.3.6 | MIT | https://github.com/visgl/luma.gl |
| @luma.gl/shadertools | 9.3.6 | MIT | https://github.com/visgl/luma.gl |
| @luma.gl/webgl | 9.3.6 | MIT | https://github.com/visgl/luma.gl |
| @math.gl/core | 4.1.1 | MIT (no licence file in package) | https://github.com/visgl/math.gl |
| @math.gl/types | 4.1.1 | MIT (no licence file in package) | https://github.com/visgl/math.gl |
| @probe.gl/env | 4.1.2 | MIT | https://github.com/visgl/probe.gl |
| @probe.gl/log | 4.1.2 | MIT | https://github.com/visgl/probe.gl |
| @probe.gl/stats | 4.1.2 | MIT | https://github.com/visgl/probe.gl |
| d3-array | 3.2.5 | ISC | https://github.com/d3/d3-array |
| d3-color | 3.1.1 | ISC | https://github.com/d3/d3-color |
| d3-dispatch | 3.0.2 | ISC | https://github.com/d3/d3-dispatch |
| d3-drag | 3.0.1 | ISC | https://github.com/d3/d3-drag |
| d3-ease | 3.0.2 | BSD-3-Clause | https://github.com/d3/d3-ease |
| d3-format | 3.1.3 | ISC | https://github.com/d3/d3-format |
| d3-interpolate | 3.0.2 | ISC | https://github.com/d3/d3-interpolate |
| d3-scale | 4.0.3 | ISC | https://github.com/d3/d3-scale |
| d3-selection | 3.0.1 | ISC | https://github.com/d3/d3-selection |
| d3-time | 3.1.1 | ISC | https://github.com/d3/d3-time |
| d3-time-format | 4.1.1 | ISC | https://github.com/d3/d3-time-format |
| d3-timer | 3.0.2 | ISC | https://github.com/d3/d3-timer |
| d3-transition | 3.0.2 | ISC | https://github.com/d3/d3-transition |
| d3-zoom | 3.0.1 | ISC | https://github.com/d3/d3-zoom |
| dompurify | 3.5.0 | (MPL-2.0 OR Apache-2.0) | https://github.com/cure53/DOMPurify |
| gl-bench | 1.0.42 | MIT | https://github.com/munrocket/gl-bench |
| gl-matrix | 3.4.4 | MIT | https://github.com/toji/gl-matrix |
| random | 4.1.0 | MIT | https://github.com/transitive-bullshit/random |
| seedrandom | 3.0.5 | MIT (no licence file in package) | https://github.com/davidbau/seedrandom |

## Map data

The map's countries and US states (`data/countries.json`, `data/states.json`), its place names
(`data/labels.json`, #523) and its detailed layers
(`geodata/`, built by `scripts/build-geodata.js` and carried by the release archives, #504) are made
from [Natural Earth](https://www.naturalearthdata.com/) v5.1.2, which is in the public domain
(https://www.naturalearthdata.com/about/terms-of-use/). Natural Earth asks for, but does not require,
the credit "Made with Natural Earth. Free vector and raster map data @ naturalearthdata.com.", which
Help > About gives.

The detailed layer's cities also include about 25,600 places from [GeoNames](https://www.geonames.org/)
(`cities15000`, as published on 2026-12-13), licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Places Natural Earth already has are left out,
along with neighbourhoods and historical places; nothing else is changed. Help > About credits GeoNames.
`data/cities.csv` (31,820 places) is also from GeoNames' `cities15000`, as published on 2026-12-13,
with the states and provinces it names taken from GeoNames' `admin1CodesASCII.txt`, as published on
2026-12-14; it is under the same licence. GeoNames keeps no dated copies, so both files are kept as
assets of this repository's release `data-geonames-2026-12-13`. The postcodes in the detailed layer
(`geodata/`, #521), 1.04 million codes in 116 countries, are from GeoNames' postal code export,
`allCountries.zip`, as published on 2026-12-14, under the same licence; that snapshot is kept as the
asset `postalcodes-allCountries-2026-12-14.zip` of the same release.

The points of the US counties and ZIP codes (`data/counties.csv`, `data/zipcodes.csv`) are from the
US Census Bureau's 2025 Gazetteer Files, which are in the public domain. `data/README.md` lists the
files and what each is made from.

The districts outside the US (`data/districts/` and `data/districts.json`, #522) are from
[geoBoundaries](https://www.geoboundaries.org/) (gbOpen, administrative level 2; Runfola et al., 2020),
each country under its own licence. Only the countries whose licence asks for no more than attribution
are included: public domain, CC0, PDDL, CC BY 2.5, 3.0 and 4.0 (and CC BY 3.0 IGO), and the national
attribution licences of the UK, Canada, France, Germany, Singapore, Switzerland and Spain. Countries
under ODbL, CC BY-SA or direct-permission terms, and the US, are left out. The licence and source of
each country are in `data/districts.json`. The states and provinces the districts sit in are from
Natural Earth (public domain). District boundaries from geoBoundaries (Runfola et al., 2020),
www.geoboundaries.org, under each source's licence.

The states' populations (`data/states.json`) are the US Census Bureau's Vintage 2025 state population estimates (https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/state/totals/NST-EST2025-ALLDATA.csv), a product of a US federal agency, which is not subject to copyright (17 U.S.C. 105); the Bureau's data terms of service page states no licence in text, so that reading is not confirmed.

## Notes and open items

- The full text of each licence is in the package's `LICENSE` file in `node_modules`. Copies of
  those texts are not included in this repository (the MIT, BSD, ISC and Apache-2.0 notice
  conditions apply to redistribution). That has not been done here.
- Packages marked "no licence file in package" have no licence file in `node_modules`. For them,
  the `license` field in `package.json` is the only source checked here. There are 4 such
  packages: 3 in cosmos.gl and `@orchidjs/sifter`.
- Every JavaScript file in `dist/` and `vendor/` carries a copyright-notice block at the end (see
  "How this was checked"), in addition to any licence comment the library had itself. This file
  gives the licence names and upstream projects. `test/unit/third-party-notices.test.js` checks
  its versions and file names against `dist/versions.json` and `package-lock.json`.

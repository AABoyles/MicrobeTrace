# Data

Reference geodata that MicrobeTrace loads at runtime through `MT.getMapData` (`src/loading.js`).
Every file is fetched from `data/` by name, and the service worker caches it (`sw.js`).

`countries.json`, `labels.json` and `states.json` are made from Natural Earth (public domain),
`counties.csv` and `zipcodes.csv` from the US Census Bureau's gazetteer (public domain), and
`cities.csv` from GeoNames (CC BY 4.0), by `node scripts/build-geodata.js --base` (#504, #520, #523),
which downloads the pinned files, checks each one's SHA-256 and writes them. Each entry says what
it is made from.

The districts outside the US, `districts/` and `districts.json`, are from geoBoundaries, each
country under its own licence (#522), and are built by the same command from the files pinned in
`scripts/geoboundaries.json`. The postcodes are not here: they come with the detailed map data, in
`geodata/` (#521).

These files are the map's base layer: what it draws, and places nodes by, with nothing else
installed. The detailed layers (provinces and states worldwide, cities, rivers, lakes, roads,
railways, built-up areas, airports, ports, and finer coasts and borders) are built into `geodata/` by `scripts/build-geodata.js`,
also from Natural Earth, with more cities from GeoNames (CC BY 4.0: Help > About credits it); they are not committed, and the release archives carry them (see
`scripts/README.md`).

The repository's `LICENSE` (Apache-2.0, see `NOTICE`) covers the project's own code and the
contributions made to it. It doesn't say anything about the geodata in this directory.

## Files

| File | Contents | Source | Licence | Used by | History |
|---|---|---|---|---|---|
| `cities.csv` | The cities of GeoNames' `cities15000` (15,000 people or more), largest first, 31,820 rows. Columns: `name`; `names` (other names the city goes by, `|`-separated: its ASCII spelling and, for cities of 100,000 people or more, short Latin-script names such as Bombay or Londres); `country` (its `id` in `countries.json`); `state` (its state or province, by name); `code` (the state's code where GeoNames' is letters, such as the USPS code CA); `population`; and a point in the city (`_lat`, `_lon`). | GeoNames `cities15000` (snapshot of 2026-12-13) and `admin1CodesASCII.txt` (snapshot of 2026-12-14), both kept as assets of this repository's release `data-geonames-2026-12-13`, because GeoNames keeps no old copies. | CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/); credit GeoNames. | `MT.placeFinders` in `src/loading.js`, which places nodes by their City field. | Added for #520. |
| `counties.csv` | The US counties and county equivalents of the 50 states, DC and Puerto Rico: FIPS code (`fips`), state (`state`, its USPS code), name (`name`, as "Autauga County"), and a point inside each (`_lat`, `_lon`). 3,222 counties, then 2 rows for counties since renamed (Shannon County, SD, now Oglala Lakota, 46113; Wade Hampton Census Area, AK, now Kusilvak, 02270), at their new counties' points. | US Census Bureau, 2025 Gazetteer Files, counties (`2025_Gaz_counties_national.zip`): `GEOID`, `USPS`, `NAME`, and the internal point `INTPTLAT`/`INTPTLONG`, rounded to 3 decimal places. | Public domain (a work of the US government). | `MT.placeFinders` in `src/loading.js`, which places nodes by county FIPS code, or by name within their state. | Replaced `counties.json` (3,221 county polygons of unrecorded source, added in `d80920f`), with the map's county outlines and county shading, which were the only uses of its polygons. That file lacked 28 counties (Baltimore city and Fairfax County, VA among them) and had some points hundreds of kilometres off. Its Connecticut counties, replaced by nine planning regions in 2022, and Alaska's Valdez-Cordova Census Area, split in two in 2019, are no longer found. |
| `countries.json` | GeoJSON, 243 country polygons (with French Guiana apart from France, as the file before it had it). Properties: `name` (Natural Earth's `ADMIN`), `aliases` (its other names for the country, and the names the file before it used where they differ: Guinea Bissau, Macedonia, Swaziland, West Bank), `_lat`, `_lon` (Natural Earth's label point); each feature's `id` is its ISO 3166-1 alpha-3 code (Natural Earth's `ADM0_A3` where it has none). | Natural Earth v5.1.2, 1:50m Admin 0 Countries (`ne_50m_admin_0_countries`), simplified to 0.04° and rounded to 2 decimal places. | Public domain (https://www.naturalearthdata.com/about/terms-of-use/). | `components/geo_map.js` (the land, borders and shading) and `MT.placeFinders` (placing nodes by country name, alias or ISO code). | Added in `d80920f`. Minified in `3dcb8ed`. Remade from Natural Earth for #504; the 180 names of the old file are all still found (`test/unit/base-places.test.mjs`). |
| `districts.json` | The countries that `districts/` covers (133), each with its `licence`, `source` and `sourceURL`, and the geoBoundaries snapshot the files come from (`source` at the top): the credit to give for each country. | geoBoundaries gbOpen, admin level 2 (https://www.geoboundaries.org/), snapshot pinned in `scripts/geoboundaries.json`, with each country's own source as it gives it. | Each country's own licence, given in the file: public domain, CC0, PDDL, or an attribution licence. | `MT.placeFinders` in `src/loading.js`, when a session has a District field. | Added for #522. |
| `districts/` | One CSV for each of 133 countries, named by its `id` in `countries.json` (about 33,500 districts, 2.3 MB in all): `name`; `id` (the district's geoBoundaries id); `admin1` and `admin1code` (the state or province it is in); and a point inside the district (`_lat`, `_lon`). | geoBoundaries gbOpen, admin level 2 (https://www.geoboundaries.org/), pinned in `scripts/geoboundaries.json` and reduced by `scripts/districts.js`; `admin1` from Natural Earth's 1:10m states and provinces (public domain). | Each country's own licence (see `districts.json`). | `MT.placeFinders` in `src/loading.js`, which places nodes by their District field. | Added for #522. |
| `labels.json` | The names the map writes on it, as `{ countries, provinces, seas }`, each a list of `[name, lon, lat, from, to, rank]`: the English name, the point to write it at, the web map zoom levels from which and up to which it is written, and its rank (lower first where two would overlap). 243 countries (with French Guiana, as in `countries.json`), 3,983 states and provinces, and 295 seas, oceans, gulfs, bays and straits, each at the point of its largest part furthest from the shore. 156 kB. | Natural Earth v5.1.2: `ne_50m_admin_0_countries` (`LABEL_X`/`LABEL_Y`), `ne_10m_admin_1_states_provinces` (`latitude`/`longitude`) and `ne_10m_geography_marine_polys`, with their `min_label` and `max_label`. | Public domain (https://www.naturalearthdata.com/about/terms-of-use/). | `components/geo_map.js` (the labels drawn over the outlines). | Added for #523. |
| `states.json` | GeoJSON, 52 polygons: the 50 US states, the District of Columbia and Puerto Rico. Properties: `name`, `usps` (the USPS code, Natural Earth's `postal`; PR for Puerto Rico, which had none before), `_lat`, `_lon` (Natural Earth's label point). | Natural Earth v5.1.2: the United States' rows of 1:50m Admin 1 States and Provinces (`ne_50m_admin_1_states_provinces`), and Puerto Rico from 1:50m Admin 0 Countries, where Natural Earth has it; simplified to 0.01° and rounded to 3 decimal places. | Public domain. | `components/geo_map.js` (state outlines and shading) and `MT.placeFinders` (placing nodes by state name or USPS code). | Added in `d80920f`. Minified in `3dcb8ed`. Remade from Natural Earth for #504 (the detailed `admin1` layer draws every country's provinces; this file stays for placing and shading without it); the 52 names and codes of the old file are all still found (`test/unit/base-places.test.mjs`). |
| `zipcodes.csv` | ZIP code (`zipcode`) with a point inside its ZIP Code Tabulation Area (`_lat`, `_lon`). 33,791 rows. | US Census Bureau, 2025 Gazetteer Files, ZIP Code Tabulation Areas (`2025_Gaz_zcta_national.zip`): `GEOID` and the internal point `INTPTLAT`/`INTPTLONG`, rounded to 3 decimal places. | Public domain (a work of the US government). | `MT.placeFinders` in `src/loading.js`, which places nodes from their ZIP code field. | Replaced `data/zipcodes.json` in `f618dbb`. Remade from the Census Bureau's file: the one before (42,535 rows, of unrecorded source) also had ZIP codes with no area, those for PO boxes alone, single organizations and the military, which are no longer found. |

## Notes

- `cities.csv` holds a point for each city (GeoNames' coordinates), not its area.
- `counties.csv` and `zipcodes.csv` hold points, not boundaries. Each point is the Census
  Bureau's internal point, which lies inside its area (a centroid may not).
- `data/zipcodes.json`, which `zipcodes.csv` replaced, is still in the git history, before
  `f618dbb`, as is `counties.json`.
- `tracts.csv` (census tract centroids, also of unrecorded source and licence) was removed, and
  with it placing nodes by census tract.
- `stars.json` (300 stars for the old globe view's background, also of unrecorded source and
  licence) was removed when the globe became a mode of the map.
- Natural Earth asks for, but does not require, the credit "Made with Natural Earth. Free vector
  and raster map data @ naturalearthdata.com." Help > About gives it.

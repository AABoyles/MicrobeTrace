# Data

Reference geodata that MicrobeTrace loads at runtime through `MT.getMapData` (`src/loading.js`).
Every file is fetched from `data/` by name, and the service worker caches it (`sw.js`).

`countries.json` and `states.json` are made from Natural Earth (public domain) by
`node scripts/build-geodata.js --base` (#504), which downloads the pinned release, checks each
file's SHA-256 and writes them. The other files record their source and licence nowhere, and the
repository's history doesn't record either one. Each entry says what was found. Where a source
isn't recorded it says so, and nothing has been inferred.

These files are the map's base layer: what it draws, and places nodes by, with nothing else
installed. The detailed layers (provinces and states worldwide, cities, rivers, lakes, roads,
railways, and finer coasts and borders) are built into `geodata/` by `scripts/build-geodata.js`,
also from Natural Earth, with more cities from GeoNames (CC BY 4.0: Help > About credits it); they are not committed, and the release archives carry them (see
`scripts/README.md`).

The repository's `LICENSE` (Apache-2.0, see `NOTICE`) covers the project's own code and the
contributions made to it. It doesn't say anything about the geodata in this directory.

## Files

| File | Contents | Source | Licence | Used by | History |
|---|---|---|---|---|---|
| `counties.json` | GeoJSON, 3,221 US county polygons. Properties: `name`, `state`, `fips`, `_lat`, `_lon`. | Source not recorded. | Not recorded. | `components/geo_map.js` (county outlines and shading) and `MT.placeFinders` (placing nodes by county). | Added in `d80920f` (2018-03-05). Minified in `3dcb8ed` (2018-09-27). FIPS check added in `747d7b2` (2019-02-22). |
| `countries.json` | GeoJSON, 243 country polygons (with French Guiana apart from France, as the file before it had it). Properties: `name` (Natural Earth's `ADMIN`), `aliases` (its other names for the country, and the names the file before it used where they differ: Guinea Bissau, Macedonia, Swaziland, West Bank), `_lat`, `_lon` (Natural Earth's label point); each feature's `id` is its ISO 3166-1 alpha-3 code (Natural Earth's `ADM0_A3` where it has none). | Natural Earth v5.1.2, 1:50m Admin 0 Countries (`ne_50m_admin_0_countries`), simplified to 0.04° and rounded to 2 decimal places. | Public domain (https://www.naturalearthdata.com/about/terms-of-use/). | `components/geo_map.js` (the land, borders and shading) and `MT.placeFinders` (placing nodes by country name, alias or ISO code). | Added in `d80920f`. Minified in `3dcb8ed`. Remade from Natural Earth for #504; the 180 names of the old file are all still found (`test/unit/base-places.test.mjs`). |
| `states.json` | GeoJSON, 52 polygons: the 50 US states, the District of Columbia and Puerto Rico. Properties: `name`, `usps` (the USPS code, Natural Earth's `postal`; PR for Puerto Rico, which had none before), `_lat`, `_lon` (Natural Earth's label point). | Natural Earth v5.1.2: the United States' rows of 1:50m Admin 1 States and Provinces (`ne_50m_admin_1_states_provinces`), and Puerto Rico from 1:50m Admin 0 Countries, where Natural Earth has it; simplified to 0.01° and rounded to 3 decimal places. | Public domain. | `components/geo_map.js` (state outlines and shading) and `MT.placeFinders` (placing nodes by state name or USPS code). | Added in `d80920f`. Minified in `3dcb8ed`. Remade from Natural Earth for #504 (the detailed `admin1` layer draws every country's provinces; this file stays for placing and shading without it); the 52 names and codes of the old file are all still found (`test/unit/base-places.test.mjs`). |
| `zipcodes.csv` | ZIP code (`zipcode`) with one latitude and longitude per code (`_lat`, `_lon`). 42,535 rows. | Source not recorded. Converted from a larger GeoJSON in `f618dbb` (2019-01-14, "Converted big GeoJSON to smaller CSV", resolves #91). That GeoJSON isn't in the repository. | Not recorded. | `MT.placeFinders` in `src/loading.js`, which places nodes from their ZIP code field. | Replaced `data/zipcodes.json` in `f618dbb`. |

## Notes

- `zipcodes.csv` holds centroids, not boundaries.
- `data/zipcodes.json`, which `zipcodes.csv` replaced, is still in the git history, before
  `f618dbb`. It has the same content in a different format.
- `tracts.csv` (census tract centroids, also of unrecorded source and licence) was removed, and
  with it placing nodes by census tract.
- `stars.json` (300 stars for the old globe view's background, also of unrecorded source and
  licence) was removed when the globe became a mode of the map.
- Natural Earth asks for, but does not require, the credit "Made with Natural Earth. Free vector
  and raster map data @ naturalearthdata.com." Help > About gives it.
- Natural Earth has no US counties, so `counties.json` stays as it is.
- Anyone who knows where the other files came from, or the licence that applies to them, should record
  it here and in the commit that adds the file.

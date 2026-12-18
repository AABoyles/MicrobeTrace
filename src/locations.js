// @ts-check
// Locations: placing nodes on a map. The geodata in data/ (MT.getMapData), the node fields that
// hold places (found by name and by their values, #425), what each node's place is
// (MT.placeFinders, MT.locateNodes), the jitter of map positions, and the GeoJSON files a user
// adds to a map. LOCATION_NAMES, looksLikeLocation and detectLocationFields are plain functions,
// so the unit tests run them in Node (#667).
//
// installLocations(MT, env) adds these to MT: getMapData, geoJSONUpload, locationKinds,
// looksLikeLocation, detectLocationFields, pickLocationFields, placeFinders, getPostcodes,
// locateNodes and jitterer. installLoading (src/loading.js) calls it. It keeps the geodata in
// temp's mapData and reads the session's nodes, both from env, and MT.loadLibrary, MT.toast and
// MT.r01 at run time.
import { rewind, fiveDigitCode, jitterKm, moved } from './geo.js';

// Names a column of places or coordinates is likely to have, by kind, once
// lowercased and stripped of anything but letters and digits (#425). The
// first match in a list wins, so the plainest name comes first.
export const LOCATION_NAMES = {
  lat: ['lat', 'latitude', 'latdd', 'latdec', 'latdeg', 'ycoord'],
  lon: ['lon', 'long', 'lng', 'longitude', 'londd', 'londec', 'londeg', 'xcoord'],
  zipcode: ['zipcode', 'zip', 'zip5', 'zcta'],
  postcode: ['postcode', 'postalcode', 'postal', 'plz', 'cep', 'codigopostal', 'codepostal'],
  county: ['county', 'countyfips', 'countyname', 'fips', 'fipscode', 'countycode'],
  city: ['city', 'cityname', 'town', 'municipality', 'locality'],
  district: ['district', 'districtname', 'admin2', 'adm2', 'admin2name', 'subcounty', 'lga', 'departamento', 'municipio', 'kabupaten', 'regency'],
  state: ['state', 'stateabbr', 'statecode', 'statename', 'usstate', 'province', 'st'],
  country: ['country', 'countrycode', 'countryname', 'nation']
};

// Whether the values a column holds are plausible for a kind of location: most
// of the non-empty ones among the first few hundred must look right. Names of
// states, counties and countries are matched against the bundled files only
// when they are drawn, so those kinds are accepted by name alone.
const LOCATION_LOOKS = {
  lat: v => { const n = parseFloat(v); return isFinite(n) && Math.abs(n) <= 90; },
  lon: v => { const n = parseFloat(v); return isFinite(n) && Math.abs(n) <= 180; },
  zipcode: v => /^\d{3,5}(-\d{4})?$/.test(String(v).trim())
};
/**
 * @param {string} kind
 * @param {Iterable<any>} nodes
 * @param {string} name the field
 * @returns {boolean}
 */
export function looksLikeLocation(kind, nodes, name) {
  const looks = LOCATION_LOOKS[kind];
  if (!looks) return true;
  let seen = 0, good = 0;
  for (const d of nodes) {
    const v = d[name];
    if (v == null || v === '') continue;
    seen++;
    if (looks(v)) good++;
    if (seen >= 300) break;
  }
  return seen > 0 && good >= seen * 0.8;
}

// The node fields likely to hold each kind of location: an object of kind
// (country, state, district, county, city, postcode, zipcode, lat, lon) to the field's name. Found by
// name and by whether the values look right, so a "zip" column of text is
// not taken for ZIP codes. Latitude and longitude come together or not at all.
/**
 * @param {string[]} fields
 * @param {any[]} nodes
 * @returns {Record<string, string>}
 */
export function detectLocationFields(fields, nodes) {
  const squash = name => String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
  const found = {};
  Object.entries(LOCATION_NAMES).forEach(([kind, names]) => {
    const candidates = fields.map(name => /** @type {[number, string]} */ ([names.indexOf(squash(name)), name])).filter(([rank]) => rank >= 0).sort((a, b) => a[0] - b[0]);
    const match = candidates.find(([, name]) => looksLikeLocation(kind, nodes, name));
    if (match) found[kind] = match[1];
  });
  if (!found.lat || !found.lon) { delete found.lat; delete found.lon; }
  // A postcode needs its country (#521). A column of them with no country column, holding what
  // look like US ZIP codes, is taken for ZIP codes, as it was before there were postcodes.
  if (found.postcode && !found.country && !found.zipcode && looksLikeLocation('zipcode', nodes, found.postcode)) {
    found.zipcode = found.postcode;
    delete found.postcode;
  }
  return found;
}

/**
 * @param {any} MT
 * @param {any} env
 */
export function installLocations(MT, env) {
  // The geodata in data/, fetched once (a request made while another is under way
  // waits for it) and kept in temp.mapData by name. GeoJSON comes with its
  // polygons wound as d3 needs them (see rewind in geo.js). A failed fetch is
  // forgotten, so the next request tries again.
  const mapRequests = {};
  MT.getMapData = type => {
    const [name, format] = type.split(".");
    if (env.temp.mapData[name]) return Promise.resolve(env.temp.mapData[name]);
    if (!mapRequests[type]) {
      mapRequests[type] = fetch("data/" + type)
        .then(response => {
          if (!response.ok) throw new Error("Could not load data/" + type + " (HTTP " + response.status + ")");
          return format === "json" ? response.json() : response.text();
        })
        // Rewinding measures polygons with d3-geo, a lazy bundle (#354), so it waits for that
        .then(data => format === "csv" ? Papa.parse(data, { header: true }).data : MT.loadLibrary("geo").then(() => rewind(data)))
        .then(data => env.temp.mapData[name] = data)
        .finally(() => delete mapRequests[type]);
    }
    return mapRequests[type];
  };

  // Lets the user add GeoJSON files to a map: each file chosen with `input` is
  // given to add(data, color), which draws it and returns { setColor(color),
  // remove() }. Each is listed in `list` with a color picker and a remove
  // button.
  MT.geoJSONUpload = (input, list, add, color = '#000000') => {
    input.addEventListener('change', () => {
      Array.from(input.files).forEach(file => {
        if (!/\.(geo)?json$/i.test(file.name)) return MT.toast.error('"' + file.name + '" is not a GeoJSON file. Choose a file ending in .geojson or .json.');
        file.text().then(text => {
          const layer = add(JSON.parse(text), color);
          const name = document.createElement('div'), remove = document.createElement('a'), colorCell = document.createElement('div'), picker = document.createElement('input');
          name.className = 'col-9';
          name.textContent = file.name.split('.').slice(0, -1).join('.');
          remove.href = '#';
          remove.className = 'icon-action bi bi-x-circle align-middle p-1';
          remove.title = 'Remove this file';
          name.prepend(remove);
          colorCell.className = 'col-3';
          picker.type = 'color';
          picker.className = 'w-100';
          picker.value = color;
          colorCell.append(picker);
          picker.addEventListener('change', () => layer.setColor(picker.value));
          remove.addEventListener('click', e => {
            e.preventDefault();
            name.remove();
            colorCell.remove();
            layer.remove();
          });
          list.append(name, colorCell);
        }).catch(() => MT.toast.error('"' + file.name + '" could not be read as GeoJSON.'));
      });
      input.value = '';
    });
  };

  // Placing nodes on a map. The kinds of location field, from the least
  // precise to the most: a node takes the most precise location it has.
  MT.locationKinds = ['country', 'state', 'district', 'county', 'city', 'postcode', 'zipcode'];

  MT.looksLikeLocation = looksLikeLocation;

  // The node fields likely to hold each kind of location (see detectLocationFields), by default
  // in the session's nodes
  MT.detectLocationFields = (fields = env.session.data.nodeFields, nodes = env.session.data.nodes) => detectLocationFields(fields, nodes);

  // With none of a view's location fields (prefix + kind) chosen, the node
  // fields that look like them are used (#425)
  MT.pickLocationFields = (settings, prefix) => {
    const kinds = [...MT.locationKinds, 'lat', 'lon'];
    if (kinds.some(kind => ![undefined, null, 'None'].includes(settings.get(prefix + kind)))) return;
    Object.entries(MT.detectLocationFields()).forEach(([kind, name]) => settings.set(prefix + kind, name));
  };

  // What each node is at, by kind of location: an object of functions, one for
  // each kind whose field is chosen, each taking a node and returning the
  // country or state (a GeoJSON feature) or county, city or zipcode (a row of
  // counties.csv, cities.csv or zipcodes.csv) it names, or undefined. field(kind) is the node field
  // holding that kind of location, or null. A county (a row of counties.csv) is matched by its
  // FIPS code, or by name within the node's state. The map places nodes with these, and shades
  // regions by them.
  MT.placeFinders = async (field, nodes = []) => {
    const files = {
      countries: (field('country') || field('city') || field('postcode') || field('district')) && 'countries.json',
      districts: field('district') && 'districts.json',
      cities: field('city') && 'cities.csv',
      states: (field('state') || field('county')) && 'states.json',
      counties: field('county') && 'counties.csv',
      zipcodes: field('zipcode') && 'zipcodes.csv'
    };
    const data = {};
    await Promise.all(Object.entries(files).filter(([, file]) => file).map(([name, file]) => MT.getMapData(file).then(rows => data[name] = rows)));

    // Each map file, indexed by the values that match its places
    const index = (rows, keys) => {
      const index = new Map();
      rows.forEach(row => keys(row).forEach(k => {
        if (k != null && k === k && k !== '') index.set(String(k), row);
      }));
      return index;
    };
    const lookup = (index, value) => {
      if (value == null || value === '') return;
      const number = parseFloat(value);
      return index.get(String(value)) || (isFinite(number) && index.get(String(number))) || undefined;
    };

    const find = {};
    if (data.countries) {
      // By ISO code (the feature's id), name, or another name it goes by: Natural Earth's spellings,
      // and the ones countries.json used before it was remade from Natural Earth (#504)
      const i = index(data.countries.features, f => [f.id, f.properties.name, ...(Array.isArray(f.properties.aliases) ? f.properties.aliases : [])]);
      find.country = d => lookup(i, d[field('country')]);
    }
    if (data.states) {
      const i = index(data.states.features, f => [f.properties.usps, f.properties.name, f.properties.name.toLowerCase()]);
      const state = d => {
        const v = field('state') && d[field('state')];
        if (v == null || v === '') return;
        return lookup(i, v) || lookup(i, String(v).toUpperCase()) || lookup(i, String(v).toLowerCase());
      };
      if (field('state')) find.state = state;
      if (data.counties) {
        const counties = index(data.counties, c => [c.fips]);
        find.county = d => {
          const v = d[field('county')];
          const county = lookup(counties, v) || lookup(counties, fiveDigitCode(v));
          if (county || typeof v !== 'string' || !v) return county;
          // Otherwise by name ("Autauga County", or "Autauga"), within the node's state
          const s = state(d), name = v.toLowerCase();
          return s && data.counties.find(c => c.state === s.properties.usps && typeof c.name === 'string' &&
            (c.name.toLowerCase().includes(name) || name.includes(c.name.toLowerCase())));
        };
      }
    }
    // Cities, districts and postcodes are found by src/places.js, which loads only when one of
    // them is chosen, so the page's first download doesn't carry it (#356)
    if (data.cities || (find.country && (data.districts || field('postcode')))) {
      const places = await import('./places.js');
      if (data.cities) find.city = places.cityFinder(data.cities, data.countries, field);
      if (data.districts && find.country) find.district = await places.districtFinder(MT, data.districts, find.country, field, nodes);
      if (field('postcode') && find.country) find.postcode = await places.postcodeFinder(MT, find.country, field, nodes);
    }
    if (data.zipcodes) {
      const i = index(data.zipcodes, z => [z.zipcode]);
      // 2139 is 02139, whose leading zero was lost on the way (#410)
      find.zipcode = d => {
        const v = d[field('zipcode')];
        return lookup(i, v) || lookup(i, fiveDigitCode(v));
      };
    }
    return find;
  };

  // The postcodes of a country (#521), by its id in countries.json: rows of { postcode, _lat, _lon },
  // or null if the map has none for it (see src/places.js). Each file is fetched once.
  let postcodeLoader = null;
  MT.getPostcodes = async id => {
    const places = await import('./places.js');
    postcodeLoader = postcodeLoader || places.postcodeLoader(MT);
    return postcodeLoader(id);
  };

  // Where each of `nodes` is, as a Map of _id to [lat, lon]: the most precise
  // place it has (see MT.locationKinds), or its latitude and longitude. field is
  // as for MT.placeFinders, and also gives the latitude ('lat') and longitude
  // ('lon') fields.
  MT.locateNodes = async (nodes, field) => {
    const find = await MT.placeFinders(field, nodes);
    const at = place => {
      const p = place && (place.properties || place);
      return p && [parseFloat(p._lat), parseFloat(p._lon)];
    };
    const coordinate = (value, negative) => typeof value === 'string' ? (value.toUpperCase().includes(negative) ? -1 : 1) * parseFloat(value) : value;
    const lat = field('lat'), lon = field('lon');
    const positions = new Map();
    nodes.forEach(d => {
      let position;
      MT.locationKinds.forEach(kind => {
        const p = find[kind] && at(find[kind](d));
        if (p && isFinite(p[0]) && isFinite(p[1])) position = p;
      });
      if (lat && lon) {
        const p = [coordinate(d[lat], 'S'), coordinate(d[lon], 'W')];
        if (typeof p[0] === 'number' && typeof p[1] === 'number' && isFinite(p[0]) && isFinite(p[1])) position = p;
      }
      if (position) positions.set(d._id, position);
    });
    return positions;
  };

  // Random offsets for map positions, as the jitter setting (the farthest a node
  // moves, in km, as a power of ten, or -2 for none: see jitterKm, #530) says.
  // at(id, [lat, lon]) moves a position; reroll() picks new offsets.
  MT.jitterer = amount => {
    const offsets = new Map();
    return {
      at(id, [lat, lon]) {
        // (The setting is a distance, #530: see jitterKm)
        const km = jitterKm(amount());
        if (!km) return [lat, lon];
        if (!offsets.has(id)) offsets.set(id, [MT.r01() * Math.PI * 2, MT.r01()]);
        const [theta, j] = offsets.get(id);
        return moved([lat, lon], km * j, theta);
      },
      reroll: () => offsets.clear()
    };
  };
}

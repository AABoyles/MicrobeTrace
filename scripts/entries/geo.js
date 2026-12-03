// The map view's geography, loaded when the map first opens, and before any map data is
// rewound (#354). It adds d3-geo's functions to the page's d3 object (the primary bundle),
// which the view reads as d3.geoPath and so on. d3Geo is the bundle's marker: MT.loadLibrary
// checks for it, so a bundle that is already there is not fetched again.
import {
  geoAlbersUsa, geoArea, geoBounds, geoCentroid, geoContains, geoDistance, geoGraticule10,
  geoInterpolate, geoMercator, geoOrthographic, geoPath, geoProjectionMutator, geoRotation
} from 'd3-geo';
import { now, timer } from 'd3-timer';

globalThis.d3Geo = {
  geoAlbersUsa, geoArea, geoBounds, geoCentroid, geoContains, geoDistance, geoGraticule10,
  geoInterpolate, geoMercator, geoOrthographic, geoPath, geoProjectionMutator, geoRotation, now, timer
};
Object.assign(globalThis.d3, globalThis.d3Geo);

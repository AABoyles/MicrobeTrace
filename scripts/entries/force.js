// d3-force, for the bubbles view, loaded when that view first opens (#354). It adds the
// force functions to the page's d3 object (the primary bundle). d3Force is the bundle's
// marker, which MT.loadLibrary checks, as the geo bundle's is (scripts/entries/geo.js).
import { forceCollide, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';

globalThis.d3Force = { forceCollide, forceManyBody, forceSimulation, forceX, forceY };
Object.assign(globalThis.d3, globalThis.d3Force);

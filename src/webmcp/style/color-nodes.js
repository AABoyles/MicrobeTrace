// @ts-check
import { fail } from '../core.js';
import { obj, str } from '../schema.js';
import { T, checkVariable, toHex, applyAll, legend, result } from './helpers.js';
import { RAMP_SCHEMES, RAMP_SCALES } from '../../color-ramp.js';

export default {
  name: 'color_nodes',
  title: 'Color nodes',
  description: 'Chooses how nodes are colored: by the values of a node field (variable; each value gets a palette color, shown in the node color table) or, with variable "None", all one color (color, node-color). ' +
    'A numeric field (numbers, at least three distinct) is colored with a continuous ramp unless numbers is "categories" (for codes); scheme, scale and missing set the ramp, and the legend then has a ramp object (scheme, scale, domain [min, max], missing color). ' +
    'Any of these may be given. Applies in every view. Returns the settings changed and the node legend. Requires loaded data. Use set_node_value_colors to recolor particular values, set_palette to change the palette.',
  inputSchema: obj({
    variable: str('Node field to color by, or "None" for a single color'),
    color: str('The single color (#rrggbb or CSS name), used when variable is None'),
    numbers: str('How a numeric field is colored: "ramp" (default) or "categories" (a palette color per value, for codes)', { enum: ['ramp', 'categories'] }),
    scheme: str('The ramp\'s colors: viridis (default, color-blind safe), cividis, plasma, inferno, or stops (the low, medium and high colors, node-color-low/-medium/-high)', { enum: Object.keys(RAMP_SCHEMES) }),
    scale: str('How values are placed on the ramp: linear (default), quantile (by rank, for skewed values) or log', { enum: RAMP_SCALES }),
    missing: str('The color of nodes with no value of a ramped field (#rrggbb or CSS name)')
  }),
  execute: async ({ variable, color, numbers, scheme, scale, missing }) => {
    T.requireData();
    const map = {};
    if (variable !== undefined) map['node-color-variable'] = checkVariable('node', variable);
    if (color !== undefined) map['node-color'] = toHex(color);
    // (The schema's enums have already checked numbers, scheme and scale)
    if (numbers !== undefined) map['node-color-numeric'] = numbers;
    if (scheme !== undefined) map['node-color-scheme'] = scheme;
    if (scale !== undefined) map['node-color-ramp-scale'] = scale;
    if (missing !== undefined) map['node-color-missing'] = toHex(missing);
    if (!Object.keys(map).length) fail('Give variable and/or color (or numbers, scheme, scale or missing)');
    const r = await applyAll(map);
    return result(r, [], { legend: legend('node') });
  }
};

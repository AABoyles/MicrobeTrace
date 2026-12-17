// @ts-check
import { ctx } from '../context.js';
import { fail } from '../core.js';
import { obj, str, num } from '../schema.js';
import { T, S, W, nodes, checkVariable, timelineState, drawnRange, dateFields } from './helpers.js';
import { isTimelineField } from '../../timeline.js';

export default {
  name: 'set_timeline',
  title: 'Set global timeline',
  description: 'Turns on the global timeline for a node date field and/or moves its handle. The timeline shows the network as of a date: nodes dated after the handle are hidden (undated nodes stay), in every view. ' +
    'Give variable to start the timeline on that field (this shows the timeline bar at the bottom and starts with the handle at the end, showing every node), ' +
    'and date (any date text such as "2020-06-15") or position (0..1 along the timeline) to scrub the handle there. ' +
    'A position needs the timeline already drawn, so set variable in one call and position in a later one. A refused call changes nothing. ' +
    'Returns the timeline state (variable, start, end, target, counts). Requires loaded data with a date field.',
  inputSchema: obj({
    variable: str('Node field holding dates to run the timeline on (node-timeline-variable)'),
    date: str('Date to move the handle to, e.g. "2020-06-15"; the network shows nodes dated on or before it'),
    position: num('Alternatively, where to put the handle: 0 is the start, 1 the end', { minimum: 0, maximum: 1 })
  }),
  execute: async ({ variable, date, position }) => {
    T.requireData();
    if (variable === undefined && date === undefined && position === undefined) fail('Give variable, date or position');
    // Everything is checked before anything changes, so a refused call leaves the timeline as it was (#385)
    const current = W()['node-timeline-variable'];
    let field;
    if (variable !== undefined) {
      field = checkVariable('node', variable, { allowNone: false });
      const dated = nodes().filter(d => ctx.MT.parseDate(d[field])).length;
      // (Numbers that aren't years are not dates to the timeline, which refuses them, #551)
      if (dated < 2 || !isTimelineField(nodes().map(d => d[field]))) fail('Node field ' + field + ' has fewer than two dates. Date-like fields: ' + (dateFields().join(', ') || '(none found)'));
    }
    const on = field !== undefined || current !== 'None';
    let when = null;
    if (date !== undefined) {
      if (!on) fail('The timeline is not on. Pass variable (a date field) to start it');
      when = ctx.MT.parseDate(date);
      if (!when) fail('Not a date: ' + JSON.stringify(date));
    }
    if (position !== undefined && date === undefined) {
      // A position is a fraction of the drawn range, so it needs that range for the field the timeline shows now
      const drawnNow = on && (field === undefined || field === current) && drawnRange() && typeof ctx.MT.scrubTimeline === 'function';
      if (!drawnNow) {
        fail('The timeline is not drawn yet, so there is no range to put the handle on. Nothing was changed. ' +
          'Set variable (a date field) in one call, then position in a later call once the timeline is drawn');
      }
    }
    if (field !== undefined && current !== field) S().set('node-timeline-variable', field);
    if (date !== undefined || position !== undefined) {
      if (typeof ctx.MT.scrubTimeline !== 'function') fail('The timeline is not drawn yet. Set variable (a date field) first, then date once it is drawn');
      if (date === undefined) {
        const range = drawnRange();
        when = new Date(range.start.getTime() + position * (range.end.getTime() - range.start.getTime()));
      }
      ctx.MT.scrubTimeline(when);
    }
    return timelineState();
  }
};

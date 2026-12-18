// @ts-check
// The global timeline: a slider over the dates of the timeline variable that shows the
// network as of each date, and its Play button. Moved out of src/index.js (#614), which
// imports it. d3 comes from the page's bundle.
import { MTDates } from './dates.js';

// How long playing takes from the first date to the last (as the 151 steps of 200 ms it
// used to take), and how often at most the network is shown again while it plays (#551)
export const PLAY_MS = 30000;
export const STEP_MS = 100;

// Whether a value is a date the timeline can run along (#551). Dates read as MT.parseDate
// reads them, but not every number: parseDate reads a number that isn't a year or a yyyymmdd
// day as milliseconds into 1970, and Date reads text such as "35" as the year 2035, so a
// column of ages or counts would make a timeline of absurd dates.
/**
 * @param {unknown} value
 * @param {string} [order] the order of the field's numeric dates (MTDates.dateOrderOf)
 */
export function isTimelineDate(value, order) {
  if (value == null || value === '') return false;
  if (value instanceof Date) return !isNaN(+value);
  if (typeof value === 'number') return MTDates.isDateNumber(value);
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (/^\d+$/.test(text)) return MTDates.isDateNumber(+text) || MTDates.isDayNumber(text);
  if (text !== '' && !isNaN(+text)) return false;
  const date = MTDates.parseDate(text, order);
  if (!date) return false;
  // Date reads loose text such as "Site 1" or "1-2" as a day in 2001, so text the date
  // reader accepts as numeric parts (3/4/20) or with a four-digit year is a date, and
  // nothing else is
  return /^\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2}(\d{2})?\b/.test(text) || /\d{4}/.test(text);
}

// Whether a field's values are dates to run the timeline along: at least half of those
// present are (the rest are undated, as MT.dateFields counts them), and there is one
/** @param {unknown[]} values */
export function isTimelineField(values) {
  const present = values.filter(v => v != null && v !== '');
  const { order } = MTDates.dateOrderOf(present);
  const dated = present.filter(v => isTimelineDate(v, order)).length;
  return dated > 0 && dated * 2 >= present.length;
}

// How many of the sorted times are at or before `until`: the nodes the timeline shows,
// besides the undated (NaN sorts last, and NaN <= until is false, so they aren't counted)
/**
 * @param {Float64Array} sorted
 * @param {number} until
 */
export function countUpTo(sorted, until) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= until) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Where the handle is after `elapsed` ms of playing, on a track `width` long that it
// crosses in `duration` ms, having started from `from`
/**
 * @param {number} from
 * @param {number} elapsed
 * @param {number} width
 * @param {number} [duration]
 */
export function playPosition(from, elapsed, width, duration = PLAY_MS) {
  return Math.max(0, Math.min(width, from + elapsed / duration * width));
}

// Where a key moves the timeline's slider from `date` (#651), as a native range input
// would: the arrows step to the previous or next date a node has (so each step shows or
// hides some), Page Up and Page Down by a tenth of the span, Home and End to its ends.
// Returns null for a key the slider doesn't take.
/**
 * @param {string} key the KeyboardEvent's key
 * @param {number} date the handle's date, in ms
 * @param {Float64Array} sorted the nodes' times, sorted (the undated, NaN, last)
 * @param {number} start the first date of the track, in ms
 * @param {number} end the last date of the track, in ms
 * @returns {number | null}
 */
export function keyStep(key, date, sorted, start, end) {
  const clamp = t => Math.max(start, Math.min(end, t));
  switch (key) {
    case 'Home': return start;
    case 'End': return end;
    case 'PageUp': return clamp(date + (end - start) / 10);
    case 'PageDown': return clamp(date - (end - start) / 10);
    case 'ArrowRight':
    case 'ArrowUp': {
      // The first time after date; past the last, the end of the track
      const next = sorted[countUpTo(sorted, date)];
      return next === undefined || isNaN(next) ? end : clamp(next);
    }
    case 'ArrowLeft':
    case 'ArrowDown': {
      // The last time before date; before the first, the start of the track
      let lo = 0, hi = sorted.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid] < date) lo = mid + 1;
        else hi = mid;
      }
      return lo === 0 ? start : clamp(sorted[lo - 1]);
    }
    default: return null;
  }
}

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session and temp
 * @param {{ fitBottom: () => void }} page what the page keeps: the resize of the views for the bar
 * @returns {(variable?: any, previous?: any) => void} the function MT.showTimeline calls
 */
export function installTimeline(MT, env, { fitBottom }) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const settings = MT.settings, events = MT.events;
  const get = key => settings.get(key);
  // The animation frame of playing, while it plays
  let frame = 0;
  // A field refused for the timeline, until the setting is put back to None
  let refused = null;

  // The timeline's bar sits below the views, which shrink to make room for it
  function showTimelineBar(open) {
    byId("global-timeline-wrapper").style.display = open ? "block" : "none";
    fitBottom();
  }

  // The Play button says what it does next: Play, or Pause while playing. (Its text is
  // exactly that, which WebMCP's get_timeline reads; the icon has none.)
  function showPlaying(playing) {
    const button = byId("timeline-play-button");
    if (!button) return;
    const icon = document.createElement("span");
    icon.className = "bi me-1 " + (playing ? "bi-pause-fill" : "bi-play-fill");
    icon.setAttribute("aria-hidden", "true");
    button.replaceChildren(icon, playing ? "Pause" : "Play");
  }
  const isPlaying = () => frame !== 0;
  function stopPlaying() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    showPlaying(false);
  }

  // A new timeline variable starts over from the whole network, if the old one
  // had left part of it hidden
  function showWholeNetworkAgain() {
    if (MT.parseDate(env.session.state.timeEnd) < MT.parseDate(env.session.state.timeTarget)) {
      env.session.state.timeEnd = env.session.state.timeTarget;
      MT.setNodeVisibility(false);
      MT.setLinkVisibility(false);
      MT.updateStatistics();
    }
  }

  // Turns the timeline off: every node is shown again, and the nodes are
  // pinned or not as they were before the timeline pinned them
  function hideTimeline(pin) {
    byId("global-timeline-field").replaceChildren();
    settings.set("timeline-date-field", 'None');
    showTimelineBar(false);
    if (pin) pin.disabled = false;
    if(pin && !env.session.network.timelinePinned) {
      pin.click();
      MT.updatePinNodes(false);
    }
    env.session.network.timelineNodes = [];
    MT.setNodeVisibility(false);
    MT.setLinkVisibility(false);
    MT.updateStatistics();
  }

  // The nodes stay pinned while the timeline is on, so that they don't move as
  // it plays. Whether they were pinned already is kept for hideTimeline, unless
  // this is a saved session's timeline, which kept it itself.
  function pinForTimeline(pin, loadingJsonFile) {
    if (!pin || pin.disabled) return;
    if (!loadingJsonFile) {
      env.session.network.timelinePinned= env.session.network.allPinned;
      if(!env.session.network.allPinned) {
        MT.updatePinNodes(true);
        pin.click();
      }
      env.session.network.timelineNodes = MT.getNetworkNodes();
    }
    pin.disabled = true;
  }

  // The first and last dates of the timeline variable, or a span to show when
  // fewer than two nodes have one. (From the dates read once for the steps,
  // not from copies of the nodes.)
  function timelineDomain(field) {
    const dated = Array.from(MT.nodeTimes(field)).filter(time => !isNaN(time));
    if (dated.length < 2) return [+new Date(2000, 1, 1), +new Date()];
    return [dated.reduce((a, b) => Math.min(a, b)), dated.reduce((a, b) => Math.max(a, b))];
  }

  // The formats of the dates on the ticks and the handle: finer for shorter spans
  function timelineDateFormats(days) {
    var formatDateIntoYear = d3.timeFormat("%Y");
    var formatDateIntoMonthYear = d3.timeFormat("%b %y");
    var formatDateIntoMonth = d3.timeFormat("%b");
    var formatDateMonthYear = d3.timeFormat("%b %Y");
    var formatDateDateMonth = d3.timeFormat("%b %_d");
    return {
      // Each year named where it starts (or on the first tick)
      tick: (d, i) => {
        if (days<184) return formatDateDateMonth(d);
        else if (days<367) return d.getMonth() === 0 || i === 0 ? formatDateMonthYear(d) : formatDateIntoMonth(d);
        else if (days<367*5) return formatDateIntoMonthYear(d);
        else return formatDateIntoYear(d);
      },
      handle: d => {
        if (days<367) return formatDateDateMonth(d);
        else return formatDateMonthYear(d);
      }
    };
  }

  // Draws the timeline for the dates of field: its track, ticks, handle and
  // label, across the bar beside its Play button (so the bar is shown first,
  // to be measured). Returns what the functions below work on: the scale x,
  // the handle's place (current) and the end of the track (target).
  function drawTimeline(field) {
    const [startDate, endDate] = timelineDomain(field);
    const formats = timelineDateFormats(Math.floor((endDate - startDate) / 864e5));
    const margin = { left: 40, right: 40 };
    const bar = byId("global-timeline"), controls = byId("global-timeline-controls");
    const room = (bar && bar.clientWidth) || window.innerWidth;
    const width = Math.max(200, room - ((controls && controls.offsetWidth) || 0) - margin.left - margin.right - 16);
    // The handle's label above the track, the ticks' dates below it
    const height = 64, trackY = 30;
    var svgTimeline = d3.select("#global-timeline")
        .append("svg")
        .attr("width", width + margin.left + margin.right)
        .attr("height", height);
    var x = d3.scaleTime()
        .domain([startDate, endDate])
        .range([0, width])
        .clamp(true)
        .nice();
    // The handle starts at the end, as the network does, showing every node
    const tl = { x, field, start: startDate, current: width, target: width, date: +x.invert(width), formatHandle: formats.handle, shown: -1, times: null, sorted: null };
    var slider = svgTimeline.append("g")
        .attr("class", "slider")
        .attr("transform", "translate(" + margin.left + "," + trackY + ")");
    slider.append("line")
        .attr("class", "track")
        .attr("x1", x.range()[0])
        .attr("x2", x.range()[1])
      .select(function() { return this.parentNode.appendChild(this.cloneNode(true)); })
        .attr("class", "track-inset")
      .select(function() { return this.parentNode.appendChild(this.cloneNode(true)); })
        .attr("class", "track-overlay")
        .call(d3.drag()
            .on("start.interrupt", function() { slider.interrupt(); })
            // Pressing the track focuses the handle, as it would a range input's (#651). (Once
            // it's let go: the press itself would move the focus on, to the page.)
            .on("end.focus", function() { tl.handle.node().focus({ preventScroll: true }); })
            .on("start drag", function(event) {
              if (isPlaying()) stopPlaying();
              tl.current = Math.max(0, Math.min(tl.target, event.x));
              moveTimeline(tl, x.invert(tl.current));
            })
        );
    slider.insert("g", ".track-overlay")
      .attr("class", "ticks")
      .selectAll("text")
      .data(x.ticks(Math.max(2, Math.min(12, Math.floor(width / 70)))))
      .enter()
      .append("text")
      .attr("x", x)
      .attr("y", 24)
      .attr("text-anchor", "middle")
      .text(function(d, i) { return formats.tick(d, i); });
    // The part of the track up to the handle, filled as the app's other sliders are (#551)
    tl.fill = slider.insert("line", ".track-overlay")
        .attr("class", "track-fill")
        .attr("x1", 0)
        .attr("x2", width);
    // The handle is the slider for the keyboard and screen readers (#651). Its values are
    // the dates in ms, which its text says as a date.
    const [first, last] = x.domain().map(Number);
    tl.handle = slider.insert("circle", ".track-overlay")
        .attr("class", "handle")
        .attr("r", 8)
        .attr("cx", width)
        .attr("tabindex", 0)
        .attr("role", "slider")
        .attr("aria-label", "Timeline date")
        .attr("aria-orientation", "horizontal")
        .attr("aria-valuemin", first)
        .attr("aria-valuemax", last)
        .on("keydown", function(event) {
          if (event.altKey || event.ctrlKey || event.metaKey) return;
          shownAt(tl, tl.date);
          const to = keyStep(event.key, tl.date, tl.sorted, first, last);
          if (to === null) return;
          event.preventDefault();
          if (isPlaying()) stopPlaying();
          tl.current = x(to);
          moveTimeline(tl, new Date(to));
        });
    tl.label = slider.append("text")
        .attr("class", "label")
        .attr("text-anchor", "middle")
        .attr("x", width)
        .attr("y", -14)
        .text(formats.handle(endDate));
    // (At the end of the track, the handle says the last date a node has, as its label does)
    describeHandle(tl, last, endDate);
    return tl;
  }

  // The date a screen reader says for the slider: the handle's, with its year (#651)
  const formatFullDate = date => d3.timeFormat("%B %-d, %Y")(date);

  // The slider's value, and the date a screen reader says for it
  function describeHandle(tl, value, shown) {
    tl.handle
      .attr("aria-valuenow", Math.round(value))
      .attr("aria-valuetext", formatFullDate(shown));
  }

  // Puts the timeline's handle and its label at date h
  function placeTimelineHandle(tl, h) {
    const at = tl.x(h);
    tl.date = +h;
    tl.fill.attr("x2", at);
    tl.handle.attr("cx", at);
    describeHandle(tl, tl.date, h);
    tl.label
      .attr("x", at)
      .text(tl.formatHandle(h));
  }

  // How many dated nodes the timeline shows at h. The sorted times are made again only
  // when the nodes' dates change (MT.nodeTimes keeps the same array until then).
  function shownAt(tl, h) {
    const times = MT.nodeTimes(tl.field);
    if (times !== tl.times) {
      tl.times = times;
      tl.sorted = Float64Array.from(times).sort();
    }
    return countUpTo(tl.sorted, +h);
  }

  // Shows the network as of date h. While playing (lazy), it is shown again only when that
  // changes which nodes are shown: most frames move the handle past no node's date, and
  // showing the network again is the slow part of a step (#551).
  function showNetworkAt(tl, h, lazy) {
    env.session.state.timeEnd = h;
    const shown = shownAt(tl, h);
    if (lazy && shown === tl.shown) return false;
    tl.shown = shown;
    // The visible links don't depend on the date (only which of them have
    // both nodes shown), so they aren't worked out again at each step
    MT.setNodeVisibility(true);
    events.emitTogether(["node-visibility-change", "link-visibility-change"]);
    MT.updateStatistics();
    return true;
  }

  // Moves the handle to date h, and shows the network as of that date
  function moveTimeline(tl, h) {
    placeTimelineHandle(tl, h);
    showNetworkAt(tl, h, false);
  }

  // Plays from where the handle is (from the start again, once it's reached the end). Each
  // frame places the handle by the time since it started, so it moves at a steady pace
  // however long showing the network takes; the network follows at most every STEP_MS.
  function play(tl) {
    if (tl.current >= tl.target) tl.current = 0;
    const from = tl.current, began = performance.now();
    let shownAt = -Infinity;
    showPlaying(true);
    const tick = now => {
      tl.current = playPosition(from, now - began, tl.target);
      const h = tl.x.invert(tl.current);
      placeTimelineHandle(tl, h);
      const end = tl.current >= tl.target;
      if (end || now - shownAt >= STEP_MS) {
        if (showNetworkAt(tl, h, true)) shownAt = now;
      }
      if (end) {
        frame = 0;
        showPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }

  function toggleTimelinePlayback(tl) {
    if (isPlaying()) stopPlaying();
    else play(tl);
  }

  // The global timeline: a slider over the dates of the timeline variable that
  // shows the network as of each date. Showing it again for the same variable
  // (previous == variable, as when a session is loaded) keeps its place.
  const showTimeline = (variable = get("node-timeline-variable"), previous = variable) => {
      d3.select('#global-timeline svg').remove();
      stopPlaying();
      MT.scrubTimeline = null;
      MT.setTimelinePlaying = null;
      const pin = document.getElementById("pinbutton");
      let loadingJsonFile = previous === variable;
      if (previous !== 'None' && !loadingJsonFile) showWholeNetworkAgain();
      // Already stored when the change came from the setting itself, so this notifies
      // only when showTimeline is called directly with another variable
      settings.set("node-timeline-variable", variable);
      if (variable === "None") {
        // (Nothing was shown for a refused field, nor pinned)
        if (refused !== null && previous === refused) refused = null;
        else hideTimeline(pin);
        return;
      }
      // A field of numbers or words would make a timeline of absurd dates (#551). It is turned
      // off again once the setting's other subscribers have heard of this choice.
      if (!isTimelineField(env.session.data.nodes.map(d => d[variable]))) {
        if (MT.toast) MT.toast.warning(`The timeline runs along dates, and ${MT.titleize(variable)} has none, so it is off. Choose a field of dates in Timeline By.`);
        if (get("timeline-date-field") !== 'None') hideTimeline(pin);
        refused = variable;
        queueMicrotask(() => { if (get("node-timeline-variable") === variable) settings.set("node-timeline-variable", "None"); });
        return;
      }
      if(!env.temp.style.nodeColor) MT.showColorTable("node");
      pinForTimeline(pin, loadingJsonFile);
      let globalTimelineField =  (env.session.style.overwrite && variable == env.session.style.overwrite.globalTimelineFieldVariable ? env.session.style.overwrite.globalTimelineField : MT.titleize(variable)); // eslint-disable-line eqeqeq -- variable names may come from a saved session, where they may be stored as numbers
      document.getElementById("global-timeline-field").textContent = globalTimelineField;

      // (Shown before it's drawn, so the track can be as wide as the bar)
      showTimelineBar(true);
      const tl = drawTimeline(variable);
      d3.select("#timeline-play-button").on("click", () => toggleTimelinePlayback(tl));
      // Plays or pauses the animation, as the Play button does (WebMCP's control_timeline_playback)
      MT.setTimelinePlaying = play => {
        if (play != isPlaying()) toggleTimelinePlayback(tl); // eslint-disable-line eqeqeq -- play may arrive from WebMCP as 1 or 0, which must match a boolean
      };
      env.session.state.timeStart = tl.start;
      env.session.state.timeTarget = tl.x.invert(tl.target);
      // After the times above, so that any redraw this causes sees them
      settings.set("timeline-date-field", variable);
      if (loadingJsonFile && MT.parseDate(env.session.state.timeEnd) < MT.parseDate(env.session.state.timeTarget)) {
        let t = MT.parseDate(env.session.state.timeEnd);
        tl.current = tl.x(t);
        placeTimelineHandle(tl, t);
      }
      // Moves the timeline's handle to a date (for scripts and agents)
      MT.scrubTimeline = date => {
        const h = MT.parseDate(date);
        if (isPlaying()) stopPlaying();
        tl.current = tl.x(h);
        moveTimeline(tl, h);
      };
  };

  return showTimeline;
}

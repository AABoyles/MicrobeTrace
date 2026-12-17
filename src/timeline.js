// @ts-check
// The global timeline: a slider over the dates of the timeline variable that shows the
// network as of each date, and its Play button. Moved out of src/index.js (#614) and loaded
// by it the first time a timeline is shown or turned off, so the app shell doesn't carry it.
// d3 comes from the page's bundle.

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

  // The timeline's bar sits below the views, which shrink to make room for it
  function showTimelineBar(open) {
    byId("global-timeline-wrapper").style.display = open ? "block" : "none";
    fitBottom();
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
  // label. Returns what the functions below work on: the scale x, the handle's
  // place (current) and the end of the track (target).
  function drawTimeline(field) {
    const [startDate, endDate] = timelineDomain(field);
    const formats = timelineDateFormats(Math.floor((endDate - startDate) / 864e5));
    var margin = {top:50, right:50, bottom:0, left:50},
      network = document.querySelector(".network-view"),
      width = (((network && network.parentElement.clientWidth) || window.innerWidth) * 4 / 5) - margin.left - margin.right,
      height = 200 - margin.top - margin.bottom;
    var svgTimeline = d3.select("#global-timeline")
        .append("svg")
        .attr("width", width + margin.left + margin.right)
        .attr("height", 120);
    var playButton = d3.select("#timeline-play-button");
    if (playButton.text() === "Pause") playButton.text("Play");
    var x = d3.scaleTime()
        .domain([startDate, endDate])
        .range([0, width])
        .clamp(true)
        .nice();
    // The handle starts at the end, as the network does, showing every node
    const tl = { x, start: startDate, current: width, target: width, playButton, formatHandle: formats.handle };
    // (Centered, as wide on each side as its title)
    var slider = svgTimeline.append("g")
        .attr("class", "slider")
        .attr("transform", "translate(" + margin.left + "," + height/2 + ")");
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
            .on("start drag", function(event) {
              tl.current = event.x;
              moveTimeline(tl, x.invert(tl.current));
              if (playButton.text() === "Pause") {
                playButton.text("Play");
                clearInterval(env.session.timeline);
              }
            })
        );
    slider.insert("g", ".track-overlay")
      .attr("class", "ticks")
      .attr("transform", "translate(0," + 18 + ")")
      .selectAll("text")
      .data(x.ticks(12))
      .enter()
      .append("text")
      .attr("x", x)
      .attr("y", 10)
      .attr("text-anchor", "middle")
      .text(function(d, i) { return formats.tick(d, i); });
    tl.handle = slider.insert("circle", ".track-overlay")
        .attr("class", "handle")
        .attr("r", 9)
        .attr("cx", width);
    tl.label = slider.append("text")
        .attr("class", "label")
        .attr("text-anchor", "middle")
        .attr("x", width)
        .text(formats.handle(endDate))
        .attr("transform", "translate(0," + (-20) + ")");
    return tl;
  }

  // Puts the timeline's handle and its label at date h
  function placeTimelineHandle(tl, h) {
    tl.handle.attr("cx", tl.x(h));
    tl.label
      .attr("x", tl.x(h))
      .text(tl.formatHandle(h));
  }

  // Moves the handle to date h, and shows the network as of that date
  function moveTimeline(tl, h) {
    placeTimelineHandle(tl, h);
    env.session.state.timeEnd = h;
    // The visible links don't depend on the date (only which of them have
    // both nodes shown), so they aren't worked out again at each step
    MT.setNodeVisibility(true);
    events.emitTogether(["node-visibility-change", "link-visibility-change"]);
    MT.updateStatistics();
  }

  // One step of playing: it stops once past the end of the track
  function stepTimeline(tl) {
    moveTimeline(tl, tl.x.invert(tl.current));
    if (tl.current > tl.target) {
      tl.current = 0;
      clearInterval(env.session.timeline);
      tl.playButton.text("Play");
      return;
    }
    tl.current = tl.current + (tl.target/151);
  }

  function toggleTimelinePlayback(tl) {
    if (tl.playButton.text() === "Pause") {
      tl.playButton.text("Play");
      clearInterval(env.session.timeline);
    } else {
      tl.playButton.text("Pause");
      // From the start again, once it's reached the end
      if (tl.current >= tl.target) tl.current = 0;
      env.session.timeline = setInterval(() => stepTimeline(tl), 200);
    }
  }

  // The global timeline: a slider over the dates of the timeline variable that
  // shows the network as of each date. Showing it again for the same variable
  // (previous == variable, as when a session is loaded) keeps its place.
  const showTimeline = (variable = get("node-timeline-variable"), previous = variable) => {
      d3.select('#global-timeline svg').remove();
      clearInterval(env.session.timeline);
      MT.scrubTimeline = null;
      MT.setTimelinePlaying = null;
      const pin = document.getElementById("pinbutton");
      let loadingJsonFile = previous === variable;
      if (previous !== 'None' && !loadingJsonFile) showWholeNetworkAgain();
      // Already stored when the change came from the setting itself, so this notifies
      // only when showTimeline is called directly with another variable
      settings.set("node-timeline-variable", variable);
      if (variable === "None") {
        hideTimeline(pin);
        return;
      }
      if(!env.temp.style.nodeColor) MT.showColorTable("node");
      pinForTimeline(pin, loadingJsonFile);
      let globalTimelineField =  (env.session.style.overwrite && variable == env.session.style.overwrite.globalTimelineFieldVariable ? env.session.style.overwrite.globalTimelineField : MT.titleize(variable)); // eslint-disable-line eqeqeq -- variable names may come from a saved session, where they may be stored as numbers
      document.getElementById("global-timeline-field").textContent = globalTimelineField;

      const tl = drawTimeline(variable);
      tl.playButton.on("click", () => toggleTimelinePlayback(tl));
      // Plays or pauses the animation, as the Play button does (WebMCP's control_timeline_playback)
      MT.setTimelinePlaying = play => {
        if (play != (tl.playButton.text() === "Pause")) toggleTimelinePlayback(tl); // eslint-disable-line eqeqeq -- play may arrive from WebMCP as 1 or 0, which must match a boolean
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
      showTimelineBar(true);
      // Moves the timeline's handle to a date (for scripts and agents)
      MT.scrubTimeline = date => {
        const h = MT.parseDate(date);
        tl.current = tl.x(h);
        moveTimeline(tl, h);
      };
  };

  return showTimeline;
}

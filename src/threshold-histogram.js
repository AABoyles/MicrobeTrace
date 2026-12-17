// @ts-check
// The histogram of the links' values beside the link threshold, with a mark at the threshold
// on which a click or drag sets it. Moved out of src/index.js (#614); d3 comes from the page's
// bundle.

/**
 * @param {any} MT
 * @param {any} env the page's `self`, which supplies the session
 */
export function installThresholdHistogram(MT, env) {
  /** @type {(id: string) => any} */
  const byId = id => document.getElementById(id);
  const settings = MT.settings;
  const get = key => settings.get(key);

  // A histogram of the links' values, marking the threshold, on which a click
  // or drag sets it. It's drawn 280 wide and stretched to fit its column.
  let thresholdScale = null;
  MT.markThreshold = value => {
    if (!thresholdScale) return;
    const [x0, x1] = thresholdScale.range();
    const x = Math.max(x0, Math.min(x1, thresholdScale(value)));
    d3.select("svg#link-threshold-sparkline line.threshold-mark").attr("x1", x).attr("x2", x);
  };
  MT.updateThresholdHistogram = () => {
    let width = 280,
      height = 48,
      svg = d3
        .select("svg#link-threshold-sparkline")
        .each(function () { this.replaceChildren(); })
        .attr("viewBox", `0 0 ${width} ${height}`)
        .attr("preserveAspectRatio", "none");

    // Binned straight from the graph: there can be tens of millions of links
    let lsv = get("link-sort-variable"),
      g = env.session.data.graph,
      max = Number.MIN_SAFE_INTEGER,
      min = Number.MAX_SAFE_INTEGER;
    g.forEachValue(lsv, v => {
      v = parseFloat(v);
      // Saturated distances are Infinity, and have no place on the scale (#281)
      if (!isFinite(v)) return;
      if (v < min) min = v;
      if (v > max) max = v;
    });
    let ticks = 40;

    let x = d3
      .scaleLinear()
      .domain([min, max])
      .range([0, width]);

    // Same bins as d3.histogram with these thresholds
    let thresholds = x.ticks(ticks).filter(t => t > min && t < max);
    let edges = [min].concat(thresholds, [max]);
    let bins = edges.slice(1).map((x1, i) => ({ x0: edges[i], x1: x1, length: 0 }));
    g.forEachValue(lsv, v => {
      v = parseFloat(v);
      if (!(v >= min && v <= max)) return;
      bins[Math.min(d3.bisectRight(thresholds, v), bins.length - 1)].length++;
    });

    let y = d3
      .scaleLinear()
      .domain([0, d3.max(bins, d => d.length)])
      .range([height, 0]);

    let bar = svg
      .selectAll(".bar")
      .data(bins)
      .enter()
      .append("g")
      .attr("class", "bar")
      .attr("transform", d => "translate(" + x(d.x0) + "," + y(d.length) + ")");

    bar
      .append("rect")
      .attr("x", 1)
      .attr("width", 6)
      .attr("height", d => height - y(d.length));

    svg.append("line").attr("class", "threshold-mark").attr("y1", 0).attr("y2", height);
    thresholdScale = x;
    MT.markThreshold(get("link-threshold"));

    // The value under the pointer. Dragging shows the threshold as it moves;
    // the network follows on release.
    const thresholdAt = event => parseFloat(x.invert(d3.pointer(event, svg.node())[0]).toFixed(3));
    svg.on("click", event => settings.set("link-threshold", thresholdAt(event)));
    svg.on("mousedown", event => {
      event.preventDefault();
      svg.on("mousemove", event => {
        byId("link-threshold").value = thresholdAt(event);
        MT.markThreshold(thresholdAt(event));
      });
      svg.on("mouseup mouseleave", event => {
        settings.set("link-threshold", thresholdAt(event));
        svg.on("mousemove", null).on("mouseup", null).on("mouseleave", null);
      });
    });
  };
}

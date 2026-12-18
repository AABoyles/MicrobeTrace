// @ts-check
// The map's projections and the arithmetic of moving them (#667, moved out of
// components/geo_map.js): making a flat map or a globe, fitting either to what it shows, turning
// the globe, looping the flat map round the antimeridian, and blending one projection into the
// other as the view switches (#506). None of it keeps state or touches the page, so it runs in
// Node with d3-geo (test/unit/geo-map-projection.test.mjs); the view keeps the projection and
// the zoom, and calls these. The code is as it was.

// A projection's change takes this long to show, in milliseconds (#506)
export const TRANSITION = 750;
export const DEGREES = 180 / Math.PI;
export const SPHERE = { type: 'Sphere' };

export const newProjection = kind => kind === 'globe' ? d3.geoOrthographic().clipAngle(90).precision(0.3)
  // A flat map draws straight lines between the outlines' points, which are
  // close enough together; only the globe needs d3 to add points along its curves
  : d3.geoMercator().precision(0);

// The globe's rotation after the pointer (or an arrow key) moves it dx, dy pixels over its
// surface: as far round as that is on a globe of this radius, never past a pole
export function turned(rotation, dx, dy, radius) {
  const degrees = DEGREES / radius;
  return [rotation[0] + dx * degrees, Math.max(-90, Math.min(90, rotation[1] - dy * degrees)), rotation[2]];
}

// The rotation that faces a place, from the one the globe has: the short way round
export function facing(from, [lon, lat]) {
  let l = -lon;
  while (l - from[0] > 180) l -= 360;
  while (l - from[0] < -180) l += 360;
  return [l, Math.max(-90, Math.min(90, -lat)), from[2]];
}

// The x of a place on the flat map, moved by whole worlds into the band centred on the view
// that is one world wide
export function wrapX(x, width, world) {
  const left = (width - world) / 2;
  return left + ((((x - left) % world) + world) % world);
}

// Fits the globe, unturned, to a view w by h with 50 pixels clear round it; returns its radius
export function fitSphere(projection, width, height) {
  projection.rotate([0, 0, 0]).fitExtent([[50, 50], [width - 50, height - 50]], SPHERE);
  return projection.scale();
}

// Fits the globe to face the spots ([lon, lat]) given: turns it to their middle and returns how
// far to zoom (k) so they fill most of the view (no closer than the whole globe, no further than
// 50 times that), with its radius at k = 1 (baseScale)
export function fitGlobe(projection, width, height, spots) {
  const baseScale = fitSphere(projection, width, height);
  let k = 1;
  if (spots.length) {
    const center = d3.geoCentroid({ type: 'MultiPoint', coordinates: spots });
    projection.rotate([-center[0], -center[1], 0]);
    // A point at angle a from the center sits sin(a) of the radius from it
    const spread = d3.max(spots, p => d3.geoDistance(center, p));
    const reach = spread < Math.PI / 2 ? Math.sin(spread) : 1;
    k = Math.max(1, Math.min(50, 0.4 * Math.min(width, height) / (baseScale * Math.max(reach, 0.001))));
  }
  return { baseScale, k };
}

// Fits a flat projection to the target (GeoJSON) within the extent, in a view width wide;
// returns the fit (base), which zooming and panning then scale and move
export function fitFlat(projection, extent, target, width) {
  // Fitted turned to face the middle of what it fits, so places either side of the
  // antimeridian (Fiji and Samoa) are fitted together, the short way; then the same fit
  // unturned, the map looping to show them side by side
  const [[west], [east]] = d3.geoBounds(target);
  const middle = east >= west ? (west + east) / 2 : (west + east + 360) / 2;
  projection.rotate([-middle, 0, 0]).fitExtent(extent, target);
  let scale = projection.scale(), [tx, ty] = projection.translate();
  tx -= scale * middle / DEGREES;
  // No narrower than the view, zoomed about the middle of the fit
  const least = width / (2 * Math.PI);
  if (scale < least) {
    const cx = (extent[0][0] + extent[1][0]) / 2, cy = (extent[0][1] + extent[1][1]) / 2, f = least / scale;
    [scale, tx, ty] = [least, cx + (tx - cx) * f, cy + (ty - cy) * f];
  }
  projection.rotate([0, 0, 0]).scale(scale).translate([tx, ty]);
  return { scale, translate: [tx, ty] };
}

// Points spread over at least a degree, so one place doesn't fit as a dot
export function padded(points) {
  const [[x0, y0], [x1, y1]] = [[d3.min(points, p => p[0]), d3.min(points, p => p[1])], [d3.max(points, p => p[0]), d3.max(points, p => p[1])]];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, dx = Math.max(0.5, (x1 - x0) / 2), dy = Math.max(0.5, (y1 - y0) / 2);
  return points.concat([[cx - dx, cy - dy], [cx + dx, cy + dy]]);
}
// What a flat projection shows with nothing to fit: the inhabited world
export const whole = () => ({ type: 'MultiPoint', coordinates: [[-170, 72], [180, -56]] });

// How far from the point it faces the globe shows: to the edge of the disc, or to the
// farthest corner of the view when zoomed in past it (with a few pixels to spare, for lines)
export function globeReach(projection, width, height) {
  const [cx, cy] = projection.translate(), radius = projection.scale();
  const corner = Math.max(...[[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => Math.hypot(x - cx, y - cy))) + 4;
  return corner >= radius ? Math.PI / 2 : Math.asin(corner / radius);
}

// Whether the globe covers every corner of a view w by h (zoomed in so far there's no space)
export function fillsView(projection, w, h) {
  const [cx, cy] = projection.translate(), radius = projection.scale();
  return [[0, 0], [w, 0], [0, h], [w, h]].every(([x, y]) => Math.hypot(x - cx, y - cy) < radius - 1);
}

// Switching projections (#506): for TRANSITION ms each place is drawn between where the old
// projection put it and where the new one does (as in Observable's "projection transitions"),
// through a d3 projection of its own whose raw function blends the two in pixels. A globe's far
// side is clipped by a circle that grows from a hemisphere to the whole sphere (or shrinks back)
// as the globe goes (or comes).

// Where a projection puts a place, and what it is for the blend
export const endOf = (project, isGlobe) => ({ at: project, globe: isGlobe, scale: project.scale ? project.scale() : 1,
  rotation: isGlobe ? project.rotate() : null });

// The blend from one end (endOf) to the other: { from, to, projection, e, angle, facing, raf,
// scale, set }, where set(e) moves it to e (0 the old projection, 1 the new). A globe at the new
// end is read as it turns, so the blend follows it.
export function makeBlend(from, to) {
  const state = { rotation: [0, 0, 0] };
  const mix = t => (lambda, phi) => {
    // The blend's own rotation is the globe's, so the places the end projections need are
    // the ones before it
    const place = d3.geoRotation(state.rotation).invert([lambda * DEGREES, phi * DEGREES]);
    // (Mercator's poles are out at infinity)
    const at = end => end.at(end.globe ? place : [place[0], Math.max(-85, Math.min(85, place[1]))]);
    let a = at(from), b = at(to);
    const fine = p => p && isFinite(p[0]) && isFinite(p[1]);
    if (!fine(a)) a = b;
    if (!fine(b)) b = a;
    return fine(a) ? [a[0] + t * (b[0] - a[0]), -(a[1] + t * (b[1] - a[1]))] : [NaN, NaN];
  };
  const mutate = d3.geoProjectionMutator(mix);
  const mixed = mutate(0).scale(1).translate([0, 0]).precision(1);
  const blend = { from, to, projection: mixed, e: 0, angle: Math.PI, facing: null, raf: 0,
    scale: Math.max(from.scale, to.scale), set: null };
  blend.set = e => {
    blend.e = e;
    state.rotation = from.globe ? from.rotation : to.globe ? to.at.rotate() : [0, 0, 0];
    mutate(e);
    mixed.rotate(state.rotation);
    // d3 draws a place at translate + scale * (raw(place) - raw(centre)); the centre's raw
    // position (d3 takes it unrotated) is not the origin, so translate to it (y unflipped) and the blend draws places
    // where the ends do, not shifted by about half the view (#684)
    const [cx, cy] = mix(e)(0, 0);
    mixed.translate([cx, -cy]);
    const round = from.globe ? 1 - e : to.globe ? e : null;
    // From a hemisphere to nearly all of the sphere
    if (round === null) {
      mixed.clipAngle(null);
      blend.angle = Math.PI;
      blend.facing = null;
    } else {
      const degrees = 90 + 89 * (1 - round);
      mixed.clipAngle(degrees);
      blend.angle = degrees / DEGREES;
      blend.facing = [-state.rotation[0], -state.rotation[1]];
    }
  };
  blend.set(0);
  return blend;
}

// How far along the blend is at a fraction e of its time: slow, fast, slow (cubic in and out)
export const ease = e => e < 0.5 ? 4 * e * e * e : 1 - Math.pow(-2 * e + 2, 3) / 2;

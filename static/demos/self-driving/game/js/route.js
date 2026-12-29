// The route: a smooth line on flat ground that the ego lane is centred on.
//
// World frame: x, y in metres, angles counter-clockwise (y is LEFT of x), the
// same convention as perception/types.py. Everything on or beside the road is
// placed in road coordinates (s, d): s = metres along the route, d = metres to
// the left of it. That one idea keeps the road, the traffic and the scoring
// simple.

const STEP = 0.5; // spacing of the stored samples, metres

export class Route {
  /**
   * @param segments  [[length_m, radius_m], ...]; radius 0 = straight,
   *                  positive = bends left.
   * @param transition length over which curvature ramps between segments. Real
   *                  roads do this (clothoids) so that the driver can turn the
   *                  wheel at a finite rate; a jump would be undriveable.
   * @param lead      straight road built before s = 0 and after the end, so the
   *                  world never visibly stops.
   */
  constructor(segments, transition = 20, lead = 60, tail = 400) {
    this.length = segments.reduce((sum, [len]) => sum + len, 0);
    this.sMin = -lead;
    this.sMax = this.length + tail;
    const knots = curvatureKnots(segments, transition, this.sMin, this.sMax);
    const n = Math.round((this.sMax - this.sMin) / STEP) + 1;
    this.n = n;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.theta = new Float64Array(n);
    this.k = new Float64Array(n);
    for (let i = 0; i < n; i++) this.k[i] = interpolate(knots, this.sMin + i * STEP);

    // Integrate curvature -> heading -> position (midpoint rule), starting from
    // s = 0 at the origin heading along +x, in both directions.
    const i0 = Math.round(-this.sMin / STEP);
    for (let i = i0 + 1; i < n; i++) this.#integrate(i - 1, i, STEP);
    for (let i = i0 - 1; i >= 0; i--) this.#integrate(i + 1, i, -STEP);
  }

  #integrate(from, to, ds) {
    this.theta[to] = this.theta[from] + 0.5 * (this.k[from] + this.k[to]) * ds;
    const mid = 0.5 * (this.theta[from] + this.theta[to]);
    this.x[to] = this.x[from] + Math.cos(mid) * ds;
    this.y[to] = this.y[from] + Math.sin(mid) * ds;
  }

  /** Pose of the road point (s, d): {x, y, theta, k}. */
  at(s, d = 0) {
    const f = Math.min(Math.max((s - this.sMin) / STEP, 0), this.n - 1.001);
    const i = Math.floor(f), t = f - i;
    const lerp = (a) => a[i] + (a[i + 1] - a[i]) * t;
    const theta = lerp(this.theta);
    return {
      x: lerp(this.x) - Math.sin(theta) * d,
      y: lerp(this.y) + Math.cos(theta) * d,
      theta,
      k: lerp(this.k),
    };
  }

  /**
   * Road coordinates {s, d} of a world point. `sHint` is where the point was
   * last seen; searching only near it is fast and stops the answer from jumping
   * to another part of a winding route.
   */
  project(px, py, sHint, window = 15) {
    const clampIndex = (i) => Math.min(Math.max(i, 0), this.n - 2);
    const lo = clampIndex(Math.floor((sHint - window - this.sMin) / STEP));
    const hi = clampIndex(Math.ceil((sHint + window - this.sMin) / STEP));
    let best = lo, bestDist = Infinity;
    for (let i = lo; i <= hi; i++) {
      const dist = (this.x[i] - px) ** 2 + (this.y[i] - py) ** 2;
      if (dist < bestDist) { bestDist = dist; best = i; }
    }
    // Refine: at the nearest sample, split the offset into along and across.
    const dx = px - this.x[best], dy = py - this.y[best];
    const c = Math.cos(this.theta[best]), sn = Math.sin(this.theta[best]);
    const across = -dx * sn + dy * c;
    // On a bend, a step ds of route is longer/shorter at lateral offset d.
    const along = (dx * c + dy * sn) / Math.max(0.2, 1 - this.k[best] * across);
    return { s: this.sMin + best * STEP + along, d: across };
  }
}

function curvatureKnots(segments, transition, sMin, sMax) {
  const kappa = segments.map(([, radius]) => (radius ? 1 / radius : 0));
  const all = [0, ...kappa, 0]; // straight before and after
  const knots = [[sMin, 0]];
  let s = 0;
  for (let i = 0; i + 1 < all.length; i++) {
    knots.push([s - transition / 2, all[i]], [s + transition / 2, all[i + 1]]);
    if (i < segments.length) s += segments[i][0];
  }
  knots.push([sMax, 0]);
  return knots;
}

function interpolate(knots, s) {
  for (let i = 1; i < knots.length; i++) {
    const [s1, k1] = knots[i], [s0, k0] = knots[i - 1];
    if (s <= s1) return s1 > s0 ? k0 + ((k1 - k0) * (s - s0)) / (s1 - s0) : k1;
  }
  return 0;
}

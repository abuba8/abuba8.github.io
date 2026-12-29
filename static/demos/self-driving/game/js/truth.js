// Ground truth for scoring. It leaves the game in its own field and must never
// reach perception or control.

import { VEHICLE } from "./vehicle.js";

/** Corners of a rectangle centred at (x, y). */
function corners({ x, y, theta }, length, width) {
  const c = Math.cos(theta), s = Math.sin(theta);
  return [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => {
    const u = (a * length) / 2, v = (b * width) / 2;
    return [x + u * c - v * s, y + u * s + v * c];
  });
}

/**
 * Do two rotated rectangles overlap? Separating axis theorem: two convex shapes
 * are apart exactly if, seen along some edge normal, their shadows are apart.
 */
export function overlap(a, b) {
  for (const box of [a, b]) {
    for (let i = 0; i < 2; i++) {
      const [p, q] = [box[i], box[i + 1]];
      const axis = [q[1] - p[1], p[0] - q[0]];
      const shadow = (pts) => pts.map(([x, y]) => x * axis[0] + y * axis[1]);
      const sa = shadow(a), sb = shadow(b);
      if (Math.max(...sa) < Math.min(...sb) || Math.max(...sb) < Math.min(...sa)) return false;
    }
  }
  return true;
}

export function collides(vehicle, traffic) {
  const { frontAhead, rearBehind, halfWidth } = VEHICLE;
  const centre = vehicle.pointAhead((frontAhead - rearBehind) / 2);
  const ego = corners({ ...centre, theta: vehicle.theta }, frontAhead + rearBehind, 2 * halfWidth);
  return traffic.actors.some((a) => {
    const p = a.pose(traffic.route);
    if (Math.hypot(p.x - centre.x, p.y - centre.y) > a.length / 2 + 4) return false;
    // Mirrors stick out of the models' bounding boxes; ignore them.
    const width = a.isVehicle && a.kind !== "cyclist" ? Math.min(a.width, 2.0) : a.width;
    return overlap(ego, corners(p, a.length, width));
  });
}

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** The `gt` dictionary, used for scoring only. */
export function groundTruth({ scenario, route, vehicle, traffic, lights, road, collided }) {
  const { s, d } = road; // road coordinates of the camera's ground point
  const pose = route.at(s);
  const half = scenario.laneWidth / 2;

  // Nearest thing in our lane, measured camera to its nearest face, because
  // that is also what perception estimates.
  let lead = null;
  for (const a of traffic.actors) {
    const halfLength = (a.spec.crossing ? a.width : a.length) / 2;
    const halfWidth = (a.spec.crossing ? a.length : a.width) / 2;
    const gap = a.s - halfLength - s;
    const inLane = Math.abs(a.d) - halfWidth < half - 0.4;
    if (inLane && a.s > s && gap < 150 && (lead === null || gap < lead)) lead = Math.max(gap, 0);
  }
  const next = (scenario.junctions ?? []).filter((j) => j.s > s).sort((a, b) => a.s - b.s)[0];
  const light = lights.find((l) => l.junction.s > s);
  const limit = scenario.limits.filter((l) => l.s <= s).at(-1) ?? scenario.limits[0];
  return {
    lateral_offset_m: d,
    heading_error_rad: wrapAngle(vehicle.theta - pose.theta),
    curvature: pose.k,
    lane_width_m: scenario.laneWidth,
    collision: collided,
    lead_distance_m: lead,
    next_stop_line_m: next ? next.s - s : null,
    next_stop_kind: next ? next.kind : null,
    light_state: light ? light.state : null,
    speed_limit_kmh: limit.kmh,
    route_progress_m: s,
    route_length_m: route.length,
  };
}

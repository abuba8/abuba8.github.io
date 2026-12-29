// The seed's influence on the traffic. Success on one fixed layout proves
// little; with this, every seed is a slightly different drive.
//
// Seed 0 is the layout exactly as written in scenarios.js. Other seeds move
// things within bounds chosen so that each situation stays solvable: cars never
// start inside each other, parked cars stay in their bays, and a pedestrian
// never steps out nearer than a car at the speed limit can stop.

import { makeRng, uniform } from "./rng.js";

export function vary(scenario, seed) {
  if (seed === 0) return scenario;
  const rng = makeRng(seed + 1000);
  const around = (value, spread) => value + uniform(rng, -spread, spread);
  const scaled = (value, share) => value * uniform(rng, 1 - share, 1 + share);
  const parkedShift = uniform(rng, -5, 5); // neighbours in a bay move together

  const traffic = scenario.traffic.map((actor) => {
    if (actor.crossing) {
      // An earlier or later trigger is an earlier or later start.
      return { ...actor, s: around(actor.s, 8), speed: scaled(actor.speed, 0.2), trigger: around(actor.trigger, 5) };
    }
    if (actor.speed === 0) return { ...actor, s: around(actor.s + parkedShift, 1), d: around(actor.d, 0.08) };
    if (actor.kind === "pedestrian") return { ...actor, s: around(actor.s, 15), speed: scaled(actor.speed, 0.15) };
    return { ...actor, s: around(actor.s, actor.oncoming ? 30 : 12), speed: scaled(actor.speed, 0.1) };
  });
  const junctions = scenario.junctions?.map((j) => (
    j.kind === "light" ? { ...j, phase: uniform(rng, 0, j.green + j.yellow + j.red) } : j));
  return { ...scenario, traffic, junctions };
}

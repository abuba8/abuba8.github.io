// Other road users. Each one lives in road coordinates (s, d) and moves by
// simple, deterministic rules, so a run can be repeated exactly.

import { carModel, personModel } from "./models.js";
import { VEHICLE } from "./vehicle.js";

const PEOPLE = ["walker", "woman", "man"];

/**
 * Intelligent Driver Model (Treiber et al., 2000): acceleration of a driver at
 * speed v who wants v0, with a gap to a leader driving at vLead.
 */
export function idmAcceleration(v, v0, gap, vLead) {
  const aMax = 1.5, comfort = 2.0, headway = 1.5, standstill = 2.5;
  const wantedGap = standstill + Math.max(0, v * headway + (v * (v - vLead)) / (2 * Math.sqrt(aMax * comfort)));
  const free = 1 - (v / Math.max(v0, 0.1)) ** 4;
  return aMax * (free - (wantedGap / Math.max(gap, 0.1)) ** 2);
}

class Actor {
  constructor(spec, model) {
    this.spec = spec;
    this.kind = spec.kind;
    this.model = model;
    this.object = model.object;
    this.s = spec.s;
    this.d = spec.d;
    this.direction = spec.oncoming ? -1 : 1;
    this.speed = spec.speed;
    this.walked = 0;
    this.state = spec.crossing ? "waiting" : "moving";
    this.length = model.length;
    this.width = model.width;
    this.height = model.height;
  }

  get isVehicle() {
    return this.kind !== "pedestrian";
  }

  /** Heading relative to the road, radians. */
  get relativeHeading() {
    if (this.spec.crossing) return Math.sign(this.spec.toD - this.spec.d) * (Math.PI / 2);
    return this.direction > 0 ? 0 : Math.PI;
  }

  /** World pose of the centre of the actor. */
  pose(route) {
    const p = route.at(this.s, this.d);
    return { x: p.x, y: p.y, theta: p.theta + this.relativeHeading };
  }
}

export class Traffic {
  static async create(scenario, route) {
    let person = 0;
    const actors = await Promise.all((scenario.traffic ?? []).map(async (spec) => {
      const model = spec.kind === "pedestrian" ? await personModel(PEOPLE[person++ % PEOPLE.length])
        : await carModel(spec.kind === "cyclist" ? "cyclist" : spec.model, spec.colour);
      return new Actor(spec, model);
    }));
    return new Traffic(actors, route);
  }

  constructor(actors, route) {
    this.actors = actors;
    this.route = route;
    this.place();
  }

  /**
   * ego: {s, d, speed}. redLines: stop lines that currently mean "stop", as
   * [{s, direction}] for drivers going in that direction.
   */
  step(dt, ego, redLines) {
    for (const a of this.actors) {
      if (a.spec.crossing) this.#cross(a, dt, ego);
      else if (a.kind === "pedestrian") this.#move(a, a.spec.speed, dt);
      else if (a.spec.speed > 0) this.#drive(a, dt, ego, redLines);
    }
  }

  #move(a, speed, dt) {
    a.speed = speed;
    // Road coordinates stretch in a bend: at offset d, a step covers
    // 1 - k d metres per metre of s.
    const k = this.route.at(a.s).k;
    a.s += (a.direction * speed * dt) / Math.max(0.3, 1 - k * a.d);
    a.walked += speed * dt;
  }

  #cross(a, dt, ego) {
    if (a.state === "waiting" && ego.s > a.s - a.spec.trigger) a.state = "moving";
    if (a.state === "moving") {
      a.d += Math.sign(a.spec.toD - a.spec.d) * a.spec.speed * dt;
      a.walked += a.spec.speed * dt;
      a.speed = a.spec.speed;
      if ((a.spec.toD - a.d) * (a.spec.toD - a.spec.d) <= 0) a.state = "arrived";
    } else {
      a.speed = 0;
    }
  }

  #drive(a, dt, ego, redLines) {
    let gap = Infinity, vLead = a.speed;
    const consider = (s, d, halfLength, speed) => {
      const ahead = (s - a.s) * a.direction;
      if (ahead <= 0 || Math.abs(d - a.d) > 1.6) return;
      const g = ahead - halfLength - a.length / 2;
      if (g < gap) { gap = g; vLead = speed; }
    };
    for (const b of this.actors) {
      if (b === a) continue;
      consider(b.s, b.d, b.length / 2, b.direction === a.direction ? b.speed : 0);
    }
    const egoCentre = (VEHICLE.frontAhead - VEHICLE.rearBehind) / 2 - VEHICLE.cameraAhead;
    consider(ego.s + egoCentre, ego.d, (VEHICLE.frontAhead + VEHICLE.rearBehind) / 2, ego.speed);
    for (const line of redLines) {
      // Ignore a line that could only be obeyed with emergency braking.
      const ahead = (line.s - a.s) * a.direction - a.length / 2;
      if (line.direction === a.direction && ahead > (a.speed * a.speed) / 8) consider(line.s, a.d, 0, 0);
    }
    const accel = Math.max(-6, idmAcceleration(a.speed, a.spec.speed, gap, vLead));
    this.#move(a, Math.max(0, a.speed + accel * dt), dt);

    // Recycle oncoming traffic: once it is behind us, it returns far ahead in
    // the haze. The road then never runs empty, however slowly we drive.
    if (a.direction < 0 && a.s < ego.s - 70) {
      a.s = ego.s + 420 + (a.s % 7);
      if (a.s > this.route.sMax - 10) a.s = this.route.sMax + 1e4; // retired
    }
  }

  /** Move the 3D models to where the simulation says they are. */
  place() {
    for (const a of this.actors) {
      const p = a.pose(this.route);
      a.object.visible = a.s > this.route.sMin && a.s < this.route.sMax;
      a.object.position.set(p.x, a.kind === "pedestrian" && !onRoad(a) ? 0.12 : 0, -p.y);
      a.object.rotation.y = p.theta;
      if (a.model.setPhase) a.model.setPhase(0.2 + a.walked);
    }
  }
}

/** Pavements are 12 cm high; people crossing the road step down from them. */
function onRoad(actor) {
  return actor.d > -2.2 && actor.d < 5.7;
}

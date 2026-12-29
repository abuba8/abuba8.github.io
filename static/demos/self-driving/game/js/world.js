// One loaded scenario: road, scenery, signs, traffic and the ego car, plus the
// clock that moves them. No knowledge of cameras, sockets or keyboards here.

import * as THREE from "three";
import { Ground, junctionExtent } from "./ground.js";
import { Route } from "./route.js";
import { SCENARIOS } from "./scenarios.js";
import { buildFurniture, buildHouses, buildTrees } from "./scenery.js";
import { TrafficLightModel, buildSign, loadSignFont } from "./signs.js";
import { HAZE, aimSun, buildLights, buildSky } from "./sky.js";
import { Traffic } from "./actors.js";
import { collides, groundTruth } from "./truth.js";
import { vary } from "./variation.js";
import { VEHICLE, Vehicle } from "./vehicle.js";

// Physics always advances in steps of this size, whatever the frame rate. That
// is what makes a run repeatable.
export const PHYSICS_DT = 0.02;

const SIGNAL_BEYOND_LINE = 4.5; // metres

export class World {
  static async create(name, seed) {
    if (!SCENARIOS[name]) throw new Error(`unknown scenario "${name}"; have ${Object.keys(SCENARIOS)}`);
    const scenario = vary(SCENARIOS[name], seed);
    await loadSignFont();
    const route = new Route(scenario.route, scenario.transition);
    const traffic = await Traffic.create(scenario, route);
    const trees = await buildTrees(scenario, route, seed);
    return new World(name, scenario, seed, route, traffic, trees);
  }

  constructor(name, scenario, seed, route, traffic, trees) {
    Object.assign(this, { name, scenario, seed, route, traffic });
    this.time = 0;
    this.collided = false;
    const start = route.at(-VEHICLE.cameraAhead); // the camera starts at s = 0
    this.vehicle = new Vehicle(start.x, start.y, start.theta, scenario.startSpeed);
    this.road = { s: 0, d: 0 };

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(HAZE, 0.0021);
    this.sky = buildSky(seed + 40);
    const { sun, ambient } = buildLights();
    this.sun = sun;
    this.scene.add(this.sky, sun, sun.target, ambient);
    this.ground = new Ground(scenario, route, seed);
    this.scene.add(this.ground.group, trees, buildFurniture(scenario, route));
    if (scenario.scenery.buildings) this.scene.add(buildHouses(scenario, route, seed));
    for (const a of traffic.actors) this.scene.add(a.object);
    this.signs = [];
    this.lights = [];
    this.#placeSigns();
    this.#updateLights();
  }

  /** Put `object` beside the road, turned to face oncoming ego traffic. */
  #stand(object, s, d) {
    const p = this.route.at(s, d);
    object.position.set(p.x, 0, -p.y);
    // Turned a few degrees towards the road, as in reality (less glare).
    object.rotation.y = p.theta - 0.05;
    this.scene.add(object);
  }

  #placeSigns() {
    const edge = Math.min(...this.scenario.road.slabs.flat());
    // Behind the guard rail, where there is one.
    const d = edge - (this.scenario.road.kerbs ? 0.55 : this.scenario.guardRails ? 1.8 : 1.0);
    for (const limit of this.scenario.limits) {
      const sign = buildSign("speed_limit", { kmh: limit.kmh, size: this.scenario.signSize ?? 0.75 });
      this.#stand(sign, limit.s, d);
      this.signs.push(sign);
    }
    for (const junction of this.scenario.junctions ?? []) {
      if (junction.kind === "light") {
        const model = new TrafficLightModel();
        // Between stop line and junction, where a waiting driver can see it: the
        // camera covers only 32 degrees to the right.
        this.#stand(model.group, junction.s + SIGNAL_BEYOND_LINE, d);
        this.lights.push({ junction, model, state: "red" });
      } else {
        const sign = buildSign("stop", { size: 0.75 });
        this.#stand(sign, junction.s + 2.5, d);
        this.signs.push(sign);
      }
    }
  }

  #updateLights() {
    for (const light of this.lights) {
      const { green, yellow, red, phase = 0 } = light.junction;
      const t = (this.time + phase) % (green + yellow + red);
      light.state = t < green ? "green" : t < green + yellow ? "yellow" : "red";
      light.model.setState(light.state);
    }
  }

  get finished() {
    return this.road.s >= this.route.length;
  }

  /** Advance the world by a whole number of physics steps. */
  advance(command, steps) {
    for (let i = 0; i < steps && !this.finished && !this.collided; i++) {
      this.vehicle.step(command, PHYSICS_DT);
      const camera = this.vehicle.pointAhead(VEHICLE.cameraAhead);
      this.road = this.route.project(camera.x, camera.y, this.road.s);
      this.time += PHYSICS_DT;
      this.#updateLights();
      const redLines = this.lights.filter((l) => l.state !== "green").flatMap(({ junction }) => [
        { s: junction.s, direction: 1 },
        { s: junctionExtent(junction)[1] + 3, direction: -1 },
      ]);
      this.traffic.step(PHYSICS_DT, { ...this.road, speed: this.vehicle.speed }, redLines);
      this.collided = collides(this.vehicle, this.traffic);
    }
    this.traffic.place();
  }

  /** Prepare the scene for drawing from a given camera. */
  aim(camera) {
    this.sky.position.set(camera.position.x, 0, camera.position.z);
    this.ground.updateDetail(camera.position.x, -camera.position.z);
    const focus = this.vehicle.pointAhead(28);
    aimSun(this.sun, focus.x, -focus.y);
  }

  truth() {
    return groundTruth({ ...this, collided: this.collided });
  }

  dispose() {
    this.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.dispose();
      for (const m of [o.material].flat()) m.dispose();
    });
  }
}

// Entry point: ties the world, the views, the keyboard and Python together.
//
// Two ways of running time:
//   lockstep  the world stands still until Python sends a command, then moves
//             by exactly the requested dt. Slow perception changes nothing.
//   realtime  the world follows the wall clock and uses the latest command.

import { Hud } from "./hud.js";
import { Keyboard } from "./keyboard.js";
import { carModel } from "./models.js";
import { connect, NO_LINK } from "./net.js";
import { SCENARIOS } from "./scenarios.js";
import { Views } from "./views.js";
import { PHYSICS_DT, World } from "./world.js";

const params = new URLSearchParams(location.search);
const headless = params.has("headless"); // nobody watches: skip the human view
const offline = params.has("offline");   // no Python at all: only a human can drive
const WATCHDOG_S = 1.0;                  // brake if Python is silent this long ...
const WATCHDOG_MAX_S = 6.0;              // ... or longer, if it is known to be slow
const FRAME_INTERVAL_S = 1 / 15;         // realtime frames to Python
const COAST = { steer: 0, throttle: 0, brake: 0, mode: "", reason: "" };

const canvas = document.getElementById("view");
const views = new Views(canvas);
const hud = new Hud();
const keyboard = new Keyboard({
  KeyM: () => { if (!offline) manual = !manual; },
  KeyR: () => { resetRequested = true; },
  KeyC: () => { views.chase = !views.chase; },
  Digit1: () => switchScenario(0), Digit2: () => switchScenario(1),
  Digit3: () => switchScenario(2), Digit4: () => switchScenario(3),
});

let world = null;
let egoModel = null;
let episode = 0;          // counts resets, so Python notices one it did not ask for
let lockstep = false;
let manual = true;        // until Python connects, a human drives
let connected = false;
let resetRequested = false;
let wanted = { scenario: params.get("scenario") ?? "town", seed: Number(params.get("seed") ?? 0) };
let command = COAST;
let commandAt = 0;        // wall-clock time of the latest command
let commandGap = 0;       // typical time between commands, seconds

async function load(scenario, seed) {
  hud.banner("Building the road …");
  const next = await World.create(scenario, seed);
  if (!headless) egoModel ??= (await carModel("hatchback", "blue")).object;
  world?.dispose();
  world = next;
  wanted = { scenario, seed };
  views.setEnvironment(world, egoModel ? [{ object: egoModel }] : []);
  views.smoothTheta = null;
  if (!headless) {
    egoModel.visible = false;
    world.scene.add(egoModel);
  }
  command = COAST;
  episode += 1;
  resetRequested = false;
  hud.banner("");
}

function switchScenario(index) {
  wanted.scenario = Object.keys(SCENARIOS)[index];
  resetRequested = true;
}

const driver = () => (manual ? "manual" : connected ? "auto" : "waiting");

/** Everything Python may know after a step. `gt` is for the scorer only. */
function observation(id) {
  return {
    type: "obs", id, episode, scenario: world.name, seed: world.seed, manual,
    ego: { speed_mps: world.vehicle.speed, timestamp_s: world.time },
    gt: world.truth(),
    done: world.finished || world.collided,
  };
}

function drawForHuman() {
  if (headless) return;
  views.drawHuman(world, egoModel);
  hud.update({ world, command, driver: driver() });
  if (world.collided) hud.banner("Collision. Press R to try again.");
  else if (world.finished) hud.banner("Route complete. Press R to drive it again.");
}

const link = offline ? NO_LINK : connect({
  open: () => { connected = true; },
  close: () => { connected = false; manual = true; },
  overlay: (blob, info) => hud.overlay(blob, info),

  async reset(message) {
    lockstep = message.lockstep;
    manual = false;
    await load(message.scenario ?? wanted.scenario, message.seed ?? wanted.seed);
    link.send(observation(message.id), await views.captureDashcam(world));
    drawForHuman();
    commandAt = performance.now() / 1000;
    commandGap = 0;
  },

  async step(message) {
    command = message.command;
    const now = performance.now() / 1000;
    commandGap += 0.3 * (now - commandAt - commandGap);
    commandAt = now;
    if (!lockstep) return; // realtime: the loop below picks it up
    if (resetRequested) {
      await load(wanted.scenario, wanted.seed);
    } else {
      const steps = Math.max(1, Math.round(message.dt / PHYSICS_DT));
      const active = manual ? keyboard.command(message.dt, world.vehicle.speed) : command;
      world.advance(active, steps);
      if (manual) command = active;
    }
    link.send(observation(message.id), await views.captureDashcam(world));
    drawForHuman();
  },

  async truth(message) {
    const { png, objects } = await views.captureTruth(world);
    link.send({ type: "truth", id: message.id, objects }, png);
    drawForHuman();
  },
});

// ---- realtime loop -----------------------------------------------------------

let last = performance.now() / 1000;
let owed = 0;             // simulated time not yet computed
let frameAt = 0;
let capturing = false;

async function sendFrame() {
  capturing = true;
  const header = observation(null); // state and picture of the same instant
  link.send(header, await views.captureDashcam(world));
  capturing = false;
}

async function tick() {
  requestAnimationFrame(tick);
  const now = performance.now() / 1000;
  // After a pause (hidden tab, slow frame) do not try to catch up.
  const elapsed = Math.min(now - last, 0.25);
  last = now;
  if (!world || lockstep) return;
  if (resetRequested) {
    resetRequested = false;
    const { scenario, seed } = wanted;
    await load(scenario, seed);
    return;
  }
  owed += elapsed;
  const steps = Math.floor(owed / PHYSICS_DT);
  owed -= steps * PHYSICS_DT;
  if (manual) command = keyboard.command(elapsed, world.vehicle.speed);
  // Slow is not dead: braking between the commands of a slow client would stop
  // the car for good. Only silence much longer than usual counts.
  const patience = Math.min(Math.max(WATCHDOG_S, 3 * commandGap), WATCHDOG_MAX_S);
  const silent = !manual && now - commandAt > patience;
  world.advance(silent ? { ...COAST, brake: 0.5 } : command, steps);
  if (connected && !capturing && !link.busy && now - frameAt >= FRAME_INTERVAL_S) {
    frameAt = now;
    sendFrame();
  }
  drawForHuman();
}

function fitWindow() {
  if (headless) return;
  const scale = Math.min(devicePixelRatio, 2);
  views.resize(Math.round(innerWidth * scale), Math.round(innerHeight * scale));
}
addEventListener("resize", fitWindow);
fitWindow();
document.body.classList.toggle("headless", headless);

// Without Python (python -m sim.play) nobody sends "reset": start by ourselves.
document.getElementById("help-autopilot").hidden = offline;
if (offline || params.has("manual")) load(wanted.scenario, wanted.seed);
requestAnimationFrame(tick);

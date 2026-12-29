// Sky dome, distant hills and the sun. The dome is painted once at start-up, so
// clouds cost nothing per frame.

import * as THREE from "three";
import { fbm } from "./rng.js";
import { paint, toTexture } from "./textures.js";

const WIDTH = 2048, HEIGHT = 512;
const TOP = Math.PI / 2;               // elevation at the top row
export const HAZE = new THREE.Color(0xc3ced6);
// Direction from the ground to the sun: behind and left of a car that starts
// along +X, so that the cars ahead are seen from their sunlit side.
export const SUN_DIR = new THREE.Vector3(-0.5, 0.75, -0.42).normalize();

const mix = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const step = (lo, hi, v) => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

function skyColour(azimuth, elevation, seed) {
  const horizon = [203, 214, 222], zenith = [74, 122, 183];
  let c = mix3(horizon, zenith, Math.pow(Math.sin(Math.max(elevation, 0)), 0.55));

  // Clouds live on a flat layer: dividing by sin(elevation) squeezes them
  // together towards the horizon, exactly as perspective does.
  const sinE = Math.sin(elevation), cosE = Math.cos(elevation);
  const px = (Math.cos(azimuth) * cosE) / (sinE + 0.09);
  const py = (Math.sin(azimuth) * cosE) / (sinE + 0.09);
  const density = fbm(px * 0.9 + 40, py * 0.9 + 40, { octaves: 6, seed });
  const cover = step(0.5, 0.68, density) * step(0.02, 0.14, elevation);
  const lit = 1 - 0.3 * step(0.6, 0.85, density); // thick parts are greyer below
  c = mix3(c, [246 * lit, 247 * lit, 250 * lit], cover * 0.92);

  // Two ridges of hills. Farther ones are paler: air scatters light towards us.
  const ring = (freq, s) => {
    // Sampling noise on a circle makes the ridge join up after 360 degrees.
    const x = Math.cos(azimuth) * freq + 50, y = Math.sin(azimuth) * freq + 50;
    return fbm(x, y, { octaves: 5, seed: s });
  };
  const far = 0.02 + 0.075 * ring(3, seed + 1);
  const near = -0.01 + 0.06 * ring(6, seed + 2);
  if (elevation < far) c = [150, 168, 182];
  if (elevation < near) {
    const leaf = 0.85 + 0.3 * fbm(azimuth * 160, elevation * 160, { octaves: 2, seed: 4 });
    c = [104 * leaf, 119 * leaf, 104 * leaf];
  }
  return c;
}

/** Build the dome mesh. It follows the camera, so it always looks infinite. */
export function buildSky(seed) {
  const c = paint(WIDTH, (x, y) => {
    const elevation = TOP * (1 - (y + 0.5) / HEIGHT);
    return skyColour((x / WIDTH) * 2 * Math.PI, elevation, seed);
  }, HEIGHT);
  const texture = toTexture(c, { anisotropy: 1 });
  texture.wrapT = THREE.ClampToEdgeWrapping;
  const geometry = new THREE.SphereGeometry(400, 48, 16, 0, 2 * Math.PI, 0, TOP);
  const material = new THREE.MeshBasicMaterial({
    map: texture, side: THREE.BackSide, fog: false, depthWrite: false,
    toneMapped: false,
  });
  const dome = new THREE.Mesh(geometry, material);
  dome.renderOrder = 2; // after everything solid: only visible sky is drawn
  dome.frustumCulled = false;
  dome.name = "sky";
  return dome;
}

/** Sun with a shadow box that follows the car, plus blue-ish light from the sky. */
export function buildLights() {
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  Object.assign(sun.shadow.camera, { left: -38, right: 38, top: 38, bottom: -38, near: 1, far: 160 });
  const ambient = new THREE.HemisphereLight(0xbfd6ee, 0x7d7a68, 1.7);
  return { sun, ambient };
}

/** Centre the shadow box on a point of interest. */
export function aimSun(sun, x, z) {
  // Moving in whole shadow-map texels stops shadow edges from shimmering.
  const texel = 76 / 1024;
  x = Math.round(x / texel) * texel;
  z = Math.round(z / texel) * texel;
  sun.target.position.set(x, 0, z);
  sun.position.set(x, 0, z).addScaledVector(SUN_DIR, 80);
  sun.target.updateMatrixWorld();
}

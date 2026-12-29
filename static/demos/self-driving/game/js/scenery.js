// Scenery that never moves: trees, houses, poles, guard rails. None of it
// affects the driving, but the networks expect a world beside the road.

import * as THREE from "three";
import { QuadBuilder, junctionExtent } from "./ground.js";
import { fbm, makeRng, uniform } from "./rng.js";
import { SUN_DIR } from "./sky.js";
import { canvas, toTexture } from "./textures.js";

const steel = new THREE.MeshLambertMaterial({ color: 0x9aa0a3, side: THREE.DoubleSide });
const wood = new THREE.MeshLambertMaterial({ color: 0x5a4a3b });

/** True if (x, y) is at least `clearance` metres from every point of the route. */
function clearOfRoute(route, x, y, clearance) {
  for (let i = 0; i < route.n; i += 8) {
    if ((route.x[i] - x) ** 2 + (route.y[i] - y) ** 2 < clearance ** 2) return false;
  }
  return true;
}

/** True if road coordinate s lies in or next to a crossing road. */
function nearJunction(scenario, s, margin) {
  return (scenario.junctions ?? []).some((j) => {
    const [a, b] = junctionExtent(j);
    return s > a - margin && s < b + margin;
  });
}

// ---- trees -----------------------------------------------------------------

const TREE_KINDS = { // height range of the whole picture card, metres
  oak: [9, 14], ash: [9, 15], aspen: [8, 12], pine: [10, 18], bush: [2.2, 4],
};

/**
 * A tree is one textured card that always turns to face the camera
 * ("billboard"). Two triangles instead of 30 000, and from a road it is hard to
 * tell. The vertex shader does the turning; in the shadow pass the card faces
 * the sun instead.
 */
function billboard(material, facing) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sunDir = { value: SUN_DIR };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform vec3 sunDir;")
      .replace("#include <project_vertex>", `
        vec3 root = instanceMatrix[3].xyz;
        float size = length(instanceMatrix[1].xyz);
        vec3 facing = ${facing};
        vec3 side = normalize(vec3(facing.z, 0.0, -facing.x));
        vec3 worldPos = root + size * (side * position.x + vec3(0.0, position.y, 0.0));
        vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
        gl_Position = projectionMatrix * mvPosition;`);
  };
  return material;
}

export async function buildTrees(scenario, route, seed) {
  const { trees: density, treeNear, treeFar } = scenario.scenery;
  const slabs = scenario.road.slabs.flat();
  const right = Math.min(...slabs), left = Math.max(...slabs);
  const rng = makeRng(seed + 21);
  const places = Object.fromEntries(Object.keys(TREE_KINDS).map((k) => [k, []]));

  for (let s = route.sMin; s < route.sMax; s += 6 / density) {
    for (const sideSign of [-1, 1]) {
      // Trees come in groups: low-frequency noise decides where.
      if (fbm(s / 45, sideSign * 7, { octaves: 2, seed: seed + 22 }) < 0.4) continue;
      const along = s + uniform(rng, -3, 3);
      const reach = treeNear + (treeFar - treeNear) * rng() ** 1.7;
      if (nearJunction(scenario, along, 7) && rng() < 0.9) continue;
      const p = route.at(along, sideSign > 0 ? left + reach : right - reach);
      if (!clearOfRoute(route, p.x, p.y, treeNear + 2)) continue;
      const roll = rng();
      const kind = roll < 0.32 ? "oak" : roll < 0.6 ? "ash" : roll < 0.66 ? "aspen" : roll < 0.8 ? "pine" : "bush";
      const [lo, hi] = TREE_KINDS[kind];
      places[kind].push({ x: p.x, y: p.y, size: uniform(rng, lo, hi) });
    }
  }

  const loader = new THREE.TextureLoader();
  const group = new THREE.Group();
  const card = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  for (const [kind, list] of Object.entries(places)) {
    if (!list.length) continue;
    const map = await loader.loadAsync(`assets/trees/${kind}.webp`);
    map.colorSpace = THREE.SRGBColorSpace;
    // The picture already contains sunlight, so it is drawn unlit.
    const material = billboard(new THREE.MeshBasicMaterial({
      map, alphaTest: 0.4, side: THREE.DoubleSide, toneMapped: false,
    }), "cameraPosition - root");
    const mesh = new THREE.InstancedMesh(card, material, list.length);
    const m = new THREE.Matrix4(), tint = new THREE.Color();
    list.forEach((t, i) => {
      m.makeScale(t.size, t.size, t.size).setPosition(t.x, -0.05, -t.y);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tint.setScalar(uniform(rng, 0.75, 1.15)));
    });
    mesh.castShadow = true;
    mesh.customDepthMaterial = billboard(new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.4, side: THREE.DoubleSide,
    }), "sunDir");
    mesh.userData.seg = "undrivable";
    mesh.userData.billboard = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

// ---- houses ----------------------------------------------------------------

const WALLS = ["#c9b79a", "#d8d2c4", "#a9604a", "#b9a184", "#cfc7b8", "#8f9a9d", "#c7a07a"];

/** Front of a house, 512 px = 12 m wide: windows, doors, some shops. */
function facadeTexture(rng, wall, floors) {
  const w = 512, h = 128 * floors, px = w / 12;
  const c = canvas(w, h);
  const ctx = c.getContext("2d");
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, w, h);
  if (wall === "#a9604a") { // brick courses
    ctx.strokeStyle = "rgba(225,205,185,0.28)";
    for (let y = 0; y < h; y += 5) ctx.strokeRect(-2, y, w + 4, 5);
  }
  for (let i = 0; i < 2600; i++) { // weathering
    ctx.fillStyle = `rgba(${rng() < 0.5 ? "0,0,0" : "255,255,255"},${uniform(rng, 0.01, 0.05)})`;
    ctx.fillRect(rng() * w, rng() * h, uniform(rng, 2, 16), uniform(rng, 2, 26));
  }
  const shop = rng() < 0.4;
  for (let floor = 0; floor < floors; floor++) {
    const top = h - (floor + 1) * 128;
    for (let bay = 0; bay < 4; bay++) {
      const x = bay * 128;
      const glass = ctx.createLinearGradient(x, top, x + 60, top + 128);
      glass.addColorStop(0, "#8797a3");
      glass.addColorStop(0.5, "#46535c");
      glass.addColorStop(1, "#66747d");
      if (floor === 0 && shop) {
        ctx.fillStyle = "#2b2f31";
        ctx.fillRect(x + 4, top + 26, 120, 100);
        ctx.fillStyle = glass;
        ctx.fillRect(x + 10, top + 34, 108, 84);
      } else if (floor === 0 && bay === 1) {
        ctx.fillStyle = "#4a3524";
        ctx.fillRect(x + 40, top + 34, 1.15 * px, 94);
      } else {
        ctx.fillStyle = "#e4e2da";
        ctx.fillRect(x + 32, top + 26, 64, 74);
        ctx.fillStyle = glass;
        ctx.fillRect(x + 37, top + 31, 26, 64);
        ctx.fillRect(x + 66, top + 31, 25, 64);
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.fillRect(x + 30, top + 100, 68, 4);
      }
    }
  }
  return toTexture(c, { repeat: false });
}

export function buildHouses(scenario, route, seed) {
  const group = new THREE.Group();
  const kerbs = scenario.road.kerbs;
  const rng = makeRng(seed + 31);
  const kinds = WALLS.map((wall, i) => {
    const floors = 2 + (i % 3);
    const map = facadeTexture(rng, wall, floors);
    return { floors, material: new THREE.MeshLambertMaterial({ map, vertexColors: true }), builder: new QuadBuilder() };
  });
  const roofs = new QuadBuilder();

  for (const side of [-1, 1]) {
    let s = route.sMin;
    while (s < route.sMax - 20) {
      const width = uniform(rng, 9, 15), depth = uniform(rng, 8, 11);
      const setback = rng() < 0.75 ? 0.3 : uniform(rng, 2, 5);
      const mid = s + width / 2;
      s += width + (rng() < 0.75 ? 0.02 : uniform(rng, 3, 14));
      if (nearJunction(scenario, mid, width / 2 + 2)) continue;
      const edge = side > 0 ? kerbs.left + kerbs.pavement : -kerbs.right + kerbs.pavement;
      const front = edge + setback;
      const centre = route.at(mid, side * (front + depth / 2));
      // Inside a bend the wall's middle bulges towards the road; keep it clear.
      if (!clearOfRoute(route, centre.x, centre.y, depth / 2 + edge - 0.6)) continue;
      const kind = kinds[Math.floor(rng() * kinds.length)];
      addHouse(kind, roofs, centre, width, depth, side, uniform(rng, 0.82, 1.05), rng);
    }
  }
  for (const { builder, material } of kinds) {
    if (!builder.empty) group.add(solid(builder.build(), material));
  }
  if (!roofs.empty) {
    group.add(solid(roofs.build(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  }
  return group;
}

function solid(geometry, material) {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = m.receiveShadow = true;
  m.userData.seg = "undrivable";
  return m;
}

/** Box with a gable roof. `side` tells which wall faces the street. */
function addHouse(kind, roofs, centre, width, depth, side, shade, rng) {
  const height = kind.floors * 3.0;
  const angle = centre.theta + (side > 0 ? 0 : Math.PI);
  const c = Math.cos(angle), sn = Math.sin(angle);
  // Local frame: u along the street, v away from it.
  const world = (u, v) => [centre.x + u * c - v * sn, centre.y + u * sn + v * c];
  const w = width / 2, d = depth / 2;
  const corners = [[-w, -d], [w, -d], [w, d], [-w, d]];
  const rgb = [shade, shade, shade];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [corners[i], corners[(i + 1) % 4]];
    const [ax, ay] = world(...a), [bx, by] = world(...b);
    const len = Math.hypot(bx - ax, by - ay);
    const n = [(by - ay) / len, 0, (bx - ax) / len]; // outward normal, three.js axes
    const span = Math.min(1, len / 12);
    const v = [
      kind.builder.vertex(ax, 0, ay, n, 0, 0, rgb), kind.builder.vertex(bx, 0, by, n, span, 0, rgb),
      kind.builder.vertex(bx, height, by, n, span, 1, rgb), kind.builder.vertex(ax, height, ay, n, 0, 1, rgb),
    ];
    kind.builder.quad(...v);
  }
  const rise = uniform(rng, 2, 3.4), over = 0.35;
  const tone = uniform(rng, 0.75, 1.15);
  const tile = rng() < 0.6 ? [0.26 * tone, 0.1 * tone, 0.07 * tone] : [0.1 * tone, 0.1 * tone, 0.11 * tone];
  for (const slope of [-1, 1]) {
    const eave = slope * (d + over);
    const nv = slope * rise, nh = d;
    const len = Math.hypot(nv, nh);
    const n = [(-sn * nv) / len, nh / len, (-c * nv) / len];
    const [x0, y0] = world(-w - over, eave), [x1, y1] = world(w + over, eave);
    const [x2, y2] = world(w + over, 0), [x3, y3] = world(-w - over, 0);
    const v = [roofs.vertex(x0, height - 0.15, y0, n, 0, 0, tile), roofs.vertex(x1, height - 0.15, y1, n, 0, 0, tile),
      roofs.vertex(x2, height + rise, y2, n, 0, 0, tile), roofs.vertex(x3, height + rise, y3, n, 0, 0, tile)];
    roofs.quad(...v);
  }
  for (const end of [-1, 1]) { // gables
    const n = [end * c, 0, -end * sn];
    const wall = [0.45 * shade, 0.42 * shade, 0.38 * shade];
    const [x0, y0] = world(end * w, -d), [x1, y1] = world(end * w, d), [x2, y2] = world(end * w, 0);
    const a = roofs.vertex(x0, height, y0, n, 0, 0, wall), b = roofs.vertex(x1, height, y1, n, 0, 0, wall);
    const top = roofs.vertex(x2, height + rise, y2, n, 0, 0, wall);
    roofs.quad(a, b, top, top);
  }
}

// ---- street furniture --------------------------------------------------------

/** Copies of one geometry at road positions [{s, d, turn}]. */
function repeat(geometry, material, route, places) {
  const mesh = new THREE.InstancedMesh(geometry, material, places.length);
  const m = new THREE.Matrix4();
  places.forEach(({ s, d, turn = 0 }, i) => {
    const p = route.at(s, d);
    m.makeRotationY(p.theta + turn).setPosition(p.x, 0, -p.y);
    mesh.setMatrixAt(i, m);
  });
  mesh.castShadow = true;
  mesh.userData.seg = "undrivable";
  mesh.frustumCulled = false;
  return mesh;
}

function range(from, to, step) {
  const out = [];
  for (let v = from; v < to; v += step) out.push(v);
  return out;
}

export function buildFurniture(scenario, route) {
  const group = new THREE.Group();
  const slabs = scenario.road.slabs.flat();
  const right = Math.min(...slabs), left = Math.max(...slabs);

  for (const d of scenario.guardRails ?? []) {
    // W-beam rail: three slanted bands give it the typical bright-dark stripes.
    const b = new QuadBuilder();
    const profile = [[0.47, 0], [0.55, 0.06], [0.63, 0], [0.71, 0.06], [0.79, 0]];
    const facing = d < 0 ? 1 : -1;
    let previous = null;
    for (let s = route.sMin; s <= route.sMax; s += 4) {
      const row = profile.map(([h, out], i) => {
        const p = route.at(s, d + facing * out);
        const tilt = (i % 2 ? 0.0 : 0.6) * (i < 2 ? -1 : 1);
        const n = new THREE.Vector3(-Math.sin(p.theta) * facing, tilt, -Math.cos(p.theta) * facing).normalize();
        return b.vertex(p.x, h, p.y, [n.x, n.y, n.z], 0, 0, [1, 1, 1]);
      });
      if (previous) for (let i = 0; i + 1 < row.length; i++) b.quad(previous[i], row[i], row[i + 1], previous[i + 1]);
      previous = row;
    }
    const rail = solid(b.build(), steel);
    rail.receiveShadow = false;
    group.add(rail);
    const post = new THREE.BoxGeometry(0.06, 0.7, 0.1).translate(0, 0.35, 0);
    group.add(repeat(post, steel, route, range(route.sMin, route.sMax, 4).map((s) => ({ s, d: d - facing * 0.08 }))));
  }

  const clear = (s) => !nearJunction(scenario, s, 2);
  if (scenario.scenery.poles) {
    const pole = new THREE.CylinderGeometry(0.11, 0.15, 8.5, 8).translate(0, 4.25, 0);
    const bar = new THREE.BoxGeometry(0.1, 0.12, 2).translate(0, 7.9, 0);
    const places = range(route.sMin + 10, route.sMax, 45).map((s) => ({ s, d: right - 4.2 }));
    group.add(repeat(pole, wood, route, places), repeat(bar, wood, route, places));
  }
  if (scenario.scenery.lamps) {
    const pole = new THREE.CylinderGeometry(0.05, 0.08, 6.5, 8).translate(0, 3.25, 0);
    const arm = new THREE.BoxGeometry(0.07, 0.07, 1.3).translate(0, 6.45, 0.6);
    const head = new THREE.BoxGeometry(0.22, 0.1, 0.6).translate(0, 6.42, 1.3);
    const d = left + 0.6;
    const places = range(route.sMin + 5, route.sMax, 32).filter(clear).map((s) => ({ s, d }));
    for (const part of [pole, arm, head]) group.add(repeat(part, steel, route, places));
  }
  return group;
}

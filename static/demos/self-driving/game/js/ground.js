// Everything that lies flat: terrain, asphalt, paint, verge, stop lines, and
// the kerbs and pavements beside them.
//
// Flat layers at exactly the same height would fight over the depth buffer
// ("z-fighting"), so each has its own height, a few millimetres to centimetres
// apart. The order of drawing saves work: solid layers go front to back (the
// asphalt hides the terrain below it, so those pixels are never shaded), the
// see-through ones (verge, cracks, paint) come last.

import * as THREE from "three";
import { fbm, makeRng, uniform, valueNoise } from "./rng.js";
import {
  asphaltTexture, crackTexture, grassTexture, paintLineTexture, pavementTexture, vergeTexture,
} from "./textures.js";

const CHUNK = 40; // metres of road per mesh, so that off-screen parts are culled
// Heights and drawing order. Everything else in the scene has order 0.
const LOD_AT = 100;
const LAYER = {
  asphalt: { h: 0, order: 1 },
  terrain: { h: -0.04, order: 2 },
  verge: { h: -0.02, order: 3, seeThrough: true },
  cracks: { h: 0.003, order: 4, seeThrough: true },
  paint: { h: 0.006, order: 5, seeThrough: true },
};

const layerMaterial = (layer, map) => new THREE.MeshLambertMaterial({
  map, vertexColors: true, transparent: Boolean(layer.seeThrough), depthWrite: !layer.seeThrough,
});

/** Collects quads into one geometry. World (x, y) maps to three.js (x, h, -y). */
export class QuadBuilder {
  constructor() {
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.colour = [];
    this.index = [];
  }

  vertex(x, h, y, normal, u, v, rgb) {
    this.position.push(x, h, -y);
    this.normal.push(...normal);
    this.uv.push(u, v);
    this.colour.push(...rgb);
    return this.position.length / 3 - 1;
  }

  quad(a, b, c, d) {
    this.index.push(a, b, c, a, c, d);
  }

  get empty() {
    return this.index.length === 0;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.colour, 3));
    g.setIndex(this.index);
    return g;
  }
}

const UP = [0, 1, 0];
const WHITE = () => [1, 1, 1];

/** Add a strip that follows the route between lateral offsets dR < dL. */
export function addStrip(builder, route, s0, s1, dR, dL, options = {}) {
  const { ds = 2, cols = 1, uv = (s, d) => [d, s], colour = WHITE, h = 0 } = options;
  const rows = Math.max(1, Math.ceil((s1 - s0) / ds));
  let previous = null;
  for (let r = 0; r <= rows; r++) {
    const s = s0 + ((s1 - s0) * r) / rows;
    const pose = route.at(s);
    const nx = -Math.sin(pose.theta), ny = Math.cos(pose.theta);
    const row = [];
    for (let c = 0; c <= cols; c++) {
      const d = dR + ((dL - dR) * c) / cols;
      const [u, v] = uv(s, d);
      row.push(builder.vertex(pose.x + nx * d, h, pose.y + ny * d, UP, u, v, colour(s, d)));
    }
    if (previous) {
      for (let c = 0; c < cols; c++) builder.quad(previous[c], row[c], row[c + 1], previous[c + 1]);
    }
    previous = row;
  }
}

/** Vertical face along the route, e.g. the front of a kerb. */
function addWall(builder, route, s0, s1, d, h0, h1, facing, options = {}) {
  const { ds = 2, uvScale = 1, colour = [1, 1, 1] } = options;
  const rows = Math.max(1, Math.ceil((s1 - s0) / ds));
  let previous = null;
  for (let r = 0; r <= rows; r++) {
    const s = s0 + ((s1 - s0) * r) / rows;
    const p = route.at(s, d);
    const n = [-Math.sin(p.theta) * facing, 0, -Math.cos(p.theta) * facing];
    const low = builder.vertex(p.x, h0, p.y, n, s * uvScale, h0 * uvScale, colour);
    const high = builder.vertex(p.x, h1, p.y, n, s * uvScale, h1 * uvScale, colour);
    if (previous) {
      if (facing > 0) builder.quad(previous[0], previous[1], high, low);
      else builder.quad(previous[0], low, high, previous[1]);
    }
    previous = [low, high];
  }
}

/** Split [s0, s1] at the edges of `gaps` and return the parts outside them. */
export function withoutGaps(s0, s1, gaps) {
  let parts = [[s0, s1]];
  for (const [g0, g1] of gaps) {
    parts = parts.flatMap(([a, b]) => {
      if (g1 <= a || g0 >= b) return [[a, b]];
      return [[a, g0], [g1, b]].filter(([p, q]) => q - p > 0.05);
    });
  }
  return parts;
}

/** Asphalt is darkened by oil in lane centres and polished in wheel tracks. */
function asphaltTone(seed, laneWidth) {
  return (s, d) => {
    const lane = d / laneWidth - Math.round(d / laneWidth); // -0.5..0.5 across a lane
    const track = Math.exp(-(((Math.abs(lane) - 0.23) / 0.09) ** 2));
    const oil = Math.exp(-((lane / 0.1) ** 2));
    const large = fbm(s / 23, d / 5, { octaves: 3, seed }) - 0.5;
    // Resurfaced sections: the tone changes abruptly every now and then.
    const section = valueNoise(Math.floor(s / 47), 0.5, seed + 2) - 0.5;
    const t = 0.66 * (1 + 0.32 * large + 0.16 * section + 0.07 * track - 0.09 * oil);
    return [t, t, t * 1.01];
  };
}

export class Ground {
  constructor(scenario, route, seed) {
    this.scenario = scenario;
    this.route = route;
    this.seed = seed;
    this.group = new THREE.Group();
    this.chunks = [];
    this.gaps = (scenario.junctions ?? []).map((j) => junctionExtent(j));
    this.#terrain();
    if (scenario.verge) this.#verge();
    this.#asphalt();
    this.#paint();
    if (scenario.road.kerbs) this.#kerbs();
  }

  /**
   * Add one mesh per road chunk; fill(builder, s0, s1, coarse) creates its
   * quads. With `lod`, a second, coarse version replaces it beyond LOD_AT.
   */
  #chunks(material, layer, seg, fill, lod = false) {
    for (let s = this.route.sMin; s < this.route.sMax; s += CHUNK) {
      const end = Math.min(s + CHUNK, this.route.sMax);
      const versions = (lod ? [false, true] : [false]).map((coarse) => {
        const builder = new QuadBuilder();
        fill(builder, s, end, coarse);
        return builder.empty ? null : this.#add(builder.build(), material, layer, seg);
      });
      if (lod) this.chunks.push({ fine: versions[0], coarse: versions[1], middle: this.route.at((s + end) / 2) });
    }
  }

  /** Show detailed road near (x, y), simple road far away. */
  updateDetail(x, y) {
    for (const { fine, coarse, middle } of this.chunks) {
      fine.visible = Math.hypot(middle.x - x, middle.y - y) < LOD_AT;
      coarse.visible = !fine.visible;
    }
  }

  #add(geometry, material, layer, seg) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = layer.order;
    mesh.position.y = layer.h;
    mesh.updateMatrix();
    mesh.receiveShadow = true;
    mesh.userData.seg = seg;
    mesh.matrixAutoUpdate = false;
    this.group.add(mesh);
    return mesh;
  }

  #terrain() {
    // One big grid under everything, coloured in broad green/dry patches.
    const { x, y } = this.route;
    const margin = 420, cell = 24;
    const x0 = Math.min(...x) - margin, x1 = Math.max(...x) + margin;
    const y0 = Math.min(...y) - margin, y1 = Math.max(...y) + margin;
    const material = layerMaterial(LAYER.terrain, grassTexture(this.seed + 1));
    const tile = 6;
    // Blocks of 10 x 10 cells, so that most of the grid is culled.
    for (let bx = x0; bx < x1; bx += cell * 10) {
      for (let by = y0; by < y1; by += cell * 10) {
        const builder = new QuadBuilder();
        const ids = [];
        for (let i = 0; i <= 10; i++) {
          for (let j = 0; j <= 10; j++) {
            const px = bx + i * cell, py = by + j * cell;
            const dry = fbm(px / 60, py / 60, { octaves: 3, seed: this.seed + 4 });
            const l = 0.75 + 0.5 * valueNoise(px / 25, py / 25, this.seed + 5);
            const rgb = [l * (0.75 + 0.7 * dry), l * (0.9 + 0.25 * dry), l * (0.75 + 0.35 * dry)];
            ids.push(builder.vertex(px, 0, py, UP, px / tile, py / tile, rgb));
          }
        }
        for (let i = 0; i < 10; i++) {
          for (let j = 0; j < 10; j++) {
            const a = i * 11 + j;
            builder.quad(ids[a], ids[a + 11], ids[a + 12], ids[a + 1]);
          }
        }
        this.#add(builder.build(), material, LAYER.terrain, "undrivable");
      }
    }
  }

  #verge() {
    const { width, left, right } = this.scenario.verge;
    const material = layerMaterial(LAYER.verge, vergeTexture(this.seed + 2));
    this.#chunks(material, LAYER.verge, "undrivable", (b, s0, s1) => {
      // u = 0 at the asphalt, 1 at the grass, where the texture fades out.
      addStrip(b, this.route, s0, s1, right - width, right, {
        uv: (s, d) => [(right - d) / width, s / 3],
      });
      addStrip(b, this.route, s0, s1, left, left + width, {
        uv: (s, d) => [(d - left) / width, s / 3],
      });
    });
  }

  #asphalt() {
    const { road, laneWidth, junctions = [] } = this.scenario;
    const surface = layerMaterial(LAYER.asphalt, asphaltTexture(this.seed + 3));
    const tone = asphaltTone(this.seed + 6, laneWidth);
    const uv = (s, d) => [d / 4, s / 4];
    this.#chunks(surface, LAYER.asphalt, "road", (b, s0, s1, coarse) => {
      for (const [dR, dL] of road.slabs) {
        const cols = Math.ceil((dL - dR) / (coarse ? 1.8 : 0.45));
        addStrip(b, this.route, s0, s1, dR, dL, { cols, ds: coarse ? 5 : 2.5, uv, colour: tone });
      }
    }, true);
    for (const bay of this.scenario.parking ?? []) {
      const b = new QuadBuilder(), edge = road.kerbs.right;
      addStrip(b, this.route, bay.s0, bay.s1, edge - bay.width, edge, { cols: 4, uv, colour: tone });
      this.#add(b.build(), surface, LAYER.asphalt, "road");
    }
    for (const j of junctions) {
      // The crossing road: a straight slab at right angles, 90 m to each side.
      const b = new QuadBuilder();
      const [g0, g1] = junctionExtent(j);
      addStrip(b, this.route, g0, g1, -90, 90, { cols: 40, ds: 1, uv, colour: (s, d) => tone(d + 500, s - g0) });
      this.#add(b.build(), surface, LAYER.asphalt, "road");
    }

    const cracks = layerMaterial(LAYER.cracks, crackTexture(this.seed + 7));
    const rng = makeRng(this.seed + 8);
    this.#chunks(cracks, LAYER.cracks, "road", (b, s0, s1) => {
      for (const [dR, dL] of road.slabs) {
        if (rng() < 0.3) continue; // some stretches are in good repair
        const shift = rng();
        const a = uniform(rng, s0, s1 - 30);
        addStrip(b, this.route, a, a + 30, dR, dL, { uv: (s, d) => [d / 8 + shift, s / 8] });
      }
    });
  }

  #paint() {
    const { road, junctions = [] } = this.scenario;
    const material = {
      white: layerMaterial(LAYER.paint, paintLineTexture([232, 231, 224], this.seed + 9)),
      yellow: layerMaterial(LAYER.paint, paintLineTexture([222, 170, 48], this.seed + 10)),
    };
    for (const line of road.lines) {
      const dR = line.d - line.width / 2, dL = line.d + line.width / 2;
      const uv = (s, d) => [(d - dR) / line.width, s / 8];
      this.#chunks(material[line.colour], LAYER.paint, "lane", (b, s0, s1) => {
        for (const [p, q] of dashes(line, s0, s1)) {
          for (const [a, z] of withoutGaps(p, q, this.gaps)) addStrip(b, this.route, a, z, dR, dL, { uv });
        }
      });
    }
    // Stop lines cross the ego lane only. They are wide: 0.5 m in Germany.
    for (const j of junctions) {
      const b = new QuadBuilder();
      const half = this.scenario.laneWidth / 2 - 0.1;
      addStrip(b, this.route, j.s, j.s + 0.5, -half, half, { ds: 0.5, uv: (s, d) => [(s - j.s) * 2, d / 8] });
      this.#add(b.build(), material.white, LAYER.paint, "lane");
    }
  }

  #kerbs() {
    const { right, left, pavement } = this.scenario.road.kerbs;
    const H = 0.12, KERB = 0.16;
    const paving = new THREE.MeshLambertMaterial({ map: pavementTexture(this.seed + 11), vertexColors: true });
    const stone = [0.92, 0.92, 0.9];
    const uv = (s, d) => [d / 2, s / 2];
    const tone = (s, d) => Array(3).fill(0.72 + 0.3 * valueNoise(s / 6, d, this.seed));

    /** Kerb and pavement from the kerb face outwards; side -1 right, +1 left. */
    const pave = (b, a, z, side, face, width) => {
      const strip = (from, to, options) => {
        const [p, q] = [face + side * from, face + side * to];
        addStrip(b, this.route, a, z, Math.min(p, q), Math.max(p, q), { h: H, ...options });
      };
      addWall(b, this.route, a, z, face, 0, H, -side, { uvScale: 0.4, colour: stone });
      strip(0, KERB, { colour: () => stone });
      strip(KERB, width, { uv, colour: tone });
    };
    this.#chunks(paving, { h: 0, order: 0 }, "undrivable", (b, s0, s1) => {
      const bays = this.scenario.parking ?? [];
      const noKerb = [...this.gaps, ...bays.map((bay) => [bay.s0, bay.s1])];
      for (const [a, z] of withoutGaps(s0, s1, noKerb)) pave(b, a, z, -1, right, pavement);
      for (const [a, z] of withoutGaps(s0, s1, this.gaps)) pave(b, a, z, 1, left, pavement);
      for (const bay of bays) {
        const a = Math.max(s0, bay.s0), z = Math.min(s1, bay.s1);
        if (z > a) pave(b, a, z, -1, right - bay.width, pavement - bay.width);
      }
    });
  }
}

/** [start, end] of the crossing road along the route, behind its stop line. */
export function junctionExtent(junction) {
  const start = junction.s + 5.0; // the stop line stands back from the junction
  return [start, start + junction.width];
}

/** Painted intervals of a line between s0 and s1 (phase fixed to s = 0). */
export function dashes(line, s0, s1) {
  if (line.style === "solid") return [[s0, s1]];
  const period = line.dash + line.gap;
  const out = [];
  for (let k = Math.floor(s0 / period); k * period < s1; k++) {
    const a = Math.max(k * period, s0), b = Math.min(k * period + line.dash, s1);
    if (b > a) out.push([a, b]);
  }
  return out;
}

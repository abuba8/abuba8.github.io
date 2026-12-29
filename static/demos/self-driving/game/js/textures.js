// Procedural textures. Real asphalt is never one flat grey, and the networks
// that look at it were trained on real asphalt, so the fine grain, cracks and
// worn paint made here are functional, not decoration.

import * as THREE from "three";
import { fbm, makeRng, uniform, valueNoise } from "./rng.js";

export function canvas(width, height) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

/** Turn a canvas into a repeating, mip-mapped sRGB texture. */
export function toTexture(c, { repeat = true, anisotropy = 4 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Fill a canvas by evaluating shade(u, v) -> [r, g, b, a] in 0..255. */
export function paint(size, shade, height = size) {
  const c = canvas(size, height);
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(size, height);
  let i = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a = 255] = shade(x, y);
      img.data[i++] = r;
      img.data[i++] = g;
      img.data[i++] = b;
      img.data[i++] = a;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Random crooked line, the shape of a crack. */
function crack(ctx, rng, x, y, length, angle) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  for (let done = 0; done < length; done += 7) {
    // Jitter around a constant direction: cracks zigzag, they do not curl.
    const a = angle + uniform(rng, -0.7, 0.7);
    x += Math.cos(a) * 7;
    y += Math.sin(a) * 7;
    ctx.lineTo(x, y);
  }
  ctx.stroke();
}

/** Asphalt, 512 px = 4 m: stone grain on soft blotches. Nearly neutral grey. */
export function asphaltTexture(seed) {
  const rng = makeRng(seed);
  const n = 512;
  const c = paint(n, (x, y) => {
    const blotch = fbm(x / 64, y / 64, { octaves: 3, seed, period: n / 64 }) - 0.5;
    const grain = rng() - 0.5;
    const stone = rng() > 0.985 ? uniform(rng, 14, 40) : 0; // bright aggregate
    const v = 128 + blotch * 22 + grain * 36 + stone;
    return [v, v * 0.995, v * 0.975];
  });
  return toTexture(c, { anisotropy: 8 });
}

/** Transparent overlay of cracks and sealed joints, 512 px = 8 m. */
export function crackTexture(seed) {
  const rng = makeRng(seed);
  const c = canvas(512, 512);
  const ctx = c.getContext("2d");
  for (let i = 0; i < 5; i++) {
    ctx.strokeStyle = `rgba(22,22,22,${uniform(rng, 0.25, 0.6)})`;
    ctx.lineWidth = uniform(rng, 0.8, 2.2);
    crack(ctx, rng, uniform(rng, 60, 450), uniform(rng, 60, 450), uniform(rng, 60, 260), rng() * 6.28);
  }
  // Bitumen used to seal a crack: broader and darker.
  ctx.strokeStyle = "rgba(18,18,18,0.6)";
  ctx.lineWidth = 4;
  crack(ctx, rng, 100, 250, 300, uniform(rng, -0.4, 0.4));
  return toTexture(c);
}

/** Road paint, 64 px across the line and 1024 px = 8 m along it; alpha = wear. */
export function paintLineTexture(rgb, seed) {
  const rng = makeRng(seed);
  const w = 64, h = 1024;
  const c = paint(w, (x, y) => {
    const patch = fbm(x / 16, y / 32, { octaves: 4, seed, period: 4, periodY: 32 });
    const edge = Math.min(x, w - 1 - x) / 5; // ragged borders
    const ragged = Math.min(1, edge + valueNoise(x / 4, y / 4, seed + 5, 16, 256) * 0.9);
    // Paint is missing where the wear noise is lowest, thinned elsewhere.
    const worn = patch < 0.31 ? 0.35 : 0.9 + 0.1 * patch;
    const dirt = 0.88 + 0.16 * patch + (rng() - 0.5) * 0.09;
    return [rgb[0] * dirt, rgb[1] * dirt, rgb[2] * dirt, 255 * worn * ragged];
  }, h);
  return toTexture(c, { anisotropy: 8 });
}

/** Grass and soil from above, 512 px = 6 m. */
export function grassTexture(seed) {
  const n = 512;
  const rng = makeRng(seed);
  const c = paint(n, (x, y) => {
    const soil = fbm(x / 64, y / 64, { octaves: 4, seed, period: 8 });
    const tuft = valueNoise(x / 4, y / 8, seed + 3, 128, 64) * 0.6 + rng() * 0.4;
    const dry = Math.max(0, soil - 0.52) * 3.2;
    const l = 0.62 + 0.62 * tuft;
    return [(88 + 62 * dry) * l, (104 + 22 * dry) * l, (54 + 32 * dry) * l];
  });
  return toTexture(c);
}

/** Gravel and dirt for the verge; alpha fades out towards the grass (u -> 1). */
export function vergeTexture(seed) {
  const rng = makeRng(seed);
  const c = paint(256, (x, y) => {
    const blotch = fbm(x / 32, y / 32, { octaves: 3, seed, period: 8 });
    const l = 0.72 + 0.35 * blotch + (rng() - 0.5) * 0.4;
    const reach = 1 - x / 255 + (fbm(x / 16, y / 16, { octaves: 3, seed: seed + 9, period: 16 }) - 0.5) * 1.1;
    return [142 * l, 130 * l, 110 * l, 255 * Math.min(1, Math.max(0, reach * 2.4))];
  });
  return toTexture(c);
}

/** Concrete paving slabs, 256 px = 2 m. */
export function pavementTexture(seed) {
  const rng = makeRng(seed);
  const tone = Array.from({ length: 16 }, () => uniform(rng, 0.9, 1.06));
  const c = paint(256, (x, y) => {
    const joint = x % 64 < 2 || y % 64 < 2 ? 0.62 : 1;
    const l = joint * tone[(x >> 6) + 4 * (y >> 6)] * (0.94 + rng() * 0.14);
    return [186 * l, 180 * l, 168 * l];
  });
  return toTexture(c);
}

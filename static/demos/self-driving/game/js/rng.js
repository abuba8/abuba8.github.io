// Seeded random numbers. Math.random() is banned in the simulation: the same
// seed must always build the same world and the same traffic, otherwise two
// runs of the controller could not be compared.

/** Mulberry32: a tiny 32-bit generator, returns a function giving [0, 1). */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Random number in [lo, hi). */
export function uniform(rng, lo, hi) {
  return lo + (hi - lo) * rng();
}

/** Hash two integers to [0, 1): random access noise without stored tables. */
function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);
const mod = (a, n) => ((a % n) + n) % n;

/**
 * Value noise in [0, 1]: random values on an integer grid, smoothly blended.
 * With `period` the lattice wraps, which makes a texture tile seamlessly.
 */
export function valueNoise(x, y, seed = 0, periodX = 0, periodY = periodX) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const u = smooth(x - x0), v = smooth(y - y0);
  const wx = (i) => (periodX ? mod(i, periodX) : i);
  const wy = (i) => (periodY ? mod(i, periodY) : i);
  const a = hash2(wx(x0), wy(y0), seed), b = hash2(wx(x0 + 1), wy(y0), seed);
  const c = hash2(wx(x0), wy(y0 + 1), seed), d = hash2(wx(x0 + 1), wy(y0 + 1), seed);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

/** Fractal noise: octaves of value noise, each twice as fine, half as strong. */
export function fbm(x, y, { octaves = 4, seed = 0, period = 0, periodY = period } = {}) {
  let sum = 0, amp = 0.5, norm = 0, f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * f, y * f, seed + i * 17, period * f, periodY * f);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

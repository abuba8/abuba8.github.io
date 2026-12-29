// Makes the rendered dashcam picture look more as if a camera had taken it.
//
// A renderer produces noise-free pixels, a sensor does not, and networks trained
// on photographs notice (reports/sim.md). Plain arithmetic on the pixels, no
// canvas effects: the networks must see the same picture in every browser.

import { makeRng } from "./rng.js";

const NOISE = 3.0; // standard deviation of the noise, in 8-bit steps

export class CameraSensor {
  constructor(width, height) {
    this.canvas = new OffscreenCanvas(width, height);
    this.context = this.canvas.getContext("2d", { alpha: false, willReadFrequently: true });
    // Gaussian noise is slow to generate, so make a table once and read it from
    // a different place in every frame.
    const rng = makeRng(99);
    this.noise = new Float32Array((1 << 18) + 7);
    for (let i = 0; i < this.noise.length; i++) {
      this.noise[i] = NOISE * Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng()); // Box-Muller
    }
  }

  /**
   * Copy the top-left corner of `source` and add noise.
   * `time` picks the noise pattern, so equal runs give equal pictures.
   */
  expose(source, time) {
    const { width, height } = this.canvas;
    this.context.drawImage(source, 0, 0, width, height, 0, 0, width, height);
    const image = this.context.getImageData(0, 0, width, height);
    const { data } = image, { noise } = this;
    let n = Math.floor(makeRng(Math.round(time * 1000))() * noise.length);
    for (let i = 0; i < data.length; i += 4) {
      data[i] += noise[n];            // the array clamps to 0..255 by itself
      data[i + 1] += noise[n + 1];
      data[i + 2] += noise[n + 2];
      n = n + 3 < noise.length - 3 ? n + 3 : 0;
    }
    this.context.putImageData(image, 0, 0);
  }
}

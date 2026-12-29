// The page's side of the in-browser autopilot (pilot-worker.js does the work).

// Slower than this, the world would run away from the driver: let it wait instead.
const MAX_REALTIME_S = 0.3;

export class Pilot {
  constructor() {
    this.state = "loading"; // "loading" | "ready" | "failed"
    this.percent = 0;
    this.busy = false;
    this.slow = false;      // the world waits for every decision
    this.worker = new Worker(new URL("./pilot-worker.js", import.meta.url), { type: "module" });
    this.worker.onmessage = ({ data }) => this.#receive(data);
    this.worker.onerror = (event) => this.#fail(event.message ?? "the worker did not start");
  }

  #receive(data) {
    if (data.type === "progress") this.percent = data.percent;
    else if (data.type === "ready") {
      this.slow = data.secondsPerFrame > MAX_REALTIME_S;
      this.state = "ready";
      console.info(`Autopilot ready: ${data.gpu ? "WebGPU" : "CPU"}, ${Math.round(1000 * data.secondsPerFrame)} ms per frame`);
    } else if (data.type === "command") {
      this.busy = false;
      this.answer(data);
    } else this.#fail(data.error);
  }

  #fail(error) {
    console.error("Autopilot:", error);
    this.state = "failed";
    this.busy = false;
    this.answer?.(null);
  }

  /** Resolves to {command, view}, or to null if the autopilot broke down. */
  drive(picture) {
    this.busy = true;
    return new Promise((resolve) => {
      this.answer = resolve;
      this.worker.postMessage(picture, [picture.jpeg.buffer]);
    });
  }
}

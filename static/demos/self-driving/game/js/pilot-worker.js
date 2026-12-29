// The autopilot, off the main thread: Pyodide runs the project's own Python
// (sim/web_pilot/pilot.py), ONNX Runtime runs the four networks, on the GPU if
// the browser has WebGPU.

const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const ORT = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
const FILES = new URL("../autopilot/", import.meta.url);
// Megabytes, for the progress figure only.
const NETWORKS = { segmentation: 13.5, detector: 5.3, sign_detector: 5.3, sign_classifier: 0.5 };
const RUNTIME_MB = 26;

let pilot = null;
let delayFrom = 0;

let loadedMb = 0;
const totalMb = RUNTIME_MB + Object.values(NETWORKS).reduce((a, b) => a + b);
function progress(mb) {
  loadedMb += mb;
  postMessage({ type: "progress", percent: Math.min(99, Math.round((100 * loadedMb) / totalMb)) });
}

async function download(name) {
  const response = await fetch(new URL(name, FILES));
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function loadNetworks() {
  const ort = await import(`${ORT}ort.webgpu.bundle.min.mjs`);
  ort.env.wasm.wasmPaths = ORT;
  const gpu = Boolean(await navigator.gpu?.requestAdapter().catch(() => null));
  const files = await Promise.all(Object.entries(NETWORKS).map(async ([name, mb]) => {
    const bytes = await download(`${name}.onnx`);
    progress(mb);
    return [name, bytes];
  }));
  const sessions = {};
  for (const [name, bytes] of files) {
    sessions[name] = await ort.InferenceSession.create(bytes, {
      executionProviders: gpu ? ["webgpu", "wasm"] : ["wasm"],
      logSeverityLevel: 3, // errors only: it warns about every shape calculated on the CPU
    });
  }
  /** Called from Python: a flat Float32Array and its shape in, [{data, dims}] out. */
  const run = async (name, data, shape) => {
    const session = sessions[name];
    const outputs = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", data, shape) });
    return session.outputNames.map((key) => ({ data: outputs[key].data, dims: outputs[key].dims }));
  };
  return { run, gpu };
}

async function loadPython() {
  const { loadPyodide } = await import(`${PYODIDE}pyodide.mjs`);
  const [python, code] = await Promise.all([loadPyodide({ indexURL: PYODIDE }), download("pilot.zip")]);
  progress(RUNTIME_MB / 3);
  await python.loadPackage(["numpy", "opencv-python", "pyyaml"]);
  progress((2 * RUNTIME_MB) / 3);
  python.unpackArchive(code, "zip", { extractDir: "/pilot" });
  return python;
}

const GLUE = `
import sys
sys.path.insert(0, "/pilot")
import numpy as np
from pyodide.ffi import to_js
from sim.web_pilot.pilot import WebPilot

def make_pilot(run_js, delay_s):
    async def run(name, array):
        outputs = await run_js(name, to_js(array.ravel()), to_js(list(array.shape)))
        return [np.asarray(o.data.to_py()).reshape(o.dims.to_py()) for o in outputs]

    pilot = WebPilot(run)

    async def drive(jpeg, speed, time, fresh, engage):
        if fresh:
            pilot.reset()
        if engage:
            pilot.take_over()
        command, view = await pilot.drive(jpeg.to_bytes(), speed, time, delay_s)
        return to_js([list(command), list(command.values()), view])

    return drive

make_pilot
`;

async function load() {
  const [{ run, gpu }, python] = await Promise.all([loadNetworks(), loadPython()]);
  const delay = () => (performance.timeOrigin + performance.now() - delayFrom) / 1000;
  const drive = python.runPython(GLUE)(run, delay);
  pilot = async ({ jpeg, speed, time, fresh = false, engage = false, takenAt }) => {
    delayFrom = takenAt ?? performance.timeOrigin + performance.now();
    const [keys, values, view] = await drive(jpeg, speed, time, fresh, engage);
    return { command: Object.fromEntries(keys.map((k, i) => [k, values[i]])), view };
  };
  return gpu;
}

/** The first runs compile GPU programs; time the ones after that. */
async function rehearse() {
  const canvas = new OffscreenCanvas(640, 480);
  canvas.getContext("2d").fillRect(0, 0, 640, 480);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg" })).arrayBuffer());
  const times = [];
  for (let i = 0; i < 6; i++) {
    const start = performance.now();
    await pilot({ jpeg, speed: 0, time: i / 10, fresh: i === 0 });
    times.push((performance.now() - start) / 1000);
  }
  return (times[4] + times[5]) / 2; // one with and one without looking for signs
}

const ready = load().then(async (gpu) => {
  postMessage({ type: "ready", gpu, secondsPerFrame: await rehearse() });
});
ready.catch((error) => postMessage({ type: "failed", error: String(error) }));

onmessage = async ({ data }) => {
  try {
    await ready;
    const { command, view } = await pilot(data);
    postMessage({ type: "command", id: data.id, command, view });
  } catch (error) {
    postMessage({ type: "failed", error: String(error) });
  }
};

// WebSocket link to sim/bridge.py.
//
// Python -> game: JSON text {type: "reset" | "step" | "truth" | "overlay", id, ...};
//                 an "overlay" message is followed by one binary JPEG.
// Game -> Python: one binary message per answer: 4-byte little-endian length of
//                 the JSON part, the JSON, then the picture. One message, so a
//                 frame can never be paired with the telemetry of another.

/** Stands in for the link where there is no server, e.g. on a static web host. */
export const NO_LINK = { send() {}, busy: false };

export function connect(handlers) {
  const socket = new WebSocket(`ws://${location.host}/ws`);
  socket.binaryType = "arraybuffer";
  let overlayInfo = null;
  // Handle messages strictly in order, although handlers are asynchronous.
  let queue = Promise.resolve();

  socket.onmessage = ({ data }) => {
    if (typeof data !== "string") {
      handlers.overlay(new Blob([data], { type: "image/jpeg" }), overlayInfo ?? {});
      return;
    }
    const message = JSON.parse(data);
    if (message.type === "overlay") {
      overlayInfo = message.info;
      return;
    }
    queue = queue.then(() => handlers[message.type](message)).catch((error) => {
      console.error(error);
      send({ type: "error", id: message.id, error: String(error) });
    });
  };
  socket.onopen = () => handlers.open();
  socket.onclose = () => handlers.close();

  function send(header, picture = new Uint8Array()) {
    if (socket.readyState !== WebSocket.OPEN) return;
    const json = new TextEncoder().encode(JSON.stringify(header));
    const message = new Uint8Array(4 + json.length + picture.length);
    new DataView(message.buffer).setUint32(0, json.length, true);
    message.set(json, 4);
    message.set(picture, 4 + json.length);
    socket.send(message);
  }

  return { send, get busy() { return socket.bufferedAmount > 0; } };
}

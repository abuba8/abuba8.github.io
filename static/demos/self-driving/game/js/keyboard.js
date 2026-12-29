// Manual driving with WASD or the arrow keys.

const DRIVE_KEYS = {
  KeyW: "up", ArrowUp: "up", KeyS: "down", ArrowDown: "down",
  KeyA: "left", ArrowLeft: "left", KeyD: "right", ArrowRight: "right", Space: "down",
};

export class Keyboard {
  /** actions: {KeyM: fn, ...} called once per key press. */
  constructor(actions) {
    this.held = new Set();
    this.steer = 0;
    addEventListener("keydown", (e) => {
      if (DRIVE_KEYS[e.code]) {
        this.held.add(DRIVE_KEYS[e.code]);
        e.preventDefault();
      } else if (!e.repeat && !e.metaKey && !e.ctrlKey) {
        actions[e.code]?.();
      }
    });
    addEventListener("keyup", (e) => this.held.delete(DRIVE_KEYS[e.code]));
    addEventListener("blur", () => this.held.clear());
  }

  /**
   * Turn key presses into a smooth command. A key is all or nothing, so the
   * steering moves gradually, and less far at speed, where a full lock would
   * throw the car off the road.
   */
  command(dt, speed) {
    const is = (k) => (this.held.has(k) ? 1 : 0);
    const reach = 1 / (1 + (speed / 9) ** 2);
    const target = (is("left") - is("right")) * Math.max(reach, 0.06);
    this.steer += (target - this.steer) * Math.min(1, dt * 5);
    return { steer: this.steer, throttle: is("up"), brake: is("down"), mode: "manual", reason: "" };
  }
}

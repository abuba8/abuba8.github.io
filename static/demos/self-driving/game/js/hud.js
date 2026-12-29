// Head-up display: plain DOM elements on top of the 3D view.

const $ = (id) => document.getElementById(id);

const MODE_TEXT = {
  cruise: "Cruising", follow: "Following", stopping: "Stopping", stopped: "Stopped",
  emergency: "Emergency brake", lost: "Lane lost",
};

export class Hud {
  constructor() {
    this.overlayUrl = null;
  }

  update({ world, command, driver, note = "", button = "" }) {
    const kmh = world.vehicle.speed * 3.6;
    const truth = world.truth();
    $("speed").textContent = Math.round(kmh);
    $("limit").textContent = truth.speed_limit_kmh;
    $("limit").classList.toggle("over", kmh > truth.speed_limit_kmh + 5);
    $("driver").textContent = { auto: "Autopilot", manual: "Manual", waiting: "Waiting for autopilot" }[driver];
    document.body.dataset.driver = driver;
    document.body.dataset.mode = driver === "auto" ? command.mode ?? "" : "";
    $("mode").textContent = driver === "auto" ? MODE_TEXT[command.mode] ?? command.mode ?? "" : "";
    $("reason").textContent = driver === "auto" ? command.reason ?? "" : "";
    $("note").textContent = note;
    $("switch").textContent = button;
    $("switch").hidden = !button;
    // The wheel turns about 15 times as far as the road wheels.
    $("wheel").style.transform = `rotate(${(-world.vehicle.steerAngle * 15 * 180) / Math.PI / 2}deg)`;
    $("throttle").style.transform = `scaleX(${command.throttle ?? 0})`;
    $("brake").style.transform = `scaleX(${command.brake ?? 0})`;
    const progress = Math.min(1, Math.max(0, truth.route_progress_m / truth.route_length_m));
    $("progress").style.transform = `scaleX(${progress})`;
    $("scenario").textContent = world.scenario.title;
  }

  banner(text) {
    $("banner").textContent = text;
    $("banner").hidden = !text;
  }

  hideOverlay() {
    $("inset").hidden = true;
  }

  /** Show the annotated perception picture that Python sent. */
  overlay(blob, info) {
    if (this.overlayUrl) URL.revokeObjectURL(this.overlayUrl);
    this.overlayUrl = URL.createObjectURL(blob);
    $("inset").hidden = false;
    $("inset-image").src = this.overlayUrl;
    $("inset-info").textContent = Object.entries(info).map(([k, v]) => `${k} ${v}`).join("   ");
  }
}

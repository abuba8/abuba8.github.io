// The ego car: a kinematic bicycle model with realistic limits.
//
// The two wheels of each axle are merged into one. If the front wheel points
// at angle delta and nothing slips, the car follows a circle whose curvature is
// tan(delta) / wheelbase. That is accurate for calm driving; the grip limit
// below stops it from cornering harder than tyres could.

export const VEHICLE = {
  wheelbase: 2.7,
  maxSteer: 0.5,          // road-wheel angle at |steer| = 1, rad
  steerRate: 0.6,         // how fast the wheels can turn, rad/s
  maxAccel: 3.0,          // m/s^2 at full throttle
  powerPerMass: 55,       // W/kg: above ~18 m/s, power limits acceleration
  maxBrake: 8.0,          // m/s^2, dry asphalt
  rollingDecel: 0.15,     // m/s^2, tyres and drivetrain
  dragCoeff: 0.0004,      // 1/m, air drag: decel = c * v^2
  maxLateral: 7.5,        // m/s^2, grip limit in a bend
  cameraAhead: 1.5,       // camera is this far ahead of the rear axle, m
  frontAhead: 3.55,       // front bumper ahead of the rear axle, m
  rearBehind: 0.85,       // rear bumper behind the rear axle, m
  halfWidth: 0.9,
};

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

export class Vehicle {
  /** (x, y) is the rear axle on the ground; theta the heading. */
  constructor(x, y, theta, speed = 0) {
    Object.assign(this, { x, y, theta, speed, steerAngle: 0, yawRate: 0, accel: 0 });
  }

  /** Advance by dt seconds. command: {steer: -1..1 (+ = left), throttle, brake}. */
  step(command, dt) {
    const P = VEHICLE;
    const steer = clamp(command.steer || 0, -1, 1);
    const throttle = clamp(command.throttle || 0, 0, 1);
    const brake = clamp(command.brake || 0, 0, 1);

    // Steering: the wheels chase the commanded angle at a limited rate.
    const maxChange = P.steerRate * dt;
    this.steerAngle += clamp(steer * P.maxSteer - this.steerAngle, -maxChange, maxChange);

    // Longitudinal: engine (torque- then power-limited) minus losses and brakes.
    const v = this.speed;
    const drive = throttle * Math.min(P.maxAccel, P.powerPerMass / Math.max(v, 1));
    const resist = v > 0 ? P.rollingDecel + P.dragCoeff * v * v + brake * P.maxBrake : 0;
    // Brakes and friction can stop the car but never push it backwards.
    const vNew = Math.max(0, v + (drive - resist) * dt);
    this.accel = (vNew - v) / dt;
    const vMid = 0.5 * (v + vNew);

    // Curvature from geometry, capped so that v^2 * k stays within tyre grip
    // (beyond it the car runs wide, which is what understeer looks like).
    const kGrip = P.maxLateral / Math.max(vMid * vMid, 0.01);
    const k = clamp(Math.tan(this.steerAngle) / P.wheelbase, -kGrip, kGrip);
    this.yawRate = vMid * k;
    const thetaMid = this.theta + 0.5 * this.yawRate * dt;
    this.x += vMid * Math.cos(thetaMid) * dt;
    this.y += vMid * Math.sin(thetaMid) * dt;
    this.theta += this.yawRate * dt;
    this.speed = vNew;
  }

  /** Point on the car's axis, `ahead` metres in front of the rear axle. */
  pointAhead(ahead) {
    return { x: this.x + ahead * Math.cos(this.theta), y: this.y + ahead * Math.sin(this.theta) };
  }
}

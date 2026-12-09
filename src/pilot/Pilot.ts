import * as THREE from 'three';

export interface PilotInput {
  /** -1..1 */
  thrust: number;
  yaw: number;
  pitch: number;
  roll: number;
  boost: boolean;
}

export interface Obstacle { c: THREE.Vector3; r: number }

const CRUISE = 22; // world units / s (~550 m/s)
const BOOST = 70;

/** Arcade free flight: thrust along the nose, damped turning, soft collisions with planets and the Sun. */
export class Pilot {
  active = false;
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  private rates = new THREE.Vector3(); // pitch, yaw, roll (rad/s)
  boostLevel = 0;
  /** Set when we bumped into something this frame. */
  bumped = false;

  takeControl(pos: THREE.Vector3, quat: THREE.Quaternion, vel?: THREE.Vector3) {
    this.active = true;
    this.position.copy(pos);
    this.quaternion.copy(quat);
    this.velocity.copy(vel ?? new THREE.Vector3());
    this.rates.set(0, 0, 0);
  }

  get speed() {
    return this.velocity.length();
  }

  update(dt: number, input: PilotInput, obstacles: Obstacle[]) {
    if (!this.active) return;
    // turning: rates ease towards the stick
    const k = 1 - Math.exp(-dt * 4);
    this.rates.x += (input.pitch * 1.1 - this.rates.x) * k;
    this.rates.y += (-input.yaw * 1.2 - this.rates.y) * k;
    this.rates.z += (-input.roll * 1.6 - this.rates.z) * k;
    const dq = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.rates.x * dt, this.rates.y * dt, this.rates.z * dt, 'YXZ'));
    this.quaternion.multiply(dq).normalize();
    // gently level the roll back out when not turning
    if (Math.abs(input.roll) < 0.01 && Math.abs(input.yaw) < 0.01) {
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
      const level = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(), fwd, new THREE.Vector3(0, 1, 0)));
      if (Math.abs(fwd.y) < 0.95) this.quaternion.slerp(level, 1 - Math.exp(-dt * 0.8));
    }

    // thrust along the nose
    this.boostLevel += ((input.boost && input.thrust > 0 ? 1 : 0) - this.boostLevel) * (1 - Math.exp(-dt * 3));
    const maxSpeed = CRUISE + (BOOST - CRUISE) * this.boostLevel;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion);
    const accel = input.thrust > 0 ? 18 + 60 * this.boostLevel : input.thrust < 0 ? 26 : 0;
    this.velocity.addScaledVector(fwd, input.thrust * accel * dt);
    // the ship "flies like a plane": velocity slowly follows the nose; mild drag
    const along = fwd.clone().multiplyScalar(this.velocity.dot(fwd));
    this.velocity.lerp(along, 1 - Math.exp(-dt * 1.5));
    this.velocity.multiplyScalar(Math.exp(-dt * (input.thrust === 0 ? 0.35 : 0.08)));
    if (this.velocity.length() > maxSpeed) this.velocity.setLength(THREE.MathUtils.lerp(this.velocity.length(), maxSpeed, 1 - Math.exp(-dt * 3)));
    if (input.thrust < 0 && this.velocity.dot(fwd) < -6) this.velocity.setLength(6);

    this.position.addScaledVector(this.velocity, dt);

    // soft collisions: keep clear of planets and the Sun
    this.bumped = false;
    for (const o of obstacles) {
      const d = this.position.distanceTo(o.c);
      const min = o.r * 1.08 + 0.6;
      if (d < min) {
        const n = this.position.clone().sub(o.c).normalize();
        this.position.copy(o.c).addScaledVector(n, min);
        const into = this.velocity.dot(n);
        if (into < 0) this.velocity.addScaledVector(n, -into * 1.6);
        this.bumped = true;
      }
    }
  }
}

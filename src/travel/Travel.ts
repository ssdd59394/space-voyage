import * as THREE from 'three';
import type { Planet } from '../scene/Planet';
import type { Ship } from '../ship/Ship';
import { clamp01, easeInOutCubic, easeOutCubic } from '../core/ease';
import { SUN_RADIUS } from '../scene/planetData';

export type TravelPhase = 'idle' | 'align' | 'warp' | 'arrive' | 'orbit';

const UP = new THREE.Vector3(0, 1, 0);
const SAFE_SUN_DISTANCE = SUN_RADIUS * 3.5;

/** Camera-style orientation looking from `from` towards `to` (-Z forward). */
function lookQuat(from: THREE.Vector3, to: THREE.Vector3, out: THREE.Quaternion, up = UP) {
  return out.setFromRotationMatrix(new THREE.Matrix4().lookAt(from, to, up));
}

/**
 * Moves the ship between planets:
 *   align  – turn towards the route while the engines spool up
 *   warp   – fast run along a curved route that arcs clear of the Sun (3–5 s)
 *   arrive – drop out of warp and ease into orbit, facing the planet
 *   orbit  – ride along with the planet, slowly circling it
 * The route ends at a point that moves with the planet, so arrival is exact.
 */
export class Travel {
  phase: TravelPhase = 'idle';
  /** Destination while travelling; the orbited planet afterwards. */
  target: Planet | null = null;
  /** Outputs for effects. */
  spool = 0;
  warp = 0;
  streakSpeed = 0;
  progress = 0;

  private t = 0;
  readonly durAlign: number;
  durWarp = 4;
  readonly durArrive: number;
  private p0 = new THREE.Vector3();
  private q0 = new THREE.Quaternion();
  private offsetDir = new THREE.Vector3();
  private orbitDist = 10;
  private lift = 0;
  private approach = 0;
  private orbitAngle = 0;
  private qTmp = new THREE.Quaternion();
  private pos = new THREE.Vector3();
  private quat = new THREE.Quaternion();

  onWarpStart?: () => void;
  onDropOut?: () => void;
  onArrive?: (p: Planet) => void;

  constructor(private ship: Ship, private reducedMotion: boolean) {
    this.durAlign = reducedMotion ? 0.8 : 1.7;
    this.durArrive = reducedMotion ? 1.2 : 2.6;
  }

  get travelling() {
    return this.phase === 'align' || this.phase === 'warp' || this.phase === 'arrive';
  }

  /** Seconds left until arrival. */
  get eta() {
    if (this.phase === 'align') return this.durAlign - this.t + this.durWarp + this.durArrive;
    if (this.phase === 'warp') return this.durWarp - this.t + this.durArrive;
    if (this.phase === 'arrive') return this.durArrive - this.t;
    return 0;
  }

  start(p: Planet) {
    this.target = p;
    this.phase = 'align';
    this.t = 0;
    this.p0.copy(this.ship.position);
    this.q0.copy(this.ship.baseQuaternion);

    // Orbit slot: on the sunlit side, leaning towards where we come from (so the route never
    // passes through the planet), a little above the orbital plane.
    const toSun = p.worldPos.clone().negate().normalize();
    const toStart = this.p0.clone().sub(p.worldPos).normalize();
    this.offsetDir.copy(toSun).multiplyScalar(0.55).addScaledVector(toStart, 0.6).addScaledVector(UP, 0.22).normalize();
    this.orbitDist = p.def.radius * (p.def.rings ? 6.2 : 4.2);
    this.orbitAngle = 0;

    const dist = this.p0.distanceTo(p.worldPos);
    this.durWarp = this.reducedMotion ? 3 : THREE.MathUtils.clamp(3 + (dist / 600) * 2, 3, 5);
    this.approach = Math.max(dist * 0.35, this.orbitDist * 4);
    // lift the route until it clears the Sun comfortably
    this.lift = dist * 0.12;
    for (let i = 0; i < 8 && this.minSunDistance() < SAFE_SUN_DISTANCE; i++) this.lift += 45;
  }

  /** Jump straight to the arrival. */
  skip() {
    if (!this.travelling) return;
    if (this.phase !== 'arrive') this.onDropOut?.();
    this.phase = 'arrive';
    this.t = this.durArrive;
  }

  /** Orbit slot around the target (moves with the planet). */
  private arrival(out: THREE.Vector3) {
    const p = this.target!;
    const dir = this.offsetDir.clone().applyAxisAngle(UP, this.orbitAngle);
    return out.copy(p.worldPos).addScaledVector(dir, this.orbitDist);
  }

  /** Bezier control point: back out along the approach direction, raised over the plane. */
  private control(p1: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(p1).addScaledVector(this.offsetDir, this.approach).addScaledVector(UP, this.lift);
  }

  private bezier(u: number, out: THREE.Vector3) {
    const p1 = this.arrival(new THREE.Vector3());
    const c = this.control(p1, new THREE.Vector3());
    const a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, d = u * u;
    return out.set(0, 0, 0).addScaledVector(this.p0, a).addScaledVector(c, b).addScaledVector(p1, d);
  }

  private tangent(u: number, out: THREE.Vector3) {
    const p1 = this.arrival(new THREE.Vector3());
    const c = this.control(p1, new THREE.Vector3());
    return out
      .copy(c).sub(this.p0).multiplyScalar(2 * (1 - u))
      .add(p1.clone().sub(c).multiplyScalar(2 * u))
      .normalize();
  }

  private minSunDistance() {
    let m = Infinity;
    const v = new THREE.Vector3();
    for (let i = 0; i <= 24; i++) m = Math.min(m, this.bezier(i / 24, v).length());
    return m;
  }

  /** Route parameter (0..1) for the current moment. */
  private routeU() {
    if (this.phase === 'warp') return 0.9 * (this.t / this.durWarp);
    if (this.phase === 'arrive') return 0.9 + 0.1 * easeOutCubic(clamp01(this.t / this.durArrive));
    return 0;
  }

  update(dt: number) {
    if (this.phase === 'idle') {
      this.spool = Math.max(0, this.spool - dt);
      return;
    }
    const p = this.target!;
    this.t += dt;

    if (this.phase === 'align') {
      const k = easeInOutCubic(clamp01(this.t / this.durAlign));
      const dir = this.tangent(0, new THREE.Vector3());
      lookQuat(this.p0, this.p0.clone().add(dir), this.qTmp);
      this.quat.copy(this.q0).slerp(this.qTmp, k);
      this.pos.copy(this.p0);
      this.spool = k;
      this.warp = 0;
      this.streakSpeed = 0;
      this.progress = 0;
      if (this.t >= this.durAlign) {
        this.phase = 'warp';
        this.t = 0;
        this.onWarpStart?.();
      }
    } else if (this.phase === 'warp') {
      const u = this.routeU();
      this.bezier(u, this.pos);
      const dir = this.tangent(u, new THREE.Vector3());
      lookQuat(this.pos, this.pos.clone().add(dir), this.quat);
      this.spool = 1;
      this.warp = Math.min(1, this.t / 0.35);
      this.streakSpeed = 260 * this.warp;
      this.progress = u;
      if (this.t >= this.durWarp) {
        this.phase = 'arrive';
        this.t = 0;
        this.onDropOut?.();
      }
    } else if (this.phase === 'arrive') {
      const a = clamp01(this.t / this.durArrive);
      const u = this.routeU();
      this.bezier(u, this.pos);
      const dir = this.tangent(u, new THREE.Vector3());
      lookQuat(this.pos, this.pos.clone().add(dir), this.qTmp);
      lookQuat(this.pos, p.worldPos, this.quat);
      this.quat.slerp(this.qTmp, 1 - easeInOutCubic(a)).normalize();
      this.warp = Math.max(0, 1 - a * 3);
      this.streakSpeed = 260 * this.warp;
      this.spool = 1 - a;
      this.progress = u;
      if (a >= 1) {
        this.phase = 'orbit';
        this.t = 0;
        this.warp = 0;
        this.spool = 0;
        this.streakSpeed = 0;
        this.progress = 1;
        this.onArrive?.(p);
      }
    } else if (this.phase === 'orbit') {
      // slow circle around the planet (one lap every ~3 minutes)
      this.orbitAngle += dt * ((Math.PI * 2) / 180) * (this.reducedMotion ? 0.4 : 1);
      this.arrival(this.pos);
      lookQuat(this.pos, p.worldPos, this.quat);
    }
    this.ship.setPose(this.pos, this.quat);
  }
}

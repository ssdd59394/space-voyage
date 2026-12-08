import { damp } from '../core/ease';

/** Drag-to-look inside the cockpit (mouse and touch), with soft limits and inertia. */
export class CockpitLook {
  yaw = 0;
  pitch = -0.2;
  private targetYaw = 0;
  private targetPitch = -0.2;
  private dragging = false;
  private last = { x: 0, y: 0 };
  private velocity = { x: 0, y: 0 };
  enabled = false;
  readonly limits = { yaw: 1.9, pitchMin: -0.9, pitchMax: 0.85 };

  constructor(el: HTMLElement, private reducedMotion: boolean) {
    el.addEventListener('pointerdown', (e) => {
      if (!this.enabled) return;
      this.dragging = true;
      this.last = { x: e.clientX, y: e.clientY };
      this.velocity = { x: 0, y: 0 };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.enabled || !this.dragging) return;
      const dx = e.clientX - this.last.x, dy = e.clientY - this.last.y;
      this.last = { x: e.clientX, y: e.clientY };
      const k = 2.6 / Math.max(window.innerHeight, 400);
      this.targetYaw += dx * k;
      this.targetPitch += dy * k;
      this.velocity = { x: dx * k, y: dy * k };
      this.clamp();
    });
    const end = () => (this.dragging = false);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  private clamp() {
    const L = this.limits;
    this.targetYaw = Math.max(-L.yaw, Math.min(L.yaw, this.targetYaw));
    this.targetPitch = Math.max(L.pitchMin, Math.min(L.pitchMax, this.targetPitch));
  }

  reset(yaw = 0, pitch = -0.2) {
    this.yaw = this.targetYaw = yaw;
    this.pitch = this.targetPitch = pitch;
  }

  update(dt: number) {
    if (!this.dragging && !this.reducedMotion) {
      // inertia after release
      this.targetYaw += this.velocity.x;
      this.targetPitch += this.velocity.y;
      this.velocity.x *= Math.pow(0.02, dt);
      this.velocity.y *= Math.pow(0.02, dt);
      this.clamp();
    }
    const k = damp(this.reducedMotion ? 30 : 10, dt);
    this.yaw += (this.targetYaw - this.yaw) * k;
    this.pitch += (this.targetPitch - this.pitch) * k;
  }
}

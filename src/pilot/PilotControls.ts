import type { PilotInput } from './Pilot';

/**
 * Keyboard (desktop) and on-screen joystick + buttons (touch).
 * W/S thrust, A/D or ←/→ turn, ↑/↓ pitch, Q/E roll, Shift boost, Space fire.
 */
export class PilotControls {
  readonly input: PilotInput = { thrust: 0, yaw: 0, pitch: 0, roll: 0, boost: false };
  firing = false;
  enabled = false;
  private keys = new Set<string>();
  private stick = { x: 0, y: 0 };
  private touchThrust = false;
  private touchBoost = false;
  readonly root: HTMLElement;

  constructor(parent: HTMLElement, isTouch: boolean) {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space'].includes(e.code)) {
        this.keys.add(e.code);
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());

    // touch UI
    this.root = document.createElement('div');
    this.root.className = 'touch-controls hidden';
    this.root.innerHTML = `
      <div class="stick" aria-label="Steer"><div class="stick-knob"></div></div>
      <div class="touch-btns">
        <button type="button" class="tbtn tbtn-boost" aria-label="Boost">BOOST</button>
        <button type="button" class="tbtn tbtn-thrust" aria-label="Thrust">THRUST</button>
        <button type="button" class="tbtn tbtn-fire" aria-label="Fire">FIRE</button>
      </div>`;
    parent.appendChild(this.root);
    if (isTouch) document.body.classList.add('touch');
    const stick = this.root.querySelector('.stick') as HTMLElement;
    const knob = this.root.querySelector('.stick-knob') as HTMLElement;
    let stickId = -1;
    const moveStick = (e: PointerEvent) => {
      const r = stick.getBoundingClientRect();
      const rad = r.width / 2;
      let x = (e.clientX - (r.left + rad)) / rad;
      let y = (e.clientY - (r.top + rad)) / rad;
      const l = Math.hypot(x, y);
      if (l > 1) { x /= l; y /= l; }
      this.stick.x = x;
      this.stick.y = y;
      knob.style.transform = `translate(${x * rad * 0.6}px, ${y * rad * 0.6}px)`;
    };
    stick.addEventListener('pointerdown', (e) => { stickId = e.pointerId; stick.setPointerCapture(e.pointerId); moveStick(e); });
    stick.addEventListener('pointermove', (e) => { if (e.pointerId === stickId) moveStick(e); });
    const release = (e: PointerEvent) => {
      if (e.pointerId !== stickId) return;
      stickId = -1;
      this.stick.x = this.stick.y = 0;
      knob.style.transform = '';
    };
    stick.addEventListener('pointerup', release);
    stick.addEventListener('pointercancel', release);
    const hold = (sel: string, set: (v: boolean) => void) => {
      const b = this.root.querySelector(sel) as HTMLElement;
      b.addEventListener('pointerdown', (e) => { b.setPointerCapture(e.pointerId); set(true); b.classList.add('on'); });
      const off = () => { set(false); b.classList.remove('on'); };
      b.addEventListener('pointerup', off);
      b.addEventListener('pointercancel', off);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    hold('.tbtn-thrust', (v) => (this.touchThrust = v));
    hold('.tbtn-boost', (v) => (this.touchBoost = v));
    hold('.tbtn-fire', (v) => (this.touchFire = v));
  }

  touchFire = false;

  setVisible(touchUi: boolean) {
    this.root.classList.toggle('hidden', !touchUi);
    if (!touchUi) {
      this.stick.x = this.stick.y = 0;
      this.touchThrust = this.touchBoost = this.touchFire = false;
    }
  }

  update() {
    const k = (c: string) => (this.keys.has(c) ? 1 : 0);
    const i = this.input;
    if (!this.enabled) {
      i.thrust = i.yaw = i.pitch = i.roll = 0;
      i.boost = false;
      this.firing = false;
      return;
    }
    i.thrust = THREE_clamp(k('KeyW') - k('KeyS') + (this.touchThrust ? 1 : 0));
    i.yaw = THREE_clamp(k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft') + this.stick.x);
    i.pitch = THREE_clamp(k('ArrowUp') - k('ArrowDown') - this.stick.y);
    i.roll = THREE_clamp(k('KeyE') - k('KeyQ'));
    i.boost = k('ShiftLeft') + k('ShiftRight') > 0 || this.touchBoost;
    if (this.touchBoost && !this.touchThrust && i.thrust === 0) i.thrust = 1;
    this.firing = this.keys.has('Space') || this.touchFire;
  }

  get anyInput() {
    const i = this.input;
    return i.thrust !== 0 || i.yaw !== 0 || i.pitch !== 0 || i.roll !== 0;
  }
}

function THREE_clamp(v: number) {
  return Math.max(-1, Math.min(1, v));
}

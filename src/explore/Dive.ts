import * as THREE from 'three';
import type { Planet } from '../scene/Planet';
import { PLANET_INFO, DIVE_DATA, type Layer, type DiveLayer } from '../scene/planetInfo';
import type { LayerLook } from './InteriorView';
import { clamp01 } from '../core/ease';

export type DivePhase = 'off' | 'entry' | 'descent' | 'core' | 'ascent';

/**
 * A ride from orbit to the centre of a planet: atmospheric entry, then through each layer
 * (time per layer is fixed, depth readouts follow the real numbers), then back up.
 */
export class Dive {
  phase: DivePhase = 'off';
  planet: Planet | null = null;
  layers: Layer[] = [];
  data: DiveLayer[] = [];
  /** Current layer and progress through it (0..1). */
  index = 0;
  local = 0;
  plasma = 0;
  shake = 0;
  /** 0..1 over the whole descent (0 = surface, 1 = centre). */
  progress = 0;

  private t = 0;
  readonly durEntry: number;
  readonly durLayer: number;
  readonly durAscent: number;
  private from = new THREE.Vector3();
  private fromQuat = new THREE.Quaternion();
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();

  onSurface?: () => void;
  onLayer?: (i: number) => void;
  onCore?: () => void;
  onExit?: () => void;

  constructor(reducedMotion: boolean) {
    this.durEntry = reducedMotion ? 2.5 : 4.5;
    this.durLayer = reducedMotion ? 4 : 6;
    this.durAscent = reducedMotion ? 2 : 3.5;
  }

  get active() {
    return this.phase !== 'off';
  }
  get inside() {
    return this.phase === 'descent' || this.phase === 'core' || this.phase === 'ascent';
  }

  start(p: Planet, shipPos: THREE.Vector3, shipQuat: THREE.Quaternion) {
    this.planet = p;
    this.layers = PLANET_INFO[p.def.id].layers;
    this.data = DIVE_DATA[p.def.id];
    this.phase = 'entry';
    this.t = 0;
    this.index = 0;
    this.local = 0;
    this.progress = 0;
    this.from.copy(shipPos);
    this.fromQuat.copy(shipQuat);
  }

  skipToCore() {
    if (this.phase === 'entry') this.onSurface?.();
    if (this.phase !== 'entry' && this.phase !== 'descent') return;
    this.phase = 'core';
    this.index = this.layers.length - 1;
    this.local = 1;
    this.progress = 1;
    this.t = 0;
    this.onCore?.();
  }

  ascend() {
    if (this.phase === 'off' || this.phase === 'ascent') return;
    if (this.phase === 'entry') {
      this.finish();
      return;
    }
    this.phase = 'ascent';
    this.t = 0;
  }

  private finish() {
    this.phase = 'off';
    this.plasma = 0;
    this.shake = 0;
    this.onExit?.();
  }

  /** Visual blend: current layer, next layer, mix. */
  looks(): { a: LayerLook | null; b: LayerLook | null; mix: number } {
    if (!this.inside) return { a: null, b: null, mix: 0 };
    const look = (i: number): LayerLook => ({ kind: this.data[i].kind, color: this.layers[i].color, glow: this.layers[i].glow });
    const a = look(this.index);
    const next = this.index + 1 < this.layers.length ? look(this.index + 1) : null;
    const mix = next ? THREE.MathUtils.smoothstep(this.local, 0.85, 1) : 0;
    return { a, b: next, mix };
  }

  /** Live readouts for the current position. */
  readout() {
    const d = this.data[this.index];
    const k = clamp01(this.local);
    const lerp = (r: [number, number]) => r[0] + (r[1] - r[0]) * k;
    return { layer: this.layers[this.index], depthKm: lerp(d.depthKm), tempC: lerp(d.tempC), gpa: lerp(d.gpa) };
  }

  /** Scroll speed for the interior walls. */
  get speed() {
    if (this.phase === 'descent') return 1.2;
    if (this.phase === 'ascent') return -4;
    if (this.phase === 'core') return 0.15;
    return 0;
  }

  update(dt: number) {
    if (this.phase === 'off' || !this.planet) return;
    const p = this.planet;
    const n = this.layers.length;
    this.t += dt;
    if (this.phase === 'entry') {
      const k = clamp01(this.t / this.durEntry);
      const surface = this.from.clone().sub(p.worldPos).normalize().multiplyScalar(p.def.radius * 1.002).add(p.worldPos);
      // accelerate down: slow start, fast plunge
      this.pos.lerpVectors(this.from, surface, k * k * k);
      const look = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(this.pos, p.worldPos, new THREE.Vector3(0, 1, 0)));
      this.quat.copy(this.fromQuat).slerp(look, THREE.MathUtils.smoothstep(k, 0, 0.35));
      this.plasma = THREE.MathUtils.smoothstep(k, 0.35, 0.85) * (p.def.atmosphere || p.def.id === 'venus' || p.def.radius > 4 ? 1 : 0.55);
      this.shake = this.plasma * 0.8;
      if (k >= 1) {
        this.phase = 'descent';
        this.t = 0;
        this.plasma = 0;
        this.onSurface?.();
        this.onLayer?.(0);
      }
    } else if (this.phase === 'descent') {
      this.local += dt / this.durLayer;
      this.shake = 0.12 + 0.1 * this.index;
      if (this.local >= 1) {
        if (this.index + 1 < n) {
          this.index++;
          this.local = 0;
          this.onLayer?.(this.index);
        } else {
          this.local = 1;
          this.phase = 'core';
          this.t = 0;
          this.onCore?.();
        }
      }
      this.progress = (this.index + this.local) / n;
    } else if (this.phase === 'core') {
      this.shake = 0.05;
    } else if (this.phase === 'ascent') {
      // rewind quickly to the surface
      this.progress = Math.max(0, this.progress - dt / this.durAscent);
      const g = this.progress * n;
      this.index = Math.min(n - 1, Math.floor(g));
      this.local = g - this.index;
      this.shake = 0.35;
      if (this.progress <= 0) this.finish();
    }
  }
}

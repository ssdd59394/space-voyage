import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildShip, HEAD, HOLO_POS, type ShipParts } from './ShipModel';
import { HoloMap } from './HoloMap';
import { Screens, type ScreenInfo } from './Screens';
import type { Planet } from '../scene/Planet';
import type { Quality } from '../core/quality';

/** World units (solar-system scale) per metre of ship. */
export const SHIP_SCALE = 0.04;

/**
 * The spaceship lives in its own scene, modelled in metres, and is rendered in a second pass over
 * the space scene. Its camera is the space camera mapped into ship coordinates, so both line up
 * exactly; the scales stay independent (a 22 m ship vs. compressed planets).
 */
export class Ship {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly parts: ShipParts;
  readonly holo: HoloMap;
  readonly screens: Screens;
  /** World pose (space scene). */
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  private baseQuat = new THREE.Quaternion();
  private sunLight: THREE.DirectionalLight;
  private holoLight: THREE.PointLight;
  private inv = new THREE.Matrix4();
  private world = new THREE.Matrix4();
  private blinkAcc = 0;
  private colors: THREE.Color[] = [];
  private engineBase: THREE.Color;
  private warpLight: THREE.PointLight;
  private stripBase: [THREE.MeshBasicMaterial, THREE.Color][] = [];
  private alarmLight: THREE.PointLight;
  private interiorLight: THREE.PointLight;
  private sunBase: number;
  private static RED = new THREE.Color(3, 0.15, 0.1);

  constructor(gl: THREE.WebGLRenderer, quality: Quality, planets: Planet[], sunIntensity: number) {
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.02, 4000);
    const shadows = !quality.isMobile;
    this.parts = buildShip(shadows, Math.min(8, gl.capabilities.getMaxAnisotropy()));
    this.scene.add(this.parts.root);

    // soft reflections for metal and glass
    const pmrem = new THREE.PMREMGenerator(gl);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.12;
    pmrem.dispose();

    // sunlight enters through the canopy and casts strut shadows across the cockpit
    this.sunLight = new THREE.DirectionalLight(0xfff2e0, sunIntensity);
    this.sunLight.castShadow = shadows;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.left = -7;
    this.sunLight.shadow.camera.right = 7;
    this.sunLight.shadow.camera.top = 7;
    this.sunLight.shadow.camera.bottom = -7;
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 60;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.02;
    this.sunLight.target.position.set(0, 1.5, -4);
    this.scene.add(this.sunLight, this.sunLight.target);

    this.scene.add(new THREE.HemisphereLight(0x6a7fae, 0x1f1812, 0.7));
    this.holoLight = new THREE.PointLight(0x5fd8ff, 1.6, 3.5, 2);
    this.holoLight.position.copy(HOLO_POS).add(new THREE.Vector3(0, 0.1, 0));
    this.scene.add(this.holoLight);
    // blue light from ahead while in warp
    this.warpLight = new THREE.PointLight(0x7aa8ff, 0, 12, 1.5);
    this.warpLight.position.set(0, 2.4, -8.5);
    this.scene.add(this.warpLight);
    // light from outside when inside a planet / in the entry plasma
    this.interiorLight = new THREE.PointLight(0xffffff, 0, 14, 1.2);
    this.interiorLight.position.set(0, 2.2, -8);
    this.scene.add(this.interiorLight);
    this.sunBase = sunIntensity;
    // red alert
    this.alarmLight = new THREE.PointLight(0xff2a1a, 0, 7, 1.5);
    this.alarmLight.position.set(0, 2.7, -3.6);
    this.scene.add(this.alarmLight);
    this.engineBase = this.parts.engineGlow.color.clone();
    for (const m of this.parts.strips) this.stripBase.push([m, m.color.clone()]);
    const overhead = new THREE.PointLight(0xffd2a0, 0.9, 4, 2);
    overhead.position.set(0, 2.7, -3.0);
    this.scene.add(overhead);

    // screens
    this.screens = new Screens(quality.isMobile ? 6 : 12);
    this.parts.screenAnchors.forEach((a, i) => {
      const tex = this.screens.textures[i % this.screens.textures.length];
      const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.5, 1.5, 1.5) });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(a.w, a.h), mat);
      mesh.position.copy(a.pos);
      mesh.rotation.set(a.tilt, a.rotY, 0, 'YXZ');
      this.scene.add(mesh);
    });

    this.holo = new HoloMap(planets, quality.reducedMotion);
    this.holo.group.position.copy(HOLO_POS);
    this.scene.add(this.holo.group);

    const ind = this.parts.indicators;
    for (let i = 0; i < ind.count; i++) {
      const c = new THREE.Color();
      ind.getColorAt(i, c);
      this.colors.push(c);
    }
  }

  get baseQuaternion() {
    return this.baseQuat;
  }

  /** Set the ship's pose directly (travel / orbit). The idle float is added on top. */
  setPose(pos: THREE.Vector3, quat: THREE.Quaternion) {
    this.position.copy(pos);
    this.baseQuat.copy(quat);
    this.quaternion.copy(quat);
  }

  /**
   * Engine and warp state: brighter nozzles, blue warp light flooding the cockpit,
   * light strips flaring.
   */
  setEngines(spool: number, warp: number, time: number) {
    const e = this.parts.engineGlow.color;
    e.copy(this.engineBase).multiplyScalar(1 + spool * 2.5 + warp * 4);
    const flicker = 0.85 + 0.15 * Math.sin(time * 31) * Math.sin(time * 17);
    this.warpLight.intensity = warp * 3 * flicker + spool * 0.4;
    for (const [m, base] of this.stripBase) m.color.copy(base).multiplyScalar(1 + spool * 0.6 + warp * 1.2 * flicker);
  }

  /** Outside light while diving (layer glow, plasma, lightning); scale the sunlight (0 inside a planet). */
  setInteriorLight(color: THREE.Color | null, intensity: number, sunScale: number) {
    this.interiorLight.intensity = color ? intensity : 0;
    if (color) this.interiorLight.color.copy(color);
    this.sunLight.intensity = this.sunBase * sunScale;
  }

  /** Red alert: pulsing red light and strips (call after setEngines). 0..1 */
  setAlert(level: number, time: number) {
    const pulse = level * (0.5 + 0.5 * Math.sin(time * 7));
    this.alarmLight.intensity = pulse * 3.5;
    if (level > 0) for (const [m] of this.stripBase) m.color.lerp(Ship.RED, pulse * 0.8);
  }

  /** Park the ship at `pos`, nose pointing at `lookAt`. */
  place(pos: THREE.Vector3, lookAt: THREE.Vector3) {
    this.position.copy(pos);
    const m = new THREE.Matrix4().lookAt(pos, lookAt, new THREE.Vector3(0, 1, 0)); // -Z toward lookAt
    this.baseQuat.setFromRotationMatrix(m);
    this.quaternion.copy(this.baseQuat);
  }

  /** Ship-local point (metres) to world. */
  toWorld(local: THREE.Vector3, out = new THREE.Vector3()) {
    return out.copy(local).multiplyScalar(SHIP_SCALE).applyQuaternion(this.quaternion).add(this.position);
  }

  /** World pose of the pilot's eyes for a given look direction. */
  headPose(yaw: number, pitch: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion, offset?: THREE.Vector3) {
    const local = HEAD.clone();
    if (offset) local.add(offset);
    this.toWorld(local, outPos);
    outQuat.copy(this.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')));
  }

  /** Map the space camera into ship space so both passes line up. */
  syncCamera(space: THREE.PerspectiveCamera) {
    this.world.compose(this.position, this.quaternion, new THREE.Vector3(SHIP_SCALE, SHIP_SCALE, SHIP_SCALE));
    this.inv.copy(this.world).invert();
    space.updateMatrixWorld();
    const m = new THREE.Matrix4().multiplyMatrices(this.inv, space.matrixWorld);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    m.decompose(p, q, s);
    this.camera.position.copy(p);
    this.camera.quaternion.copy(q);
    if (this.camera.fov !== space.fov || this.camera.aspect !== space.aspect) {
      this.camera.fov = space.fov;
      this.camera.aspect = space.aspect;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }

  /** Distance from a world point to the ship, in world units. */
  distanceTo(p: THREE.Vector3) {
    return this.position.distanceTo(p);
  }

  update(dt: number, time: number, sunWorld: THREE.Vector3, info: ScreenInfo, reducedMotion: boolean) {
    // gentle float: tiny roll/pitch drift so the view outside feels alive
    if (!reducedMotion) {
      const wob = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(time * 0.31) * 0.006, Math.sin(time * 0.17) * 0.004, Math.sin(time * 0.23) * 0.01));
      this.quaternion.copy(this.baseQuat).multiply(wob);
    }
    // sun direction in ship space
    const dir = sunWorld.clone().sub(this.position).normalize().applyQuaternion(this.quaternion.clone().invert());
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(dir, 30);

    this.holo.update(dt, time, this.position);
    this.screens.update(dt, info);
    this.holoLight.intensity = 1.5 + Math.sin(time * 2.3) * 0.12;

    // blinking indicators and nav lights
    this.blinkAcc += dt;
    if (this.blinkAcc > 0.25) {
      this.blinkAcc = 0;
      const ind = this.parts.indicators;
      for (let i = 0; i < ind.count; i++) {
        const on = (i * 7 + Math.floor(time * (0.5 + (i % 5) * 0.3))) % 5 !== 0;
        ind.setColorAt(i, on ? this.colors[i] : this.colors[i].clone().multiplyScalar(0.12));
      }
      if (ind.instanceColor) ind.instanceColor.needsUpdate = true;
    }
    const strobe = (time % 1.6) < 0.08 ? 1 : 0;
    this.parts.navLights[2].visible = strobe > 0;
    this.parts.navLights[0].visible = this.parts.navLights[1].visible = (time % 2.4) < 1.6;
  }
}

import * as THREE from 'three';
import { NOISE_GLSL } from '../core/noise.glsl';
import type { DiveKind } from '../scene/planetInfo';

const KIND: Record<DiveKind, number> = { rock: 0, molten: 1, core: 2, gas: 3, metallic: 4, ice: 5 };

const DOME_VERT = /* glsl */ `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const DOME_FRAG = /* glsl */ `
uniform float uTime;
uniform float uScroll;
uniform float uMix;
uniform float uFade;
uniform float uLightning;
uniform vec3 uA1; uniform vec3 uB1; uniform float uK1; uniform float uG1;
uniform vec3 uA2; uniform vec3 uB2; uniform float uK2; uniform float uG2;
varying vec3 vDir;
${NOISE_GLSL}

// "Tunnel" coordinates: where this view ray meets a cylinder around the direction of travel (-Z).
// Scrolling along it makes the walls stream past.
vec3 look(float kind, vec3 A, vec3 B, float glow, vec3 v){
  float rxy = max(length(v.xy), 0.035);
  float tz = -v.z / rxy;
  float th = atan(v.y, v.x);
  vec3 tp = vec3(cos(th), sin(th), tz * 0.35 + uScroll);
  float far = smoothstep(1.5, 9.0, tz);
  vec3 col;
  if (kind < 0.5) {               // rock: strata, glowing cracks
    float n = fbm(tp * vec3(2.0, 2.0, 1.3), 5);
    vec2 c = cellular(tp * vec3(3.0, 3.0, 1.6));
    float cracks = 1.0 - smoothstep(0.0, 0.035, c.y - c.x);
    float strata = 0.75 + 0.25 * sin(tz * 5.0 + n * 3.0);
    col = mix(A * 0.3, B * 0.55, n * 0.5 + 0.5) * strata;
    col += cracks * vec3(2.6, 0.9, 0.25) * (0.15 + glow * 2.2);
  } else if (kind < 1.5) {        // molten metal: bright flowing swirls
    float n = fbm(tp * vec3(1.4, 1.4, 0.8) + vec3(0.0, 0.0, uTime * 0.12), 5);
    float r = ridged(tp * vec3(2.2, 2.2, 1.1) + n, 4);
    col = mix(A * 0.45, B * 1.15, smoothstep(0.0, 0.9, n * 0.5 + 0.5));
    col += vec3(2.2, 1.0, 0.3) * sq(sq(r)) * 0.9;
  } else if (kind < 2.5) {        // solid hot core: glowing crystal facets
    vec2 c = cellular(tp * vec3(4.0, 4.0, 2.0));
    float edge = 1.0 - smoothstep(0.0, 0.05, c.y - c.x);
    float shimmer = 0.82 + 0.18 * sin(uTime * 3.0 + c.x * 24.0);
    col = mix(A * 0.22, vec3(0.85, 0.45, 0.16), smoothstep(0.35, 1.0, 1.0 - c.x)) * shimmer;
    col += edge * vec3(1.8, 0.9, 0.3);
  } else if (kind < 3.5) {        // gas: banded fog, lightning
    float n = fbm(tp * vec3(1.1, 1.1, 0.5) + vec3(uTime * 0.04, 0.0, 0.0), 5);
    float bands = 0.5 + 0.5 * sin(v.y * 6.0 + n * 4.0);
    col = mix(A * 0.45, B * 0.95, bands) * (0.55 + 0.5 * n);
    col += vec3(2.4, 2.5, 3.0) * uLightning * smoothstep(0.1, 0.9, n * 0.5 + 0.5) * (1.0 - far);
  } else if (kind < 4.5) {        // metallic hydrogen: dark silvery fluid with electric arcs
    float n = fbm(tp * 1.4 + vec3(0.0, 0.0, uTime * 0.08), 4);
    float arcs = ridged(tp * vec3(2.6, 2.6, 1.2) + vec3(0.0, 0.0, uTime * 0.35), 3);
    arcs = sq(sq(sq(arcs)));
    col = mix(A * 0.18, B * 0.45, n * 0.5 + 0.5);
    col += vec3(0.6, 1.1, 2.6) * arcs * 1.1;
  } else {                        // ice giant mantle: deep blue fluid with glinting "diamond rain"
    float n = fbm(tp * vec3(1.4, 1.4, 0.7) + vec3(0.0, 0.0, uTime * 0.03), 5);
    col = mix(A * 0.22, B * 0.6, n * 0.5 + 0.5);
    vec3 g = tp * vec3(34.0, 34.0, 12.0);
    vec3 h = hash33(floor(g));
    vec3 f = fract(g) - 0.5;
    float glint = step(0.975, h.x) * (0.5 + 0.5 * sin(uTime * 5.0 + h.y * 40.0)) * smoothstep(0.22, 0.0, length(f.xy));
    col += vec3(2.6, 3.0, 3.6) * glint * (1.0 - far);
  }
  // looking deeper: the far end glows with the heat of what is below
  float farGain = (kind > 1.5 && kind < 2.5) ? 0.55 : 1.0;   // solid cores: keep the facets readable
  col = mix(col, B * (0.55 + glow * 0.9) * farGain, far * 0.8);
  return col;
}

void main(){
  vec3 v = normalize(vDir);
  vec3 c = look(uK1, uA1, uB1, uG1, v);
  if (uMix > 0.001) c = mix(c, look(uK2, uA2, uB2, uG2, v), uMix);
  gl_FragColor = vec4(max(c, vec3(0.0)) * uFade, 1.0);
}`;

const PLASMA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uIntensity;
varying vec3 vDir;
${NOISE_GLSL}
void main(){
  vec3 v = normalize(vDir);
  float fwd = -v.z;                                   // 1 straight ahead
  float th = atan(v.y, v.x);
  // a sheath of fire around the nose: strongest just off-centre, streaming backwards
  float ring = smoothstep(0.98, 0.75, fwd) * smoothstep(-0.2, 0.5, fwd);
  float n = fbm(vec3(cos(th) * 3.0, sin(th) * 3.0, fwd * 4.0 + uTime * 6.0), 4) * 0.5 + 0.5;
  float streak = sq(n) * 1.6;
  vec3 col = mix(vec3(3.0, 0.9, 0.2), vec3(3.4, 2.4, 1.2), n);
  float core = smoothstep(0.995, 0.9, fwd) * smoothstep(0.75, 0.97, fwd) * 0.6;
  gl_FragColor = vec4(col * (ring * streak + core) * uIntensity, 1.0);
}`;

const PART_VERT = /* glsl */ `
attribute vec3 aSeed;
uniform float uScroll;
uniform float uSize;
uniform float uPixelRatio;
varying float vFade;
varying float vTw;
void main(){
  float depth = 40.0;
  float z = mod(aSeed.z * depth + uScroll * 12.0 * (0.6 + aSeed.y * 0.8), depth); // 0 far .. depth near
  vec3 p = vec3(cos(aSeed.x * 6.2831) , sin(aSeed.x * 6.2831), 0.0) * (0.6 + aSeed.y * 5.0);
  p.z = -depth + z + 2.0;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vFade = smoothstep(0.0, 8.0, z) * smoothstep(depth + 2.0, depth - 4.0, z);
  vTw = aSeed.y;
  gl_PointSize = uSize * uPixelRatio * (8.0 / max(-mv.z, 0.3));
  gl_Position = projectionMatrix * mv;
}`;
const PART_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
varying float vFade;
varying float vTw;
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  float tw = 0.7 + 0.3 * sin(uTime * 7.0 + vTw * 50.0);
  gl_FragColor = vec4(uColor * exp(-d * 3.0) * vFade * tw, 1.0);
}`;

export interface LayerLook {
  kind: DiveKind;
  color: number;
  glow: number;
}

/**
 * What you see from inside a planet: a dome around the camera (opaque, hides space) with the
 * current layer's material streaming past, drifting particles, and the plasma sheath for entry.
 */
export class InteriorView {
  readonly group = new THREE.Group();
  private dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private plasma: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private parts: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private scroll = 0;
  private lightningT = 0;

  constructor(particleCount: number) {
    const u = {
      uTime: { value: 0 }, uScroll: { value: 0 }, uMix: { value: 0 }, uFade: { value: 1 }, uLightning: { value: 0 },
      uA1: { value: new THREE.Color() }, uB1: { value: new THREE.Color() }, uK1: { value: 0 }, uG1: { value: 0 },
      uA2: { value: new THREE.Color() }, uB2: { value: new THREE.Color() }, uK2: { value: 0 }, uG2: { value: 0 },
    };
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(20, 96, 48),
      new THREE.ShaderMaterial({ uniforms: u, vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, side: THREE.BackSide, depthTest: false, depthWrite: false }),
    );
    this.dome.renderOrder = 100;
    this.dome.frustumCulled = false;
    this.dome.visible = false;

    this.plasma = new THREE.Mesh(
      new THREE.SphereGeometry(18, 64, 32),
      new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uIntensity: { value: 0 } },
        vertexShader: DOME_VERT, fragmentShader: PLASMA_FRAG,
        side: THREE.BackSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
      }),
    );
    this.plasma.renderOrder = 102;
    this.plasma.frustumCulled = false;
    this.plasma.visible = false;

    const seeds = new Float32Array(particleCount * 3);
    for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(particleCount * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    this.parts = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { uScroll: { value: 0 }, uSize: { value: 3 }, uPixelRatio: { value: 1 }, uColor: { value: new THREE.Color() }, uTime: { value: 0 } },
        vertexShader: PART_VERT, fragmentShader: PART_FRAG,
        depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
      }),
    );
    this.parts.renderOrder = 101;
    this.parts.frustumCulled = false;
    this.parts.visible = false;
    this.group.add(this.dome, this.parts, this.plasma);
  }

  private static setLook(l: LayerLook, A: THREE.Color, B: THREE.Color) {
    A.setHex(l.color);
    B.setHex(l.color).offsetHSL(0.02, 0.1, 0.18);
    return [l.kind, l.glow] as const;
  }

  private static particleStyle(l: LayerLook, out: THREE.Color): number {
    switch (l.kind) {
      case 'rock': out.setHex(l.color).multiplyScalar(0.9).lerp(new THREE.Color(2.2, 0.8, 0.25), l.glow); return 2.2;
      case 'molten': out.setRGB(3, 1.3, 0.35); return 1.6;
      case 'core': out.setRGB(2.2, 1.5, 0.8); return 1.4;
      case 'gas': out.setHex(l.color).multiplyScalar(0.55); return 7;
      case 'metallic': out.setRGB(0.7, 1.3, 3.2); return 1.3;
      case 'ice': out.setRGB(2.2, 2.7, 3.3); return 1.1;
    }
  }

  /**
   * @param inside 0..1 dome visibility (fade from a flash)
   * @param a,b layers to blend (mix 0..1), speed = how fast we sink (scroll units/s)
   */
  update(
    dt: number, time: number, camera: THREE.Camera, orientation: THREE.Quaternion,
    state: { inside: boolean; a: LayerLook | null; b: LayerLook | null; mix: number; speed: number; plasma: number; pixelRatio: number },
  ) {
    this.group.position.copy(camera.position);
    this.group.quaternion.copy(orientation);
    const u = this.dome.material.uniforms;
    this.scroll += state.speed * dt;
    this.dome.visible = this.parts.visible = state.inside && !!state.a;
    this.plasma.visible = state.plasma > 0.01;
    this.plasma.material.uniforms.uIntensity.value = state.plasma;
    this.plasma.material.uniforms.uTime.value = time;
    if (!this.dome.visible || !state.a) return;
    const [k1, g1] = InteriorView.setLook(state.a, u.uA1.value, u.uB1.value);
    u.uK1.value = KIND[k1];
    u.uG1.value = g1;
    const b = state.b ?? state.a;
    const [k2, g2] = InteriorView.setLook(b, u.uA2.value, u.uB2.value);
    u.uK2.value = KIND[k2];
    u.uG2.value = g2;
    u.uMix.value = state.b ? state.mix : 0;
    u.uTime.value = time;
    u.uScroll.value = this.scroll;
    // lightning in gas layers
    this.lightningT -= dt;
    if (this.lightningT < -Math.random() * 3 - 0.6) this.lightningT = 0.18;
    u.uLightning.value = this.lightningT > 0 ? Math.random() * 0.6 + 0.4 : 0;

    const pu = this.parts.material.uniforms;
    const c1 = new THREE.Color(), c2 = new THREE.Color();
    const s1 = InteriorView.particleStyle(state.a, c1);
    const s2 = InteriorView.particleStyle(b, c2);
    const m = state.b ? state.mix : 0;
    pu.uColor.value.copy(c1).lerp(c2, m);
    pu.uSize.value = s1 + (s2 - s1) * m;
    pu.uScroll.value = this.scroll;
    pu.uTime.value = time;
    pu.uPixelRatio.value = state.pixelRatio;
  }

  /** Lightning flash intensity right now (to light the cockpit). */
  get lightning() {
    return this.dome.material.uniforms.uLightning.value as number;
  }
}

import * as THREE from 'three';
import type { Planet } from '../scene/Planet';
import type { Layer } from '../scene/planetInfo';
import { NOISE_GLSL } from '../core/noise.glsl';
import { easeInOutCubic } from '../core/ease';

const MAX_LAYERS = 5;
const UP = new THREE.Vector3(0, 1, 0);

const FACE_VERT = /* glsl */ `
varying vec2 vP;
varying vec3 vN;
void main(){
  vP = position.xy;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FACE_FRAG = /* glsl */ `
uniform float uR[${MAX_LAYERS}];
uniform vec3 uCol[${MAX_LAYERS}];
uniform float uGlow[${MAX_LAYERS}];
uniform int uCount;
uniform vec3 uSunDir;
uniform float uTime;
uniform float uSeed;
uniform float uFade;
varying vec2 vP;
varying vec3 vN;
${NOISE_GLSL}
void main(){
  float d = length(vP);
  vec3 col = uCol[0];
  float glow = 0.0, outer = 1.0, inner = 0.0;
  for (int i = 0; i < ${MAX_LAYERS}; i++) {
    if (i < uCount && d <= uR[i]) {
      col = uCol[i];
      glow = uGlow[i];
      outer = uR[i];
      inner = (i + 1 < uCount) ? uR[i + 1] : 0.0;
    }
  }
  float t = clamp((d - inner) / max(outer - inner, 1e-3), 0.0, 1.0);   // 0 inner edge .. 1 outer edge
  // rock / fluid texture: grain plus slow swirling bands
  float n = fbm(vec3(vP * 7.0, uSeed), 4) * 0.5 + 0.5;
  float swirl = snoise(vec3(d * 28.0, atan(vP.y, vP.x) * 2.0, uSeed + uTime * 0.05)) * 0.5 + 0.5;
  col *= 0.78 + 0.32 * n + 0.1 * swirl;
  col *= mix(1.18, 0.86, t);                           // hotter towards the inside of each layer
  float lambert = max(dot(normalize(vN), uSunDir), 0.0);
  float pulse = 0.9 + 0.1 * sin(uTime * 1.3 + d * 18.0);
  vec3 lit = col * (0.42 + 0.7 * lambert) + col * glow * 1.6 * pulse * mix(1.25, 0.8, t);
  // dark seams between layers, and a soft rim at the surface
  float seam = 1.0 - smoothstep(0.0, 0.007, abs(d - outer));
  if (inner > 0.0) seam = max(seam, 1.0 - smoothstep(0.0, 0.007, abs(d - inner)));
  lit *= 1.0 - 0.6 * seam;
  gl_FragColor = vec4(lit * uFade, 1.0);
}`;

/**
 * "Explore inside": a 90° wedge is cut out of the planet (clipping planes on its surface material)
 * and the two cut faces show its layers, like a sliced fruit.
 */
export class Cutaway {
  readonly group = new THREE.Group();
  planet: Planet | null = null;
  layers: Layer[] = [];
  /** 0 = closed, 1 = fully open. */
  amount = 0;
  private target = 0;
  private dir = new THREE.Vector3(0, 0, 1);
  private planes = [new THREE.Plane(), new THREE.Plane()];
  private faces: THREE.Mesh[] = [];
  private uniforms = {
    uR: { value: new Array<number>(MAX_LAYERS).fill(0) },
    uCol: { value: Array.from({ length: MAX_LAYERS }, () => new THREE.Color()) },
    uGlow: { value: new Array<number>(MAX_LAYERS).fill(0) },
    uCount: { value: 0 },
    uSunDir: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uSeed: { value: 0 },
    uFade: { value: 1 },
  };
  /** Wedge edges and face normals (world). */
  readonly e1 = new THREE.Vector3();
  readonly e2 = new THREE.Vector3();
  readonly n1 = new THREE.Vector3();
  readonly n2 = new THREE.Vector3();

  constructor(private reducedMotion: boolean) {
    const geo = new THREE.CircleGeometry(1, 128, -Math.PI / 2, Math.PI); // half disc on +x
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: FACE_VERT,
      fragmentShader: FACE_FRAG,
      side: THREE.DoubleSide,
    });
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      this.faces.push(m);
      this.group.add(m);
    }
    this.group.visible = false;
  }

  get active() {
    return this.planet !== null && this.target === 1;
  }

  /** Open the planet, with the wedge facing `viewFrom` (usually the camera). */
  open(p: Planet, layers: Layer[], viewFrom: THREE.Vector3) {
    if (this.planet && this.planet !== p) this.close(true);
    this.planet = p;
    this.layers = layers;
    this.target = 1;
    this.dir.copy(viewFrom).sub(p.worldPos).setY(0);
    if (this.dir.lengthSq() < 1e-6) this.dir.set(0, 0, 1);
    this.dir.normalize();
    const u = this.uniforms;
    u.uCount.value = Math.min(layers.length, MAX_LAYERS);
    layers.slice(0, MAX_LAYERS).forEach((l, i) => {
      u.uR.value[i] = l.r;
      u.uCol.value[i].setHex(l.color);
      u.uGlow.value[i] = l.glow;
    });
    u.uSeed.value = p.def.seed * 7.13;
    p.setCutaway(this.planes);
  }

  close(immediate = false) {
    this.target = 0;
    if (immediate) {
      this.amount = 0;
      this.finish();
    }
  }

  private finish() {
    this.planet?.setCutaway(null);
    this.planet = null;
    this.group.visible = false;
  }

  update(dt: number, time: number, sunWorld: THREE.Vector3) {
    if (!this.planet) return;
    const speed = this.reducedMotion ? 3 : 0.7;
    this.amount = THREE.MathUtils.clamp(this.amount + Math.sign(this.target - this.amount) * dt * speed, 0, 1);
    if (this.target === 0 && this.amount === 0) {
      this.finish();
      return;
    }
    const p = this.planet;
    const c = p.worldPos;
    const r = p.def.radius;
    const w = easeInOutCubic(this.amount) * (Math.PI / 2);
    this.e1.copy(this.dir).applyAxisAngle(UP, w / 2);
    this.e2.copy(this.dir).applyAxisAngle(UP, -w / 2);
    this.n1.copy(this.e1).applyAxisAngle(UP, -Math.PI / 2); // points into the removed wedge
    this.n2.copy(this.e2).applyAxisAngle(UP, Math.PI / 2);
    // clipped where the signed distance is negative for both planes (clipIntersection)
    this.planes[0].setFromNormalAndCoplanarPoint(this.n1.clone().negate(), c);
    this.planes[1].setFromNormalAndCoplanarPoint(this.n2.clone().negate(), c);

    const s = r * 0.999;
    const place = (m: THREE.Mesh, e: THREE.Vector3, n: THREE.Vector3) => {
      m.matrix.makeBasis(e, UP, n).scale(new THREE.Vector3(s, s, s)).setPosition(c);
      m.matrixWorldNeedsUpdate = true;
    };
    place(this.faces[0], this.e1, this.n1);
    place(this.faces[1], this.e2, this.n2);
    this.group.visible = w > 0.002;
    this.uniforms.uSunDir.value.copy(sunWorld).sub(c).normalize();
    this.uniforms.uTime.value = time;
    this.uniforms.uFade.value = THREE.MathUtils.smoothstep(this.amount, 0, 0.25);
  }

  /**
   * Label anchor for each layer (world), on whichever cut face the camera sees better,
   * fanned out vertically so the lines don't overlap.
   */
  anchors(cameraPos: THREE.Vector3, out: THREE.Vector3[]) {
    const p = this.planet;
    out.length = 0;
    if (!p) return out;
    const c = p.worldPos;
    const toCam = cameraPos.clone().sub(c);
    const useFirst = toCam.dot(this.n1) >= toCam.dot(this.n2);
    const e = useFirst ? this.e1 : this.e2;
    const n = this.layers.length;
    this.layers.forEach((l, i) => {
      const inner = i + 1 < n ? this.layers[i + 1].r : 0;
      const mid = i === n - 1 ? l.r * 0.45 : (l.r + inner) / 2;
      const phi = THREE.MathUtils.degToRad(n === 1 ? 0 : 38 - (i / (n - 1)) * 58);
      out.push(c.clone().addScaledVector(e, Math.cos(phi) * mid * p.def.radius).addScaledVector(UP, Math.sin(phi) * mid * p.def.radius));
    });
    return out;
  }
}

import * as THREE from 'three';

const TAIL_VERT = /* glsl */ `
attribute float aAge;     // 0..1 (1 = dead)
attribute float aKind;    // 0 dust, 1 ion
uniform float uPixelRatio;
varying float vAge;
varying float vKind;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vAge = aAge; vKind = aKind;
  float size = mix(1.4, 0.9, aKind) * (0.6 + aAge * 1.8);
  gl_PointSize = aAge >= 1.0 ? 0.0 : clamp(size * uPixelRatio * 260.0 / -mv.z, 1.0, 48.0);
}`;
const TAIL_FRAG = /* glsl */ `
uniform float uActivity;
varying float vAge;
varying float vKind;
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  vec3 dust = vec3(1.0, 0.86, 0.62);
  vec3 ion = vec3(0.45, 0.7, 1.0);
  float fade = pow(clamp(1.0 - vAge, 0.0, 1.0), 1.6) * exp(-d * 2.5);
  gl_FragColor = vec4(mix(dust, ion, vKind) * fade * uActivity * mix(0.16, 0.22, vKind), 1.0);
}`;

const COMA_FRAG = /* glsl */ `
uniform float uActivity;
varying vec2 vUv;
void main(){
  float r = length(vUv * 2.0 - 1.0);
  float g = (exp(-r * 6.0) * 2.5 + exp(-r * 2.2) * 0.25) * (1.0 - smoothstep(0.55, 1.0, r)); // reaches 0 at the quad edge
  gl_FragColor = vec4(vec3(0.75, 0.9, 1.0) * g * uActivity, 1.0);
}`;
const BILLBOARD_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  mv.xy += position.xy * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  gl_Position = projectionMatrix * mv;
}`;

/**
 * A periodic comet on an inclined, eccentric orbit. Its tails grow near the Sun:
 * a curved, yellowish dust tail and a straight, blue ion tail pointing directly away from the Sun.
 */
export class Comet {
  readonly group = new THREE.Group();
  readonly position = new THREE.Vector3();
  private velocity = new THREE.Vector3();
  private nucleus: THREE.Mesh;
  private coma: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private pos: Float32Array;
  private vel: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private kind: Float32Array;
  private next = 0;
  private M = 5.3; // mean anomaly: start inbound, reaching perihelion ~25 s after load
  private readonly a: number;
  private readonly e: number;
  private readonly b: number;
  private readonly n: number;
  private readonly orient = new THREE.Quaternion();
  private emitAcc = 0;

  constructor(private count: number, perihelion = 48, aphelion = 760, periodSeconds = 150) {
    this.a = (perihelion + aphelion) / 2;
    this.e = (aphelion - perihelion) / (aphelion + perihelion);
    this.b = this.a * Math.sqrt(1 - this.e * this.e);
    this.n = (Math.PI * 2) / periodSeconds;
    this.orient.setFromEuler(new THREE.Euler(THREE.MathUtils.degToRad(17), THREE.MathUtils.degToRad(40), THREE.MathUtils.degToRad(8)));

    this.nucleus = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.35, 2),
      new THREE.MeshStandardMaterial({ color: 0x4a4440, roughness: 1 }),
    );
    this.group.add(this.nucleus);

    this.coma = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: BILLBOARD_VERT,
        fragmentShader: COMA_FRAG,
        uniforms: { uActivity: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.coma.scale.setScalar(4);
    this.coma.frustumCulled = false;
    this.group.add(this.coma);

    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.age = new Float32Array(count).fill(1);
    this.life = new Float32Array(count).fill(1);
    this.kind = new Float32Array(count);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAge', new THREE.BufferAttribute(this.age, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aKind', new THREE.BufferAttribute(this.kind, 1).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(
      geo,
      new THREE.ShaderMaterial({
        vertexShader: TAIL_VERT,
        fragmentShader: TAIL_FRAG,
        uniforms: { uPixelRatio: { value: 1 }, uActivity: { value: 0 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    this.group.add(this.points);
  }

  private orbitPoint(M: number, out: THREE.Vector3) {
    let E = M;
    for (let i = 0; i < 6; i++) E -= (E - this.e * Math.sin(E) - M) / (1 - this.e * Math.cos(E));
    out.set(this.a * (Math.cos(E) - this.e), 0, this.b * Math.sin(E)).applyQuaternion(this.orient);
    return out;
  }

  update(dt: number, pixelRatio: number) {
    const prev = this.position.clone();
    this.M = (this.M + this.n * dt) % (Math.PI * 2);
    this.orbitPoint(this.M, this.position);
    if (dt > 0) this.velocity.copy(this.position).sub(prev).divideScalar(dt);
    this.nucleus.position.copy(this.position);
    this.coma.position.copy(this.position);
    this.nucleus.rotation.y += dt * 0.5;

    const r = this.position.length();
    const activity = THREE.MathUtils.clamp(Math.pow(220 / r, 1.6), 0, 3);
    this.coma.material.uniforms.uActivity.value = Math.min(activity, 1.5);
    this.coma.scale.setScalar(2 + activity * 2.5);
    this.points.material.uniforms.uActivity.value = Math.min(activity, 1.6);
    this.points.material.uniforms.uPixelRatio.value = pixelRatio;

    // emit
    const away = this.position.clone().normalize();
    this.emitAcc += dt * 260 * Math.min(activity, 2);
    while (this.emitAcc >= 1) {
      this.emitAcc -= 1;
      const i = this.next;
      this.next = (this.next + 1) % this.count;
      const ion = Math.random() < 0.4;
      this.kind[i] = ion ? 1 : 0;
      this.age[i] = 0;
      this.life[i] = ion ? 2.2 + Math.random() : 3.5 + Math.random() * 2;
      const j = Math.random() * 0.4;
      this.pos[i * 3] = this.position.x + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 1] = this.position.y + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 2] = this.position.z + (Math.random() - 0.5) * j;
      // ion: fast and straight away from the Sun; dust: keeps some orbital velocity, so it curves
      const sp = ion ? 22 + Math.random() * 8 : 4 + Math.random() * 4;
      const keep = ion ? 0 : 0.85;
      this.vel[i * 3] = away.x * sp + this.velocity.x * keep + (Math.random() - 0.5) * 1.2;
      this.vel[i * 3 + 1] = away.y * sp + this.velocity.y * keep + (Math.random() - 0.5) * 1.2;
      this.vel[i * 3 + 2] = away.z * sp + this.velocity.z * keep + (Math.random() - 0.5) * 1.2;
    }

    // integrate: dust is pushed outward by radiation pressure, so it lags behind the comet
    for (let i = 0; i < this.count; i++) {
      if (this.age[i] >= 1) continue;
      this.age[i] = Math.min(1, this.age[i] + dt / this.life[i]);
      if (this.kind[i] === 0) {
        const x = this.pos[i * 3], y = this.pos[i * 3 + 1], z = this.pos[i * 3 + 2];
        const inv = 1 / Math.max(Math.hypot(x, y, z), 1);
        this.vel[i * 3] += x * inv * 3 * dt;
        this.vel[i * 3 + 1] += y * inv * 3 * dt;
        this.vel[i * 3 + 2] += z * inv * 3 * dt;
      }
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.aAge.needsUpdate = true;
    g.attributes.aKind.needsUpdate = true;
  }
}

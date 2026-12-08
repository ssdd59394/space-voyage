import * as THREE from 'three';
function lumpyRock(detail: number) {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const k = [Math.random() * 10, Math.random() * 10, Math.random() * 10];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = Math.sin(v.x * 3 + k[0]) * Math.sin(v.y * 3.7 + k[1]) * Math.sin(v.z * 2.9 + k[2]);
    v.multiplyScalar(0.8 + 0.3 * n + Math.random() * 0.08);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

const DUST_VERT = /* glsl */ `
attribute float aSize;
attribute float aBright;
uniform float uPixelRatio;
varying float vBright;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vBright = aBright;
  gl_PointSize = clamp(aSize * uPixelRatio * 300.0 / -mv.z, 1.0, 4.0);
}`;
const DUST_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vBright;
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  gl_FragColor = vec4(uColor * vBright * exp(-d * 3.0), 1.0);
}`;

function dustRing(count: number, rMin: number, rMax: number, thickness: number, color: number, bright: number) {
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const b = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = rMin + (rMax - rMin) * Math.pow(Math.random(), 0.8);
    const y = (Math.random() + Math.random() - 1) * thickness;
    pos.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    size[i] = 0.3 + Math.random() * 0.7;
    b[i] = bright * (0.3 + Math.random() * 0.7);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aBright', new THREE.BufferAttribute(b, 1));
  const uniforms = { uPixelRatio: { value: 1 }, uColor: { value: new THREE.Color(color) } };
  const pts = new THREE.Points(
    geo,
    new THREE.ShaderMaterial({
      vertexShader: DUST_VERT,
      fragmentShader: DUST_FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  return { pts, uniforms };
}

/** Main asteroid belt (instanced rocks + dust) and a faint Kuiper belt. */
export class Belts {
  readonly group = new THREE.Group();
  private asteroids = new THREE.Group();
  private kuiper: THREE.Points;
  private dustUniforms: { uPixelRatio: { value: number } }[] = [];

  constructor(rockCount: number) {
    // three rock shapes so the field doesn't look cloned
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a8178, roughness: 1, metalness: 0, flatShading: true });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let k = 0; k < 3; k++) {
      const n = Math.floor(rockCount / 3);
      const mesh = new THREE.InstancedMesh(lumpyRock(1), mat, n);
      const color = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        // Kirkwood-ish gaps: avoid a couple of resonance radii
        let r = 186 + Math.random() * 30;
        if (Math.abs(r - 197) < 1.2 || Math.abs(r - 206) < 1.0) r += 2.5;
        p.set(Math.cos(a) * r, (Math.random() + Math.random() - 1) * 3.5, Math.sin(a) * r);
        q.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
        const sc = 0.08 + Math.pow(Math.random(), 4) * 0.55;
        s.set(sc * (0.7 + Math.random() * 0.6), sc * (0.6 + Math.random() * 0.5), sc);
        mesh.setMatrixAt(i, m.compose(p, q, s));
        mesh.setColorAt(i, color.setHSL(0.07 + Math.random() * 0.05, 0.12 + Math.random() * 0.15, 0.35 + Math.random() * 0.3));
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      this.asteroids.add(mesh);
    }
    this.group.add(this.asteroids);

    const belt = dustRing(Math.floor(rockCount * 2.5), 184, 218, 3, 0xc9b49a, 0.35);
    this.asteroids.add(belt.pts);
    this.dustUniforms.push(belt.uniforms);

    const kb = dustRing(Math.floor(rockCount * 2), 560, 720, 14, 0x9fb7d8, 0.28);
    this.kuiper = kb.pts;
    this.group.add(this.kuiper);
    this.dustUniforms.push(kb.uniforms);
  }

  update(dt: number, pixelRatio: number) {
    // Keplerian-ish: inner belt faster than the Kuiper belt
    this.asteroids.rotation.y += dt * 0.006;
    this.kuiper.rotation.y += dt * 0.0012;
    for (const u of this.dustUniforms) u.uPixelRatio.value = pixelRatio;
  }
}

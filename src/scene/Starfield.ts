import * as THREE from 'three';

const VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
attribute float aPhase;
uniform float uTime;
uniform float uPixelRatio;
uniform float uTwinkle;
uniform float uStretch;      // > 0 during fast flight: brief motion streaks
varying vec3 vColor;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  float s1 = sin(uTime * (0.9 + aPhase * 2.3) + aPhase * 41.0);
  float s2 = sin(uTime * (2.1 + aPhase * 1.7) + aPhase * 13.0);
  float tw = 1.0 + uTwinkle * (0.45 * s1 * s2 + 0.15 * s2);
  vColor = aColor * max(tw, 0.0);
  gl_PointSize = max(aSize * uPixelRatio * (1.0 + uStretch), 1.0);
}
`;

const FRAG = /* glsl */ `
varying vec3 vColor;
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d2 = dot(c, c);
  if (d2 > 1.0) discard;
  float core = exp(-d2 * 9.0);
  float halo = exp(-sqrt(d2) * 4.0) * 0.22;
  gl_FragColor = vec4(vColor * (core + halo), 1.0);
}
`;

interface Layer {
  points: THREE.Points;
  follow: number;   // 1 = infinitely far (moves with the camera)
  parallax: number; // world units of pointer parallax
}

/** Blackbody-ish star colours (sRGB-ish multipliers). */
function starColor(r: number): THREE.Color {
  const palette: [number, number, number, number][] = [
    // weight, r, g, b
    [0.08, 0.62, 0.74, 1.0], // O/B blue
    [0.22, 0.82, 0.88, 1.0], // A white-blue
    [0.3, 1.0, 0.98, 0.95], // F/G white-yellow
    [0.22, 1.0, 0.85, 0.66], // K orange
    [0.18, 1.0, 0.68, 0.5], // M red
  ];
  let acc = 0;
  for (const [w, cr, cg, cb] of palette) {
    acc += w;
    if (r <= acc) return new THREE.Color(cr, cg, cb);
  }
  return new THREE.Color(1, 1, 1);
}

export class Starfield {
  readonly group = new THREE.Group();
  readonly uniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uTwinkle: { value: 1 },
    uStretch: { value: 0 },
  };
  private layers: Layer[] = [];
  private tmpRight = new THREE.Vector3();
  private tmpUp = new THREE.Vector3();

  /** Unit normal of the galactic plane; stars cluster around it to form a Milky Way band. */
  static readonly galacticNormal = new THREE.Vector3(0.25, 0.9, -0.35).normalize();

  constructor(count: number, reducedMotion: boolean) {
    this.uniforms.uTwinkle.value = reducedMotion ? 0.15 : 1;
    const material = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: this.uniforms,
      // Not "transparent": that would draw stars after (and over) the planets.
      // In the opaque pass with a low renderOrder they go first and planets cover them.
      transparent: false,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });

    // near layer: few, larger, strong parallax; far layer: many, tiny, fixed
    const specs = [
      { share: 0.06, rMin: 1200, rMax: 1800, follow: 0.97, parallax: 26, size: [2.2, 4.2], bright: 1.6 },
      { share: 0.24, rMin: 3000, rMax: 4500, follow: 0.995, parallax: 14, size: [1.6, 3.0], bright: 1.1 },
      { share: 0.7, rMin: 8000, rMax: 9000, follow: 1, parallax: 0, size: [1.1, 2.2], bright: 0.8 },
    ];

    const gn = Starfield.galacticNormal;
    const tangent = new THREE.Vector3(1, 0, 0).cross(gn).normalize();
    const bitangent = gn.clone().cross(tangent);

    for (const spec of specs) {
      const n = Math.floor(count * spec.share);
      const pos = new Float32Array(n * 3);
      const col = new Float32Array(n * 3);
      const size = new Float32Array(n);
      const phase = new Float32Array(n);
      const v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        if (Math.random() < 0.45) {
          // band: random angle in the galactic plane, gaussian-ish latitude
          const a = Math.random() * Math.PI * 2;
          const g = (Math.random() + Math.random() + Math.random() - 1.5) * 0.18;
          v.copy(tangent).multiplyScalar(Math.cos(a)).addScaledVector(bitangent, Math.sin(a)).addScaledVector(gn, g).normalize();
        } else {
          v.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1);
          if (v.lengthSq() > 1 || v.lengthSq() < 1e-4) { i--; continue; }
          v.normalize();
        }
        const r = spec.rMin + Math.random() * (spec.rMax - spec.rMin);
        pos.set([v.x * r, v.y * r, v.z * r], i * 3);
        // power-law brightness: most stars faint, a few bright enough to bloom
        const m = Math.pow(Math.random(), 5);
        const b = (0.3 + 3.0 * m) * spec.bright;
        const c = starColor(Math.random());
        col.set([c.r * b, c.g * b, c.b * b], i * 3);
        size[i] = spec.size[0] + (spec.size[1] - spec.size[0]) * Math.pow(m, 0.6);
        phase[i] = Math.random();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
      const points = new THREE.Points(geo, material);
      points.frustumCulled = false;
      points.renderOrder = -10;
      this.group.add(points);
      this.layers.push({ points, follow: spec.follow, parallax: spec.parallax });
    }
  }

  /**
   * Keeps each layer centred near the camera (stars are "at infinity") while letting nearer
   * layers lag slightly and shift with the pointer for a parallax depth effect.
   */
  update(camera: THREE.Camera, time: number, pointer: THREE.Vector2, pixelRatio: number) {
    this.uniforms.uTime.value = time;
    this.uniforms.uPixelRatio.value = pixelRatio;
    camera.matrixWorld.extractBasis(this.tmpRight, this.tmpUp, new THREE.Vector3());
    for (const l of this.layers) {
      l.points.position
        .copy(camera.position)
        .multiplyScalar(l.follow)
        .addScaledVector(this.tmpRight, -pointer.x * l.parallax)
        .addScaledVector(this.tmpUp, -pointer.y * l.parallax);
    }
  }
}

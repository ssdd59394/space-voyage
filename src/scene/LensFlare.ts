import * as THREE from 'three';

const VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv * 2.0 - 1.0; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Procedural flare: starburst + halo at the Sun, ghosts mirrored through the screen centre. */
const FRAG = /* glsl */ `
uniform vec2 uSun;        // sun position in NDC
uniform float uAspect;
uniform float uVis;
uniform float uSize;      // apparent sun size (NDC units)
varying vec2 vUv;
float sq(float x){ return x * x; }
float disc(vec2 p, vec2 c, float r, float soft){ return 1.0 - smoothstep(r - soft, r, length(p - c)); }
float hex(vec2 p, vec2 c, float r){
  vec2 q = abs(p - c);
  float d = max(q.x * 0.866 + q.y * 0.5, q.y);
  return 1.0 - smoothstep(r * 0.8, r, d);
}
void main(){
  vec2 p = vUv; p.x *= uAspect;
  vec2 s = uSun; s.x *= uAspect;
  vec2 d = p - s;
  float r = length(d);
  float a = atan(d.y, d.x);
  vec3 col = vec3(0.0);
  // starburst spikes and soft glare
  float spikes = pow(abs(cos(a * 3.0)), 60.0) + pow(abs(cos(a * 3.0 + 0.52)), 120.0) * 0.6;
  col += vec3(1.0, 0.85, 0.65) * spikes * exp(-r * 14.0) * 0.35;
  col += vec3(1.0, 0.75, 0.45) * exp(-r * 9.0) * 0.18;
  // anamorphic streak
  col += vec3(0.55, 0.7, 1.0) * exp(-abs(d.y) * 160.0) * exp(-abs(d.x) * 2.2) * 0.22;
  // ghosts along the axis through the centre
  vec2 axis = -s;
  vec3 g = vec3(0.0);
  g += vec3(0.4, 0.6, 1.0) * disc(p, s + axis * 0.55, 0.05, 0.03) * 0.10;
  g += vec3(0.9, 0.6, 0.3) * hex(p, s + axis * 0.85, 0.08) * 0.07;
  g += vec3(0.5, 1.0, 0.7) * disc(p, s + axis * 1.25, 0.03, 0.02) * 0.12;
  g += vec3(0.7, 0.5, 1.0) * hex(p, s + axis * 1.55, 0.14) * 0.05;
  g += vec3(1.0, 0.8, 0.5) * disc(p, s + axis * 2.0, 0.2, 0.15) * 0.035;
  // halo ring
  float ring = exp(-sq((r - 0.42) / 0.025));
  g += vec3(0.6, 0.75, 1.0) * ring * 0.03;
  col += g;
  gl_FragColor = vec4(col * uVis, 1.0);
}`;

export class LensFlare {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private uniforms = {
    uSun: { value: new THREE.Vector2() },
    uAspect: { value: 1 },
    uVis: { value: 0 },
    uSize: { value: 0.05 },
  };
  private vis = 0;
  private v = new THREE.Vector3();
  private ray = new THREE.Ray();

  constructor(private intensity = 1) {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        vertexShader: VERT,
        fragmentShader: FRAG,
        uniforms: this.uniforms,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    mesh.frustumCulled = false;
    this.scene.add(mesh);
  }

  /** @param occluders spheres (centre, radius) that can hide the Sun */
  update(camera: THREE.PerspectiveCamera, sunPos: THREE.Vector3, sunRadius: number, occluders: { c: THREE.Vector3; r: number }[], dt: number) {
    this.v.copy(sunPos).project(camera);
    const inFront = this.v.z < 1;
    const edge = Math.max(Math.abs(this.v.x), Math.abs(this.v.y));
    let target = inFront ? 1 - THREE.MathUtils.smoothstep(edge, 0.85, 1.15) : 0;
    if (target > 0) {
      const toSun = sunPos.clone().sub(camera.position);
      const dist = toSun.length();
      this.ray.set(camera.position, toSun.normalize());
      for (const o of occluders) {
        const t = this.ray.closestPointToPoint(o.c, this.v.clone()).distanceTo(o.c);
        const along = o.c.clone().sub(camera.position).dot(this.ray.direction);
        if (along > 0 && along < dist && t < o.r) {
          target = 0;
          break;
        }
      }
      // keep it gentle when the Sun fills the view
      const apparent = sunRadius / dist / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      this.uniforms.uSize.value = apparent;
      target *= 1 - THREE.MathUtils.smoothstep(apparent, 0.15, 0.6);
    }
    this.vis += (target - this.vis) * (1 - Math.exp(-dt * 10));
    this.uniforms.uSun.value.set(this.v.x, this.v.y);
    this.uniforms.uAspect.value = camera.aspect;
    this.uniforms.uVis.value = this.vis * this.intensity;
  }

  get visible() {
    return this.vis > 0.005;
  }
}

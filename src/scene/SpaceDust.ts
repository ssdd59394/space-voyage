import * as THREE from 'three';

const VERT = /* glsl */ `
uniform vec3 uCam;
uniform float uSize;
uniform float uPixelRatio;
varying float vFade;
void main(){
  // wrap the dust in a box around the camera so it never runs out
  vec3 p = mod(position - uCam + uSize * 0.5, uSize) - uSize * 0.5 + uCam;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = length(mv.xyz);
  vFade = smoothstep(uSize * 0.5, uSize * 0.2, d) * smoothstep(0.2, 1.5, d);
  gl_PointSize = clamp(2.2 * uPixelRatio * (6.0 / d), 1.0, 4.0 * uPixelRatio);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
uniform float uAlpha;
varying float vFade;
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  if (dot(c, c) > 1.0) discard;
  gl_FragColor = vec4(vec3(0.75, 0.8, 0.9) * vFade * uAlpha, 1.0);
}`;

/** Faint dust specks around the camera: they make speed visible in free flight. */
export class SpaceDust {
  readonly points: THREE.Points;
  readonly uniforms = { uCam: { value: new THREE.Vector3() }, uSize: { value: 40 }, uAlpha: { value: 0 }, uPixelRatio: { value: 1 } };

  constructor(count: number) {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < pos.length; i++) pos[i] = (Math.random() - 0.5) * 40;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
    );
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  update(camera: THREE.Camera, alpha: number, pixelRatio: number) {
    this.uniforms.uCam.value.copy(camera.position);
    this.uniforms.uAlpha.value += (alpha - this.uniforms.uAlpha.value) * 0.05;
    this.uniforms.uPixelRatio.value = pixelRatio;
    this.points.visible = this.uniforms.uAlpha.value > 0.01;
  }
}

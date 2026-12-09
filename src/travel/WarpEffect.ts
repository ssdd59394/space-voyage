import * as THREE from 'three';
import { NOISE_GLSL } from '../core/noise.glsl';

const STREAK_VERT = /* glsl */ `
attribute vec2 aQuad;      // x: -0.5..0.5 across, y: 0 (head) .. 1 (tail)
attribute float aAngle;
attribute float aRadius;
attribute float aZ;
attribute float aSpeed;
attribute float aHue;
uniform float uOffset;
uniform float uDepth;
uniform float uLength;
uniform float uWidth;
varying float vT;
varying float vX;
varying float vFade;
varying float vHue;
void main(){
  float z = mod(aZ - uOffset * aSpeed, uDepth);       // 0 = just behind camera, uDepth = far ahead
  float zLocal = 10.0 - z;
  float len = uLength * (0.6 + aSpeed * 0.6);
  vec3 radial = vec3(cos(aAngle), sin(aAngle), 0.0) * aRadius;
  vec3 tangent = vec3(-sin(aAngle), cos(aAngle), 0.0);
  vec3 p = radial + tangent * aQuad.x * uWidth * (0.5 + aRadius * 0.08) + vec3(0.0, 0.0, zLocal + aQuad.y * len);
  vT = aQuad.y;
  vX = aQuad.x * 2.0;
  vHue = aHue;
  // fade out far away, and well before streaks sweep past the camera (they would cover the screen)
  vFade = smoothstep(uDepth, uDepth * 0.55, z) * smoothstep(4.0, 30.0, z) * (0.35 + 0.65 * smoothstep(9.0, 2.0, aRadius));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;

const STREAK_FRAG = /* glsl */ `
uniform float uIntensity;
varying float vT;
varying float vX;
varying float vFade;
varying float vHue;
void main(){
  float a = (1.0 - vT) * (1.0 - vT) * (1.0 - vX * vX) * vFade;
  vec3 head = mix(vec3(0.75, 0.9, 1.0), vec3(1.0, 0.85, 1.0), vHue);
  vec3 tail = mix(vec3(0.2, 0.45, 1.0), vec3(0.6, 0.25, 1.0), vHue);
  gl_FragColor = vec4(mix(head * 1.8, tail * 0.8, vT) * a * uIntensity, 1.0);
}`;

const TUNNEL_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const TUNNEL_FRAG = /* glsl */ `
uniform float uOffset;
uniform float uIntensity;
varying vec2 vUv;
${NOISE_GLSL}
void main(){
  float a = vUv.x * 6.2831853;
  vec3 p = vec3(cos(a) * 1.6, sin(a) * 1.6, vUv.y * 14.0 + uOffset * 0.06);
  float n = fbm(p, 4) * 0.5 + 0.5;
  float filaments = pow(clamp(snoise(vec3(cos(a) * 5.0, sin(a) * 5.0, vUv.y * 3.0 + uOffset * 0.03)) * 0.5 + 0.5, 0.0, 1.0), 6.0);
  float ends = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
  vec3 col = mix(vec3(0.15, 0.25, 0.9), vec3(0.55, 0.2, 0.9), n) * (n * n * 0.6 + filaments * 1.5);
  gl_FragColor = vec4(col * ends * uIntensity, 1.0);
}`;

/**
 * Hyperspace streaks and a faint energy tunnel, centred on the camera and aligned with the ship's
 * direction of travel. Lives in the space scene, so the cockpit (drawn on top) frames it.
 */
export class WarpEffect {
  readonly group = new THREE.Group();
  private streakUniforms = {
    uOffset: { value: 0 },
    uDepth: { value: 110 },
    uLength: { value: 14 },
    uWidth: { value: 0.05 },
    uIntensity: { value: 0 },
  };
  private tunnelUniforms = { uOffset: { value: 0 }, uIntensity: { value: 0 } };
  private offset = 0;

  constructor(count: number) {
    const base = new THREE.PlaneGeometry(1, 1, 1, 1);
    // remap the plane's vertices to (x across, y along) with y in 0..1
    const pos = base.attributes.position as THREE.BufferAttribute;
    const quad = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      quad[i * 2] = pos.getX(i);
      quad[i * 2 + 1] = pos.getY(i) + 0.5;
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('aQuad', new THREE.BufferAttribute(quad, 2));
    const angle = new Float32Array(count), radius = new Float32Array(count), z = new Float32Array(count);
    const speed = new Float32Array(count), hue = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      angle[i] = Math.random() * Math.PI * 2;
      // keep a clear hole in the middle so the destination stays visible
      radius[i] = 0.9 + Math.pow(Math.random(), 0.7) * 9;
      z[i] = Math.random() * 110;
      speed[i] = 0.6 + Math.random() * 0.8;
      hue[i] = Math.random();
    }
    geo.setAttribute('aAngle', new THREE.InstancedBufferAttribute(angle, 1));
    geo.setAttribute('aRadius', new THREE.InstancedBufferAttribute(radius, 1));
    geo.setAttribute('aZ', new THREE.InstancedBufferAttribute(z, 1));
    geo.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speed, 1));
    geo.setAttribute('aHue', new THREE.InstancedBufferAttribute(hue, 1));
    geo.instanceCount = count;
    const streaks = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        vertexShader: STREAK_VERT,
        fragmentShader: STREAK_FRAG,
        uniforms: this.streakUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    streaks.frustumCulled = false;
    streaks.renderOrder = 6;
    this.group.add(streaks);

    const tunnel = new THREE.Mesh(
      new THREE.CylinderGeometry(11, 11, 120, 48, 1, true),
      new THREE.ShaderMaterial({
        vertexShader: TUNNEL_VERT,
        fragmentShader: TUNNEL_FRAG,
        uniforms: this.tunnelUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
      }),
    );
    // cylinder axis Y -> Z, spanning +10 behind to -110 ahead
    tunnel.rotation.x = Math.PI / 2;
    tunnel.position.z = -50;
    tunnel.frustumCulled = false;
    tunnel.renderOrder = 5;
    this.group.add(tunnel);
    this.group.visible = false;
  }

  /**
   * @param warp 0..1 effect strength
   * @param speed streak scroll speed (units/s)
   */
  update(dt: number, camera: THREE.Camera, direction: THREE.Quaternion, warp: number, speed: number) {
    this.group.visible = warp > 0.002;
    if (!this.group.visible) return;
    this.offset += speed * dt;
    this.group.position.copy(camera.position);
    this.group.quaternion.copy(direction);
    this.streakUniforms.uOffset.value = this.offset;
    this.streakUniforms.uIntensity.value = warp * 0.55;
    this.streakUniforms.uLength.value = 6 + 22 * warp;
    this.tunnelUniforms.uOffset.value = this.offset;
    this.tunnelUniforms.uIntensity.value = warp * 0.3;
  }
}

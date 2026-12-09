import * as THREE from 'three';
import { NOISE_GLSL } from '../core/noise.glsl';

const VERT = /* glsl */ `
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormalW;
void main(){
  vLocal = normalize(position);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunPos;
uniform vec3 uLow;
uniform vec3 uHigh;
uniform float uLat;      // auroral oval latitude (radians)
uniform float uStrength;
varying vec3 vLocal;
varying vec3 vWorld;
varying vec3 vNormalW;
${NOISE_GLSL}
void main(){
  float lat = asin(clamp(abs(vLocal.y), 0.0, 1.0));
  float lon = atan(vLocal.z, vLocal.x);
  float hemi = sign(vLocal.y);
  // wavy oval
  float wob = snoise(vec3(lon * 2.0, hemi * 3.0, uTime * 0.07)) * 0.05;
  float band = exp(-sq((lat - uLat - wob) / 0.045));
  // drifting curtains and fine vertical rays
  float curtain = snoise(vec3(lon * 5.0, hemi * 7.0, uTime * 0.18)) * 0.5 + 0.5;
  float rays = sq(clamp(snoise(vec3(lon * 46.0, hemi, uTime * 0.6)) * 0.5 + 0.5, 0.0, 1.0));
  float pulse = 0.75 + 0.25 * sin(uTime * 0.9 + lon * 3.0);
  vec3 N = normalize(vNormalW);
  float dark = smoothstep(0.25, -0.15, dot(N, normalize(uSunPos - vWorld)));
  vec3 V = normalize(cameraPosition - vWorld);
  float limb = 0.35 + 0.9 * pow(max(1.0 - abs(dot(N, V)), 0.0), 1.5); // thicker-looking toward the limb
  float I = band * (0.25 + curtain) * (0.4 + rays) * pulse * dark * limb * uStrength;
  float upper = smoothstep(0.0, 0.03, lat - uLat - wob);
  gl_FragColor = vec4(mix(uLow, uHigh, upper) * I, 1.0);
}`;

/** Animated auroral ovals around both magnetic poles, visible on the night side. */
export function makeAurora(
  radius: number,
  sunPos: THREE.IUniform,
  low: number,
  high: number,
  latDeg: number,
  strength: number,
) {
  const uniforms = {
    uTime: { value: 0 },
    uSunPos: sunPos,
    uLow: { value: new THREE.Color(low) },
    uHigh: { value: new THREE.Color(high) },
    uLat: { value: THREE.MathUtils.degToRad(latDeg) },
    uStrength: { value: strength },
  };
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, 128, 64),
    new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  mesh.renderOrder = 2;
  return { mesh, uniforms };
}

import * as THREE from 'three';
import { NOISE_GLSL } from '../core/noise.glsl';
import { SUN_RADIUS } from './planetData';

const SURFACE_VERT = /* glsl */ `
varying vec3 vPos;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec2 vUv;
void main(){
  vPos = position / ${SUN_RADIUS.toFixed(1)};
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const SURFACE_FRAG = /* glsl */ `
uniform float uTime;
uniform sampler2D uMap;
uniform float uHasMap;
varying vec3 vPos;
varying vec3 vNormalW;
varying vec3 vWorld;
varying vec2 vUv;
${NOISE_GLSL}
void main(){
  vec3 p = normalize(vPos);
  float t = uTime;
  // convection: large supergranules + small granules, slowly boiling
  vec3 q = p * 3.0 + vec3(t * 0.015, -t * 0.01, t * 0.012);
  float big = fbm(q + fbm(q * 1.7 + t * 0.02, 3), 5);
  vec2 cell = cellular(p * 38.0 + vec3(0.0, t * 0.05, 0.0));
  float gran = smoothstep(0.0, 0.9, cell.x);
  float spots = smoothstep(0.55, 0.75, fbm(p * 2.2 + 31.0 + t * 0.003, 4));
  float heat = 0.65 + big * 0.35 - gran * 0.22 - spots * 0.45;
  if (uHasMap > 0.5) heat *= 0.5 + 0.8 * dot(texture2D(uMap, vUv).rgb, vec3(0.33));

  vec3 V = normalize(cameraPosition - vWorld);
  float mu = clamp(dot(normalize(vNormalW), V), 0.0, 1.0);
  float limb = 0.35 + 0.65 * pow(mu, 0.55);          // limb darkening
  vec3 hot = vec3(1.0, 0.92, 0.75), mid = vec3(1.0, 0.62, 0.2), cool = vec3(0.85, 0.28, 0.05);
  vec3 col = mix(cool, mid, smoothstep(0.2, 0.6, heat));
  col = mix(col, hot, smoothstep(0.6, 1.0, heat));
  col = mix(col, vec3(1.0, 0.45, 0.12), (1.0 - mu) * 0.6); // redder limb
  gl_FragColor = vec4(col * limb * 6.0, 1.0);             // HDR: drives the bloom
}
`;

const CORONA_VERT = /* glsl */ `
varying vec2 vUv;
void main(){
  vUv = uv * 2.0 - 1.0;
  // camera-facing billboard
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 scale = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  mv.xy += position.xy * scale;
  gl_Position = projectionMatrix * mv;
}
`;

const CORONA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uSunFrac; // sun radius as fraction of billboard half-size
varying vec2 vUv;
${NOISE_GLSL}
void main(){
  float r = length(vUv);
  if (r > 1.0) discard;
  float x = max(r / uSunFrac, 1.0); // 1 at the photosphere edge
  float a = atan(vUv.y, vUv.x);
  vec3 sp = vec3(cos(a) * 2.0, sin(a) * 2.0, x * 0.6 - uTime * 0.04);
  float streamers = 0.55 + 0.9 * max(fbm(sp + vec3(0.0, 0.0, uTime * 0.01), 5), 0.0);
  float glow = 0.9 / pow(max(x, 1.0), 3.2) + 0.03 / max(x, 1.0);
  float edge = 1.0 - smoothstep(0.6, 1.0, r);
  vec3 col = mix(vec3(1.0, 0.55, 0.2), vec3(1.0, 0.85, 0.6), 1.0 / x);
  gl_FragColor = vec4(col * glow * streamers * edge * 0.9, 1.0);
}
`;

export class Sun {
  readonly group = new THREE.Group();
  readonly light: THREE.PointLight;
  private surface: THREE.ShaderMaterial;
  private corona: THREE.ShaderMaterial;
  readonly mesh: THREE.Mesh;

  constructor(segments: number) {
    this.surface = new THREE.ShaderMaterial({
      vertexShader: SURFACE_VERT,
      fragmentShader: SURFACE_FRAG,
      uniforms: { uTime: { value: 0 }, uMap: { value: null }, uHasMap: { value: 0 } },
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(SUN_RADIUS, segments, segments / 2), this.surface);
    this.mesh.name = 'Sun';
    this.group.add(this.mesh);

    const coronaSize = SUN_RADIUS * 5;
    this.corona = new THREE.ShaderMaterial({
      vertexShader: CORONA_VERT,
      fragmentShader: CORONA_FRAG,
      uniforms: { uTime: { value: 0 }, uSunFrac: { value: SUN_RADIUS / coronaSize } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const corona = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.corona);
    corona.scale.setScalar(coronaSize);
    corona.renderOrder = 5;
    corona.frustumCulled = false;
    this.group.add(corona);

    // Distances are compressed, so sunlight does not fall off with distance (decay 0).
    this.light = new THREE.PointLight(0xfff2e0, 3.6, 0, 0);
    this.group.add(this.light);
  }

  setMap(tex: THREE.Texture) {
    this.surface.uniforms.uMap.value = tex;
    this.surface.uniforms.uHasMap.value = 1;
  }

  update(time: number, dt: number) {
    this.surface.uniforms.uTime.value = time;
    this.corona.uniforms.uTime.value = time;
    this.mesh.rotation.y += dt * 0.01;
  }
}

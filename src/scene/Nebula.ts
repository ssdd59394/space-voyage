import * as THREE from 'three';
import type { ProceduralTextures } from '../textures/ProceduralTextures';
import { Starfield } from './Starfield';

const NEBULA_GLSL = /* glsl */ `
uniform vec3 uGal;
vec4 bakePixel(vec2 uv){
  float lon = uv.x * 6.2831853;
  float lat = (uv.y - 0.5) * 3.14159265;
  vec3 d = vec3(-cos(lon) * cos(lat), sin(lat), sin(lon) * cos(lat));

  // soft multi-colour nebula clouds
  vec3 q = d * 1.6 + 0.3 * vec3(fbm(d * 1.2, 4), fbm(d * 1.2 + 4.0, 4), fbm(d * 1.2 + 8.0, 4));
  float n1 = fbm(q * 1.4 + 3.0, 6);
  float n2 = fbm(q * 2.2 + 11.0, 5);
  float n3 = fbm(q * 0.9 + 23.0, 5);
  // only a few regions of the sky carry nebulosity; the rest stays deep black
  float patches = smoothstep(0.05, 0.55, fbm(d * 1.1 + 17.0, 4)) + 0.6 * smoothstep(0.25, 0.6, fbm(d * 1.7 + 57.0, 4));
  vec3 col = vec3(0.0);
  col += vec3(0.30, 0.08, 0.45) * pow(max(n1 + 0.15, 0.0), 2.2) * 0.9;
  col += vec3(0.04, 0.16, 0.42) * pow(max(n2 + 0.2, 0.0), 2.0) * 0.8;
  col += vec3(0.02, 0.28, 0.32) * pow(max(n3 + 0.1, 0.0), 2.6) * 0.5;
  col += vec3(0.45, 0.10, 0.25) * pow(max(fbm(q * 3.0 + 40.0, 5), 0.0), 3.0) * 0.6;

  // Milky Way band with dark dust lanes and a brighter core
  float gl = dot(d, uGal);
  float band = exp(-pow(gl / 0.16, 2.0));
  float core = exp(-pow(length(d - normalize(cross(uGal, vec3(0.0, 0.0, 1.0)))) / 0.55, 2.0));
  float mottled = 0.55 + 0.45 * fbm(d * 9.0 + 70.0, 6);
  float dust = smoothstep(0.05, 0.4, fbm(d * vec3(6.0) + 90.0, 6)) * exp(-pow(gl / 0.05, 2.0));
  vec3 mw = vec3(0.55, 0.52, 0.62) * band * mottled * (1.0 + core * 1.6);
  mw *= 1.0 - dust * 0.8;
  col += mw * 0.16;
  col *= (1.0 - dust * 0.5) * (0.12 + patches);
  return vec4(col * 0.22 + mw * 0.05, 1.0);
}
`;

/** Huge background sphere: baked procedural nebula + Milky Way, or `stars_milky_way` if supplied. */
export class Nebula {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;

  constructor(procedural: ProceduralTextures, width: number) {
    const mat = procedural.makeMaterial(NEBULA_GLSL, { uGal: { value: Starfield.galacticNormal.clone() } });
    const tex = procedural.bake(mat, { width, height: width / 2, type: THREE.HalfFloatType });
    mat.dispose();
    const material = new THREE.MeshBasicMaterial({
      map: tex,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      toneMapped: true,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(9500, 64, 32), material);
    this.mesh.renderOrder = -20;
    this.mesh.frustumCulled = false;
  }

  /** Replace the procedural background with a real panorama (dimmed so it stays subtle). */
  usePanorama(tex: THREE.Texture) {
    const old = this.mesh.material.map;
    this.mesh.material.map = tex;
    this.mesh.material.color.setScalar(0.35);
    this.mesh.scale.x = -1; // seen from inside: un-mirror the panorama
    this.mesh.material.needsUpdate = true;
    old?.dispose();
  }

  update(camera: THREE.Camera) {
    this.mesh.position.copy(camera.position);
  }
}

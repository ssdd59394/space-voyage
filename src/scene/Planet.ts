import * as THREE from 'three';
import type { PlanetDef } from './planetData';
import { MapOutput, type ProceduralTextures } from '../textures/ProceduralTextures';
import type { TextureManager } from '../textures/TextureManager';
import { makeRingTexture } from '../textures/ringTexture';
import { makeAurora } from './Aurora';

const ATMO_VERT = /* glsl */ `
varying vec3 vWorld;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

/** Analytic ray/shell scattering approximation: glow thickness along the view ray, lit by the Sun. */
const ATMO_FRAG = /* glsl */ `
uniform vec3 uCenter;
uniform float uRadius;
uniform float uAtmoRadius;
uniform vec3 uSunPos;
uniform vec3 uColor;
uniform vec3 uSunset;
uniform float uStrength;
uniform float uPower;
varying vec3 vWorld;
void main(){
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorld - ro);
  vec3 oc = ro - uCenter;
  float b = dot(oc, rd);
  float h2 = dot(oc, oc) - b * b;
  float Ra2 = uAtmoRadius * uAtmoRadius;
  if (h2 > Ra2) discard;
  float h = sqrt(max(h2, 0.0));
  float halfChord = sqrt(max(Ra2 - h2, 0.0));
  float t0 = max(-b - halfChord, 0.0);
  float t1 = -b + halfChord;
  if (h < uRadius) t1 = -b - sqrt(max(uRadius * uRadius - h2, 0.0));
  float len = max(t1 - t0, 0.0);
  float maxLen = 2.0 * sqrt(Ra2 - uRadius * uRadius);
  float alt = clamp((max(h, uRadius) - uRadius) / (uAtmoRadius - uRadius), 0.0, 1.0);
  float depth = (len / maxLen) * exp(-alt * uPower);

  vec3 mid = ro + rd * (0.5 * (t0 + t1));
  vec3 up = normalize(mid - uCenter);
  vec3 L = normalize(uSunPos - mid);
  float mu = dot(up, L);
  float lit = smoothstep(-0.18, 0.2, mu);
  vec3 col = mix(uSunset * 0.7, uColor, smoothstep(-0.1, 0.08, mu));
  // forward scattering towards the camera when back-lit
  float fwd = pow(max(dot(rd, L), 0.0), 8.0) * 0.6;
  float I = pow(max(depth, 0.0), 0.75) * uStrength * (lit + fwd * smoothstep(-0.5, 0.0, mu));
  gl_FragColor = vec4(col * I, 1.0);
}
`;

const RING_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld;
void main(){
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`;

const RING_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uSunPos;
uniform vec3 uCenter;
uniform float uPlanetRadius;
uniform vec3 uNormal;
uniform float uOpacity;
uniform float uSunIntensity;
varying vec2 vUv;
varying vec3 vWorld;
void main(){
  vec4 tex = texture2D(uMap, vec2(vUv.x, 0.5));
  float a = tex.a * uOpacity;
  if (a < 0.003) discard;
  vec3 L = normalize(uSunPos - vWorld);
  vec3 V = normalize(cameraPosition - vWorld);
  // planet shadow: does the ray to the Sun hit the planet?
  vec3 oc = vWorld - uCenter;
  float b = dot(oc, L);
  float c = dot(oc, oc) - uPlanetRadius * uPlanetRadius;
  float shadow = 1.0;
  if (b < 0.0) {
    float disc = b * b - c;
    shadow = 1.0 - smoothstep(-uPlanetRadius * 0.08, uPlanetRadius * 0.08, disc);
  }
  float nl = dot(uNormal, L), nv = dot(uNormal, V);
  bool litSide = nl * nv > 0.0;
  // front-lit: diffuse reflection; back-lit: light diffusing through thin parts
  float diffuse = litSide ? 0.25 + 0.75 * abs(nl) : 0.0;
  float through = litSide ? 0.0 : (1.0 - tex.a) * 1.4 + 0.08;
  float phase = 1.0 + 1.5 * pow(max(dot(-V, L), 0.0), 6.0);
  vec3 col = tex.rgb * (diffuse + through * phase) * shadow * uSunIntensity * 0.32 + tex.rgb * 0.01;
  gl_FragColor = vec4(col, a);
}
`;

type Uniforms = Record<string, THREE.IUniform>;

export class Planet {
  readonly def: PlanetDef;
  /** Moves along the orbit. */
  readonly orbitGroup = new THREE.Group();
  /** Holds the axial tilt; rings and atmosphere live here. */
  readonly tiltGroup = new THREE.Group();
  /** Spins about its own axis. */
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  clouds?: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  atmosphere?: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  rings?: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
  orbitLine: THREE.LineLoop;

  private uniforms: Uniforms;
  private orbitAngle: number;
  private cloudSpin = 0;
  private hiResState: 'none' | 'loading' | 'done' = 'none';
  private ringUniforms?: Uniforms;
  private atmoUniforms?: Uniforms;
  private auroraUniforms?: Uniforms;
  private aurora?: THREE.Object3D;
  readonly worldPos = new THREE.Vector3();

  constructor(
    def: PlanetDef,
    segments: number,
    private procedural: ProceduralTextures,
    private textures: TextureManager,
    lowResWidth: number,
    private hiResWidth: number,
    private sunIntensity: number,
  ) {
    this.def = def;
    this.orbitAngle = (def.seed * 2.399) % (Math.PI * 2);
    this.orbitGroup.name = def.name;

    this.uniforms = {
      uSunPos: { value: new THREE.Vector3() },
      uNightMap: { value: null },
      uNightIntensity: { value: 2.2 },
      uSpecMap: { value: null },
      uCloudMap: { value: null },
      uCloudOffset: { value: 0 },
      uAtmoColor: { value: new THREE.Color(def.atmosphere?.color ?? 0xffffff) },
      uAtmoRim: { value: (def.atmosphere?.strength ?? 0) * 0.25 },
      uNightRimColor: { value: new THREE.Color(def.atmosphere?.color ?? 0x9fb4d8).lerp(new THREE.Color(0x7f9cff), 0.4) },
      uRingMap: { value: null },
      uRingInner: { value: 0 },
      uRingOuter: { value: 0 },
      uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
      uPlanetCenter: { value: new THREE.Vector3() },
    };

    const isRocky = def.kind === 0 || def.kind === 2 || def.kind === 3;
    const material = new THREE.MeshStandardMaterial({
      roughness: def.roughness,
      metalness: 0,
      map: procedural.planet(def.kind, def.seed, MapOutput.Color, lowResWidth),
      bumpMap: isRocky ? procedural.planet(def.kind, def.seed, MapOutput.Height, lowResWidth) : null,
      bumpScale: def.kind === 2 ? 1.2 : 2.5,
    });
    material.defines = {};
    if (def.atmosphere) material.defines.USE_ATMO_RIM = '';
    this.patchMaterial(material);

    const geo = new THREE.SphereGeometry(def.radius, segments, segments / 2);
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.name = def.name;

    this.tiltGroup.rotation.z = THREE.MathUtils.degToRad(def.tilt);
    this.tiltGroup.add(this.mesh);
    this.orbitGroup.add(this.tiltGroup);

    if (def.kind === 2) this.setupEarth(lowResWidth, segments);
    if (def.atmosphere) this.setupAtmosphere();
    if (def.rings) this.setupRings();
    const aurora: Partial<Record<string, [number, number, number, number]>> = {
      earth: [0x3dff8a, 0xb85cff, 68, 1.6],
      jupiter: [0x6f8bff, 0xd27bff, 74, 1.3],
      saturn: [0xff7ad8, 0x8a7bff, 76, 1.0],
    };
    const au = aurora[def.id];
    if (au) {
      const a = makeAurora(def.radius * 1.018, this.uniforms.uSunPos, au[0], au[1], au[2], au[3]);
      this.auroraUniforms = a.uniforms;
      this.aurora = a.mesh;
      this.tiltGroup.add(a.mesh);
    }

    this.orbitLine = Planet.makeOrbitLine(def.orbit);
    this.update(0, 0);
  }

  private static makeOrbitLine(radius: number) {
    const pts: THREE.Vector3[] = [];
    const n = 512;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
    }
    const line = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0x5f86b8, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    line.renderOrder = -1;
    return line;
  }

  /** Inject night lights, ocean glint, cloud shadows, ring shadows and an atmospheric rim. */
  private patchMaterial(material: THREE.MeshStandardMaterial) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNormal;')
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNormal = normalize(mat3(modelMatrix) * objectNormal);',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vWPos;
varying vec3 vWNormal;
uniform vec3 uSunPos;
uniform sampler2D uNightMap;
uniform float uNightIntensity;
uniform sampler2D uSpecMap;
uniform sampler2D uCloudMap;
uniform float uCloudOffset;
uniform vec3 uAtmoColor;
uniform float uAtmoRim;
uniform vec3 uNightRimColor;
uniform sampler2D uRingMap;
uniform float uRingInner;
uniform float uRingOuter;
uniform vec3 uRingNormal;
uniform vec3 uPlanetCenter;`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
#ifdef USE_CLOUD_SHADOW
  float cloudShadow = texture2D(uCloudMap, vMapUv + vec2(uCloudOffset, 0.0)).g;
  diffuseColor.rgb *= 1.0 - 0.4 * cloudShadow;
#endif`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = roughness;
#ifdef USE_SPEC
  float specMask = texture2D(uSpecMap, vMapUv).r;
  roughnessFactor = mix(roughness, 0.38, specMask);
#endif`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
  vec3 sunDirW = normalize(uSunPos - vWPos);
  float sunNdl = dot(normalize(vWNormal), sunDirW);
#ifdef USE_NIGHT
  float nightMask = smoothstep(0.08, -0.18, sunNdl);
  totalEmissiveRadiance += texture2D(uNightMap, vMapUv).rgb * nightMask * uNightIntensity;
#endif
  // night side: faint cool rim so the silhouette reads against space (skyglow / reflected starlight)
  {
    vec3 Vn = normalize(cameraPosition - vWPos);
    float nf = 1.0 - max(dot(normalize(vWNormal), Vn), 0.0);
    float darkSide = smoothstep(0.15, -0.35, sunNdl);
    totalEmissiveRadiance += uNightRimColor * (pow(clamp(nf, 0.0, 1.0), 2.5) * 0.12 + 0.004) * darkSide;
  }
#ifdef USE_ATMO_RIM
  vec3 Vw = normalize(cameraPosition - vWPos);
  float fres = pow(clamp(1.0 - dot(normalize(vWNormal), Vw), 0.0, 1.0), 4.0);
  totalEmissiveRadiance += uAtmoColor * fres * smoothstep(-0.15, 0.5, sunNdl) * uAtmoRim;
#endif`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
#ifdef USE_RING_SHADOW
  {
    vec3 Ls = normalize(uSunPos - vWPos);
    float denom = dot(Ls, uRingNormal);
    float rs = 1.0;
    if (abs(denom) > 1e-4) {
      float t = dot(uPlanetCenter - vWPos, uRingNormal) / denom;
      if (t > 0.0) {
        float r = length(vWPos + Ls * t - uPlanetCenter);
        float u = (r - uRingInner) / (uRingOuter - uRingInner);
        if (u > 0.0 && u < 1.0) rs = 1.0 - texture2D(uRingMap, vec2(u, 0.5)).a * 0.85;
      }
    }
    reflectedLight.directDiffuse *= rs;
    reflectedLight.directSpecular *= rs;
  }
#endif`,
        );
    };
    // Different defines => different programs; make the cache key reflect them.
    material.customProgramCacheKey = () => JSON.stringify(material.defines);
  }

  private setupEarth(lowResWidth: number, segments: number) {
    const def = this.def;
    const mat = this.mesh.material;
    this.uniforms.uNightMap.value = this.procedural.planet(def.kind, def.seed, MapOutput.Night, lowResWidth);
    this.uniforms.uSpecMap.value = this.procedural.planet(def.kind, def.seed, MapOutput.Specular, lowResWidth);
    const cloudTex = this.procedural.planet(def.kind, def.seed, MapOutput.Clouds, lowResWidth);
    this.uniforms.uCloudMap.value = cloudTex;
    Object.assign(mat.defines!, { USE_NIGHT: '', USE_SPEC: '', USE_CLOUD_SHADOW: '' });
    mat.needsUpdate = true;

    this.clouds = new THREE.Mesh(
      new THREE.SphereGeometry(def.radius * 1.012, segments, segments / 2),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        alphaMap: cloudTex,
        transparent: true,
        depthWrite: false,
        roughness: 1,
        metalness: 0,
      }),
    );
    this.clouds.renderOrder = 1;
    this.tiltGroup.add(this.clouds);
  }

  private setupAtmosphere() {
    const a = this.def.atmosphere!;
    const thickness = this.def.kind === 2 ? 1.045 : this.def.kind === 1 ? 1.05 : this.def.kind === 3 ? 1.025 : 1.03;
    this.atmoUniforms = {
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: this.def.radius },
      uAtmoRadius: { value: this.def.radius * thickness },
      uSunPos: this.uniforms.uSunPos,
      uColor: { value: new THREE.Color(a.color) },
      uSunset: { value: new THREE.Color(this.def.kind === 2 ? 0xff9a6a : a.color) },
      uStrength: { value: a.strength },
      uPower: { value: a.power },
    };
    this.atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(this.def.radius * thickness, 96, 48),
      new THREE.ShaderMaterial({
        vertexShader: ATMO_VERT,
        fragmentShader: ATMO_FRAG,
        uniforms: this.atmoUniforms,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.atmosphere.renderOrder = 2;
    this.tiltGroup.add(this.atmosphere);
  }

  private setupRings() {
    const r = this.def.rings!;
    const kind = this.def.id === 'saturn' ? 'saturn' : 'uranus';
    const outer = kind === 'saturn' ? 2.35 : r.outer;
    const inner = r.inner * this.def.radius;
    const outerW = outer * this.def.radius;
    const tex = makeRingTexture(kind, r.inner, outer);

    const geo = new THREE.RingGeometry(inner, outerW, 256, 1);
    // radial UVs: u = 0 at inner edge, 1 at outer edge
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      uv.setXY(i, (v.length() - inner) / (outerW - inner), 0.5);
    }
    this.ringUniforms = {
      uMap: { value: tex },
      uSunPos: this.uniforms.uSunPos,
      uCenter: this.uniforms.uPlanetCenter,
      uPlanetRadius: { value: this.def.radius },
      uNormal: this.uniforms.uRingNormal,
      uOpacity: { value: r.opacity },
      uSunIntensity: { value: this.sunIntensity },
    };
    this.rings = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: this.ringUniforms,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.rings.rotation.x = -Math.PI / 2;
    this.rings.renderOrder = 3;
    this.tiltGroup.add(this.rings);

    this.uniforms.uRingMap.value = tex;
    this.uniforms.uRingInner.value = inner;
    this.uniforms.uRingOuter.value = outerW;
    this.mesh.material.defines!.USE_RING_SHADOW = '';
    this.mesh.material.needsUpdate = true;
  }

  /**
   * Swap in high-resolution maps: real files when present in public/textures, otherwise a
   * sharper procedural bake. Called lazily when the planet is approached.
   */
  async loadHighRes() {
    if (this.hiResState !== 'none') return;
    this.hiResState = 'loading';
    const d = this.def;
    const f = d.files;
    const mat = this.mesh.material;
    const tm = this.textures;
    const swap = <T extends THREE.Texture | null>(old: T, next: THREE.Texture) => {
      old?.dispose();
      return next;
    };

    const [map, normal, night, clouds, spec, ring] = await Promise.all([
      tm.load(f.map, true),
      f.normal ? tm.load(f.normal, false) : null,
      f.night ? tm.load(f.night, true) : null,
      f.clouds ? tm.load(f.clouds, false) : null,
      f.specular ? tm.load(f.specular, false) : null,
      f.ring ? tm.load(f.ring, true) : null,
    ]);

    mat.map = swap(mat.map, map ?? this.procedural.planet(d.kind, d.seed, MapOutput.Color, this.hiResWidth));
    if (normal) {
      mat.normalMap = normal;
      mat.normalScale.setScalar(1);
      mat.bumpMap?.dispose();
      mat.bumpMap = null;
    } else if (mat.bumpMap) {
      mat.bumpMap = swap(mat.bumpMap, this.procedural.planet(d.kind, d.seed, MapOutput.Height, this.hiResWidth));
    }
    if (d.kind === 2) {
      const u = this.uniforms;
      u.uNightMap.value = swap(u.uNightMap.value, night ?? this.procedural.planet(d.kind, d.seed, MapOutput.Night, this.hiResWidth));
      u.uSpecMap.value = swap(u.uSpecMap.value, spec ?? this.procedural.planet(d.kind, d.seed, MapOutput.Specular, this.hiResWidth));
      const c = clouds ?? this.procedural.planet(d.kind, d.seed, MapOutput.Clouds, this.hiResWidth);
      u.uCloudMap.value = swap(u.uCloudMap.value, c);
      if (this.clouds) this.clouds.material.alphaMap = c;
      if (this.clouds) this.clouds.material.needsUpdate = true;
    }
    if (ring && this.ringUniforms) {
      // A real ring image (inner edge on the left) replaces the generated profile.
      ring.wrapS = THREE.ClampToEdgeWrapping;
      this.ringUniforms.uMap.value = swap(this.ringUniforms.uMap.value, ring);
      this.uniforms.uRingMap.value = ring;
    }
    mat.needsUpdate = true;
    this.hiResState = 'done';
  }

  get hiResLoaded() {
    return this.hiResState === 'done';
  }

  /** @param years simulated years elapsed this frame; @param dt real seconds. */
  /**
   * Cut the planet open with world-space clipping planes (null = whole again).
   * Clouds, atmosphere, aurora and rings are hidden while it is open.
   */
  setCutaway(planes: THREE.Plane[] | null) {
    const m = this.mesh.material;
    m.clippingPlanes = planes;
    m.clipIntersection = true;
    m.clipShadows = true;
    const show = !planes;
    for (const o of [this.clouds, this.atmosphere, this.rings, this.aurora]) if (o) o.visible = show;
  }

  update(years: number, dt: number) {
    const d = this.def;
    this.orbitAngle += (years / d.periodYears) * Math.PI * 2;
    this.orbitGroup.position.set(Math.cos(this.orbitAngle) * d.orbit, 0, -Math.sin(this.orbitAngle) * d.orbit);
    // visual spin: one Earth day = 60 s
    this.mesh.rotation.y += (dt * Math.PI * 2) / (d.dayLength * 60);
    if (this.clouds) {
      const extra = dt * 0.004;
      this.cloudSpin += extra;
      this.clouds.rotation.y = this.mesh.rotation.y + this.cloudSpin;
      this.uniforms.uCloudOffset.value = -this.cloudSpin / (Math.PI * 2);
    }

    this.orbitGroup.updateMatrixWorld(true);
    this.orbitGroup.getWorldPosition(this.worldPos);
    this.uniforms.uPlanetCenter.value.copy(this.worldPos);
    (this.uniforms.uRingNormal.value as THREE.Vector3).set(0, 1, 0).applyQuaternion(this.tiltGroup.getWorldQuaternion(new THREE.Quaternion()));
    if (this.atmoUniforms) this.atmoUniforms.uCenter.value.copy(this.worldPos);
    if (this.auroraUniforms) this.auroraUniforms.uTime.value += dt;
  }
}

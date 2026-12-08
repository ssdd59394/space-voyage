import * as THREE from 'three';
import { NOISE_GLSL } from '../core/noise.glsl';

export const MapOutput = { Color: 0, Height: 1, Night: 2, Clouds: 3, Specular: 4 } as const;
export type MapOutput = (typeof MapOutput)[keyof typeof MapOutput];

/**
 * Bakes equirectangular textures on the GPU. Every pixel is mapped to a point on the unit
 * sphere and sampled with 3D noise, so results are seamless and have no pole pinching.
 * Palettes are written in sRGB and converted to linear before output; colour targets use
 * an sRGB internal format so the GPU re-encodes them on write.
 */
const PLANET_GLSL = /* glsl */ `
uniform int uKind;
uniform int uOutput;
uniform float uSeed;

vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }

// ---- crater field: returns height contribution and a "fresh ejecta" mask
vec2 craters(vec3 p, float scale, float seed){
  vec2 c = cellular(p * scale + seed);
  float r = 0.18 + 0.22 * fract(c.y * 7.31);
  float d = c.x / r;
  float bowl = d < 1.0 ? (d * d - 1.0) * 0.6 : 0.0;
  float rim = exp(-pow((d - 1.0) / 0.22, 2.0)) * 0.35;
  float ray = d < 3.0 && c.y > 0.93 ? (1.0 - d / 3.0) : 0.0;
  float present = step(0.35, c.y); // not every cell has a crater
  return vec2((bowl + rim) * present, ray);
}

struct Surf { vec3 color; float height; vec3 night; float clouds; float spec; };

Surf mercury(vec3 p){
  Surf s; s.night = vec3(0.0); s.clouds = 0.0; s.spec = 0.0;
  float base = fbm(p * 3.0 + uSeed, 6);
  vec2 c1 = craters(p, 4.0, uSeed);
  vec2 c2 = craters(p, 11.0, uSeed + 3.0);
  vec2 c3 = craters(p, 28.0, uSeed + 7.0);
  float h = base * 0.35 + c1.x * 0.9 + c2.x * 0.5 + c3.x * 0.25 + fbm(p * 40.0, 3) * 0.05;
  s.height = h * 0.5 + 0.5;
  float tone = 0.42 + base * 0.12 + c1.x * 0.08 + fbm(p * 9.0 + 2.0, 4) * 0.06;
  vec3 col = vec3(tone) * vec3(1.02, 0.98, 0.93);
  col += vec3(0.25) * max(c1.y, max(c2.y, c3.y)) * 0.6;
  s.color = col;
  return s;
}

Surf venus(vec3 p){
  Surf s; s.night = vec3(0.0); s.clouds = 0.0; s.spec = 0.0; s.height = 0.5;
  float lat = p.y;
  vec3 q = p + 0.5 * vec3(fbm(p * 2.0 + uSeed, 5), fbm(p * 2.0 + uSeed + 4.0, 5), fbm(p * 2.0 + 8.0, 5));
  float band = sin(lat * 9.0 + fbm(q * vec3(3.0, 1.0, 3.0), 6) * 4.0);
  float swirl = fbm(vec3(q.x * 2.5, q.y * 7.0, q.z * 2.5) + uSeed, 7);
  float t = clamp(0.5 + band * 0.18 + swirl * 0.45, 0.0, 1.0);
  vec3 a = vec3(0.62, 0.45, 0.24), b = vec3(0.92, 0.80, 0.56), c = vec3(0.98, 0.92, 0.76);
  s.color = mix(mix(a, b, smoothstep(0.1, 0.6, t)), c, smoothstep(0.6, 1.0, t));
  return s;
}

Surf earth(vec3 p){
  Surf s;
  vec3 q = p + 0.28 * vec3(fbm(p * 1.8 + uSeed, 5), fbm(p * 1.8 + uSeed + 5.2, 5), fbm(p * 1.8 + uSeed + 9.7, 5));
  float h = fbm(q * 1.35 + uSeed, 9) + 0.18 * ridged(q * 3.2 + uSeed, 6) - 0.09;
  float sea = 0.03;
  float land = smoothstep(sea, sea + 0.008, h);
  float elev = max(h - sea, 0.0);
  float lat = abs(p.y);
  float latN = lat + fbm(p * 5.0 + 11.0, 4) * 0.08;

  // biomes
  float moist = fbm(p * 2.6 + uSeed + 21.0, 5) * 0.5 + 0.5;
  float desertBand = exp(-pow((latN - 0.38) / 0.13, 2.0));
  float desert = smoothstep(0.55, 0.85, desertBand * 1.1 + (1.0 - moist) * 0.6 - 0.3);
  vec3 forest = vec3(0.12, 0.24, 0.08), grass = vec3(0.33, 0.40, 0.17), sand = vec3(0.80, 0.66, 0.44);
  vec3 tundra = vec3(0.42, 0.40, 0.31), rock = vec3(0.45, 0.39, 0.33), snow = vec3(0.95, 0.96, 0.98);
  float tropic = 1.0 - smoothstep(0.1, 0.35, latN);
  vec3 veg = mix(grass, forest, clamp(moist * 1.2 - 0.1 + tropic * 0.4, 0.0, 1.0));
  veg = mix(veg, tundra, smoothstep(0.62, 0.78, latN));
  vec3 landCol = mix(veg, sand, desert);
  landCol = mix(landCol, rock, smoothstep(0.18, 0.32, elev));
  landCol = mix(landCol, snow, smoothstep(0.30, 0.40, elev + latN * 0.15));
  landCol *= 0.85 + 0.3 * fbm(p * 24.0 + 3.0, 4);

  float depth = clamp((sea - h) / 0.35, 0.0, 1.0);
  vec3 ocean = mix(vec3(0.06, 0.26, 0.40), vec3(0.01, 0.05, 0.16), smoothstep(0.0, 0.5, depth));
  ocean = mix(ocean, vec3(0.10, 0.36, 0.44), (1.0 - smoothstep(0.0, 0.06, depth)) * 0.7);

  float ice = smoothstep(0.80, 0.86, latN + fbm(p * 8.0 + 5.0, 4) * 0.04);
  s.color = mix(mix(ocean, landCol, land), snow, ice);
  s.height = land * (0.5 + elev * 1.5) * (1.0 - ice * 0.5);
  s.spec = (1.0 - land) * (1.0 - ice);

  // city lights: clustered, biased to coasts and temperate latitudes, none on ice/desert
  float cluster = smoothstep(0.05, 0.45, fbm(p * 7.0 + uSeed + 40.0, 5));
  float coast = 1.0 - smoothstep(0.0, 0.08, elev);
  float dots = smoothstep(0.35, 0.95, snoise(p * 140.0) * 0.5 + 0.5) * (0.5 + 0.5 * snoise(p * 60.0));
  float habit = land * (1.0 - ice) * (1.0 - desert * 0.85) * (1.0 - smoothstep(0.55, 0.75, latN));
  float lights = clamp(habit * (cluster * dots * 2.2 + coast * cluster * 0.35), 0.0, 1.0);
  s.night = vec3(1.0, 0.72, 0.38) * lights;

  // clouds: warped fbm + circulation bands (ITCZ, storm tracks)
  vec3 cq = p + 0.45 * vec3(fbm(p * 3.0 + 50.0, 5), fbm(p * 3.0 + 60.0, 5), fbm(p * 3.0 + 70.0, 5));
  float cl = fbm(cq * vec3(3.0, 6.0, 3.0) + uSeed + 90.0, 8) - 0.35 * ridged(cq * 9.0 + 13.0, 4) + 0.12;
  float bands = 0.12 * exp(-pow(lat / 0.1, 2.0)) + 0.18 * exp(-pow((lat - 0.75) / 0.15, 2.0)) - 0.1 * desertBand;
  s.clouds = smoothstep(0.1, 0.5, cl + bands) * 0.92;
  return s;
}

Surf mars(vec3 p){
  Surf s; s.night = vec3(0.0); s.clouds = 0.0; s.spec = 0.0;
  vec3 q = p + 0.3 * vec3(fbm(p * 2.0 + uSeed, 4), fbm(p * 2.0 + uSeed + 3.0, 4), fbm(p * 2.0 + 6.0, 4));
  float albedo = fbm(q * 2.2 + uSeed, 7);
  vec2 c1 = craters(p, 6.0, uSeed);
  vec2 c2 = craters(p, 16.0, uSeed + 2.0);
  float h = fbm(q * 1.5 + uSeed + 9.0, 6) * 0.6 + ridged(q * 4.0, 5) * 0.25 + c1.x * 0.4 + c2.x * 0.2;
  // a long canyon near the equator
  float canyon = exp(-pow((p.y + 0.12 + fbm(p * 6.0, 3) * 0.03) / 0.025, 2.0)) * smoothstep(0.2, 0.6, p.x) * 0.6;
  h -= canyon;
  s.height = h * 0.5 + 0.5;
  vec3 dark = vec3(0.46, 0.25, 0.15), mid = vec3(0.72, 0.39, 0.21), light = vec3(0.85, 0.58, 0.40);
  vec3 col = mix(dark, mid, smoothstep(-0.35, 0.05, albedo));
  col = mix(col, light, smoothstep(0.1, 0.45, albedo + h * 0.2));
  col *= 0.88 + 0.24 * fbm(p * 30.0, 3);
  float cap = smoothstep(0.86, 0.9, abs(p.y) + fbm(p * 10.0, 3) * 0.05);
  s.color = mix(col, vec3(0.93, 0.92, 0.9), cap);
  return s;
}

// Gas giant palette by band value
vec3 giant(vec3 p, vec3 c0, vec3 c1, vec3 c2, vec3 c3, float freq, float turb, float contrast){
  float lat = p.y;
  vec3 q = p + turb * vec3(fbm(p * vec3(2.5, 9.0, 2.5) + uSeed, 6), 0.0, fbm(p * vec3(2.5, 9.0, 2.5) + uSeed + 7.0, 6));
  float wob = fbm(vec3(q.x * 3.0, lat * freq * 0.35, q.z * 3.0) + uSeed, 6) * 0.35;
  float b = sin((lat + wob * 0.12) * freq) * 0.5 + 0.5;
  float b2 = sin((lat + wob * 0.08) * freq * 2.7 + 1.3) * 0.5 + 0.5;
  float t = clamp(mix(b, b2, 0.35) + fbm(q * vec3(4.0, 16.0, 4.0) + uSeed, 5) * 0.25 * contrast, 0.0, 1.0);
  vec3 col = mix(c0, c1, smoothstep(0.0, 0.4, t));
  col = mix(col, c2, smoothstep(0.4, 0.7, t));
  col = mix(col, c3, smoothstep(0.7, 1.0, t));
  return col;
}

float spot(vec3 p, float lat0, float lon0, float rx, float ry, out float swirl){
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float lon = atan(p.z, p.x);
  float dl = lon - lon0; dl = mod(dl + 3.14159265, 6.2831853) - 3.14159265;
  vec2 d = vec2(dl * cos(lat) / rx, (lat - lat0) / ry);
  float r = length(d);
  swirl = sin(atan(d.y, d.x) * 2.0 + r * 9.0) * 0.5 + 0.5;
  return 1.0 - smoothstep(0.55, 1.0, r);
}

Surf jupiter(vec3 p){
  Surf s; s.night = vec3(0.0); s.clouds = 0.0; s.spec = 0.0; s.height = 0.5;
  vec3 col = giant(p, vec3(0.45, 0.30, 0.20), vec3(0.72, 0.55, 0.40), vec3(0.88, 0.80, 0.68), vec3(0.96, 0.93, 0.86), 24.0, 0.09, 1.0);
  col *= 0.92 + 0.16 * fbm(vec3(p.x * 14.0, p.y * 60.0, p.z * 14.0) + uSeed, 4);
  float sw;
  float grs = spot(p, -0.38, 1.2, 0.22, 0.10, sw);
  col = mix(col, mix(vec3(0.70, 0.30, 0.18), vec3(0.85, 0.50, 0.32), sw), grs * 0.9);
  float polar = smoothstep(0.8, 0.98, abs(p.y));
  s.color = mix(col, col * vec3(0.7, 0.72, 0.78), polar);
  return s;
}

Surf saturn(vec3 p){
  Surf s; s.night = vec3(0.0); s.clouds = 0.0; s.spec = 0.0; s.height = 0.5;
  vec3 col = giant(p, vec3(0.76, 0.65, 0.47), vec3(0.83, 0.72, 0.53), vec3(0.89, 0.80, 0.62), vec3(0.93, 0.87, 0.72), 30.0, 0.05, 0.45);
  float polar = smoothstep(0.82, 0.97, p.y);
  s.color = mix(col, vec3(0.55, 0.62, 0.66), polar * 0.6);
  return s;
}

Surf uranus(vec3 p){
  Surf s; s.night = vec3(0.0); s.clouds = 0.0; s.spec = 0.0; s.height = 0.5;
  vec3 col = giant(p, vec3(0.56, 0.80, 0.84), vec3(0.60, 0.84, 0.87), vec3(0.65, 0.87, 0.89), vec3(0.72, 0.90, 0.91), 14.0, 0.03, 0.2);
  s.color = mix(col, vec3(0.78, 0.93, 0.94), smoothstep(0.6, 0.95, p.y) * 0.5);
  return s;
}

Surf neptune(vec3 p){
  Surf s; s.night = vec3(0.0); s.clouds = 0.0; s.spec = 0.0; s.height = 0.5;
  vec3 col = giant(p, vec3(0.12, 0.22, 0.62), vec3(0.20, 0.34, 0.78), vec3(0.28, 0.44, 0.86), vec3(0.42, 0.56, 0.92), 16.0, 0.06, 0.6);
  float sw;
  float gds = spot(p, -0.35, -0.8, 0.16, 0.07, sw);
  col = mix(col, vec3(0.06, 0.10, 0.35), gds * 0.85);
  float streak = smoothstep(0.6, 0.9, fbm(vec3(p.x * 4.0, p.y * 40.0, p.z * 4.0) + uSeed, 5)) * exp(-pow((p.y + 0.5) / 0.06, 2.0));
  s.color = mix(col, vec3(0.92, 0.95, 1.0), streak * 0.8 + gds * smoothstep(0.85, 1.0, sw) * 0.2);
  return s;
}

vec4 bakePixel(vec2 uv){
  float lon = uv.x * 6.2831853;
  float lat = (uv.y - 0.5) * 3.14159265;
  // matches THREE.SphereGeometry's UV layout
  vec3 p = vec3(-cos(lon) * cos(lat), sin(lat), sin(lon) * cos(lat));
  Surf s;
  if (uKind == 0) s = mercury(p);
  else if (uKind == 1) s = venus(p);
  else if (uKind == 2) s = earth(p);
  else if (uKind == 3) s = mars(p);
  else if (uKind == 4) s = jupiter(p);
  else if (uKind == 5) s = saturn(p);
  else if (uKind == 6) s = uranus(p);
  else s = neptune(p);

  if (uOutput == 0) return vec4(lin(clamp(s.color, 0.0, 1.0)), 1.0);
  if (uOutput == 1) return vec4(vec3(clamp(s.height, 0.0, 1.0)), 1.0);
  if (uOutput == 2) return vec4(lin(s.night), 1.0);
  if (uOutput == 3) return vec4(vec3(s.clouds), 1.0);
  return vec4(vec3(s.spec), 1.0);
}
`;

const VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export interface BakeOptions {
  width: number;
  height: number;
  srgb?: boolean;
  type?: THREE.TextureDataType;
  mipmaps?: boolean;
}

export class ProceduralTextures {
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private planetMaterial: THREE.ShaderMaterial;
  private targets = new Set<THREE.WebGLRenderTarget>();

  constructor(private renderer: THREE.WebGLRenderer) {
    this.planetMaterial = this.makeMaterial(
      PLANET_GLSL,
      { uKind: { value: 0 }, uOutput: { value: 0 }, uSeed: { value: 0 } },
    );
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.planetMaterial);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** Creates a material whose GLSL defines `vec4 bakePixel(vec2 uv)`. */
  makeMaterial(body: string, uniforms: Record<string, THREE.IUniform> = {}) {
    return new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: `precision highp float;\nvarying vec2 vUv;\n${NOISE_GLSL}\n${body}\nvoid main(){ gl_FragColor = bakePixel(vUv); }`,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
  }

  bake(material: THREE.ShaderMaterial, opts: BakeOptions): THREE.Texture {
    const mip = opts.mipmaps ?? true;
    const rt = new THREE.WebGLRenderTarget(opts.width, opts.height, {
      type: opts.type ?? THREE.UnsignedByteType,
      colorSpace: opts.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace,
      generateMipmaps: mip,
      minFilter: mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
    });
    rt.texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.targets.add(rt);

    const prevTarget = this.renderer.getRenderTarget();
    const prevXr = this.renderer.xr.enabled;
    this.renderer.xr.enabled = false;
    this.quad.material = material;
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.xr.enabled = prevXr;

    // Disposing the texture should free the render target as well.
    rt.texture.addEventListener('dispose', () => {
      if (this.targets.delete(rt)) rt.dispose();
    });
    return rt.texture;
  }

  planet(kind: number, seed: number, output: MapOutput, width: number): THREE.Texture {
    const u = this.planetMaterial.uniforms;
    u.uKind.value = kind;
    u.uOutput.value = output;
    u.uSeed.value = seed;
    const srgb = output === MapOutput.Color || output === MapOutput.Night;
    const tex = this.bake(this.planetMaterial, { width, height: width / 2, srgb });
    tex.name = `procedural-${kind}-${output}-${width}`;
    return tex;
  }
}

import * as THREE from 'three';

function hash(n: number) {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Radial ring profile as a 1-pixel-tall RGBA texture: u = 0 at the inner edge, 1 at the outer edge.
 * Radii are in planet radii. Saturn's profile follows the real C, B, Cassini division, A, Encke gap and F rings.
 */
export function makeRingTexture(kind: 'saturn' | 'uranus', inner: number, outer: number, width = 2048) {
  const data = new Uint8Array(width * 4);
  for (let i = 0; i < width; i++) {
    const u = i / (width - 1);
    const r = inner + u * (outer - inner);
    // fine ringlet structure
    const ringlets = 0.75 + 0.25 * Math.sin(r * 420 + hash(Math.floor(r * 60)) * 6) * Math.sin(r * 133);
    let a = 0;
    let c: [number, number, number] = [0.8, 0.72, 0.6];
    if (kind === 'saturn') {
      if (r < 1.525) {
        // C ring: faint, darker, greyer
        a = 0.12 + 0.12 * smooth(1.24, 1.5, r);
        c = [0.55, 0.5, 0.45];
      } else if (r < 1.95) {
        // B ring: brightest and densest
        a = 0.72 + 0.25 * smooth(1.53, 1.75, r) - 0.15 * smooth(1.85, 1.95, r);
        c = [0.88, 0.8, 0.66];
      } else if (r < 2.025) {
        // Cassini division
        a = 0.05 + 0.04 * Math.sin(r * 900);
        c = [0.5, 0.45, 0.4];
      } else if (r < 2.27) {
        // A ring with Encke gap (~2.214)
        a = 0.6 - 0.12 * smooth(2.1, 2.27, r);
        if (Math.abs(r - 2.214) < 0.006) a = 0.04;
        c = [0.8, 0.74, 0.64];
      } else if (Math.abs(r - 2.326) < 0.006) {
        a = 0.45; // F ring
        c = [0.85, 0.8, 0.72];
      }
      a *= ringlets;
    } else {
      // Uranus: a few narrow dark rings (6, 5, 4, alpha, beta, eta, gamma, delta, epsilon)
      const radii = [1.64, 1.65, 1.67, 1.75, 1.79, 1.85, 1.86, 1.9, 2.0];
      for (const rr of radii) a = Math.max(a, Math.exp(-Math.pow((r - rr) / (rr === 2.0 ? 0.008 : 0.0035), 2)));
      a *= 0.8;
      c = [0.45, 0.47, 0.5];
    }
    data[i * 4 + 0] = Math.round(c[0] * 255);
    data[i * 4 + 1] = Math.round(c[1] * 255);
    data[i * 4 + 2] = Math.round(c[2] * 255);
    data[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255);
  }
  const tex = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

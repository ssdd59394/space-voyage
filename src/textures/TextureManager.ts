import * as THREE from 'three';
import manifest from 'virtual:texture-manifest';
import type { TextureTier } from '../core/quality';

const ORDER: Record<TextureTier, TextureTier[]> = {
  '8k': ['8k', '4k', '2k'],
  '4k': ['4k', '2k', '8k'],
  '2k': ['2k'], // never push 4k/8k images onto phones; use procedural instead
};

/**
 * Loads textures from public/textures/<tier>/<name>.<ext> only when they exist (per the
 * build-time manifest), decoding off the main thread with createImageBitmap when available.
 */
export class TextureManager {
  private cache = new Map<string, Promise<THREE.Texture | null>>();
  private bitmapLoader?: THREE.ImageBitmapLoader;
  private imageLoader = new THREE.TextureLoader();
  readonly manager = new THREE.LoadingManager();

  constructor(private renderer: THREE.WebGLRenderer, private tier: TextureTier) {
    if (typeof createImageBitmap !== 'undefined' && !/^((?!chrome|android).)*safari/i.test(navigator.userAgent)) {
      this.bitmapLoader = new THREE.ImageBitmapLoader(this.manager);
      this.bitmapLoader.setOptions({ imageOrientation: 'flipY' });
    }
    this.imageLoader.manager = this.manager;
  }

  /** Path of the best available file for `name`, or null if it is missing. */
  resolve(name: string): string | null {
    for (const t of ORDER[this.tier]) {
      const file = manifest[t].find((f) => f.replace(/\.[^.]+$/, '') === name);
      if (file) return `${import.meta.env.BASE_URL}textures/${t}/${file}`;
    }
    return null;
  }

  has(name: string) {
    return this.resolve(name) !== null;
  }

  load(name: string, srgb: boolean): Promise<THREE.Texture | null> {
    const url = this.resolve(name);
    if (!url) return Promise.resolve(null);
    const key = url + srgb;
    let p = this.cache.get(key);
    if (!p) {
      p = this.fetch(url)
        .then((tex) => {
          tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          tex.needsUpdate = true;
          this.renderer.initTexture(tex); // upload now rather than on first draw
          return tex;
        })
        .catch((err) => {
          console.warn(`Texture ${url} failed to load; using procedural fallback.`, err);
          return null;
        });
      this.cache.set(key, p);
    }
    return p;
  }

  private fetch(url: string): Promise<THREE.Texture> {
    if (this.bitmapLoader) {
      const loader = this.bitmapLoader;
      return new Promise((res, rej) =>
        loader.load(url, (bmp) => {
          const t = new THREE.Texture(bmp as ImageBitmap);
          t.flipY = false;
          res(t);
        }, undefined, rej),
      );
    }
    return this.imageLoader.loadAsync(url);
  }

  /** Report of which expected files exist, for the console. */
  static report(expected: string[]) {
    const rows = expected.map((name) => ({
      texture: name,
      '2k': manifest['2k'].some((f) => f.startsWith(name + '.')) ? '✓' : '—',
      '4k': manifest['4k'].some((f) => f.startsWith(name + '.')) ? '✓' : '—',
      '8k': manifest['8k'].some((f) => f.startsWith(name + '.')) ? '✓' : '—',
    }));
    return rows;
  }
}

import * as THREE from 'three';

/**
 * Greyscale bump map of hull panelling: recessed panel seams, rivet rows and a little grime.
 * Used as a bumpMap (and roughness variation) on hull and console materials.
 */
export function makePanelTexture(size = 1024, seed = 1) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#808080';
  g.fillRect(0, 0, size, size);
  // grime
  for (let i = 0; i < 1800; i++) {
    const v = 110 + rnd() * 40;
    g.fillStyle = `rgba(${v},${v},${v},0.06)`;
    g.beginPath();
    g.arc(rnd() * size, rnd() * size, 2 + rnd() * 18, 0, Math.PI * 2);
    g.fill();
  }
  // recursive panel subdivision
  const seam = (x: number, y: number, w: number, h: number) => {
    g.strokeStyle = '#3a3a3a';
    g.lineWidth = size / 340;
    g.strokeRect(x, y, w, h);
    g.strokeStyle = '#a8a8a8';
    g.lineWidth = size / 900;
    g.strokeRect(x + size / 512, y + size / 512, w, h);
  };
  const split = (x: number, y: number, w: number, h: number, depth: number) => {
    if (depth > 3 || (depth > 1 && rnd() < 0.3) || w < size / 14 || h < size / 14) {
      seam(x, y, w, h);
      if (rnd() < 0.35) {
        // rivet row
        g.fillStyle = '#9a9a9a';
        const n = Math.floor(w / (size / 64));
        for (let i = 1; i < n; i++) {
          g.beginPath();
          g.arc(x + (i * w) / n, y + size / 90, size / 512, 0, Math.PI * 2);
          g.fill();
        }
      }
      if (rnd() < 0.12) {
        g.fillStyle = 'rgba(70,70,70,0.6)'; // vent / hatch
        g.fillRect(x + w * 0.2, y + h * 0.3, w * 0.6, h * 0.4);
      }
      return;
    }
    if (w > h ? rnd() < 0.8 : rnd() < 0.2) {
      const k = 0.3 + rnd() * 0.4;
      split(x, y, w * k, h, depth + 1);
      split(x + w * k, y, w * (1 - k), h, depth + 1);
    } else {
      const k = 0.3 + rnd() * 0.4;
      split(x, y, w, h * k, depth + 1);
      split(x, y + h * k, w, h * (1 - k), depth + 1);
    }
  };
  split(0, 0, size, size, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Small tiled grid for the cockpit floor (bump). */
export function makeGridTexture(size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  g.fillStyle = '#7a7a7a';
  g.fillRect(0, 0, size, size);
  g.strokeStyle = '#4a4a4a';
  g.lineWidth = 3;
  const n = 8;
  for (let i = 0; i <= n; i++) {
    g.beginPath(); g.moveTo((i * size) / n, 0); g.lineTo((i * size) / n, size); g.stroke();
    g.beginPath(); g.moveTo(0, (i * size) / n); g.lineTo(size, (i * size) / n); g.stroke();
  }
  // diamond tread
  g.fillStyle = '#909090';
  for (let y = 0; y < size; y += size / 32) {
    for (let x = (y / (size / 32)) % 2 ? size / 64 : 0; x < size; x += size / 32) {
      g.fillRect(x, y, size / 90, size / 220);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

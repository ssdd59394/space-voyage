import * as THREE from 'three';

export interface ScreenInfo {
  target: string | null;
  targetDistanceAU: number | null;
  time: number;
  /** e.g. PARKED, SPOOLING, WARP, ORBIT */
  status: string;
  /** 0..1 while travelling */
  progress: number | null;
  contacts: number;
  /** 0..1 */
  shield: number;
}

type Painter = (g: CanvasRenderingContext2D, w: number, h: number, info: ScreenInfo, t: number) => void;

const CY = '#6fe3ff';
const CY_DIM = 'rgba(111,227,255,0.25)';
const AMBER = '#ffb347';
const FONT = (px: number) => `${px}px "Consolas", "Menlo", "DejaVu Sans Mono", monospace`;

function frame(g: CanvasRenderingContext2D, w: number, h: number, title: string) {
  g.fillStyle = '#020a12';
  g.fillRect(0, 0, w, h);
  // subtle scanlines
  g.fillStyle = 'rgba(111,227,255,0.035)';
  for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
  g.strokeStyle = CY_DIM;
  g.lineWidth = 2;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.fillStyle = CY;
  g.font = FONT(18);
  g.fillText(title, 16, 30);
  g.fillStyle = CY_DIM;
  g.fillRect(16, 38, w - 32, 1);
}

const radar: Painter = (g, w, h, info, t) => {
  frame(g, w, h, 'PROXIMITY // SCAN');
  const cx = w * 0.32, cy = h * 0.58, r = h * 0.36;
  g.strokeStyle = CY_DIM;
  for (let k = 1; k <= 3; k++) { g.beginPath(); g.arc(cx, cy, (r * k) / 3, 0, Math.PI * 2); g.stroke(); }
  g.beginPath(); g.moveTo(cx - r, cy); g.lineTo(cx + r, cy); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke();
  const a = (t * 1.4) % (Math.PI * 2);
  const grad = g.createConicGradient(a - 0.9, cx, cy);
  grad.addColorStop(0, 'rgba(111,227,255,0)');
  grad.addColorStop(0.14, 'rgba(111,227,255,0.45)');
  grad.addColorStop(0.15, 'rgba(111,227,255,0)');
  g.fillStyle = grad;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  const blips = [[0.5, 1.2], [0.75, 3.9], [0.3, 5.1], [0.88, 2.4]];
  for (const [d, ang] of blips) {
    const diff = ((a - ang) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
    const alpha = Math.max(0, 1 - diff / 2.5);
    g.fillStyle = `rgba(255,179,71,${0.15 + alpha * 0.85})`;
    g.beginPath(); g.arc(cx + Math.cos(ang) * d * r, cy + Math.sin(ang) * d * r, 4, 0, Math.PI * 2); g.fill();
  }
  g.font = FONT(15);
  g.fillStyle = CY;
  const rows: [string, string?][] = [
    [`CONTACTS   ${String(info.contacts).padStart(2, '0')}`, info.contacts > 0 ? '#ff5a4a' : undefined],
    [`DEBRIS     ${info.contacts > 8 ? 'HIGH' : info.contacts > 0 ? 'MED' : 'LOW'}`, info.contacts > 8 ? AMBER : undefined],
    [`SHIELD     ${Math.round(info.shield * 100)}%`, info.shield < 0.35 ? '#ff5a4a' : info.shield < 0.99 ? AMBER : undefined],
    [`SWEEP      ${((a / Math.PI) * 180).toFixed(0).padStart(3, '0')}°`],
  ];
  rows.forEach(([s, c], i) => {
    g.fillStyle = c ?? CY;
    g.fillText(s, w * 0.6, 72 + i * 28);
  });
};

const nav: Painter = (g, w, h, info, t) => {
  frame(g, w, h, 'NAV // HELIOCENTRIC');
  g.font = FONT(17);
  const head = (213.4 + Math.sin(t * 0.2) * 0.3).toFixed(1);
  const rows: [string, string, string?][] = [
    ['HEADING', `${head}°`],
    ['VELOCITY', `${(0.0021 + Math.sin(t * 0.7) * 0.0001).toFixed(4)} c`],
    ['DESTINATION', info.target ? info.target.toUpperCase() : '— NONE —', info.target ? AMBER : undefined],
    ['RANGE', info.targetDistanceAU != null ? `${info.targetDistanceAU.toFixed(2)} AU` : '—'],
    ['STATUS', info.status, info.status === 'WARP' || info.status === 'SPOOLING' ? AMBER : undefined],
  ];
  rows.forEach(([k, v, col], i) => {
    g.fillStyle = CY_DIM; g.fillText(k, 18, 70 + i * 34);
    g.fillStyle = col ?? CY; g.fillText(v, w * 0.48, 70 + i * 34);
  });
  if (info.progress != null) {
    g.strokeStyle = CY_DIM; g.strokeRect(18, h - 30, w - 36, 10);
    g.fillStyle = AMBER; g.fillRect(20, h - 28, (w - 40) * info.progress, 6);
  } else if (info.target && Math.sin(t * 5) > 0) {
    g.fillStyle = AMBER;
    g.fillRect(w - 30, 18, 12, 12);
  }
};

const reactor: Painter = (g, w, h, _i, t) => {
  frame(g, w, h, 'REACTOR // FLUX');
  const lines = [
    { c: CY, f: 2.1, a: 0.18, o: 0.42 },
    { c: AMBER, f: 3.7, a: 0.1, o: 0.68 },
    { c: '#9b8cff', f: 1.3, a: 0.12, o: 0.55 },
  ];
  for (const L of lines) {
    g.strokeStyle = L.c; g.lineWidth = 2; g.beginPath();
    for (let x = 16; x < w - 16; x += 4) {
      const u = x / w;
      const y = h * (L.o + L.a * Math.sin(u * 12 * L.f + t * L.f * 2) * Math.sin(u * 3 + t) + 0.02 * Math.sin(u * 90 + t * 9));
      if (x === 16) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.stroke();
  }
  g.font = FONT(15); g.fillStyle = CY;
  g.fillText(`CORE ${(98.2 + Math.sin(t) * 0.4).toFixed(1)}%   TEMP ${(1840 + Math.sin(t * 0.6) * 12).toFixed(0)} K`, 18, h - 22);
};

const status: Painter = (g, w, h, _i, t) => {
  frame(g, w, h, 'SYSTEMS');
  const bars: [string, number][] = [
    ['FUEL', 0.82], ['POWER', 0.94 + Math.sin(t * 0.8) * 0.03], ['SHIELD', 1.0], ['O2', 0.97], ['HULL', 0.99],
  ];
  g.font = FONT(15);
  bars.forEach(([k, v], i) => {
    const y = 62 + i * 34;
    g.fillStyle = CY_DIM; g.fillText(k, 18, y + 12);
    g.strokeStyle = CY_DIM; g.strokeRect(100, y, w - 190, 14);
    g.fillStyle = v > 0.9 ? CY : AMBER;
    const segs = 20;
    for (let s = 0; s < Math.round(v * segs); s++) g.fillRect(102 + (s * (w - 194)) / segs, y + 2, (w - 194) / segs - 3, 10);
    g.fillStyle = CY; g.fillText(`${Math.round(v * 100)}%`, w - 80, y + 12);
  });
};

const hex: Painter = (g, w, h, _i, t) => {
  frame(g, w, h, 'COMMS');
  g.font = FONT(14);
  const rowH = 20;
  const offset = Math.floor(t * 6);
  for (let r = 0; r < Math.floor((h - 60) / rowH); r++) {
    let s = '';
    for (let c = 0; c < 6; c++) s += (((r + offset) * 2654435761 + c * 40503) >>> 0).toString(16).slice(-4).toUpperCase() + ' ';
    g.fillStyle = r === 3 ? AMBER : CY_DIM;
    g.fillText(s, 18, 62 + r * rowH);
  }
};

/** Cockpit screens: canvas textures redrawn at a modest rate (they glow, so bloom picks them up). */
export class Screens {
  readonly textures: THREE.CanvasTexture[] = [];
  private canvases: HTMLCanvasElement[] = [];
  private painters: Painter[] = [radar, nav, reactor, status, hex, hex];
  private acc = 0;

  constructor(private fps: number) {
    for (let i = 0; i < this.painters.length; i++) {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 256;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      this.canvases.push(c);
      this.textures.push(tex);
    }
  }

  update(dt: number, info: ScreenInfo, force = false) {
    this.acc += dt;
    if (!force && this.acc < 1 / this.fps) return;
    this.acc = 0;
    this.canvases.forEach((c, i) => {
      this.painters[i](c.getContext('2d')!, c.width, c.height, info, info.time + i * 1.7);
      this.textures[i].needsUpdate = true;
    });
  }
}

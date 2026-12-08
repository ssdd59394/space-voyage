import * as THREE from 'three';

interface Entry {
  el: HTMLDivElement;
  get: () => THREE.Vector3;
  radius: number;
}

/** HTML labels pinned to 3D positions. */
export class Labels {
  private entries: Entry[] = [];
  private v = new THREE.Vector3();
  visible = false;

  constructor(private root: HTMLElement) {}

  add(text: string, get: () => THREE.Vector3, radius: number, onClick?: () => void) {
    const el = document.createElement('div');
    el.className = 'label off';
    el.textContent = text;
    if (onClick) {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
    } else el.style.pointerEvents = 'none';
    this.root.appendChild(el);
    this.entries.push({ el, get, radius });
  }

  /** Bodies that can hide labels behind them. */
  occluders: { c: THREE.Vector3; r: number }[] = [];

  private occluded(camera: THREE.Camera, p: THREE.Vector3, dist: number) {
    const dir = p.clone().sub(camera.position).normalize();
    for (const o of this.occluders) {
      if (o.c === p) continue;
      const rel = o.c.clone().sub(camera.position);
      const along = rel.dot(dir);
      if (along <= 0 || along >= dist) continue;
      if (rel.addScaledVector(dir, -along).length() < o.r) return true;
    }
    return false;
  }

  update(camera: THREE.PerspectiveCamera, hidden?: (index: number) => boolean) {
    const w = window.innerWidth, h = window.innerHeight;
    const pxPerUnit = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const placed: { x: number; y: number; hw: number }[] = [];
    const items = this.entries.map((e, i) => {
      const p = e.get();
      return { e, i, p, dist: camera.position.distanceTo(p) };
    });
    // nearer bodies claim their screen space first
    items.sort((a, b) => a.dist - b.dist);
    for (const { e, i, p, dist } of items) {
      this.v.copy(p).project(camera);
      const onScreen = this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
      let show = this.visible && onScreen && !(hidden?.(i)) && !this.occluded(camera, p, dist);
      let x = 0, y = 0;
      const hw = e.el.offsetWidth / 2 + 4 || 40;
      if (show) {
        const screenR = (e.radius / dist) * pxPerUnit;
        x = (this.v.x * 0.5 + 0.5) * w;
        y = (-this.v.y * 0.5 + 0.5) * h - Math.max(screenR, 6) - 14;
        show = !placed.some((o) => Math.abs(o.x - x) < o.hw + hw && Math.abs(o.y - y) < 24);
      }
      e.el.classList.toggle('off', !show);
      if (!show) continue;
      placed.push({ x, y, hw });
      e.el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }
}

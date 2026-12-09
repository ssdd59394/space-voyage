import * as THREE from 'three';
import type { Layer } from '../scene/planetInfo';

const SVG = 'http://www.w3.org/2000/svg';

/** A column of layer names on the right, each with a leader line to its spot on the cut face. */
export class LayerLabels {
  private root: HTMLElement;
  private svg: SVGSVGElement;
  private items: { el: HTMLElement; line: SVGLineElement; dot: SVGCircleElement }[] = [];
  private v = new THREE.Vector3();

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'layer-labels hidden';
    this.root.setAttribute('aria-live', 'polite');
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.classList.add('layer-lines');
    parent.appendChild(this.svg);
    parent.appendChild(this.root);
  }

  show(layers: Layer[]) {
    this.root.innerHTML = '';
    this.svg.innerHTML = '';
    this.items = layers.map((l) => {
      const el = document.createElement('div');
      el.className = 'layer-label';
      const sw = '#' + new THREE.Color(l.color).getHexString();
      el.innerHTML = `<i style="background:${sw}"></i><b>${l.name}</b><span>${l.detail}</span>`;
      this.root.appendChild(el);
      const line = document.createElementNS(SVG, 'line');
      const dot = document.createElementNS(SVG, 'circle');
      dot.setAttribute('r', '3');
      this.svg.append(line, dot);
      return { el, line, dot };
    });
  }

  update(camera: THREE.Camera, anchors: THREE.Vector3[], alpha: number) {
    const visible = alpha > 0.01 && this.items.length > 0;
    this.root.classList.toggle('hidden', !visible);
    this.svg.style.opacity = this.root.style.opacity = String(alpha);
    if (!visible) return;
    const narrow = innerWidth < 640;
    const gap = narrow ? 38 : 62;
    const top = narrow ? 112 : innerHeight * 0.5 - ((this.items.length - 1) * gap) / 2;
    const x = innerWidth - (narrow ? 12 : 28);
    this.items.forEach((it, i) => {
      const y = top + i * gap;
      it.el.style.transform = `translate(${x}px, ${y}px) translate(-100%, -50%)`;
      const a = anchors[i];
      if (!a) return;
      this.v.copy(a).project(camera);
      const ax = (this.v.x * 0.5 + 0.5) * innerWidth;
      const ay = (-this.v.y * 0.5 + 0.5) * innerHeight;
      const lx = x - it.el.offsetWidth - 8;
      it.line.setAttribute('x1', lx.toFixed(1));
      it.line.setAttribute('y1', y.toFixed(1));
      it.line.setAttribute('x2', ax.toFixed(1));
      it.line.setAttribute('y2', ay.toFixed(1));
      it.dot.setAttribute('cx', ax.toFixed(1));
      it.dot.setAttribute('cy', ay.toFixed(1));
    });
  }

  hide() {
    this.root.classList.add('hidden');
    this.svg.style.opacity = '0';
  }
}

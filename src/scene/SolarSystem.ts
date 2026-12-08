import * as THREE from 'three';
import { PLANETS } from './planetData';
import { Planet } from './Planet';
import { Sun } from './Sun';
import type { ProceduralTextures } from '../textures/ProceduralTextures';
import type { TextureManager } from '../textures/TextureManager';
import type { Quality } from '../core/quality';

export class SolarSystem {
  readonly group = new THREE.Group();
  readonly sun: Sun;
  readonly planets: Planet[] = [];
  private orbits = new THREE.Group();

  constructor(quality: Quality, procedural: ProceduralTextures, textures: TextureManager, onProgress?: (i: number) => void) {
    this.sun = new Sun(quality.sphereSegments);
    this.group.add(this.sun.group);
    // a faint fill so night sides are not pure black (starlight / camera exposure)
    this.group.add(new THREE.AmbientLight(0x2a3550, 0.12));

    const lowRes = quality.isMobile ? 512 : 1024;
    PLANETS.forEach((def, i) => {
      const segs = def.radius > 4 ? quality.sphereSegments : Math.max(48, quality.sphereSegments / 2);
      const p = new Planet(def, segs, procedural, textures, lowRes, quality.proceduralSize, this.sun.light.intensity);
      this.planets.push(p);
      this.group.add(p.orbitGroup);
      this.orbits.add(p.orbitLine);
      onProgress?.(i);
    });
    this.group.add(this.orbits);
  }

  setOrbitOpacity(o: number) {
    for (const p of this.planets) (p.orbitLine.material as THREE.LineBasicMaterial).opacity = o;
    this.orbits.visible = o > 0.001;
  }

  update(time: number, dt: number, yearsPerSecond: number) {
    this.sun.update(time, dt);
    const years = dt * yearsPerSecond;
    for (const p of this.planets) p.update(years, dt);
  }
}

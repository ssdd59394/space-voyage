import * as THREE from 'three';
import { PLANETS } from './planetData';
import { Planet } from './Planet';
import { Sun } from './Sun';
import { Moons } from './Moons';
import { Belts } from './Belts';
import { Comet } from './Comet';
import type { ProceduralTextures } from '../textures/ProceduralTextures';
import type { TextureManager } from '../textures/TextureManager';
import type { Quality } from '../core/quality';

export class SolarSystem {
  readonly group = new THREE.Group();
  readonly sun: Sun;
  readonly planets: Planet[] = [];
  private orbits = new THREE.Group();
  readonly moons: Moons;
  readonly belts: Belts;
  readonly comet: Comet;

  constructor(quality: Quality, procedural: ProceduralTextures, textures: TextureManager, onProgress?: (i: number) => void) {
    this.sun = new Sun(quality.sphereSegments);
    this.group.add(this.sun.group);
    // a faint fill so night sides are not pure black (starlight / camera exposure)
    this.group.add(new THREE.AmbientLight(0x7d8fc4, 0.2));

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

    this.moons = new Moons(this.planets, procedural, quality.isMobile ? 512 : 1024);
    this.belts = new Belts(quality.isMobile ? 900 : 2400);
    this.group.add(this.belts.group);
    this.comet = new Comet(quality.isMobile ? 1200 : 2600);
    this.group.add(this.comet.group);
  }

  setOrbitOpacity(o: number) {
    for (const p of this.planets) (p.orbitLine.material as THREE.LineBasicMaterial).opacity = o;
    this.orbits.visible = o > 0.001;
  }

  update(time: number, dt: number, yearsPerSecond: number, pixelRatio: number) {
    this.sun.update(time, dt);
    const years = dt * yearsPerSecond;
    for (const p of this.planets) p.update(years, dt);
    this.moons.update(dt);
    this.belts.update(dt, pixelRatio);
    this.comet.update(dt, pixelRatio);
  }
}

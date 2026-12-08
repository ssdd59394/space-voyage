import * as THREE from 'three';
import type { Planet } from './Planet';
import type { PlanetId } from './planetData';
import { MapOutput, type ProceduralTextures } from '../textures/ProceduralTextures';

interface MoonDef {
  name: string;
  parent: PlanetId;
  radius: number;
  distance: number;   // scene units from planet centre
  period: number;     // visual seconds per orbit
  tint: number;
  kind: 'rock' | 'haze';
  phase: number;
}

const MOONS: MoonDef[] = [
  { name: 'Moon', parent: 'earth', radius: 0.78, distance: 8, period: 48, tint: 0xd8d4cc, kind: 'rock', phase: 0.3 },
  { name: 'Io', parent: 'jupiter', radius: 0.55, distance: 15, period: 14, tint: 0xf2d36b, kind: 'rock', phase: 1.1 },
  { name: 'Europa', parent: 'jupiter', radius: 0.48, distance: 18.5, period: 22, tint: 0xeee6da, kind: 'rock', phase: 2.6 },
  { name: 'Ganymede', parent: 'jupiter', radius: 0.8, distance: 23, period: 36, tint: 0xb9ab98, kind: 'rock', phase: 4.0 },
  { name: 'Callisto', parent: 'jupiter', radius: 0.74, distance: 29, period: 60, tint: 0x8b7e70, kind: 'rock', phase: 5.3 },
  { name: 'Titan', parent: 'saturn', radius: 0.8, distance: 26, period: 52, tint: 0xe2a854, kind: 'haze', phase: 0.8 },
  { name: 'Triton', parent: 'neptune', radius: 0.42, distance: 9, period: -30, tint: 0xd9cfc8, kind: 'rock', phase: 2.0 },
];

/** Tidally locked moons orbiting in their planet's equatorial plane. */
export class Moons {
  private items: { mesh: THREE.Mesh; pivot: THREE.Object3D; def: MoonDef }[] = [];

  constructor(planets: Planet[], procedural: ProceduralTextures, size: number) {
    const rockMap = procedural.planet(0, 21.7, MapOutput.Color, size);
    const rockBump = procedural.planet(0, 21.7, MapOutput.Height, size);
    const hazeMap = procedural.planet(1, 33.3, MapOutput.Color, size / 2);
    for (const def of MOONS) {
      const parent = planets.find((p) => p.def.id === def.parent);
      if (!parent) continue;
      const mat = new THREE.MeshStandardMaterial({
        map: def.kind === 'rock' ? rockMap : hazeMap,
        bumpMap: def.kind === 'rock' ? rockBump : null,
        bumpScale: 2,
        color: def.tint,
        roughness: def.kind === 'rock' ? 0.95 : 0.8,
        metalness: 0,
      });
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(def.radius, 48, 24), mat);
      mesh.name = def.name;
      mesh.position.x = def.distance;
      const pivot = new THREE.Object3D();
      pivot.rotation.y = def.phase;
      pivot.add(mesh);
      parent.tiltGroup.add(pivot);
      this.items.push({ mesh, pivot, def });
    }
  }

  update(dt: number) {
    for (const m of this.items) {
      m.pivot.rotation.y += (dt * Math.PI * 2) / m.def.period;
      // tidally locked: the same face always looks at the planet
      m.mesh.rotation.y = Math.PI;
    }
  }
}

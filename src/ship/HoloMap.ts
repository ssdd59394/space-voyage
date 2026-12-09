import * as THREE from 'three';
import type { Planet } from '../scene/Planet';

const HOLO_VERT = /* glsl */ `
varying vec3 vNormalV;
varying vec3 vViewDir;
varying vec3 vWorld;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vec4 mv = viewMatrix * w;
  vNormalV = normalize(normalMatrix * normal);
  vViewDir = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

const HOLO_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uIntensity;
uniform float uFlicker;
varying vec3 vNormalV;
varying vec3 vViewDir;
varying vec3 vWorld;
void main(){
  float f = 1.0 - abs(dot(normalize(vNormalV), normalize(vViewDir)));
  float rim = pow(max(f, 0.0), 1.6);
  float scan = 0.65 + 0.35 * sin(vWorld.y * 900.0 - uTime * 6.0);
  float band = smoothstep(0.0, 0.02, abs(fract(vWorld.y * 6.0 - uTime * 0.4) - 0.5)) * 0.25 + 0.75;
  float flick = 1.0 - uFlicker * (0.5 + 0.5 * sin(uTime * 37.0 + vWorld.x * 40.0)) * step(0.97, fract(sin(floor(uTime * 8.0) * 12.9898) * 43758.5453));
  float I = (0.22 + rim * 1.3) * scan * band * flick * uIntensity;
  gl_FragColor = vec4(uColor * I, 1.0);
}`;

const CONE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
varying vec2 vUv;
void main(){
  float fade = pow(max(1.0 - vUv.y, 0.0), 1.5) * 0.18;
  float streaks = 0.7 + 0.3 * sin(vUv.x * 80.0 + uTime * 2.0);
  gl_FragColor = vec4(uColor * fade * streaks, 1.0);
}`;
const CONE_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const CYAN = new THREE.Color(0.35, 0.95, 1.4);

/** Distances squeezed so Mercury..Neptune all fit on the table. */
function mapRadius(orbit: number) {
  return 0.07 + 0.25 * Math.sqrt(Math.max(orbit - 50, 0) / 450);
}

interface HoloBody {
  planet: Planet;
  mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  hit: THREE.Mesh;
  baseScale: number;
}

/**
 * A miniature, live solar system floating above the projector: positions follow the real
 * simulation. Planets can be hovered and selected.
 */
export class HoloMap {
  readonly group = new THREE.Group();
  /** Tilted plane that holds the system. */
  readonly table = new THREE.Group();
  readonly bodies: HoloBody[] = [];
  private uniforms = { uTime: { value: 0 } };
  private materials: THREE.ShaderMaterial[] = [];
  private shipMarker: THREE.Mesh;
  private selectRing: THREE.Mesh<THREE.TorusGeometry, THREE.ShaderMaterial>;
  private hoverIndex = -1;
  selectedIndex = -1;

  constructor(planets: Planet[], private reducedMotion: boolean) {
    const holoMat = (color: THREE.Color, intensity = 1) => {
      const m = new THREE.ShaderMaterial({
        vertexShader: HOLO_VERT,
        fragmentShader: HOLO_FRAG,
        uniforms: {
          uColor: { value: color },
          uTime: this.uniforms.uTime,
          uIntensity: { value: intensity },
          uFlicker: { value: reducedMotion ? 0 : 0.6 },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.materials.push(m);
      return m;
    };

    // projector base + light cone
    const base = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.2, 0.05, 48),
      new THREE.MeshStandardMaterial({ color: 0x1e232a, metalness: 0.8, roughness: 0.35 }),
    );
    base.position.y = -0.33;
    base.castShadow = base.receiveShadow = true;
    this.group.add(base);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.12, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.6, 2.2) }));
    lens.rotation.x = -Math.PI / 2;
    lens.position.y = -0.304;
    this.group.add(lens);
    const ringGlow = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.006, 8, 64), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 2.2, 3.0) }));
    ringGlow.rotation.x = Math.PI / 2;
    ringGlow.position.y = -0.305;
    this.group.add(ringGlow);
    const cone = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.12, 0.3, 48, 1, true),
      new THREE.ShaderMaterial({
        vertexShader: CONE_VERT,
        fragmentShader: CONE_FRAG,
        uniforms: { uColor: { value: CYAN }, uTime: this.uniforms.uTime },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    cone.position.y = -0.16;
    this.group.add(cone);

    // tilted toward the pilot so the orbital plane reads clearly
    this.table.rotation.x = 0.38;
    this.group.add(this.table);

    // polar grid
    const gridPts: THREE.Vector3[] = [];
    for (const r of [0.1, 0.2, 0.3, 0.34]) {
      for (let i = 0; i < 96; i++) {
        const a0 = (i / 96) * Math.PI * 2, a1 = ((i + 1) / 96) * Math.PI * 2;
        gridPts.push(new THREE.Vector3(Math.cos(a0) * r, 0, Math.sin(a0) * r), new THREE.Vector3(Math.cos(a1) * r, 0, Math.sin(a1) * r));
      }
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      gridPts.push(new THREE.Vector3(Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05), new THREE.Vector3(Math.cos(a) * 0.34, 0, Math.sin(a) * 0.34));
    }
    const grid = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(gridPts),
      new THREE.LineBasicMaterial({ color: new THREE.Color(0.1, 0.35, 0.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    grid.position.y = -0.004;
    this.table.add(grid);

    // sun
    const sun = new THREE.Mesh(new THREE.SphereGeometry(0.032, 32, 16), holoMat(new THREE.Color(2.4, 1.3, 0.4), 1.4));
    this.table.add(sun);

    for (const p of planets) {
      const r = mapRadius(p.def.orbit);
      const orbit = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints(
          Array.from({ length: 128 }, (_, i) => new THREE.Vector3(Math.cos((i / 128) * Math.PI * 2) * r, 0, Math.sin((i / 128) * Math.PI * 2) * r)),
        ),
        new THREE.LineBasicMaterial({ color: new THREE.Color(0.2, 0.7, 1.0), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      this.table.add(orbit);

      const tint = new THREE.Color(p.def.atmosphere?.color ?? 0xbfc8d0).lerp(CYAN, 0.45).multiplyScalar(1.3);
      const size = 0.009 + p.def.radius * 0.0016;
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), holoMat(tint));
      mesh.scale.setScalar(size);
      this.table.add(mesh);
      if (p.def.rings) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(1.4, p.def.id === 'saturn' ? 2.3 : 1.9, 48),
          new THREE.MeshBasicMaterial({ color: tint.clone().multiplyScalar(0.5), side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
        );
        ring.rotation.x = -Math.PI / 2 + THREE.MathUtils.degToRad(p.def.tilt) * 0.3;
        mesh.add(ring);
      }
      // generous invisible hit target (fingers are big, planets are tiny)
      const hit = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ visible: false }));
      this.table.add(hit);
      this.bodies.push({ planet: p, mesh, hit, baseScale: size });
    }

    this.shipMarker = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.022, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.5, 1.6, 0.4) }));
    this.table.add(this.shipMarker);

    this.selectRing = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 48), holoMat(new THREE.Color(2.6, 1.6, 0.5), 1.6));
    this.selectRing.visible = false;
    this.table.add(this.selectRing);
  }

  get hitTargets() {
    return this.bodies.map((b) => b.hit);
  }

  indexOfHit(obj: THREE.Object3D) {
    return this.bodies.findIndex((b) => b.hit === obj);
  }

  setHover(i: number) {
    this.hoverIndex = i;
  }

  /** Position of a body in ship-scene coordinates (for labels). */
  anchor(i: number, out = new THREE.Vector3()) {
    return this.bodies[i].mesh.getWorldPosition(out);
  }

  /** Map a heliocentric world position onto the table. */
  private toTable(world: THREE.Vector3, orbitRadius: number, out: THREE.Vector3) {
    const len = Math.hypot(world.x, world.z) || 1;
    const r = mapRadius(orbitRadius);
    return out.set((world.x / len) * r, (world.y / Math.max(orbitRadius, 1)) * r, (world.z / len) * r);
  }

  update(dt: number, time: number, shipWorld: THREE.Vector3) {
    this.uniforms.uTime.value = time;
    this.bodies.forEach((b, i) => {
      this.toTable(b.planet.worldPos, b.planet.def.orbit, b.mesh.position);
      b.hit.position.copy(b.mesh.position);
      const target = b.baseScale * (i === this.hoverIndex ? 1.6 : i === this.selectedIndex ? 1.35 : 1);
      const s = THREE.MathUtils.lerp(b.mesh.scale.x, target, 1 - Math.exp(-dt * 12));
      b.mesh.scale.setScalar(s);
      b.mesh.rotation.y += dt * 0.5;
    });
    const shipR = Math.hypot(shipWorld.x, shipWorld.z);
    this.toTable(shipWorld, Math.max(shipR, 1), this.shipMarker.position);
    this.shipMarker.position.y += 0.02 + Math.sin(time * 3) * 0.003;
    this.shipMarker.rotation.x = Math.PI;

    if (this.selectedIndex >= 0) {
      const b = this.bodies[this.selectedIndex];
      this.selectRing.visible = true;
      this.selectRing.position.copy(b.mesh.position);
      const pulse = 1 + (this.reducedMotion ? 0 : Math.sin(time * 4) * 0.12);
      this.selectRing.scale.setScalar(b.baseScale * 2.4 * pulse);
      this.selectRing.rotation.x = Math.PI / 2;
      this.selectRing.rotation.z += dt;
    } else {
      this.selectRing.visible = false;
    }
  }
}

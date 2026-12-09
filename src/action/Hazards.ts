import * as THREE from 'three';
import { SHIP_SCALE } from '../ship/Ship';
import { NOISE_GLSL } from '../core/noise.glsl';

/** Gun muzzles and shield, in ship metres (ship faces -Z). */
const GUNS = [new THREE.Vector3(-1.7, 0.35, -6.8), new THREE.Vector3(1.7, 0.35, -6.8)];
const SHIELD_CENTER = new THREE.Vector3(0, 1, 1);
const SHIELD_SIZE = new THREE.Vector3(9.5, 6, 13.5);
const HIT_RADIUS = 11;
const RANGE = 1600;
const MAX_ROCKS = 40;
const MAX_PARTICLES = 900;
const MAX_CHUNKS = 160;
const VARIANTS = 4;

interface Rock {
  pos: THREE.Vector3; // world
  vel: THREE.Vector3; // world units / s
  r: number; // metres
  hp: number;
  rot: THREE.Quaternion;
  spin: THREE.Quaternion;
  variant: number;
  flash: number;
}
interface Particle { pos: THREE.Vector3; vel: THREE.Vector3; life: number; max: number; size: number; color: THREE.Color }
interface Chunk { pos: THREE.Vector3; vel: THREE.Vector3; life: number; max: number; size: number; rot: THREE.Quaternion; spin: THREE.Quaternion }
interface Beam { mesh: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>; life: number; from: THREE.Vector3; to: THREE.Vector3 }

function lumpy(seed: number, detail = 3) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const rnd = (x: number) => (Math.sin(x * 12.9898 + seed * 78.233) * 43758.5453) % 1;
  const bumps = Array.from({ length: 7 }, (_, i) => ({
    d: new THREE.Vector3(rnd(i + 1) - 0.5, rnd(i + 11) - 0.5, rnd(i + 21) - 0.5).normalize(),
    a: 0.12 + Math.abs(rnd(i + 31)) * 0.25,
  }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let s = 1;
    for (const b of bumps) s -= b.a * Math.max(0, v.dot(b.d) - 0.35);
    s += Math.sin(v.x * 9 + seed) * Math.sin(v.y * 7) * 0.04;
    v.multiplyScalar(s * (1 + (Math.abs(rnd(i * 0.37)) - 0.5) * 0.05));
    p.setXYZ(i, v.x, v.y * 0.85, v.z);
  }
  g.computeVertexNormals();
  return g;
}

const PARTICLE_VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
varying vec3 vColor;
void main(){
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (900.0 / max(-mv.z, 0.1));
  gl_Position = projectionMatrix * mv;
}`;
const PARTICLE_FRAG = /* glsl */ `
varying vec3 vColor;
void main(){
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  gl_FragColor = vec4(vColor * exp(-d * 3.5), 1.0);
}`;

const SHIELD_VERT = /* glsl */ `
varying vec3 vP;
varying vec3 vN;
varying vec3 vView;
void main(){
  vP = normalize(position);
  vec4 w = modelViewMatrix * vec4(position, 1.0);
  vN = normalize(normalMatrix * normal);
  vView = normalize(-w.xyz);
  gl_Position = projectionMatrix * w;
}`;
const SHIELD_FRAG = /* glsl */ `
uniform vec3 uHitDir;
uniform float uHitT;
uniform float uHitPower;
uniform float uLevel;
uniform float uTime;
varying vec3 vP;
varying vec3 vN;
varying vec3 vView;
${NOISE_GLSL}
void main(){
  float fres = pow(1.0 - abs(dot(vN, vView)), 3.0);
  vec2 cell = cellular(vP * 7.0 + vec3(0.0, uTime * 0.05, 0.0));
  float edges = 1.0 - smoothstep(0.0, 0.08, cell.y - cell.x);
  float d = distance(vP, uHitDir);
  float wave = exp(-sq((d - uHitT * 1.6) * 7.0));
  float spot = exp(-d * d * 9.0);
  float hit = (wave * (0.5 + edges) + spot * 1.5) * exp(-uHitT * 2.6) * uHitPower;
  vec3 col = mix(vec3(1.0, 0.25, 0.15), vec3(0.35, 0.8, 1.6), uLevel);
  float idle = fres * fres * edges * 0.006 * uLevel;   // barely there until something hits it
  gl_FragColor = vec4(col * (hit + idle), 1.0);
}`;

export type FieldKind = 'belt' | 'kuiper' | 'rogue' | null;

/**
 * Asteroid hazards: spawning ahead of the ship, lasers, impacts on the shield, explosions.
 * Simulated in world space, drawn in the ship scene (metres, ship-local) every frame.
 */
export class Hazards {
  readonly group = new THREE.Group();
  readonly rocks: Rock[] = [];
  field: FieldKind = null;
  /** 0..1 */
  shield = 1;
  destroyed = 0;
  /** Set when the ship takes a hit: strength 0..1. */
  onImpact?: (strength: number) => void;
  onDestroy?: (rock: { r: number; distance: number }) => void;
  onFire?: () => void;

  private variants: THREE.InstancedMesh[] = [];
  private chunksMesh: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private chunks: Chunk[] = [];
  private beams: Beam[] = [];
  private pGeo: THREE.BufferGeometry;
  private pPos: Float32Array;
  private pSize: Float32Array;
  private pCol: Float32Array;
  private shieldMesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private boomLight = new THREE.PointLight(0xffa860, 0, 400, 1.6);
  private inv = new THREE.Matrix4();
  private world = new THREE.Matrix4();
  private shipQuat = new THREE.Quaternion();
  private shipPos = new THREE.Vector3();
  private shipVel = new THREE.Vector3();
  private spawnTimer = 0;
  private prevField: FieldKind = null;
  private sinceHit = 10;
  private gun = 0;
  private turretCooldown = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private s = new THREE.Vector3();

  constructor(private reducedMotion: boolean) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x9a8d80, roughness: 0.95, metalness: 0.05, flatShading: true });
    mat.onBeforeCompile = (sh) => {
      // per-instance "hit" flash via instance colour > 1
      sh.fragmentShader = sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n#ifdef USE_INSTANCING_COLOR\n totalEmissiveRadiance += max(vColor - 1.0, 0.0) * vec3(2.5, 1.2, 0.5);\n#endif',
      );
    };
    for (let v = 0; v < VARIANTS; v++) {
      const im = new THREE.InstancedMesh(lumpy(v * 3.7 + 1), mat, MAX_ROCKS);
      im.count = 0;
      im.frustumCulled = false;
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ROCKS * 3), 3);
      this.variants.push(im);
      this.group.add(im);
    }
    this.chunksMesh = new THREE.InstancedMesh(lumpy(9, 0), new THREE.MeshStandardMaterial({ color: 0x7d7064, roughness: 1, flatShading: true }), MAX_CHUNKS);
    this.chunksMesh.count = 0;
    this.chunksMesh.frustumCulled = false;
    this.group.add(this.chunksMesh);

    this.pGeo = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pSize = new Float32Array(MAX_PARTICLES);
    this.pCol = new Float32Array(MAX_PARTICLES * 3);
    this.pGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.pGeo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1).setUsage(THREE.DynamicDrawUsage));
    this.pGeo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.pGeo.setDrawRange(0, 0);
    const pts = new THREE.Points(
      this.pGeo,
      new THREE.ShaderMaterial({ vertexShader: PARTICLE_VERT, fragmentShader: PARTICLE_FRAG, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    pts.frustumCulled = false;
    pts.renderOrder = 10;
    this.group.add(pts);

    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0);
    for (let i = 0; i < 12; i++) {
      const mesh = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 11;
      this.beams.push({ mesh, life: 0, from: new THREE.Vector3(), to: new THREE.Vector3() });
      this.group.add(mesh);
    }

    this.shieldMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1, 64, 40),
      new THREE.ShaderMaterial({
        uniforms: { uHitDir: { value: new THREE.Vector3(0, 0, -1) }, uHitT: { value: 10 }, uHitPower: { value: 0 }, uLevel: { value: 1 }, uTime: { value: 0 } },
        vertexShader: SHIELD_VERT,
        fragmentShader: SHIELD_FRAG,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.shieldMesh.position.copy(SHIELD_CENTER);
    this.shieldMesh.scale.copy(SHIELD_SIZE);
    this.shieldMesh.renderOrder = 12;
    this.group.add(this.shieldMesh, this.boomLight);
  }

  get threatCount() {
    return this.rocks.length;
  }

  /** World -> ship metres. */
  private toLocal(w: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(w).applyMatrix4(this.inv);
  }
  private toWorld(l: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(l).applyMatrix4(this.world);
  }

  private spawn() {
    const S = SHIP_SCALE;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.shipQuat);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.shipQuat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.shipQuat);
    // spawn ahead along the direction of travel (or the nose when slow)
    const speed = this.shipVel.length();
    const dir = speed > 2 ? this.shipVel.clone().normalize() : fwd;
    const ahead = 450 + Math.random() * 500 + (speed / S) * 0.8;
    const pos = this.shipPos.clone()
      .addScaledVector(dir, ahead * S)
      .addScaledVector(right, (Math.random() - 0.5) * 380 * S)
      .addScaledVector(up, (Math.random() - 0.5) * 220 * S);
    const big = Math.random();
    const r = big > 0.9 ? 22 + Math.random() * 14 : big > 0.55 ? 9 + Math.random() * 8 : 3.5 + Math.random() * 5;
    let vel: THREE.Vector3;
    if (Math.random() < 0.45) {
      // collision course: aim at where the ship will be
      const tArrive = 4 + Math.random() * 3;
      const aimAt = this.shipPos.clone().addScaledVector(this.shipVel, tArrive);
      vel = aimAt.sub(pos).divideScalar(tArrive);
    } else {
      vel = new THREE.Vector3().randomDirection().multiplyScalar((10 + Math.random() * 40) * S).addScaledVector(dir, -(40 + Math.random() * 60) * S);
    }
    this.rocks.push({
      pos, vel, r,
      hp: r > 20 ? 4 : r > 9 ? 2 : 1,
      rot: new THREE.Quaternion().random(),
      spin: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().randomDirection(), (Math.random() * 0.8 + 0.2) / Math.sqrt(r)),
      variant: Math.floor(Math.random() * VARIANTS),
      flash: 0,
    });
  }

  private burst(worldPos: THREE.Vector3, count: number, speed: number, size: number, kind: 'hot' | 'dust', inherit?: THREE.Vector3) {
    for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(speed * (0.2 + Math.random()) * SHIP_SCALE);
      if (inherit) v.add(inherit);
      const max = 0.35 + Math.random() * 0.7;
      const c = kind === 'hot'
        ? new THREE.Color().setRGB(3, 1.2 + Math.random() * 1.2, 0.35 + Math.random() * 0.4)
        : new THREE.Color().setRGB(0.32, 0.27, 0.22);
      this.particles.push({ pos: worldPos.clone(), vel: v, life: max, max, size: size * (0.4 + Math.random() * 0.8), color: c });
    }
  }

  private explode(rock: Rock, flashScale = 1) {
    const r = rock.r;
    // big hot flash + sparks + dust + tumbling chunks
    this.particles.push({ pos: rock.pos.clone(), vel: rock.vel.clone(), life: 0.45, max: 0.45, size: r * 3.2 * flashScale, color: new THREE.Color(4, 2.4, 1.2) });
    this.burst(rock.pos, Math.min(60, 18 + r * 2), 60 + r * 6, 2 + r * 0.25, 'hot', rock.vel);
    this.burst(rock.pos, 10, 25 + r * 2, r * 0.9, 'dust', rock.vel);
    for (let i = 0; i < Math.min(14, 4 + r * 0.5) && this.chunks.length < MAX_CHUNKS; i++) {
      const max = 1.5 + Math.random() * 1.5;
      this.chunks.push({
        pos: rock.pos.clone(),
        vel: new THREE.Vector3().randomDirection().multiplyScalar((20 + Math.random() * 50) * SHIP_SCALE).add(rock.vel),
        life: max, max,
        size: r * (0.12 + Math.random() * 0.2),
        rot: new THREE.Quaternion().random(),
        spin: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().randomDirection(), 2 + Math.random() * 4),
      });
    }
    // big rocks split
    if (r > 20) {
      for (let i = 0; i < 2 && this.rocks.length < MAX_ROCKS; i++) {
        const nr = r * (0.32 + Math.random() * 0.12);
        this.rocks.push({
          pos: rock.pos.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(r * SHIP_SCALE * 0.5)),
          vel: rock.vel.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(30 * SHIP_SCALE)),
          r: nr, hp: 1,
          rot: new THREE.Quaternion().random(),
          spin: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().randomDirection(), 0.8),
          variant: Math.floor(Math.random() * VARIANTS),
          flash: 0.6,
        });
      }
    }
    this.toLocal(rock.pos, this.boomLight.position);
    this.boomLight.intensity = Math.max(this.boomLight.intensity, 30 + r * 4);
  }

  /** Remove everything (e.g. when leaving a field). */
  clear() {
    this.rocks.length = 0;
  }

  /**
   * Fire both guns along a ship-local direction (from the camera). Returns true on a hit.
   * `origin` is where the aiming ray starts (camera, ship metres).
   */
  fire(origin: THREE.Vector3, dir: THREE.Vector3): boolean {
    // find what the aiming ray hits
    let best: Rock | null = null;
    let bestT = RANGE;
    const lp = this.tmp, oc = this.tmp2;
    for (const rock of this.rocks) {
      this.toLocal(rock.pos, lp);
      oc.copy(lp).sub(origin);
      const t = oc.dot(dir);
      if (t < 0 || t > bestT) continue;
      const d2 = oc.lengthSq() - t * t;
      // forgiving: the rock's size, or a 3.5° cone of aim assist, whichever is larger
      const rr = Math.max(rock.r * 1.15 + 2, t * 0.06);
      if (d2 < rr * rr) {
        best = rock;
        bestT = t - Math.sqrt(Math.max(0, rr * rr - d2)) * 0.5;
      }
    }
    const target = origin.clone().addScaledVector(dir, bestT);
    const g = GUNS[this.gun];
    this.gun = 1 - this.gun;
    this.addBeam(g, target);
    this.onFire?.();
    if (best) {
      best.hp--;
      best.flash = 1;
      const hitWorld = this.toWorld(target, new THREE.Vector3());
      this.burst(hitWorld, 14, 50, 2.2, 'hot', best.vel);
      if (best.hp <= 0) {
        this.explode(best);
        this.rocks.splice(this.rocks.indexOf(best), 1);
        this.destroyed++;
        this.onDestroy?.({ r: best.r, distance: bestT });
      }
      return true;
    }
    return false;
  }

  private addBeam(fromLocal: THREE.Vector3, toLocal: THREE.Vector3) {
    const b = this.beams.find((x) => x.life <= 0) ?? this.beams[0];
    b.life = 0.14;
    this.toWorld(fromLocal, b.from);
    this.toWorld(toLocal, b.to);
    b.mesh.visible = true;
    // muzzle flash
    this.particles.push({ pos: b.from.clone().addScaledVector(this.shipVel, 0), vel: this.shipVel.clone(), life: 0.08, max: 0.08, size: 3, color: new THREE.Color(1.2, 2.6, 4) });
  }

  /** Nearest threatening rock in front of the ship (for auto-turret and touch aim), ship-local. */
  nearestThreat(maxAngle = Math.PI, maxDist = 1100): THREE.Vector3 | null {
    let best: THREE.Vector3 | null = null;
    let bestScore = Infinity;
    const l = new THREE.Vector3();
    for (const rock of this.rocks) {
      this.toLocal(rock.pos, l);
      const d = l.length();
      if (d > maxDist || d < 15) continue;
      const ang = l.angleTo(new THREE.Vector3(0, 0, -1));
      if (ang > maxAngle) continue;
      // prefer rocks that are coming at us
      const closing = -rock.vel.clone().sub(this.shipVel).dot(rock.pos.clone().sub(this.shipPos).normalize());
      const score = d * (closing > 0 ? 0.6 : 1.4) + ang * 200;
      if (score < bestScore) {
        bestScore = score;
        best = l.clone();
      }
    }
    return best;
  }

  update(
    dt: number,
    time: number,
    ship: { position: THREE.Vector3; quaternion: THREE.Quaternion },
    shipVelocity: THREE.Vector3,
    autoTurret: boolean,
  ) {
    const S = SHIP_SCALE;
    this.shipPos.copy(ship.position);
    this.shipQuat.copy(ship.quaternion);
    this.shipVel.copy(shipVelocity);
    this.world.compose(ship.position, ship.quaternion, this.s.set(S, S, S));
    this.inv.copy(this.world).invert();

    // spawn while in a field (with a first wave as soon as it starts)
    if (this.field && !this.prevField) for (let i = 0; i < 7; i++) this.spawn();
    this.prevField = this.field;
    if (this.field) {
      const want = this.field === 'rogue' ? 14 : 22;
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0 && this.rocks.length < Math.min(want, MAX_ROCKS)) {
        this.spawn();
        this.spawnTimer = 0.18 + Math.random() * 0.3;
      }
    }

    // move rocks, collide with the shield
    const l = this.tmp;
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      const rock = this.rocks[i];
      rock.pos.addScaledVector(rock.vel, dt);
      rock.rot.multiply(new THREE.Quaternion().slerpQuaternions(new THREE.Quaternion(), rock.spin, dt)).normalize();
      rock.flash = Math.max(0, rock.flash - dt * 5);
      this.toLocal(rock.pos, l);
      const d = l.distanceTo(SHIELD_CENTER);
      if (d < HIT_RADIUS + rock.r * 0.7) {
        const strength = Math.min(1, 0.35 + rock.r / 25);
        this.shield = Math.max(0, this.shield - (0.08 + rock.r * 0.008));
        this.sinceHit = 0;
        const u = this.shieldMesh.material.uniforms;
        u.uHitDir.value.copy(l).sub(SHIELD_CENTER).divide(SHIELD_SIZE).normalize();
        u.uHitT.value = 0;
        u.uHitPower.value = 0.6 + strength;
        this.explode(rock, 0.7);
        this.rocks.splice(i, 1);
        this.onImpact?.(strength);
        continue;
      }
      if (d > RANGE * 1.2 || (l.z > 300 && !this.field)) this.rocks.splice(i, 1);
      else if (l.z > 600) this.rocks.splice(i, 1); // well behind us
    }

    // auto-turret (watch mode)
    this.turretCooldown -= dt;
    if (autoTurret && this.turretCooldown <= 0) {
      const t = this.nearestThreat(Math.PI * 0.6, 560); // let them come close: bigger, closer explosions
      if (t) {
        const origin = new THREE.Vector3(0, 1.2, -6);
        // the turret is good, not perfect: some shots go wide and a few rocks get through
        const dir = t.clone().sub(origin).normalize();
        if (Math.random() < 0.2) dir.add(new THREE.Vector3().randomDirection().multiplyScalar(0.08)).normalize();
        this.fire(origin, dir);
        this.turretCooldown = 0.32 + Math.random() * 0.22;
      }
    }

    // shield regenerates after a short pause
    this.sinceHit += dt;
    if (this.sinceHit > 2.5) this.shield = Math.min(1, this.shield + dt * 0.07);
    const su = this.shieldMesh.material.uniforms;
    su.uHitT.value += dt;
    su.uLevel.value = this.shield;
    su.uTime.value = time;
    this.shieldMesh.visible = su.uHitT.value < 2 || this.rocks.length > 0;

    // draw rocks
    for (const im of this.variants) im.count = 0;
    const col = new THREE.Color();
    for (const rock of this.rocks) {
      const im = this.variants[rock.variant];
      this.toLocal(rock.pos, l);
      const q = this.shipQuat.clone().invert().multiply(rock.rot);
      this.m.compose(l, q, this.s.set(rock.r, rock.r, rock.r));
      im.setMatrixAt(im.count, this.m);
      im.setColorAt(im.count, col.setScalar(1 + rock.flash * 1.5));
      im.count++;
    }
    for (const im of this.variants) {
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }

    // chunks
    this.chunksMesh.count = 0;
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i];
      c.life -= dt;
      if (c.life <= 0) { this.chunks.splice(i, 1); continue; }
      c.pos.addScaledVector(c.vel, dt);
      c.rot.multiply(new THREE.Quaternion().slerpQuaternions(new THREE.Quaternion(), c.spin, dt)).normalize();
    }
    for (const c of this.chunks) {
      this.toLocal(c.pos, l);
      const k = Math.min(1, c.life / (c.max * 0.4));
      this.m.compose(l, this.shipQuat.clone().invert().multiply(c.rot), this.s.setScalar(c.size * k));
      this.chunksMesh.setMatrixAt(this.chunksMesh.count++, this.m);
    }
    this.chunksMesh.instanceMatrix.needsUpdate = true;

    // particles
    let n = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-dt * 1.2));
    }
    for (const p of this.particles) {
      this.toLocal(p.pos, l);
      l.toArray(this.pPos, n * 3);
      const k = p.life / p.max;
      this.pSize[n] = p.size * (0.5 + 0.5 * k);
      this.pCol[n * 3] = p.color.r * k;
      this.pCol[n * 3 + 1] = p.color.g * k * k;
      this.pCol[n * 3 + 2] = p.color.b * k * k;
      n++;
    }
    this.pGeo.setDrawRange(0, n);
    for (const name of ['position', 'aSize', 'aColor']) (this.pGeo.attributes[name] as THREE.BufferAttribute).needsUpdate = true;

    // laser beams (anchored in the world so they don't swing with the ship)
    for (const b of this.beams) {
      if (b.life <= 0) { b.mesh.visible = false; continue; }
      b.life -= dt;
      const from = this.toLocal(b.from, new THREE.Vector3());
      const to = this.toLocal(b.to, new THREE.Vector3());
      const dir = to.clone().sub(from);
      const len = dir.length();
      b.mesh.position.copy(from);
      b.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      const k = Math.max(0, b.life / 0.14);
      b.mesh.scale.set(0.12 + 0.18 * k, len, 0.12 + 0.18 * k);
      b.mesh.material.color.setRGB(0.5 * k, 1.6 * k, 4 * k);
    }

    this.boomLight.intensity *= Math.exp(-dt * (this.reducedMotion ? 9 : 5));
  }
}

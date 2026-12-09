import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeGridTexture, makePanelTexture } from '../textures/panelTexture';

/**
 * The ship, built procedurally in metres. Forward is -Z, up is +Y.
 * A bubble canopy sits on top of the fuselage; the cockpit lives inside it.
 */

// canopy ellipsoid (upper half)
export const CANOPY = { cx: 0, cy: 1.2, cz: -4.2, rx: 1.9, ry: 1.7, rz: 3.6, back: -1.4 };
export const HEAD = new THREE.Vector3(0, 2.15, -3.35);
export const HOLO_POS = new THREE.Vector3(0, 1.8, -4.4);

type Part = { geo: THREE.BufferGeometry; mat: THREE.Material };

/** Collects geometry per material and merges it, so the whole ship is a handful of draw calls. */
class Builder {
  private parts: Part[] = [];
  add(geo: THREE.BufferGeometry, mat: THREE.Material, m?: THREE.Matrix4) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (m) g.applyMatrix4(m);
    g.clearGroups();
    this.parts.push({ geo: g, mat });
    return this;
  }
  build(group: THREE.Group, shadows: boolean) {
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    for (const p of this.parts) {
      if (!byMat.has(p.mat)) byMat.set(p.mat, []);
      byMat.get(p.mat)!.push(p.geo);
    }
    for (const [mat, geos] of byMat) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      const opaque = !(mat as THREE.Material).transparent && !(mat instanceof THREE.MeshBasicMaterial);
      mesh.castShadow = shadows && opaque;
      mesh.receiveShadow = shadows && opaque;
      group.add(mesh);
    }
  }
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V = new THREE.Vector3();
const S = new THREE.Vector3(1, 1, 1);
function tr(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, order: THREE.EulerOrder = 'XYZ') {
  return M.clone().compose(V.set(x, y, z).clone(), Q.setFromEuler(E.set(rx, ry, rz, order)).clone(), S.set(sx, sy, sz).clone());
}
/** Yaw first, then tilt: for panels that face the pilot. */
const trYX = (x: number, y: number, z: number, tilt: number, yaw: number) => tr(x, y, z, tilt, yaw, 0, 1, 1, 1, 'YXZ');
/** Front-face normal of a panel oriented with trYX. */
const faceNormal = (tilt: number, yaw: number) => new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(tilt, yaw, 0, 'YXZ'));

/** Ellipsoid surface patch between z0..z1 on the upper half (for the canopy glass). */
function canopySurface(z0: number, z1: number, segU = 48, segV = 40) {
  const { cx, cy, cz, rx, ry, rz } = CANOPY;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= segU; i++) {
    const z = z0 + ((z1 - z0) * i) / segU;
    const k = Math.sqrt(Math.max(0, 1 - ((z - cz) / rz) ** 2));
    for (let j = 0; j <= segV; j++) {
      const a = (j / segV) * Math.PI;
      pos.push(cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k, z);
      uv.push(i / segU, j / segV);
    }
  }
  for (let i = 0; i < segU; i++) for (let j = 0; j < segV; j++) {
    const a = i * (segV + 1) + j, b = a + segV + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function canopyPoint(z: number, a: number, inset = 0) {
  const { cx, cy, cz, rx, ry, rz } = CANOPY;
  const k = Math.sqrt(Math.max(0, 1 - ((z - cz) / rz) ** 2));
  return new THREE.Vector3(cx + Math.cos(a) * (rx * k - inset), cy + Math.sin(a) * (ry * k - inset), z);
}

export interface ShipParts {
  root: THREE.Group;
  screenAnchors: { pos: THREE.Vector3; rotY: number; tilt: number; w: number; h: number }[];
  indicators: THREE.InstancedMesh;
  navLights: THREE.Mesh[];
  engineGlow: THREE.MeshBasicMaterial;
  strips: THREE.MeshBasicMaterial[];
  glass: THREE.Mesh;
}

export function buildShip(shadows: boolean, anisotropy: number): ShipParts {
  const root = new THREE.Group();
  const b = new Builder();

  const panel = makePanelTexture(1024, 7);
  panel.anisotropy = anisotropy;
  const panel2 = makePanelTexture(512, 31);
  panel2.repeat.set(2, 2);
  const grid = makeGridTexture();
  grid.repeat.set(3, 5);

  const hull = new THREE.MeshStandardMaterial({ color: 0xd3d6dc, metalness: 0.55, roughness: 0.38, bumpMap: panel, bumpScale: 1.2 });
  const hullDark = new THREE.MeshStandardMaterial({ color: 0x3a3f47, metalness: 0.7, roughness: 0.4, bumpMap: panel, bumpScale: 1 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xd9822b, metalness: 0.3, roughness: 0.5 });
  const frame = new THREE.MeshStandardMaterial({ color: 0x2a2e35, metalness: 0.85, roughness: 0.32 });
  const consoleMat = new THREE.MeshStandardMaterial({ color: 0x2c3139, metalness: 0.55, roughness: 0.5, bumpMap: panel2, bumpScale: 0.8 });
  const consoleLight = new THREE.MeshStandardMaterial({ color: 0x4a515c, metalness: 0.6, roughness: 0.45 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.1, roughness: 0.85 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2b2420, metalness: 0.05, roughness: 0.7, bumpMap: panel2, bumpScale: 0.3 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, metalness: 0.7, roughness: 0.45, bumpMap: grid, bumpScale: 1.5 });
  const stripCyan = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.4, 2.2) });
  const stripWarm = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.1, 0.35) });
  const engineGlow = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.6, 1.4, 3.2) });

  // ------------------------------------------------------------ exterior
  const profile = [
    [0.15, 11.2], [0.55, 10.4], [1.05, 9], [1.45, 7], [1.7, 4.5], [1.8, 1], [1.78, -2], [1.65, -5], [1.5, -8], [1.2, -10], [0.9, -10.6], [0.0, -10.6],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const fuselage = new THREE.LatheGeometry(profile, 64);
  // lathe axis Y -> ship axis -Z (nose forward), flattened vertically
  b.add(fuselage, hull, new THREE.Matrix4().makeScale(1.15, 0.7, 1).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)));

  // dorsal spine behind the canopy
  const spine = new THREE.SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2);
  b.add(spine, hull, tr(0, 1.15, -1.4, 0, 0, 0, 1.3, 1.15, 4.2).multiply(new THREE.Matrix4().makeScale(1, 1, 1)));
  // wings
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, -1.5); wingShape.lineTo(0, 5.5); wingShape.lineTo(5.6, 7.4); wingShape.lineTo(6.2, 7.4); wingShape.lineTo(6.0, 4.8); wingShape.lineTo(0, -1.5);
  const wing = new THREE.ExtrudeGeometry(wingShape, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.08, bevelSegments: 2 });
  for (const side of [1, -1]) {
    const m = tr(1.4 * side, -0.15, 0, Math.PI / 2, 0, side * -0.08, side, 1, 1);
    b.add(wing, hull, m);
    // orange wing stripe
    b.add(new THREE.BoxGeometry(0.5, 0.03, 1.4), accent, tr(5.3 * side, -0.02, 6.6, 0, side * 0.32, 0));
    // engine nacelle
    b.add(new THREE.CylinderGeometry(0.62, 0.7, 7, 40), hullDark, tr(2.75 * side, -0.1, 6.5, Math.PI / 2, 0, 0));
    b.add(new THREE.TorusGeometry(0.66, 0.08, 12, 40), frame, tr(2.75 * side, -0.1, 3.0));
    const nozzle = new THREE.LatheGeometry([new THREE.Vector2(0.62, 0), new THREE.Vector2(0.72, 0.4), new THREE.Vector2(0.78, 0.9), new THREE.Vector2(0.7, 0.92)], 40);
    b.add(nozzle, frame, tr(2.75 * side, -0.1, 10.0, Math.PI / 2, 0, 0));
    b.add(new THREE.CircleGeometry(0.6, 40), engineGlow, tr(2.75 * side, -0.1, 10.3, 0, 0, 0));
  }
  // tail fin
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0); finShape.lineTo(3.4, 0); finShape.lineTo(3.8, 2.2); finShape.lineTo(2.9, 2.2); finShape.lineTo(0, 0);
  const fin = new THREE.ExtrudeGeometry(finShape, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.05, bevelSegments: 2 });
  b.add(fin, hull, tr(-0.06, 1.0, 5.2, 0, -Math.PI / 2, 0));
  b.add(new THREE.BoxGeometry(0.16, 0.5, 1.2), accent, tr(0, 2.6, 8.5, -0.25, 0, 0));
  // greebles along the flanks
  for (let i = 0; i < 9; i++) {
    for (const side of [1, -1]) {
      b.add(new THREE.BoxGeometry(0.12, 0.22 + (i % 3) * 0.08, 0.5 + (i % 2) * 0.4), hullDark, tr(side * 2.02, 0.05, -1 + i * 1.05, 0, 0, 0));
    }
  }
  // canopy base ring + sill
  const ringPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    const z = CANOPY.cz - CANOPY.rz * 0.999 + t * (CANOPY.back - (CANOPY.cz - CANOPY.rz * 0.999));
    ringPts.push(canopyPoint(z, 0, 0).setY(CANOPY.cy));
  }
  const leftRing = ringPts.map((p) => p.clone().setX(-p.x));
  for (const pts of [ringPts, leftRing]) {
    b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.09, 10, false), frame);
  }
  // canopy arches and longitudinal struts
  for (const z of [-7.0, -5.75, -1.5]) {
    const pts = Array.from({ length: 33 }, (_, i) => canopyPoint(z, (i / 32) * Math.PI, 0.02));
    b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, z === -1.5 ? 0.09 : 0.055, 8, false), frame);
  }
  for (const a of [Math.PI / 2, Math.PI * 0.2, Math.PI * 0.8]) {
    const pts = Array.from({ length: 33 }, (_, i) => canopyPoint(-7.72 + (i / 32) * (CANOPY.back + 0.1 + 7.72), a, 0.02));
    b.add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 64, 0.045, 8, false), frame);
  }

  // ------------------------------------------------------------ interior
  const floorY = 1.22;
  // floor
  b.add(new THREE.PlaneGeometry(2.6, 6.4), floorMat, tr(0, floorY, -4.4, -Math.PI / 2, 0, 0));
  // cyan floor edge strips
  for (const side of [1, -1]) b.add(new THREE.BoxGeometry(0.025, 0.012, 5.6), stripCyan, tr(side * 1.2, floorY + 0.01, -4.2));

  // side consoles (sills)
  for (const side of [1, -1]) {
    b.add(new RoundedBoxGeometry(0.55, 0.42, 4.2, 3, 0.05), consoleMat, tr(side * 1.42, floorY + 0.21, -4.1, 0, 0, side * 0.08));
    // angled top panel
    b.add(new RoundedBoxGeometry(0.5, 0.06, 3.6, 2, 0.02), consoleLight, tr(side * 1.36, floorY + 0.45, -4.1, 0, 0, side * 0.32));
    b.add(new THREE.BoxGeometry(0.02, 0.012, 3.5), stripWarm, tr(side * 1.13, floorY + 0.36, -4.1));
  }

  // curved dashboard: low segments in an arc around the pilot, each with a tilted screen
  const dashR = 1.95;
  const screenAnchors: ShipParts['screenAnchors'] = [];
  const angles = [-1.0, -0.52, 0, 0.52, 1.0];
  angles.forEach((ang, i) => {
    const x = Math.sin(ang) * dashR;
    const z = HEAD.z - Math.cos(ang) * dashR;
    const yaw = -ang;
    const h = i === 2 ? 0.3 : 0.4;
    b.add(new RoundedBoxGeometry(0.84, h, 0.5, 3, 0.04), consoleMat, tr(x, floorY + h / 2, z, 0, yaw, 0));
    b.add(new RoundedBoxGeometry(0.86, 0.07, 0.56, 2, 0.025), consoleLight, trYX(x, floorY + h + 0.02, z, 0.22, yaw));
    // warm accent line along the front lip
    const lip = faceNormal(0, yaw).multiplyScalar(0.255);
    b.add(new THREE.BoxGeometry(0.8, 0.012, 0.012), stripWarm, trYX(x + lip.x, floorY + h - 0.03, z + lip.z, 0, yaw));
    if (i !== 2) {
      const tilt = -0.62;
      const cy = floorY + h + 0.22;
      b.add(new RoundedBoxGeometry(0.64, 0.38, 0.05, 2, 0.02), frame, trYX(x, cy, z, tilt, yaw));
      // support
      b.add(new THREE.BoxGeometry(0.08, 0.16, 0.08), frame, trYX(x, floorY + h + 0.06, z - 0.02, 0, yaw));
      const n = faceNormal(tilt, yaw);
      screenAnchors.push({ pos: new THREE.Vector3(x, cy, z).addScaledVector(n, 0.027), rotY: yaw, tilt, w: 0.58, h: 0.32 });
    }
  });
  // small screens on the side sills, angled toward the seat
  for (const side of [1, -1]) {
    const tilt = -0.5, yaw = side * 1.0;
    const p = new THREE.Vector3(side * 1.3, floorY + 0.64, -4.75);
    b.add(new RoundedBoxGeometry(0.42, 0.28, 0.05, 2, 0.015), frame, trYX(p.x, p.y, p.z, tilt, yaw));
    screenAnchors.push({ pos: p.clone().addScaledVector(faceNormal(tilt, yaw), 0.027), rotY: yaw, tilt, w: 0.38, h: 0.24 });
  }

  // holo pedestal between pilot and dashboard
  b.add(new THREE.CylinderGeometry(0.2, 0.28, HOLO_POS.y - 0.36 - floorY, 32), consoleMat, tr(0, floorY + (HOLO_POS.y - 0.36 - floorY) / 2, HOLO_POS.z));
  b.add(new THREE.TorusGeometry(0.205, 0.012, 8, 48), stripCyan, tr(0, HOLO_POS.y - 0.4, HOLO_POS.z, Math.PI / 2, 0, 0));

  // pilot seat
  const seatZ = HEAD.z + 0.45;
  b.add(new RoundedBoxGeometry(0.62, 0.14, 0.6, 3, 0.05), seatMat, tr(0, floorY + 0.5, seatZ - 0.05));
  b.add(new RoundedBoxGeometry(0.62, 0.95, 0.14, 3, 0.05), seatMat, tr(0, floorY + 1.02, seatZ + 0.28, -0.18, 0, 0));
  b.add(new RoundedBoxGeometry(0.34, 0.22, 0.12, 3, 0.04), seatMat, tr(0, floorY + 1.6, seatZ + 0.36, -0.18, 0, 0));
  b.add(new THREE.CylinderGeometry(0.06, 0.09, 0.42, 16), frame, tr(0, floorY + 0.22, seatZ));
  for (const side of [1, -1]) {
    b.add(new RoundedBoxGeometry(0.09, 0.06, 0.48, 2, 0.02), rubber, tr(side * 0.36, floorY + 0.72, seatZ - 0.05));
    b.add(new THREE.BoxGeometry(0.04, 0.25, 0.04), frame, tr(side * 0.36, floorY + 0.6, seatZ + 0.12));
  }
  // flight stick on the right, throttle on the left
  b.add(new THREE.CylinderGeometry(0.018, 0.024, 0.26, 12), frame, tr(0.36, floorY + 0.88, seatZ - 0.32, -0.15, 0, 0));
  b.add(new RoundedBoxGeometry(0.06, 0.12, 0.07, 2, 0.02), rubber, tr(0.36, floorY + 1.04, seatZ - 0.34, -0.15, 0, 0));
  b.add(new RoundedBoxGeometry(0.06, 0.2, 0.08, 2, 0.02), rubber, tr(-1.28, floorY + 0.62, -3.2, -0.3, 0, 0));
  b.add(new THREE.BoxGeometry(0.08, 0.04, 0.3), frame, tr(-1.28, floorY + 0.5, -3.15));

  // rear bulkhead with a door frame and light strips
  const bulk = new THREE.Shape();
  const bk = Math.sqrt(1 - ((CANOPY.back - CANOPY.cz) / CANOPY.rz) ** 2);
  bulk.absellipse(0, 0, CANOPY.rx * bk, CANOPY.ry * bk, 0, Math.PI, false);
  b.add(new THREE.ShapeGeometry(bulk, 32), hullDark, tr(0, CANOPY.cy, CANOPY.back + 0.02, 0, Math.PI, 0));
  b.add(new RoundedBoxGeometry(0.8, 1.0, 0.08, 2, 0.03), frame, tr(0, floorY + 0.5, CANOPY.back - 0.02));
  b.add(new THREE.BoxGeometry(0.66, 0.86, 0.02), hull, tr(0, floorY + 0.47, CANOPY.back - 0.06));
  for (const side of [1, -1]) b.add(new THREE.BoxGeometry(0.02, 0.9, 0.02), stripCyan, tr(side * 0.43, floorY + 0.5, CANOPY.back - 0.07));
  b.add(new THREE.BoxGeometry(0.9, 0.02, 0.02), stripWarm, tr(0, floorY + 1.05, CANOPY.back - 0.07));

  b.build(root, shadows);

  // canopy glass (separate: transparent, double-sided, no shadows)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xa9d4ff,
    metalness: 0,
    roughness: 0.04,
    transparent: true,
    opacity: 0.07,
    envMapIntensity: 1.6,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const glass = new THREE.Mesh(canopySurface(CANOPY.cz - CANOPY.rz * 0.999, CANOPY.back, 64, 48), glassMat);
  glass.renderOrder = 10;
  root.add(glass);

  // indicator buttons on the sills and dash (instanced, unlit, blinking)
  const btn = new THREE.BoxGeometry(0.028, 0.012, 0.022);
  const count = 96;
  const indicators = new THREE.InstancedMesh(btn, new THREE.MeshBasicMaterial({ color: 0xffffff }), count);
  const palette = [new THREE.Color(0.2, 1.6, 2.4), new THREE.Color(2.4, 1.2, 0.3), new THREE.Color(0.4, 2.0, 0.6), new THREE.Color(2.4, 0.3, 0.3)];
  let n = 0;
  for (const side of [1, -1]) {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 10; c++) {
      const m = tr(side * (1.3 - r * 0.05), floorY + 0.5 + r * 0.015, -5.4 + c * 0.075, 0, 0, side * 0.32);
      indicators.setMatrixAt(n, m);
      indicators.setColorAt(n, palette[(r * 7 + c * 3) % palette.length]);
      n++;
    }
  }
  indicators.count = n;
  indicators.instanceMatrix.needsUpdate = true;
  root.add(indicators);

  // nav lights
  const navLights: THREE.Mesh[] = [];
  const navGeo = new THREE.SphereGeometry(0.07, 12, 8);
  for (const [x, col] of [[6.3, new THREE.Color(0.3, 3, 0.6)], [-6.3, new THREE.Color(3, 0.3, 0.25)]] as const) {
    const l = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: col }));
    l.position.set(x, -0.05, 7.4);
    root.add(l);
    navLights.push(l);
  }
  const beacon = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 3) }));
  beacon.position.set(0, 3.25, 8.9);
  root.add(beacon);
  navLights.push(beacon);

  return { root, screenAnchors, indicators, navLights, engineGlow, strips: [stripCyan, stripWarm], glass };
}

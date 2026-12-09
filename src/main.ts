import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Renderer } from './core/Renderer';
import { clamp01, damp, easeInOutCubic } from './core/ease';
import { Starfield } from './scene/Starfield';
import { Nebula } from './scene/Nebula';
import { SolarSystem } from './scene/SolarSystem';
import { PLANETS, SUN_RADIUS } from './scene/planetData';
import type { Planet } from './scene/Planet';
import { ShootingStars } from './scene/ShootingStars';
import { LensFlare } from './scene/LensFlare';
import { ProceduralTextures } from './textures/ProceduralTextures';
import { TextureManager } from './textures/TextureManager';
import { Labels } from './ui/Labels';
import { Loading, nextFrame } from './ui/Loading';
import { Ship } from './ship/Ship';
import { HEAD } from './ship/ShipModel';
import { CockpitLook } from './ship/CockpitLook';
import { Travel } from './travel/Travel';
import { WarpEffect } from './travel/WarpEffect';
import { Cutaway } from './explore/Cutaway';
import { LayerLabels } from './ui/LayerLabels';
import { PLANET_INFO } from './scene/planetInfo';

type Mode = 'loading' | 'landing' | 'launching' | 'cockpit' | 'overview' | 'transition' | 'focus';

const LANDING_POS = new THREE.Vector3(0, 180, 2500);
const LANDING_LOOK = new THREE.Vector3();
/** Aim so the distant Sun sits in the upper-right third, whatever the screen shape. */
function updateLandingLook(camera: THREE.PerspectiveCamera) {
  const ht = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const hw = ht * camera.aspect;
  const d = LANDING_POS.z;
  LANDING_LOOK.set(-0.5 * hw * d, LANDING_POS.y - (LANDING_POS.y / d + 0.38 * ht) * d, 0);
}
const OVERVIEW_POS = new THREE.Vector3(0, 300, 720);
const OVERVIEW_LOOK = new THREE.Vector3(0, 0, 0);
/** Where the ship is parked, and where its nose points. */
const SHIP_POS = new THREE.Vector3(70, 34, 330);
const SHIP_AIM = new THREE.Vector3(-70, -10, 0);
const HEAD_PITCH = -0.2;

/** World orbit radius -> real AU, interpolated between planets. */
function worldToAU(r: number) {
  const pts: [number, number][] = [[0, 0], ...PLANETS.map((p) => [p.orbit, p.facts.distanceAU] as [number, number])];
  for (let i = 1; i < pts.length; i++) {
    if (r <= pts[i][0]) {
      const [r0, a0] = pts[i - 1], [r1, a1] = pts[i];
      return a0 + ((r - r0) / (r1 - r0)) * (a1 - a0);
    }
  }
  const [rl, al] = pts[pts.length - 1];
  return al * (r / rl);
}
function auVector(world: THREE.Vector3) {
  const r = world.length();
  return r > 0 ? world.clone().multiplyScalar(worldToAU(r) / r) : new THREE.Vector3();
}

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 2 : 0 });

async function main() {
  const loading = new Loading();
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  if (!document.createElement('canvas').getContext('webgl2')) {
    loading.error('This experience needs WebGL 2, which your browser does not support.');
    return;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 30000);
  camera.position.copy(LANDING_POS);
  updateLandingLook(camera);
  camera.lookAt(LANDING_LOOK);
  window.addEventListener('resize', () => updateLandingLook(camera));

  const renderer = new Renderer(canvas, scene, camera);
  const q = renderer.quality;
  const gl = renderer.gl;
  loading.set(0.08, 'Igniting the Sun…');
  await nextFrame();

  const procedural = new ProceduralTextures(gl);
  const textures = new TextureManager(gl, q.tier);

  const expected = [
    'stars_milky_way', 'sun', 'mercury', 'venus_atmosphere', 'earth_daymap', 'earth_nightmap', 'earth_clouds',
    'earth_normal', 'earth_specular', 'mars', 'mars_normal', 'jupiter', 'saturn', 'saturn_ring_alpha', 'uranus', 'neptune',
  ];
  const missing = expected.filter((n) => !textures.has(n));
  console.info(`[textures] tier ${q.tier}; ${expected.length - missing.length}/${expected.length} found (missing ones are generated procedurally).`);
  console.table(TextureManager.report(expected));

  // Background
  const nebula = new Nebula(procedural, q.isMobile ? 2048 : 4096);
  scene.add(nebula.mesh);
  const stars = new Starfield(q.starCount, q.reducedMotion);
  scene.add(stars.group);
  loading.set(0.2, 'Mapping the Milky Way…');
  await nextFrame();
  textures.load('stars_milky_way', true).then((t) => t && nebula.usePanorama(t));

  // Solar system (low-res procedural maps now, high-res lazily on approach)
  const system = new SolarSystem(q, procedural, textures, (i) => loading.set(0.2 + 0.45 * ((i + 1) / PLANETS.length), `Charting ${PLANETS[i].name}…`));
  scene.add(system.group);
  textures.load('sun', true).then((t) => t && system.sun.setMap(t));
  const meteors = new ShootingStars(4);
  scene.add(meteors.group);
  const flare = new LensFlare(0.55);
  await nextFrame();

  // Ship (own scene in metres, rendered as a second pass)
  loading.set(0.7, 'Pressurising the cockpit…');
  await nextFrame();
  const ship = new Ship(gl, q, system.planets, system.sun.light.intensity);
  ship.place(SHIP_POS, SHIP_AIM);
  renderer.addOverlayScene(ship.scene, ship.camera);
  ship.screens.update(0, { target: null, targetDistanceAU: null, time: 0, status: 'PARKED', progress: null }, true);
  const warpFx = new WarpEffect(q.isMobile ? 500 : 1200);
  scene.add(warpFx.group);
  const travel = new Travel(ship, q.reducedMotion);
  const cutaway = new Cutaway(q.reducedMotion);
  scene.add(cutaway.group);

  loading.set(0.8, 'Compiling shaders…');
  await nextFrame();
  try {
    await gl.compileAsync(scene, camera);
    ship.syncCamera(camera);
    await gl.compileAsync(ship.scene, ship.camera);
  } catch {
    /* compileAsync is an optimisation only */
  }
  loading.set(0.95, 'Ready');

  // ---------------------------------------------------------------- controls
  const controls = new OrbitControls(camera, canvas);
  controls.enabled = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.5;
  controls.zoomSpeed = 0.9;
  controls.enablePan = false;
  controls.minDistance = 60;
  controls.maxDistance = 2600;
  controls.target.copy(OVERVIEW_LOOK);
  let lastInput = performance.now();
  for (const ev of ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const) {
    window.addEventListener(ev, () => (lastInput = performance.now()), { passive: true });
  }
  const look = new CockpitLook(canvas, q.reducedMotion);

  // ---------------------------------------------------------------- UI
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const landing = $('landing');
  const launchBtn = $<HTMLButtonElement>('launch');
  const hud = $('hud');
  const backBtn = $<HTMLButtonElement>('btn-overview');
  const viewBtn = $<HTMLButtonElement>('btn-view');
  const hint = $('hud-hint');
  const focusName = $('focus-name');
  const holoLabel = $('holo-label');
  const card = $('dest-card');
  const toastEl = $('toast');
  const travelHud = $('travel-hud');
  const skipBtn = $<HTMLButtonElement>('skip');
  const flashEl = $('flash');
  const infoPanel = $('info-panel');
  const infoToggle = $<HTMLButtonElement>('info-toggle');
  const insideBtn = $<HTMLButtonElement>('btn-inside');
  const layerLabels = new LayerLabels($('layers'));
  const narrow = () => innerWidth < 640;
  const labels = new Labels($('labels'));
  labels.add('Sun', () => system.sun.group.position, 20);
  system.planets.forEach((p) => labels.add(p.def.name, () => p.worldPos, p.def.radius, () => focusPlanet(p)));
  labels.occluders = [{ c: system.sun.group.position, r: SUN_RADIUS }, ...system.planets.map((p) => ({ c: p.worldPos, r: p.def.radius }))];

  let toastTimer = 0;
  function toast(msg: string) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  let mode: Mode = 'landing';
  let focused: Planet | null = null;
  let destination: Planet | null = null;
  const pointer = new THREE.Vector2();
  const pointerSmooth = new THREE.Vector2();
  window.addEventListener('pointermove', (e) => {
    pointer.set((e.clientX / innerWidth) * 2 - 1, -((e.clientY / innerHeight) * 2 - 1));
  });

  function flash(strength = 1) {
    flashEl.style.transition = 'none';
    flashEl.style.opacity = String(strength * (q.reducedMotion ? 0.3 : 0.85));
    void flashEl.offsetWidth;
    flashEl.style.transition = `opacity ${q.reducedMotion ? 0.4 : 0.9}s ease-out`;
    flashEl.style.opacity = '0';
  }

  function setMode(m: Mode) {
    mode = m;
    const inCockpit = m === 'cockpit';
    const moving = travel.travelling;
    look.enabled = inCockpit;
    labels.visible = m === 'overview' || m === 'focus';
    viewBtn.textContent = inCockpit ? 'Outside view' : 'Cockpit';
    viewBtn.classList.toggle('hidden', moving || !(m === 'cockpit' || m === 'overview' || m === 'focus'));
    backBtn.classList.toggle('hidden', m !== 'focus');
    focusName.textContent = m === 'focus' && focused ? focused.def.name : travel.phase === 'orbit' && travel.target ? `${travel.target.def.name} orbit` : '';
    card.classList.toggle('hidden', moving || !(inCockpit && destination) || (travel.phase === 'orbit' && travel.target === destination));
    travelHud.classList.toggle('hidden', !moving);
    skipBtn.classList.toggle('hidden', !moving);
    if (m !== 'focus' && cutaway.planet) closeInside(true);
    refreshInfo(m);
    hint.textContent = moving
      ? 'Drag to look around · Skip to arrive now'
      : inCockpit
      ? 'Drag to look around · Tap a planet on the holo-map to set a course'
      : m === 'focus'
        ? 'Drag to rotate · Scroll / pinch to zoom'
      : m === 'overview'
        ? 'Drag to orbit · Scroll / pinch to zoom · Click a planet'
        : '';
    if (!inCockpit) holoLabel.classList.add('hidden');
  }

  // ---------------------------------------------------------------- destination card
  function factRows(p: Planet): [string, string][] {
    const f = p.def.facts;
    const day = Math.abs(f.dayHours) >= 48 ? `${fmt(Math.abs(f.dayHours) / 24)} Earth days` : `${fmt(Math.abs(f.dayHours))} h`;
    return [
      ['Diameter', `${fmt(f.diameterKm)} km`],
      ['From the Sun', `${fmt(f.distanceAU)} AU`],
      ['Day', `${day}${f.dayHours < 0 ? ' (retrograde)' : ''}`],
      ['Year', f.yearDays >= 1000 ? `${fmt(f.yearDays / 365.25)} Earth years` : `${fmt(f.yearDays)} days`],
      ['Moons', String(f.moons)],
    ];
  }
  const dl = (rows: [string, string][]) => rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');

  // ---------------------------------------------------------------- planet info panel + cutaway
  /** The planet we are "at": focused from outside, or orbiting in the cockpit. */
  function infoPlanet(m = mode): Planet | null {
    if (m === 'focus') return focused;
    if (m === 'cockpit' && travel.phase === 'orbit') return travel.target;
    return null;
  }
  let infoShown: Planet | null = null;
  let infoMode: Mode | null = null;
  function setCollapsed(c: boolean) {
    infoPanel.classList.toggle('collapsed', c);
    infoToggle.textContent = c ? '+' : '–';
    infoToggle.setAttribute('aria-expanded', String(!c));
  }
  function refreshInfo(m = mode) {
    const p = infoPlanet(m);
    infoPanel.classList.toggle('hidden', !p);
    if (!p) {
      infoShown = null;
      return;
    }
    if (p !== infoShown) {
      const info = PLANET_INFO[p.def.id];
      $('info-type').textContent = p.def.facts.type;
      $('info-name').textContent = p.def.name;
      $('info-summary').textContent = info.summary;
      const rows = factRows(p);
      rows.splice(1, 0, ['Gravity', info.gravity], ['Temperature', info.temperature]);
      $('info-facts').innerHTML = dl(rows);
      $('info-did').textContent = info.fact;
      infoShown = p;
    }
    if (m !== infoMode) setCollapsed(m === 'cockpit' || narrow());
    infoMode = m;
    const open = cutaway.planet === p && cutaway.active;
    insideBtn.textContent = open ? 'Close cutaway' : 'Explore inside';
    insideBtn.classList.toggle('active', open);
  }
  infoToggle.addEventListener('click', () => setCollapsed(!infoPanel.classList.contains('collapsed')));

  let pushOut = 0;
  function openInside(p: Planet) {
    const layers = PLANET_INFO[p.def.id].layers;
    cutaway.open(p, layers, camera.position);
    layerLabels.show(layers);
    controls.minDistance = p.def.radius * 2.2;
    pushOut = 1.8;
    if (narrow()) setCollapsed(true);
    refreshInfo();
  }
  function closeInside(immediate = false) {
    const p = cutaway.planet;
    cutaway.close(immediate);
    if (immediate) layerLabels.hide();
    if (p) controls.minDistance = p.def.radius * 1.25;
    refreshInfo();
  }
  insideBtn.addEventListener('click', () => {
    const p = infoPlanet();
    if (!p) return;
    if (cutaway.planet === p && cutaway.active) closeInside();
    else if (mode === 'cockpit') toOutside(() => openInside(p));
    else if (mode === 'focus') openInside(p);
  });

  function selectDestination(p: Planet | null) {
    destination = p;
    ship.holo.selectedIndex = p ? system.planets.indexOf(p) : -1;
    if (!p) {
      card.classList.add('hidden');
      return;
    }
    $('dest-name').textContent = p.def.name;
    $('dest-type').textContent = p.def.facts.type;
    $('dest-facts').innerHTML = dl(factRows(p));
    card.classList.toggle('hidden', mode !== 'cockpit');
  }
  $('dest-clear').addEventListener('click', () => selectDestination(null));
  $('dest-engage').addEventListener('click', () => {
    if (!destination || travel.travelling || mode !== 'cockpit') return;
    if (travel.phase === 'orbit' && travel.target === destination) {
      toast(`Already in orbit around ${destination.def.name}.`);
      return;
    }
    destination.loadHighRes();
    travel.start(destination);
    $('travel-dest').textContent = destination.def.name;
    $('travel-status').textContent = 'Spooling warp drive';
    setMode(mode);
    skipBtn.focus({ preventScroll: true });
  });
  travel.onWarpStart = () => {
    flash(0.7);
    $('travel-status').textContent = 'Warp';
  };
  travel.onDropOut = () => {
    flash(0.45);
    $('travel-status').textContent = 'Dropping out of warp';
  };
  travel.onArrive = (p) => {
    setMode(mode);
    toast(`Arrived in orbit around ${p.def.name}.`);
  };
  function skipTravel() {
    if (!travel.travelling) return;
    flash(0.8);
    travel.skip();
  }
  skipBtn.addEventListener('click', skipTravel);

  // ---------------------------------------------------------------- launch flight
  // Phase A: deep space -> behind the parked ship. Phase B: swoop over the hull, through the canopy, into the seat.
  const flight = {
    phase: 'A' as 'A' | 'B',
    t: 0,
    durA: q.reducedMotion ? 1.4 : 5.2,
    durB: q.reducedMotion ? 1.2 : 3.8,
    curveA: new THREE.CatmullRomCurve3(),
    curveB: new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 55, 260),
      new THREE.Vector3(0, 16, 60),
      new THREE.Vector3(0, 5.2, 9),
      new THREE.Vector3(0, 3.0, 0.2),
      new THREE.Vector3(0, 2.4, -2.2),
      HEAD.clone(),
    ]),
    lookFrom: new THREE.Vector3(),
  };

  launchBtn.addEventListener('click', () => {
    if (mode !== 'landing') return;
    mode = 'launching';
    flight.phase = 'A';
    flight.t = 0;
    flight.lookFrom.copy(currentLook);
    const end = ship.toWorld(new THREE.Vector3(0, 55, 260));
    flight.curveA = new THREE.CatmullRomCurve3([
      camera.position.clone(),
      new THREE.Vector3(-260, 300, 1750),
      new THREE.Vector3(SHIP_POS.x - 60, SHIP_POS.y + 140, SHIP_POS.z + 700),
      end,
    ]);
    landing.classList.add('leaving');
    setTimeout(() => landing.classList.add('hidden'), 1200);
  });

  // ---------------------------------------------------------------- camera transitions
  const currentLook = LANDING_LOOK.clone();
  const tween = {
    t: 0,
    duration: 2.4,
    fromPos: new THREE.Vector3(),
    fromLook: new THREE.Vector3(),
    fromQuat: new THREE.Quaternion(),
    toPos: () => new THREE.Vector3(),
    toLook: () => new THREE.Vector3(),
    toQuat: null as null | (() => THREE.Quaternion),
    done: () => {},
  };

  function startTween(
    toPos: () => THREE.Vector3,
    toLook: () => THREE.Vector3,
    done: () => void,
    duration = 2.4,
    toQuat: null | (() => THREE.Quaternion) = null,
  ) {
    tween.t = 0;
    tween.duration = q.reducedMotion ? Math.min(duration, 0.8) : duration;
    tween.fromPos.copy(camera.position);
    tween.fromLook.copy(camera.position).add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(camera.position.distanceTo(toLook())));
    tween.fromQuat.copy(camera.quaternion);
    tween.toPos = toPos;
    tween.toLook = toLook;
    tween.toQuat = toQuat;
    tween.done = done;
    controls.enabled = false;
    setMode('transition');
  }

  /** A viewpoint offset that shows the planet with a visible terminator, slightly from above. */
  function viewOffset(p: Planet) {
    const toSun = p.worldPos.clone().negate().normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(toSun).normalize();
    const dist = p.def.radius * (p.def.rings ? 5.2 : 3.6);
    return toSun.multiplyScalar(0.45).addScaledVector(side, 0.9).add(new THREE.Vector3(0, 0.28, 0)).normalize().multiplyScalar(dist);
  }

  const lastPlanetPos = new THREE.Vector3();
  let followShip = false;
  const lastShipPos = new THREE.Vector3();
  function focusPlanet(p: Planet) {
    if (mode !== 'overview' && mode !== 'focus') return;
    if (focused === p && mode === 'focus') return;
    focused = p;
    followShip = false;
    p.loadHighRes();
    const offset = viewOffset(p);
    startTween(() => p.worldPos.clone().add(offset), () => p.worldPos.clone(), () => enterFocus(p));
  }

  function enterFocus(p: Planet) {
    focused = p;
    followShip = false;
    setMode('focus');
    controls.target.copy(p.worldPos);
    controls.minDistance = p.def.radius * 1.25;
    controls.maxDistance = p.def.radius * 40;
    controls.enabled = true;
    lastPlanetPos.copy(p.worldPos);
  }

  function toOverview() {
    if (mode !== 'focus') return;
    focused = null;
    followShip = false;
    startTween(() => OVERVIEW_POS.clone(), () => OVERVIEW_LOOK.clone(), () => {
      setMode('overview');
      controls.target.copy(OVERVIEW_LOOK);
      controls.minDistance = 0.4;
      controls.maxDistance = 2600;
      controls.enabled = true;
    }, 2.8);
  }
  backBtn.addEventListener('click', toOverview);

  /**
   * Leave the seat. In orbit: a view over the ship's shoulder that orbits the planet.
   * Elsewhere: chase camera behind the ship, free orbit.
   */
  function toOutside(then?: () => void) {
    if (mode !== 'cockpit') return;
    focused = null;
    holoLabel.classList.add('hidden');
    const p = travel.phase === 'orbit' ? travel.target : null;
    if (p) {
      p.loadHighRes();
      startTween(
        () => {
          const out = ship.position.clone().sub(p.worldPos).normalize();
          return ship.position.clone().addScaledVector(out, p.def.radius * 1.4).add(new THREE.Vector3(0, p.def.radius * 0.55, 0));
        },
        () => p.worldPos.clone(),
        () => {
          enterFocus(p);
          then?.();
        },
        2.4,
      );
      return;
    }
    startTween(
      () => ship.toWorld(new THREE.Vector3(16, 9, 30)),
      () => ship.position.clone(),
      () => {
        setMode('overview');
        followShip = true;
        lastShipPos.copy(ship.position);
        controls.target.copy(ship.position);
        controls.minDistance = 0.4;
        controls.maxDistance = 2600;
        controls.enabled = true;
      },
      2.2,
    );
  }

  /** Back into the seat. */
  function toCockpit() {
    if (mode !== 'overview' && mode !== 'focus') return;
    focused = null;
    const headPos = new THREE.Vector3(), headQuat = new THREE.Quaternion();
    startTween(
      () => (ship.headPose(0, HEAD_PITCH, headPos, headQuat), headPos.clone()),
      () => ship.toWorld(HEAD.clone().add(new THREE.Vector3(0, -2, -10))),
      () => {
        look.reset(0, HEAD_PITCH);
        setMode('cockpit');
      },
      camera.position.distanceTo(ship.position) > 100 ? 3.6 : 2.4,
      () => (ship.headPose(0, HEAD_PITCH, headPos, headQuat), headQuat.clone()),
    );
  }
  viewBtn.addEventListener('click', () => (mode === 'cockpit' ? toOutside() : toCockpit()));
  window.addEventListener('resize', () => refreshInfo());

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (travel.travelling) skipTravel();
      else if (mode === 'focus' && cutaway.active) closeInside();
      else if (mode === 'focus') toOverview();
      else if (mode === 'cockpit' && destination) selectDestination(null);
    }
    if ((e.key === 'v' || e.key === 'V') && !e.repeat) viewBtn.click();
  });

  // ---------------------------------------------------------------- picking
  let downAt = { x: 0, y: 0, t: 0 };
  canvas.addEventListener('pointerdown', (e) => {
    downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (mode === 'cockpit') document.body.classList.add('grabbing');
  });
  window.addEventListener('pointerup', () => document.body.classList.remove('grabbing'));
  canvas.addEventListener('pointerup', (e) => {
    if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 8 || performance.now() - downAt.t > 500) return;
    if (mode === 'cockpit') {
      if (travel.travelling) return;
      const i = pickHolo(e.clientX, e.clientY);
      if (i >= 0) {
        selectDestination(system.planets[i]);
        system.planets[i].loadHighRes();
      }
      return;
    }
    if (mode !== 'overview' && mode !== 'focus') return;
    const hit = pickPlanet(e.clientX, e.clientY);
    if (hit) focusPlanet(hit);
  });
  let hoverIndex = -1;
  canvas.addEventListener('pointermove', (e) => {
    if (mode !== 'cockpit' || e.pointerType !== 'mouse' || e.buttons) return;
    hoverIndex = pickHolo(e.clientX, e.clientY);
    ship.holo.setHover(hoverIndex);
    document.body.classList.toggle('can-hover-holo', hoverIndex >= 0);
  });

  const raycaster = new THREE.Raycaster();
  function pickHolo(x: number, y: number) {
    raycaster.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), ship.camera);
    const hits = raycaster.intersectObjects(ship.holo.hitTargets, false);
    return hits.length ? ship.holo.indexOfHit(hits[0].object) : -1;
  }

  const v = new THREE.Vector3();
  function pickPlanet(x: number, y: number): Planet | null {
    const pxPerUnit = innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    let best: Planet | null = null;
    let bestDist = Infinity;
    for (const p of system.planets) {
      v.copy(p.worldPos).project(camera);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * innerWidth;
      const sy = (-v.y * 0.5 + 0.5) * innerHeight;
      const d = camera.position.distanceTo(p.worldPos);
      const r = Math.max((p.def.radius / d) * pxPerUnit * (p.def.rings ? 2.2 : 1.1), 22);
      if (Math.hypot(sx - x, sy - y) < r && d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- fps (add ?fps to the URL)
  const fpsEl = new URLSearchParams(location.search).has('fps') ? document.createElement('div') : null;
  if (fpsEl) {
    fpsEl.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99;font:12px monospace;color:#7fd8ff;background:#0008;padding:4px 6px;border-radius:4px';
    document.body.appendChild(fpsEl);
  }
  let fpsFrames = 0, fpsTime = 0;

  // ---------------------------------------------------------------- loop
  const clock = new THREE.Timer();
  let orbitFade = 0;
  const yearsPerSecond = q.reducedMotion ? 0.0015 : 0.004;
  const tmpQ = new THREE.Quaternion();
  const tmpM = new THREE.Matrix4();
  const headPos = new THREE.Vector3();
  const headQuat = new THREE.Quaternion();
  const zero = new THREE.Vector2();
  const layerAnchors: THREE.Vector3[] = [];

  gl.setAnimationLoop(() => {
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    const time = clock.getElapsed();
    pointerSmooth.lerp(pointer, damp(3, dt));

    system.update(time, dt, yearsPerSecond, renderer.dpr);
    travel.update(dt);
    cutaway.update(dt, time, system.sun.group.position);
    ship.setEngines(travel.spool, travel.warp, time);
    const destDist = destination ? auVector(destination.worldPos).distanceTo(auVector(ship.position)) : null;
    const status =
      travel.phase === 'align' ? 'SPOOLING'
      : travel.phase === 'warp' ? 'WARP'
      : travel.phase === 'arrive' ? 'ARRIVING'
      : destination && !(travel.phase === 'orbit' && travel.target === destination) ? 'READY'
      : travel.phase === 'orbit' ? 'ORBIT' : 'PARKED';
    ship.update(dt, time, system.sun.group.position, {
      target: destination?.def.name ?? null, targetDistanceAU: destDist, time, status,
      progress: travel.travelling ? travel.progress : null,
    }, q.reducedMotion);
    if (travel.travelling) {
      $('travel-fill').style.width = `${(travel.progress * 100).toFixed(1)}%`;
      $('travel-eta').textContent = `ETA ${travel.eta.toFixed(1)} s`;
    }

    // lazy high-res textures when the camera gets close
    for (const p of system.planets) {
      if (!p.hiResLoaded && camera.position.distanceTo(p.worldPos) < p.def.radius * 30) p.loadHighRes();
    }

    if (mode === 'landing') {
      const drift = q.reducedMotion ? 0 : 1;
      camera.position.set(LANDING_POS.x + Math.sin(time * 0.07) * 18 * drift, LANDING_POS.y + Math.sin(time * 0.05) * 10 * drift, LANDING_POS.z);
      currentLook.copy(LANDING_LOOK).add(new THREE.Vector3(pointerSmooth.x * 120 * drift, pointerSmooth.y * 70 * drift, 0));
      camera.lookAt(currentLook);
    } else if (mode === 'launching') {
      if (flight.phase === 'A') {
        flight.t += dt / flight.durA;
        const k = easeInOutCubic(clamp01(flight.t));
        camera.position.copy(flight.curveA.getPointAt(Math.min(k, 0.9999))); // getPointAt(1) can overshoot by float error
        currentLook.lerpVectors(flight.lookFrom, ship.position, easeInOutCubic(clamp01(flight.t * 1.3)));
        camera.lookAt(currentLook);
        if (!q.reducedMotion) {
          const speed = Math.sin(Math.PI * k);
          camera.fov = 50 + speed * 14;
          camera.updateProjectionMatrix();
          stars.uniforms.uStretch.value = speed * 0.6;
        }
        if (flight.t >= 1) {
          flight.phase = 'B';
          flight.t = 0;
          camera.fov = 50;
          camera.updateProjectionMatrix();
          stars.uniforms.uStretch.value = 0;
        }
      } else {
        flight.t += dt / flight.durB;
        const k = THREE.MathUtils.smootherstep(clamp01(flight.t), 0, 1);
        const local = flight.curveB.getPointAt(Math.min(k, 0.9999));
        ship.toWorld(local, camera.position);
        // look at the canopy, then settle into the pilot's view
        const lookTarget = ship.toWorld(new THREE.Vector3(0, 1.6, -6));
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(ship.quaternion);
        tmpQ.setFromRotationMatrix(tmpM.lookAt(camera.position, lookTarget, up));
        ship.headPose(0, HEAD_PITCH, headPos, headQuat);
        camera.quaternion.copy(tmpQ).slerp(headQuat, THREE.MathUtils.smoothstep(k, 0.45, 0.97));
        if (flight.t >= 1) {
          look.reset(0, HEAD_PITCH);
          hud.classList.remove('hidden');
          setMode('cockpit');
          toast('Welcome aboard. Drag to look around.');
        }
      }
    } else if (mode === 'cockpit') {
      look.update(dt);
      const offset = new THREE.Vector3();
      if (!q.reducedMotion) {
        offset.y = Math.sin(time * 1.1) * 0.004;
        // engine rumble while spooling, harder buffeting in warp
        const s = travel.spool * 0.003 + travel.warp * 0.009;
        offset.x += s * (Math.sin(time * 47) + 0.5 * Math.sin(time * 83));
        offset.y += s * (Math.sin(time * 53 + 1) + 0.5 * Math.sin(time * 71));
      }
      ship.headPose(look.yaw, look.pitch, camera.position, camera.quaternion, offset);
    } else if (mode === 'transition') {
      tween.t += dt / tween.duration;
      const k = easeInOutCubic(clamp01(tween.t));
      camera.position.lerpVectors(tween.fromPos, tween.toPos(), k);
      controls.target.lerpVectors(tween.fromLook, tween.toLook(), easeInOutCubic(clamp01(tween.t * 1.3)));
      tmpQ.setFromRotationMatrix(tmpM.lookAt(camera.position, controls.target, camera.up));
      // start from the current orientation (no snap), end on the exact target orientation if given
      camera.quaternion.copy(tween.fromQuat).slerp(tmpQ, THREE.MathUtils.smoothstep(tween.t, 0, 0.35));
      if (tween.toQuat) camera.quaternion.slerp(tween.toQuat(), THREE.MathUtils.smoothstep(tween.t, 0.6, 1));
      if (tween.t >= 1) tween.done();
    } else if (mode === 'focus' && focused) {
      // ride along with the planet as it orbits
      camera.position.add(focused.worldPos.clone().sub(lastPlanetPos));
      controls.target.copy(focused.worldPos);
      lastPlanetPos.copy(focused.worldPos);
      // back off a little when the planet opens, so the whole cut is in view
      if (pushOut > 0 && cutaway.planet === focused) {
        pushOut -= dt;
        const off = camera.position.clone().sub(focused.worldPos);
        // fit the planet to ~70% of the height and ~62% of the width (portrait phones need more distance)
        const tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
        const want = focused.def.radius / Math.min(0.7 * tanV, 0.62 * tanV * camera.aspect);
        const d = off.length();
        if (d < want) camera.position.copy(focused.worldPos).addScaledVector(off.normalize(), d + (want - d) * damp(2.5, dt));
      }
    } else if (mode === 'overview' && followShip) {
      // ride along with the ship (it moves while in orbit)
      const d = ship.position.clone().sub(lastShipPos);
      camera.position.add(d);
      controls.target.add(d);
      lastShipPos.copy(ship.position);
    }

    // warp: wider field of view, stretched stars, streak tunnel
    if (mode !== 'launching') {
      const fov = 50 + (q.reducedMotion ? 0 : travel.warp * 20 + travel.spool * 2);
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      stars.uniforms.uStretch.value = travel.warp * 1.5;
    }
    warpFx.update(dt, camera, ship.quaternion, travel.warp, travel.streakSpeed);

    const idle = (performance.now() - lastInput) / 1000;
    controls.autoRotate = !q.reducedMotion && idle > 7 && (mode === 'overview' || mode === 'focus');
    controls.autoRotateSpeed = mode === 'focus' ? 0.35 : 0.2;
    if (controls.enabled && (mode === 'overview' || mode === 'focus')) controls.update(dt);

    // orbit lines: visible from outside, faint from the cockpit, dim while focused
    const orbitTarget = mode === 'overview' ? 1 : mode === 'cockpit' ? 0.35 : mode === 'focus' ? 0.08 : mode === 'transition' ? 0.5 : 0;
    orbitFade += (orbitTarget - orbitFade) * damp(2, dt);
    system.setOrbitOpacity(orbitFade * 0.22);

    stars.update(camera, time, mode === 'landing' ? pointerSmooth : zero, renderer.dpr);
    nebula.update(camera);
    labels.update(camera, (i) => mode === 'focus' && i > 0 && system.planets[i - 1] === focused);
    if (cutaway.planet) {
      layerLabels.update(camera, cutaway.anchors(camera.position, layerAnchors), mode === 'focus' ? THREE.MathUtils.smoothstep(cutaway.amount, 0.55, 1) : 0);
    }

    // ship pass: only when the ship can matter on screen
    ship.syncCamera(camera);
    renderer.overlayEnabled = mode === 'cockpit' || mode === 'launching' || ship.distanceTo(camera.position) < 120;

    // holo label (hovered planet, else the destination)
    if (mode === 'cockpit') {
      const li = hoverIndex >= 0 ? hoverIndex : ship.holo.selectedIndex;
      if (li >= 0) {
        const a = ship.holo.anchor(li).project(ship.camera);
        if (a.z < 1) {
          holoLabel.textContent = system.planets[li].def.name;
          holoLabel.classList.remove('hidden');
          holoLabel.classList.toggle('selected', li === ship.holo.selectedIndex);
          holoLabel.style.transform = `translate(-50%, -100%) translate(${((a.x * 0.5 + 0.5) * innerWidth).toFixed(1)}px, ${((-a.y * 0.5 + 0.5) * innerHeight - 14).toFixed(1)}px)`;
        } else holoLabel.classList.add('hidden');
      } else holoLabel.classList.add('hidden');
    }

    meteors.update(dt, camera, !q.reducedMotion && mode !== 'transition');
    const occluders = system.planets.map((p) => ({ c: p.worldPos, r: p.def.radius }));
    flare.update(camera, system.sun.group.position, SUN_RADIUS, occluders, dt);

    renderer.render(dt, flare.visible ? flare : undefined);

    if (fpsEl) {
      fpsFrames++;
      fpsTime += dt;
      if (fpsTime > 0.5) {
        fpsEl.textContent = `${Math.round(fpsFrames / fpsTime)} fps · ${q.tier} · ${gl.info.render.calls} draws`;
        fpsFrames = 0;
        fpsTime = 0;
      }
    }
  });

  await nextFrame();
  await nextFrame();
  loading.done();
  landing.classList.remove('hidden');
  launchBtn.focus({ preventScroll: true });
  setMode('landing');
  hud.classList.add('hidden');

  // expose for debugging in the console
  Object.assign(window, { __space: { scene, camera, controls, system, ship, renderer, missing, look, travel, warpFx, cutaway, mode: () => mode } });
}

main().catch((err) => {
  console.error(err);
  new Loading().error('Something went wrong while starting. Please reload.');
});

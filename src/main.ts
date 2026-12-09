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
import { PLANET_INFO, DIVE_LINES } from './scene/planetInfo';
import { Dive } from './explore/Dive';
import { InteriorView } from './explore/InteriorView';
import { Hazards, type FieldKind } from './action/Hazards';
import { Pilot } from './pilot/Pilot';
import { PilotControls } from './pilot/PilotControls';
import { SpaceDust } from './scene/SpaceDust';
import { SHIP_SCALE } from './ship/Ship';

type Mode = 'loading' | 'landing' | 'launching' | 'cockpit' | 'overview' | 'transition' | 'focus' | 'chase' | 'dive';
type Experience = 'watch' | 'pilot';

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
  ship.screens.update(0, { target: null, targetDistanceAU: null, time: 0, status: 'PARKED', progress: null, contacts: 0, shield: 1 }, true);
  const hazards = new Hazards(q.reducedMotion);
  ship.scene.add(hazards.group);
  const pilot = new Pilot();
  const dust = new SpaceDust(q.isMobile ? 300 : 700);
  scene.add(dust.points);
  const dive = new Dive(q.reducedMotion);
  const interior = new InteriorView(q.isMobile ? 250 : 600);
  scene.add(interior.group);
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
  const diveBtn = $<HTMLButtonElement>('btn-dive');
  const diveHud = $('dive-hud');
  const diveMeter = $('dive-meter');
  const diveActions = $('dive-actions');
  const layerLabels = new LayerLabels($('layers'));
  const narrow = () => innerWidth < 640;
  const isTouch = matchMedia('(pointer: coarse)').matches;
  const controlsUi = new PilotControls(document.body, isTouch);
  const alertEl = $('alert');
  const combatHud = $('combat-hud');
  const hitFlash = $('hit-flash');
  const pilotHelp = $('pilot-help');

  // ---------------------------------------------------------------- watch / pilot
  let experience: Experience = localStorage.getItem('voyager-mode') === 'pilot' ? 'pilot' : 'watch';
  function setExperience(x: Experience, announce = false) {
    experience = x;
    try { localStorage.setItem('voyager-mode', x); } catch { /* private mode */ }
    document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === x)));
    if (x === 'watch') {
      pilot.active = false;
      pilotHelp.classList.add('hidden');
      if (mode === 'chase') toCockpit();
    }
    if (announce) {
      if (x === 'pilot') showPilotHelp();
      else toast('Watch mode: sit back, the ship flies and defends itself.');
    }
    if (mode !== 'landing' && mode !== 'loading') setMode(mode);
  }
  document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => setExperience(b.dataset.mode as Experience, mode !== 'landing')),
  );
  let helpTimer = 0;
  function showPilotHelp() {
    pilotHelp.classList.remove('hidden');
    clearTimeout(helpTimer);
    helpTimer = window.setTimeout(() => pilotHelp.classList.add('hidden'), 14000);
  }
  $('pilot-help-close').addEventListener('click', () => pilotHelp.classList.add('hidden'));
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
    look.enabled = inCockpit || m === 'dive';
    diveHud.classList.toggle('hidden', m !== 'dive');
    diveMeter.classList.toggle('hidden', m !== 'dive');
    diveActions.classList.toggle('hidden', m !== 'dive');
    labels.visible = m === 'overview' || m === 'focus' || m === 'chase';
    viewBtn.textContent = inCockpit ? (experience === 'pilot' ? 'Chase view' : 'Outside view') : 'Cockpit';
    viewBtn.classList.toggle('hidden', moving || !(m === 'cockpit' || m === 'overview' || m === 'focus' || m === 'chase'));
    backBtn.classList.toggle('hidden', m !== 'focus');
    focusName.textContent = m === 'dive' ? '' : m === 'focus' && focused ? focused.def.name : travel.phase === 'orbit' && travel.target ? `${travel.target.def.name} orbit` : '';
    card.classList.toggle('hidden', moving || !(inCockpit && destination) || (travel.phase === 'orbit' && travel.target === destination));
    travelHud.classList.toggle('hidden', !moving);
    skipBtn.classList.toggle('hidden', !moving);
    if (m !== 'focus' && cutaway.planet) closeInside(true);
    refreshInfo(m);
    const pilotHint = isTouch ? 'Stick to steer · THRUST to fly · FIRE to shoot' : 'W/S thrust · A/D turn · ↑↓ pitch · Shift boost · Click or Space to fire';
    hint.textContent = m === 'dive'
      ? 'Drag to look around'
      : moving
      ? 'Drag to look around · Skip to arrive now'
      : m === 'chase'
      ? pilotHint
      : inCockpit && experience === 'pilot'
      ? `${pilotHint} · Holo-map to warp`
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
    insideBtn.textContent = open ? 'Close cutaway' : 'Cutaway view';
    // diving needs the ship: available while orbiting this planet
    diveBtn.classList.toggle('hidden', !(travel.phase === 'orbit' && travel.target === p));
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

  // ---------------------------------------------------------------- dive to the core
  const fmtPressure = (gpa: number) => {
    const atm = gpa * 9869.2;
    if (atm < 10) return `${atm.toFixed(atm < 0.1 ? 3 : 1)} atm`;
    if (atm < 1e4) return `${fmt(Math.round(atm))} atm`;
    if (atm < 1e6) return `${fmt(Math.round(atm / 1000))} thousand atm`;
    return `${(atm / 1e6).toFixed(1)} million atm`;
  };
  function startDive(p: Planet) {
    if (dive.active || !(travel.phase === 'orbit' && travel.target === p)) return;
    if (cutaway.planet) closeInside(true);
    pilot.active = false;
    travel.suspended = true;
    p.loadHighRes();
    dive.start(p, ship.position, ship.baseQuaternion);
    $('dive-planet').textContent = `${p.def.name} · Entry`;
    $('dive-layer').textContent = p.def.radius > 4 ? 'Into the clouds' : 'Atmospheric entry';
    $('dive-detail').textContent = 'Hold on. The air ahead is turning to fire.';
    $('dive-segs').innerHTML = dive.layers.map((l) => `<div style="background:#${new THREE.Color(l.color).getHexString()}"></div>`).join('');
    $('dive-skip').classList.remove('hidden');
    $('dive-return').textContent = 'Abort';
    setMode('dive');
  }
  diveBtn.addEventListener('click', () => {
    const p = infoPlanet();
    if (!p) return;
    if (mode === 'focus') toCockpit(() => startDive(p));
    else if (mode === 'cockpit') startDive(p);
  });
  $('dive-skip').addEventListener('click', () => dive.skipToCore());
  $('dive-return').addEventListener('click', () => dive.ascend());
  dive.onSurface = () => flash(0.9);
  dive.onLayer = (i) => {
    if (i > 0) flash(0.3);
    const l = dive.layers[i];
    const h = $('dive-layer');
    h.textContent = l.name;
    h.classList.remove('pop');
    void h.offsetWidth;
    h.classList.add('pop');
    $('dive-planet').textContent = `${dive.planet!.def.name} · Layer ${i + 1} of ${dive.layers.length}`;
    $('dive-detail').textContent = `${l.detail}. ${DIVE_LINES[dive.data[i].kind]}`;
    $('dive-return').textContent = 'Return to orbit';
  };
  dive.onCore = () => {
    flash(0.6);
    const p = dive.planet!;
    const h = $('dive-layer');
    h.textContent = `Centre of ${p.def.name}`;
    h.classList.remove('pop');
    void h.offsetWidth;
    h.classList.add('pop');
    $('dive-planet').textContent = `${p.def.name} · You made it`;
    $('dive-detail').textContent = `${fmt(p.def.facts.diameterKm / 2)} km below the ${p.def.radius > 4 ? 'cloud tops' : 'surface'}, at the very centre of ${p.def.name}. ${PLANET_INFO[p.def.id].fact}`;
    $('dive-skip').classList.add('hidden');
    $('dive-return').textContent = 'Return to orbit';
  };
  dive.onExit = () => {
    flash(0.9);
    travel.suspended = false;
    const p = dive.planet;
    setMode('cockpit');
    if (p) toast(`Back in orbit around ${p.def.name}.`);
  };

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
    pilot.active = false;
    travel.start(destination);
    $('travel-dest').textContent = destination.def.name;
    $('travel-status').textContent = 'Spooling warp drive';
    setMode(mode);
    skipBtn.focus({ preventScroll: true });
  });
  travel.onEncounter = (kind) => {
    flash(0.5);
    $('travel-status').textContent = kind === 'belt' ? 'Asteroid field · shields up' : 'Rogue asteroids · shields up';
    toast(experience === 'pilot' ? (isTouch ? 'Asteroids ahead! Hold FIRE to shoot.' : 'Asteroids ahead! Click or hold Space to fire.') : 'Asteroids ahead! Turrets engaged.');
  };
  travel.onEncounterEnd = () => {
    $('travel-status').textContent = 'Re-engaging warp';
  };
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
  /** Pilot mode: third-person camera behind the ship. */
  const CHASE_OFFSET = new THREE.Vector3(0, 6.5, 26);
  const CHASE_LOOK = new THREE.Vector3(0, 2, -60);
  const chaseQuat = new THREE.Quaternion();
  function chasePose(outPos: THREE.Vector3, outQuat: THREE.Quaternion, q: THREE.Quaternion) {
    const S = SHIP_SCALE;
    const back = CHASE_OFFSET.clone();
    back.z += pilot.boostLevel * 10;
    outPos.copy(back).multiplyScalar(S).applyQuaternion(q).add(ship.position);
    const look = CHASE_LOOK.clone().multiplyScalar(S).applyQuaternion(q).add(ship.position);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    outQuat.setFromRotationMatrix(new THREE.Matrix4().lookAt(outPos, look, up));
  }
  function toChase() {
    if (mode !== 'cockpit') return;
    holoLabel.classList.add('hidden');
    chaseQuat.copy(ship.quaternion);
    const p = new THREE.Vector3(), qq = new THREE.Quaternion();
    startTween(
      () => (chasePose(p, qq, ship.quaternion), p.clone()),
      () => CHASE_LOOK.clone().multiplyScalar(SHIP_SCALE).applyQuaternion(ship.quaternion).add(ship.position),
      () => setMode('chase'),
      1.6,
      () => (chasePose(p, qq, ship.quaternion), qq.clone()),
    );
  }

  function toCockpit(then?: () => void) {
    if (mode !== 'overview' && mode !== 'focus' && mode !== 'chase') return;
    focused = null;
    const headPos = new THREE.Vector3(), headQuat = new THREE.Quaternion();
    startTween(
      () => (ship.headPose(0, HEAD_PITCH, headPos, headQuat), headPos.clone()),
      () => ship.toWorld(HEAD.clone().add(new THREE.Vector3(0, -2, -10))),
      () => {
        look.reset(0, HEAD_PITCH);
        setMode('cockpit');
        then?.();
      },
      camera.position.distanceTo(ship.position) > 100 ? 3.6 : 2.4,
      () => (ship.headPose(0, HEAD_PITCH, headPos, headQuat), headQuat.clone()),
    );
  }
  viewBtn.addEventListener('click', () => (mode === 'cockpit' ? (experience === 'pilot' ? toChase() : toOutside()) : toCockpit()));
  window.addEventListener('resize', () => refreshInfo());

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (dive.active) dive.ascend();
      else if (travel.travelling) skipTravel();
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
    if (mode === 'cockpit' || mode === 'chase') {
      if (mode === 'cockpit' && !travel.travelling) {
        const i = pickHolo(e.clientX, e.clientY);
        if (i >= 0) {
          selectDestination(system.planets[i]);
          system.planets[i].loadHighRes();
          return;
        }
      }
      if (canShoot()) fireAt(e.clientX, e.clientY);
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
  /** Pilot mode: you shoot (free flight, or during an encounter). */
  function canShoot() {
    return experience === 'pilot' && (mode === 'cockpit' || mode === 'chase') && (!travel.travelling || travel.phase === 'encounter');
  }
  let lastShot = 0;
  function fireAt(x: number, y: number) {
    const now = performance.now();
    if (now - lastShot < 110) return;
    lastShot = now;
    raycaster.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1), ship.camera);
    hazards.fire(raycaster.ray.origin.clone(), raycaster.ray.direction.clone());
  }
  function fireAuto() {
    const now = performance.now();
    if (now - lastShot < 140) return;
    lastShot = now;
    const origin = ship.camera.position.clone();
    const t = hazards.nearestThreat(0.7, 1200);
    const dir = t ? t.sub(origin).normalize() : new THREE.Vector3(0, 0, -1).applyQuaternion(ship.camera.quaternion);
    hazards.fire(origin, dir);
  }
  let mouseX = innerWidth / 2, mouseY = innerHeight / 2;
  window.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { mouseX = e.clientX; mouseY = e.clientY; } });

  // impacts: shake, red flash
  let impactShake = 0;
  hazards.onImpact = (s) => {
    impactShake = Math.max(impactShake, s);
    hitFlash.style.transition = 'none';
    hitFlash.style.opacity = String(Math.min(1, 0.4 + s * 0.6) * (q.reducedMotion ? 0.5 : 1));
    void hitFlash.offsetWidth;
    hitFlash.style.transition = 'opacity 0.7s ease-out';
    hitFlash.style.opacity = '0';
    if (hazards.shield <= 0.01) toast('Shields down! Hull taking hits.');
  };
  const obstacles = [{ c: system.sun.group.position, r: SUN_RADIUS }, ...system.planets.map((p) => ({ c: p.worldPos, r: p.def.radius * (p.def.rings ? 1.05 : 1) }))];
  let rogueClock = 0;
  let nextRogue = 35 + Math.random() * 30;
  let rogueLeft = 0;
  let flyingUi = false;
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
    dive.update(dt);
    if (dive.phase === 'entry') ship.setPose(dive.pos, dive.quat);

    // ---- free flight (pilot mode)
    const canFly = experience === 'pilot' && (mode === 'cockpit' || mode === 'chase') && !travel.travelling;
    controlsUi.enabled = canFly || canShoot();
    controlsUi.update();
    if (canFly && !pilot.active && controlsUi.anyInput) {
      if (travel.phase === 'orbit') {
        travel.release();
        setMode(mode);
      }
      pilot.takeControl(ship.position, ship.baseQuaternion);
      pilotHelp.classList.add('hidden');
    }
    if (travel.travelling) pilot.active = false;
    if (pilot.active && canFly) {
      pilot.update(dt, controlsUi.input, obstacles);
      ship.setPose(pilot.position, pilot.quaternion);
    }
    const flyUiNow = experience === 'pilot' && (mode === 'cockpit' || mode === 'chase') && (!travel.travelling || travel.phase === 'encounter');
    if (flyUiNow !== flyingUi) {
      flyingUi = flyUiNow;
      controlsUi.setVisible(flyUiNow && isTouch);
      document.body.classList.toggle('flying', flyUiNow);
      document.body.classList.toggle('pilot-aim', flyUiNow);
    }
    if (controlsUi.firing && canShoot()) {
      if (controlsUi.touchFire) fireAuto();
      else fireAt(mouseX, mouseY);
    }

    // ---- asteroid fields
    let field: FieldKind = null;
    if (travel.phase === 'encounter') field = travel.encounterKind === 'belt' ? 'belt' : 'rogue';
    else if (pilot.active && canFly) {
      const p = ship.position;
      const r = Math.hypot(p.x, p.z);
      if (r > 180 && r < 222 && Math.abs(p.y) < 30) field = 'belt';
      else if (r > 560 && r < 720 && Math.abs(p.y) < 50) field = 'kuiper';
      if (pilot.speed > 3) rogueClock += dt;
      if (rogueClock > nextRogue) {
        rogueClock = 0;
        nextRogue = 45 + Math.random() * 40;
        rogueLeft = 14;
        toast('Rogue asteroids incoming!');
      }
      if (rogueLeft > 0) {
        rogueLeft -= dt;
        field = field ?? 'rogue';
      }
    }
    hazards.field = field;
    const shipVel = pilot.active ? pilot.velocity : travel.velocity;
    hazards.update(dt, time, ship, shipVel, experience === 'watch' && !pilot.active);
    const danger = field !== null || hazards.threatCount > 0;
    alertEl.classList.toggle('hidden', !danger || mode === 'focus' || mode === 'overview');
    if (danger) $('alert-text').textContent = field === 'kuiper' ? 'Kuiper belt debris' : field === 'rogue' || (!field && hazards.threatCount) ? 'Rogue asteroids' : 'Asteroid field';
    const showCombat = (danger || flyUiNow) && mode !== 'focus' && mode !== 'overview';
    combatHud.classList.toggle('hidden', !showCombat);
    if (showCombat) {
      const sh = $('ch-shield');
      sh.style.width = `${Math.round(hazards.shield * 100)}%`;
      sh.classList.toggle('low', hazards.shield < 0.35);
      $('ch-kills').textContent = String(hazards.destroyed);
      $('ch-speed-row').style.display = experience === 'pilot' ? '' : 'none';
      $('ch-speed').textContent = `${((shipVel.length() / SHIP_SCALE) / 1000).toFixed(2)} km/s`;
    }
    impactShake *= Math.exp(-dt * 3.5);

    const thrustGlow = pilot.active ? Math.max(0, controlsUi.input.thrust) * 0.6 + pilot.boostLevel * 0.7 : 0;
    ship.setEngines(Math.max(travel.spool, thrustGlow), travel.warp, time);
    ship.setAlert(danger ? (hazards.shield < 0.35 ? 1 : 0.6) : 0, time);
    const destDist = destination ? auVector(destination.worldPos).distanceTo(auVector(ship.position)) : null;
    const status =
      travel.phase === 'align' ? 'SPOOLING'
      : travel.phase === 'warp' ? 'WARP'
      : travel.phase === 'arrive' ? 'ARRIVING'
      : travel.phase === 'encounter' ? 'EVASIVE'
      : dive.phase === 'core' ? 'CORE'
      : dive.active ? 'DIVE'
      : pilot.active ? 'MANUAL'
      : destination && !(travel.phase === 'orbit' && travel.target === destination) ? 'READY'
      : travel.phase === 'orbit' ? 'ORBIT' : 'PARKED';
    ship.update(dt, time, system.sun.group.position, {
      target: destination?.def.name ?? null, targetDistanceAU: destDist, time, status,
      progress: travel.travelling ? travel.progress : null,
      contacts: hazards.threatCount, shield: hazards.shield,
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
          if (experience === 'pilot') showPilotHelp();
          else toast('Welcome aboard. Drag to look around.');
        }
      }
    } else if (mode === 'cockpit' || mode === 'dive') {
      look.update(dt);
      const offset = new THREE.Vector3();
      if (!q.reducedMotion) {
        offset.y = Math.sin(time * 1.1) * 0.004;
        // engine rumble while spooling, harder buffeting in warp
        const s = travel.spool * 0.003 + travel.warp * 0.009;
        offset.x += s * (Math.sin(time * 47) + 0.5 * Math.sin(time * 83));
        offset.y += s * (Math.sin(time * 53 + 1) + 0.5 * Math.sin(time * 71));
        const ds = dive.shake * 0.012;
        offset.x += ds * (Math.sin(time * 37) + 0.6 * Math.sin(time * 91));
        offset.y += ds * (Math.sin(time * 43 + 1.3) + 0.6 * Math.sin(time * 77));
        const hs = impactShake * 0.05;
        offset.x += hs * Math.sin(time * 61);
        offset.y += hs * Math.sin(time * 47 + 2);
        offset.z += hs * 0.5 * Math.sin(time * 39);
      }
      ship.headPose(look.yaw, look.pitch, camera.position, camera.quaternion, offset);
    } else if (mode === 'chase') {
      // the camera swings a little behind the ship in turns
      chaseQuat.slerp(ship.quaternion, damp(5, dt));
      chasePose(camera.position, camera.quaternion, chaseQuat);
      if (!q.reducedMotion && impactShake > 0.01) {
        camera.position.add(new THREE.Vector3(Math.sin(time * 61), Math.sin(time * 47), 0).multiplyScalar(impactShake * 0.06).applyQuaternion(camera.quaternion));
      }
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
      const fov = 50 + (q.reducedMotion ? 0 : travel.warp * 20 + travel.spool * 2 + pilot.boostLevel * 12);
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      stars.uniforms.uStretch.value = travel.warp * 1.5 + pilot.boostLevel * 0.35;
    }
    warpFx.update(dt, camera, ship.quaternion, travel.warp, travel.streakSpeed);
    // inside a planet
    const looks = dive.looks();
    interior.update(dt, time, camera, ship.quaternion, {
      inside: dive.inside, a: looks.a, b: looks.b, mix: looks.mix, speed: dive.speed,
      plasma: q.reducedMotion ? dive.plasma * 0.6 : dive.plasma, pixelRatio: renderer.dpr,
    });
    if (dive.inside && looks.a) {
      const c = new THREE.Color(looks.a.color).offsetHSL(0.02, 0.15, 0.15);
      if (looks.b) c.lerp(new THREE.Color(looks.b.color).offsetHSL(0.02, 0.15, 0.15), looks.mix);
      const glow = looks.a.glow + ((looks.b?.glow ?? looks.a.glow) - looks.a.glow) * looks.mix;
      const flashL = looks.a.kind === 'gas' ? interior.lightning * 8 : 0;
      const coreDim = looks.a.kind === 'core' ? 0.45 : 1;
      ship.setInteriorLight(c, (0.8 + glow * 2.2) * coreDim + flashL, 0);
    } else if (dive.phase === 'entry') {
      ship.setInteriorLight(new THREE.Color(1, 0.45, 0.15), dive.plasma * 6, 1);
    } else ship.setInteriorLight(null, 0, 1);
    // inside a planet the whole view is bright: soften the bloom so it does not wash out the cockpit
    {
      const coreView = dive.inside && (dive.phase === 'core' || looks.a?.kind === 'core');
      const target = !dive.inside ? 0.6 : coreView ? 0.12 : 0.3;
      renderer.bloom.strength += (target - renderer.bloom.strength) * Math.min(1, dt * 3);
    }
    if (dive.active) {
      const r = dive.readout();
      if (dive.inside) {
        $('dive-depth').textContent = `${fmt(Math.round(dive.phase === 'core' ? dive.planet!.def.facts.diameterKm / 2 : r.depthKm))} km`;
        $('dive-temp').textContent = `${fmt(Math.round(r.tempC))} °C`;
        $('dive-pressure').textContent = fmtPressure(r.gpa);
      } else {
        $('dive-depth').textContent = '0 km';
        $('dive-temp').textContent = '—';
        $('dive-pressure').textContent = '—';
      }
      $('dive-marker').style.top = `${(dive.progress * 100).toFixed(1)}%`;
    }
    const dustAlpha = pilot.active ? Math.min(1, pilot.speed / 6) * 0.9 : travel.phase === 'encounter' ? 0.7 : 0;
    dust.update(camera, mode === 'cockpit' || mode === 'chase' ? dustAlpha : 0, renderer.dpr);

    const idle = (performance.now() - lastInput) / 1000;
    controls.autoRotate = !q.reducedMotion && idle > 7 && (mode === 'overview' || mode === 'focus');
    controls.autoRotateSpeed = mode === 'focus' ? 0.35 : 0.2;
    if (controls.enabled && (mode === 'overview' || mode === 'focus')) controls.update(dt);

    // orbit lines: visible from outside, faint from the cockpit, dim while focused
    const orbitTarget = mode === 'overview' ? 1 : mode === 'cockpit' || mode === 'chase' ? 0.35 : mode === 'focus' ? 0.08 : mode === 'transition' ? 0.5 : 0;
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
    renderer.overlayEnabled = mode === 'cockpit' || mode === 'chase' || mode === 'dive' || mode === 'launching' || ship.distanceTo(camera.position) < 120;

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

    meteors.update(dt, camera, !q.reducedMotion && mode !== 'transition' && !dive.inside);
    const occluders = system.planets.map((p) => ({ c: p.worldPos, r: p.def.radius }));
    flare.update(camera, system.sun.group.position, SUN_RADIUS, occluders, dt);

    renderer.render(dt, flare.visible && !dive.inside ? flare : undefined);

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
  setExperience(experience);
  landing.classList.remove('hidden');
  launchBtn.focus({ preventScroll: true });
  setMode('landing');
  hud.classList.add('hidden');

  // expose for debugging in the console
  Object.assign(window, { __space: { scene, camera, controls, system, ship, renderer, missing, look, travel, warpFx, cutaway, hazards, pilot, controlsUi, dive, mode: () => mode, setExperience } });
}

main().catch((err) => {
  console.error(err);
  new Loading().error('Something went wrong while starting. Please reload.');
});

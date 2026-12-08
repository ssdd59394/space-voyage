import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Renderer } from './core/Renderer';
import { clamp01, damp, easeInOutCubic } from './core/ease';
import { Starfield } from './scene/Starfield';
import { Nebula } from './scene/Nebula';
import { SolarSystem } from './scene/SolarSystem';
import { PLANETS } from './scene/planetData';
import type { Planet } from './scene/Planet';
import { ShootingStars } from './scene/ShootingStars';
import { LensFlare } from './scene/LensFlare';
import { SUN_RADIUS } from './scene/planetData';
import { ProceduralTextures } from './textures/ProceduralTextures';
import { TextureManager } from './textures/TextureManager';
import { Labels } from './ui/Labels';
import { Loading, nextFrame } from './ui/Loading';

type Mode = 'loading' | 'landing' | 'launching' | 'overview' | 'transition' | 'focus';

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
  const report = TextureManager.report(expected);
  const missing = expected.filter((n) => !textures.has(n));
  console.info(`[textures] tier ${q.tier}; ${expected.length - missing.length}/${expected.length} found (missing ones are generated procedurally).`);
  console.table(report);

  // Background
  const nebula = new Nebula(procedural, q.isMobile ? 2048 : 4096);
  scene.add(nebula.mesh);
  const stars = new Starfield(q.starCount, q.reducedMotion);
  scene.add(stars.group);
  loading.set(0.2, 'Mapping the Milky Way…');
  await nextFrame();
  textures.load('stars_milky_way', true).then((t) => t && nebula.usePanorama(t));

  // Solar system (low-res procedural maps now, high-res lazily on approach)
  const system = new SolarSystem(q, procedural, textures, (i) => loading.set(0.2 + 0.5 * ((i + 1) / PLANETS.length), `Charting ${PLANETS[i].name}…`));
  scene.add(system.group);
  textures.load('sun', true).then((t) => t && system.sun.setMap(t));
  const meteors = new ShootingStars(4);
  scene.add(meteors.group);
  const flare = new LensFlare(0.55);
  await nextFrame();

  loading.set(0.78, 'Compiling shaders…');
  await nextFrame();
  try {
    await gl.compileAsync(scene, camera);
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
  // after a few idle seconds the camera drifts slowly around the target
  let lastInput = performance.now();
  for (const ev of ['pointerdown', 'wheel', 'touchstart', 'keydown'] as const) {
    window.addEventListener(ev, () => (lastInput = performance.now()), { passive: true });
  }

  // ---------------------------------------------------------------- UI
  const landing = document.getElementById('landing')!;
  const launchBtn = document.getElementById('launch') as HTMLButtonElement;
  const hud = document.getElementById('hud')!;
  const backBtn = document.getElementById('btn-overview') as HTMLButtonElement;
  const focusName = document.getElementById('focus-name')!;
  const labels = new Labels(document.getElementById('labels')!);
  labels.add('Sun', () => system.sun.group.position, 20);
  system.planets.forEach((p) => labels.add(p.def.name, () => p.worldPos, p.def.radius, () => focusPlanet(p)));
  labels.occluders = [{ c: system.sun.group.position, r: SUN_RADIUS }, ...system.planets.map((p) => ({ c: p.worldPos, r: p.def.radius }))];

  let mode: Mode = 'landing';
  let focused: Planet | null = null;
  const pointer = new THREE.Vector2();
  const pointerSmooth = new THREE.Vector2();
  window.addEventListener('pointermove', (e) => {
    pointer.set((e.clientX / innerWidth) * 2 - 1, -((e.clientY / innerHeight) * 2 - 1));
  });

  // ---------------------------------------------------------------- launch flight
  const flight = {
    t: 0,
    duration: q.reducedMotion ? 1.6 : 6.0,
    curve: new THREE.CatmullRomCurve3([
      LANDING_POS.clone(),
      new THREE.Vector3(-260, 300, 1750),
      new THREE.Vector3(-160, 330, 1150),
      OVERVIEW_POS.clone(),
    ]),
    lookFrom: new THREE.Vector3(),
  };

  launchBtn.addEventListener('click', () => {
    if (mode !== 'landing') return;
    mode = 'launching';
    flight.t = 0;
    flight.lookFrom.copy(currentLook);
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
    toPos: () => new THREE.Vector3(),
    toLook: () => new THREE.Vector3(),
    done: () => {},
  };

  function startTween(toPos: () => THREE.Vector3, toLook: () => THREE.Vector3, done: () => void, duration = 2.4) {
    tween.t = 0;
    tween.duration = q.reducedMotion ? Math.min(duration, 0.8) : duration;
    tween.fromPos.copy(camera.position);
    tween.fromLook.copy(controls.target);
    tween.toPos = toPos;
    tween.toLook = toLook;
    tween.done = done;
    controls.enabled = false;
    mode = 'transition';
  }

  /** A viewpoint offset that shows the planet mostly sun-lit, slightly from above. */
  function viewOffset(p: Planet) {
    const toSun = p.worldPos.clone().negate().normalize();
    const side = new THREE.Vector3(0, 1, 0).cross(toSun).normalize();
    const dist = p.def.radius * (p.def.rings ? 5.2 : 3.6);
    return toSun.multiplyScalar(0.45).addScaledVector(side, 0.9).add(new THREE.Vector3(0, 0.28, 0)).normalize().multiplyScalar(dist);
  }

  const lastPlanetPos = new THREE.Vector3();
  function focusPlanet(p: Planet) {
    if (mode === 'landing' || mode === 'launching' || mode === 'loading') return;
    if (focused === p && mode === 'focus') return;
    focused = p;
    p.loadHighRes();
    const offset = viewOffset(p);
    focusName.textContent = p.def.name;
    startTween(() => p.worldPos.clone().add(offset), () => p.worldPos.clone(), () => {
      mode = 'focus';
      controls.minDistance = p.def.radius * 1.25;
      controls.maxDistance = p.def.radius * 40;
      lastPlanetPos.copy(p.worldPos);
      backBtn.classList.remove('hidden');
    });
  }

  function toOverview() {
    if (mode !== 'focus' && mode !== 'transition') return;
    focused = null;
    focusName.textContent = '';
    backBtn.classList.add('hidden');
    startTween(() => OVERVIEW_POS.clone(), () => OVERVIEW_LOOK.clone(), () => {
      mode = 'overview';
      controls.minDistance = 60;
      controls.maxDistance = 2600;
    }, 2.8);
  }
  backBtn.addEventListener('click', toOverview);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') toOverview();
  });

  // ---------------------------------------------------------------- picking (screen-space, touch friendly)
  let downAt = { x: 0, y: 0, t: 0 };
  canvas.addEventListener('pointerdown', (e) => (downAt = { x: e.clientX, y: e.clientY, t: performance.now() }));
  canvas.addEventListener('pointerup', (e) => {
    if (mode !== 'overview' && mode !== 'focus') return;
    if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 8 || performance.now() - downAt.t > 500) return;
    const hit = pick(e.clientX, e.clientY);
    if (hit) focusPlanet(hit);
  });

  const v = new THREE.Vector3();
  function pick(x: number, y: number): Planet | null {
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
      const off = Math.hypot(sx - x, sy - y);
      if (off < r && d < bestDist) {
        best = p;
        bestDist = d;
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- fps (add ?fps to the URL)
  const fpsEl = new URLSearchParams(location.search).has('fps') ? document.createElement('div') : null;
  if (fpsEl) {
    fpsEl.style.cssText = 'position:fixed;right:8px;top:8px;z-index:99;font:12px monospace;color:#7fd8ff;background:#0008;padding:4px 6px;border-radius:4px';
    document.body.appendChild(fpsEl);
  }
  let fpsFrames = 0, fpsTime = 0;

  // ---------------------------------------------------------------- loop
  const clock = new THREE.Timer();
  let orbitFade = 0;
  const yearsPerSecond = q.reducedMotion ? 0.0015 : 0.004;

  gl.setAnimationLoop(() => {
    clock.update();
    const dt = Math.min(clock.getDelta(), 0.1);
    const time = clock.getElapsed();
    pointerSmooth.lerp(pointer, damp(3, dt));

    system.update(time, dt, yearsPerSecond, renderer.dpr);

    // lazy high-res textures when the camera gets close
    for (const p of system.planets) {
      if (!p.hiResLoaded && camera.position.distanceTo(p.worldPos) < p.def.radius * 30) p.loadHighRes();
    }

    if (mode === 'landing') {
      const drift = q.reducedMotion ? 0 : 1;
      camera.position.set(
        LANDING_POS.x + Math.sin(time * 0.07) * 18 * drift,
        LANDING_POS.y + Math.sin(time * 0.05) * 10 * drift,
        LANDING_POS.z,
      );
      currentLook.copy(LANDING_LOOK).add(new THREE.Vector3(pointerSmooth.x * 120 * drift, pointerSmooth.y * 70 * drift, 0));
      camera.lookAt(currentLook);
    } else if (mode === 'launching') {
      flight.t += dt / flight.duration;
      const k = easeInOutCubic(clamp01(flight.t));
      camera.position.copy(flight.curve.getPoint(k));
      currentLook.lerpVectors(flight.lookFrom, OVERVIEW_LOOK, easeInOutCubic(clamp01(flight.t * 1.25)));
      camera.lookAt(currentLook);
      if (!q.reducedMotion) {
        const speed = Math.sin(Math.PI * k);
        camera.fov = 50 + speed * 14;
        camera.updateProjectionMatrix();
        stars.uniforms.uStretch.value = speed * 0.6;
      }
      if (flight.t >= 1) {
        mode = 'overview';
        camera.fov = 50;
        camera.updateProjectionMatrix();
        stars.uniforms.uStretch.value = 0;
        controls.target.copy(OVERVIEW_LOOK);
        controls.enabled = true;
        hud.classList.remove('hidden');
        labels.visible = true;
      }
    } else if (mode === 'transition') {
      tween.t += dt / tween.duration;
      const k = easeInOutCubic(clamp01(tween.t));
      camera.position.lerpVectors(tween.fromPos, tween.toPos(), k);
      controls.target.lerpVectors(tween.fromLook, tween.toLook(), easeInOutCubic(clamp01(tween.t * 1.3)));
      camera.lookAt(controls.target);
      if (tween.t >= 1) {
        controls.enabled = true;
        tween.done();
      }
    } else if (mode === 'focus' && focused) {
      // ride along with the planet as it orbits
      const delta = focused.worldPos.clone().sub(lastPlanetPos);
      camera.position.add(delta);
      controls.target.copy(focused.worldPos);
      lastPlanetPos.copy(focused.worldPos);
    }
    const idle = (performance.now() - lastInput) / 1000;
    controls.autoRotate = !q.reducedMotion && idle > 7 && (mode === 'overview' || mode === 'focus');
    controls.autoRotateSpeed = mode === 'focus' ? 0.35 : 0.2;
    if (controls.enabled) controls.update(dt);

    // orbit lines fade in after launch, dim while focused on a planet
    const orbitTarget = mode === 'overview' ? 1 : mode === 'transition' || mode === 'focus' ? (focused ? 0.08 : 1) : 0;
    orbitFade += (orbitTarget - orbitFade) * damp(2, dt);
    system.setOrbitOpacity(orbitFade * 0.22);

    stars.update(camera, time, mode === 'landing' ? pointerSmooth : new THREE.Vector2(), renderer.dpr);
    nebula.update(camera);
    labels.update(camera, (i) => mode === 'focus' && i > 0 && system.planets[i - 1] === focused);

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
  mode = 'landing';

  // expose for debugging in the console
  Object.assign(window, { __space: { scene, camera, controls, system, renderer, missing } });
}

main().catch((err) => {
  console.error(err);
  new Loading().error('Something went wrong while starting. Please reload.');
});

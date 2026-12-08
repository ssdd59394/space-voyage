export type PlanetId =
  | 'mercury' | 'venus' | 'earth' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';

export interface PlanetDef {
  id: PlanetId;
  name: string;
  /** Scene radius (compressed scale; Sun radius = 20). */
  radius: number;
  /** Scene orbit radius (compressed). */
  orbit: number;
  /** Orbital period, Earth years (real). */
  periodYears: number;
  /** Sidereal rotation period in Earth days (negative = retrograde). */
  dayLength: number;
  /** Axial tilt, degrees. */
  tilt: number;
  roughness: number;
  /** Atmosphere rim colour and strength (0 = none). */
  atmosphere?: { color: number; strength: number; power: number };
  rings?: { inner: number; outer: number; opacity: number };
  /** Texture base names expected in public/textures/<tier>/ (extension-less). */
  files: {
    map: string;
    normal?: string;
    night?: string;
    clouds?: string;
    specular?: string;
    ring?: string;
  };
  /** Procedural fallback recipe index (see ProceduralTextures). */
  kind: number;
  seed: number;
  facts: { type: string; diameterKm: number; distanceAU: number; moons: number; dayHours: number; yearDays: number };
}

export const PLANETS: PlanetDef[] = [
  {
    id: 'mercury', name: 'Mercury', radius: 1.3, orbit: 62, periodYears: 0.241, dayLength: 58.6, tilt: 0.03,
    roughness: 0.95, files: { map: 'mercury' }, facts: { type: 'Rocky planet', diameterKm: 4879, distanceAU: 0.39, moons: 0, dayHours: 1407.6, yearDays: 88 },
    kind: 0, seed: 1.3,
  },
  {
    id: 'venus', name: 'Venus', radius: 2.7, orbit: 88, periodYears: 0.615, dayLength: -243, tilt: 177.4,
    roughness: 0.9, atmosphere: { color: 0xffd9a0, strength: 1.1, power: 3.0 },
    files: { map: 'venus_atmosphere' }, facts: { type: 'Rocky planet', diameterKm: 12104, distanceAU: 0.72, moons: 0, dayHours: -5832.5, yearDays: 224.7 },
    kind: 1, seed: 2.7,
  },
  {
    id: 'earth', name: 'Earth', radius: 2.9, orbit: 120, periodYears: 1, dayLength: 1, tilt: 23.44,
    roughness: 0.8, atmosphere: { color: 0x5aa8ff, strength: 1.4, power: 3.5 },
    files: { map: 'earth_daymap', normal: 'earth_normal', night: 'earth_nightmap', clouds: 'earth_clouds', specular: 'earth_specular' },
    facts: { type: 'Rocky planet', diameterKm: 12742, distanceAU: 1, moons: 1, dayHours: 23.9, yearDays: 365.25 },
    kind: 2, seed: 4.1,
  },
  {
    id: 'mars', name: 'Mars', radius: 1.7, orbit: 158, periodYears: 1.881, dayLength: 1.03, tilt: 25.19,
    roughness: 0.95, atmosphere: { color: 0xe8a57a, strength: 0.45, power: 4.0 },
    files: { map: 'mars', normal: 'mars_normal' }, facts: { type: 'Rocky planet', diameterKm: 6779, distanceAU: 1.52, moons: 2, dayHours: 24.6, yearDays: 687 },
    kind: 3, seed: 5.9,
  },
  {
    id: 'jupiter', name: 'Jupiter', radius: 9.5, orbit: 240, periodYears: 11.86, dayLength: 0.41, tilt: 3.13,
    roughness: 0.75, atmosphere: { color: 0xf0d8b0, strength: 0.5, power: 3.5 },
    files: { map: 'jupiter' }, facts: { type: 'Gas giant', diameterKm: 139820, distanceAU: 5.2, moons: 95, dayHours: 9.9, yearDays: 4333 },
    kind: 4, seed: 7.2,
  },
  {
    id: 'saturn', name: 'Saturn', radius: 8.1, orbit: 330, periodYears: 29.46, dayLength: 0.44, tilt: 26.73,
    roughness: 0.75, atmosphere: { color: 0xf5e2b8, strength: 0.45, power: 3.5 },
    rings: { inner: 1.24, outer: 2.27, opacity: 1 },
    files: { map: 'saturn', ring: 'saturn_ring_alpha' }, facts: { type: 'Gas giant', diameterKm: 116460, distanceAU: 9.58, moons: 146, dayHours: 10.7, yearDays: 10759 },
    kind: 5, seed: 8.8,
  },
  {
    id: 'uranus', name: 'Uranus', radius: 4.6, orbit: 420, periodYears: 84.01, dayLength: -0.72, tilt: 97.77,
    roughness: 0.7, atmosphere: { color: 0xaef0ff, strength: 0.7, power: 3.0 },
    rings: { inner: 1.6, outer: 2.0, opacity: 0.35 },
    files: { map: 'uranus' }, facts: { type: 'Ice giant', diameterKm: 50724, distanceAU: 19.2, moons: 28, dayHours: -17.2, yearDays: 30687 },
    kind: 6, seed: 9.4,
  },
  {
    id: 'neptune', name: 'Neptune', radius: 4.4, orbit: 500, periodYears: 164.8, dayLength: 0.67, tilt: 28.32,
    roughness: 0.7, atmosphere: { color: 0x6f9bff, strength: 0.8, power: 3.0 },
    files: { map: 'neptune' }, facts: { type: 'Ice giant', diameterKm: 49244, distanceAU: 30.05, moons: 16, dayHours: 16.1, yearDays: 60190 },
    kind: 7, seed: 10.6,
  },
];

export const SUN_RADIUS = 20;

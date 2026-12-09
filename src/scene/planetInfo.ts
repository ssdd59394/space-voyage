import type { PlanetId } from './planetData';

export interface Layer {
  name: string;
  /** Outer edge as a fraction of the planet radius, as drawn (very thin crusts are drawn thicker). */
  r: number;
  detail: string;
  color: number;
  /** 0..1 how hot / self-glowing it is drawn. */
  glow: number;
}

export interface PlanetInfo {
  summary: string;
  gravity: string;
  temperature: string;
  fact: string;
  /** Outermost first. */
  layers: Layer[];
}

export const PLANET_INFO: Record<PlanetId, PlanetInfo> = {
  mercury: {
    summary: 'The smallest planet and the closest to the Sun. With almost no atmosphere to hold heat, its days scorch and its nights freeze.',
    gravity: '3.7 m/s²',
    temperature: '−173 to 427 °C',
    fact: 'From one sunrise to the next takes 176 Earth days on Mercury, as long as two of its years.',
    layers: [
      { name: 'Crust', r: 1, detail: 'Silicate rock, about 35 km thick', color: 0x8a8178, glow: 0 },
      { name: 'Mantle', r: 0.965, detail: 'Silicate rock, about 400 km thick', color: 0x9a5a3c, glow: 0.05 },
      { name: 'Outer core', r: 0.83, detail: 'Liquid iron, a huge share of the planet', color: 0xd97a2b, glow: 0.35 },
      { name: 'Inner core', r: 0.41, detail: 'Solid iron, about 1,000 km in radius', color: 0xf2c46a, glow: 0.6 },
    ],
  },
  venus: {
    summary: 'Almost Earth’s twin in size, but wrapped in a crushing carbon dioxide atmosphere under clouds of sulfuric acid. The hottest planet of all.',
    gravity: '8.87 m/s²',
    temperature: 'about 464 °C',
    fact: 'Venus spins backwards, and so slowly that its day (243 Earth days) is longer than its year (225).',
    layers: [
      { name: 'Crust', r: 1, detail: 'Volcanic basalt, about 30–60 km thick', color: 0x9b7b55, glow: 0 },
      { name: 'Mantle', r: 0.97, detail: 'Hot silicate rock, about 2,900 km thick', color: 0xa8502e, glow: 0.08 },
      { name: 'Core', r: 0.5, detail: 'Iron and nickel, radius about 3,000 km', color: 0xe08a32, glow: 0.45 },
    ],
  },
  earth: {
    summary: 'The only world known to host life. Liquid water covers 71% of its surface, and a magnetic field shields it from the solar wind.',
    gravity: '9.81 m/s²',
    temperature: 'about 15 °C average',
    fact: 'Earth’s inner core is about 5,200 °C, nearly as hot as the surface of the Sun.',
    layers: [
      { name: 'Crust', r: 1, detail: 'Solid rock, 5–70 km thick', color: 0x7d6a52, glow: 0 },
      { name: 'Upper mantle', r: 0.97, detail: 'Slowly flowing rock, down to 660 km', color: 0xb0532c, glow: 0.05 },
      { name: 'Lower mantle', r: 0.896, detail: 'Hot dense rock, down to 2,890 km', color: 0xc96a2e, glow: 0.15 },
      { name: 'Outer core', r: 0.546, detail: 'Liquid iron and nickel; makes the magnetic field', color: 0xec9a36, glow: 0.45 },
      { name: 'Inner core', r: 0.19, detail: 'Solid iron and nickel, radius 1,220 km', color: 0xffe08a, glow: 0.75 },
    ],
  },
  mars: {
    summary: 'A cold desert world with the tallest volcano in the Solar System, Olympus Mons, and dry river valleys from a wetter past.',
    gravity: '3.72 m/s²',
    temperature: 'about −63 °C average',
    fact: 'Olympus Mons rises about 22 km, roughly two and a half times the height of Mount Everest.',
    layers: [
      { name: 'Crust', r: 1, detail: 'Basalt rock, about 24–72 km thick', color: 0x9c5536, glow: 0 },
      { name: 'Mantle', r: 0.97, detail: 'Silicate rock, about 1,550 km thick', color: 0xa1452a, glow: 0.06 },
      { name: 'Core', r: 0.54, detail: 'Liquid iron with sulfur, radius about 1,800 km', color: 0xe0842f, glow: 0.4 },
    ],
  },
  jupiter: {
    summary: 'The largest planet, more than twice as massive as all the others combined. Its Great Red Spot is a storm wider than Earth.',
    gravity: '24.79 m/s²',
    temperature: 'about −110 °C at the cloud tops',
    fact: 'Jupiter has no solid surface: the gas simply gets denser and hotter the deeper you go.',
    layers: [
      { name: 'Clouds', r: 1, detail: 'Ammonia and water clouds in hydrogen and helium', color: 0xc9a77c, glow: 0 },
      { name: 'Molecular hydrogen', r: 0.97, detail: 'Gas that gradually turns into liquid', color: 0xb88a5a, glow: 0.05 },
      { name: 'Metallic hydrogen', r: 0.8, detail: 'Hydrogen crushed into an electrically conducting liquid', color: 0x8f9fb8, glow: 0.2 },
      { name: 'Dilute core', r: 0.32, detail: 'Rock and ice mixed into hydrogen, about 20,000 °C', color: 0xe8963d, glow: 0.65 },
    ],
  },
  saturn: {
    summary: 'A gas giant crowned with bright rings of ice and rock. It is so light that its average density is lower than water’s.',
    gravity: '10.44 m/s²',
    temperature: 'about −140 °C at the cloud tops',
    fact: 'Saturn’s main rings span about 280,000 km, yet they are mostly only around 10 m thick.',
    layers: [
      { name: 'Clouds', r: 1, detail: 'Ammonia ice clouds in hydrogen and helium', color: 0xd8c08e, glow: 0 },
      { name: 'Molecular hydrogen', r: 0.96, detail: 'Gas that gradually turns into liquid', color: 0xc2a06a, glow: 0.05 },
      { name: 'Metallic hydrogen', r: 0.6, detail: 'Conducting liquid hydrogen; makes the magnetic field', color: 0x97a3b5, glow: 0.2 },
      { name: 'Core', r: 0.28, detail: 'Rock and ice, blended with the layers above', color: 0xd9893a, glow: 0.6 },
    ],
  },
  uranus: {
    summary: 'An ice giant tipped on its side, so each pole gets about 42 years of daylight followed by 42 years of night.',
    gravity: '8.69 m/s²',
    temperature: 'about −195 °C',
    fact: 'Uranus has the coldest atmosphere ever measured on a planet, down to −224 °C.',
    layers: [
      { name: 'Atmosphere', r: 1, detail: 'Hydrogen, helium and methane (which makes it blue)', color: 0x8fd6df, glow: 0 },
      { name: 'Icy mantle', r: 0.8, detail: 'Hot dense fluid of water, ammonia and methane', color: 0x2f7fa3, glow: 0.12 },
      { name: 'Rocky core', r: 0.22, detail: 'Rock and iron, about 5,000 °C', color: 0xb9773e, glow: 0.5 },
    ],
  },
  neptune: {
    summary: 'The most distant planet: a deep blue ice giant with the fastest winds in the Solar System, over 2,000 km/h.',
    gravity: '11.15 m/s²',
    temperature: 'about −200 °C',
    fact: 'Neptune was found by mathematics: its position was predicted from tugs on Uranus’s orbit before anyone saw it, in 1846.',
    layers: [
      { name: 'Atmosphere', r: 1, detail: 'Hydrogen, helium and methane', color: 0x4f7fe0, glow: 0 },
      { name: 'Icy mantle', r: 0.85, detail: 'Hot dense fluid of water, ammonia and methane', color: 0x24508f, glow: 0.12 },
      { name: 'Rocky core', r: 0.25, detail: 'Rock and iron, about Earth’s mass', color: 0xb87a40, glow: 0.5 },
    ],
  },
};

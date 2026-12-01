// Orrery — constants + real solar system data
// Units everywhere: AU (distance), years (time), solar masses (mass).
var ORR = globalThis.ORR = globalThis.ORR || {};
(function () {
  ORR.G = 4 * Math.PI * Math.PI; // gravitational constant in AU^3 / (Msun * yr^2)
  ORR.EPOCH_YEAR = 2000.0;       // sim starts at J2000 (Jan 1, 2000)

  ORR.MSUN = 1;
  ORR.MJUP = 9.5479e-4;
  ORR.MEARTH = 3.0035e-6;
  ORR.MMOON = 3.694e-8;

  // fusion thresholds (solar masses)
  ORR.DEUTERIUM_LIMIT = 0.0124; // ~13 Jupiter masses -> brown dwarf
  ORR.IGNITION_LIMIT = 0.0763;  // ~80 Jupiter masses -> hydrogen fusion, a star

  ORR.EJECT_DIST = 1000; // AU — beyond this a body has left the building
  ORR.C_AU_YR = 63239.7;       // the speed of light, AU per year
  ORR.C2_AU_YR = ORR.C_AU_YR * ORR.C_AU_YR;
  ORR.GR = true;               // Einstein's correction — off only for tests measuring it

  // hydrostatic equilibrium: below ~a Ceres mass a body can't pull itself round
  ORR.ROUND_MASS = 4e-10;

  ORR.STAR_KINDS = new Set(['red dwarf', 'star', 'massive star', 'white dwarf', 'neutron star', 'black hole']);
  // the event horizon: 2GM/c² — with the real speed of light (63,241 AU/yr)
  ORR.SCHWARZSCHILD = m => 1.9742e-8 * m; // AU (≈2.95 km per solar mass)
  ORR.ATMO_TYPES = {
    CO2: 'CO₂ (volcanic)',
    N2O2: 'N₂/O₂ (breathable)',
    CH4: 'N₂/CH₄ (smoggy)',
    H2He: 'H₂/He (primordial)',
  };
  // mean molecular weight of each atmosphere type — light gases escape easily
  ORR.ATMO_MU = { CO2: 44, N2O2: 28, CH4: 16, H2He: 2.4 };
  ORR.isStar = k => ORR.STAR_KINDS.has(k);
  ORR.isStellar = k => ORR.isStar(k) || k === 'brown dwarf';

  // ---- planetary rings, from measured radii (km from the planet's center) ----
  // Each ring system is one entry spanning its full extent; `bands` gives the structure inside it
  // as [inner, outer, relative brightness]. Brightness is COMPRESSED across systems: Saturn's main
  // rings are ~10^6 times more opaque than Jupiter's dust, which at true contrast could not be
  // seen at all — so the faint systems are drawn at the edge of visibility instead, in order.
  const KM = 1 / 1.495978707e8; // km → AU
  const ringSystem = (km0, km1, opts, bands) => ({
    r0: km0 * KM, r1: km1 * KM, ...opts,
    bands: bands.map(([a, b, d]) => [a * KM, b * KM, d]),
  });
  const narrow = (center, width, dens) => [center - width / 2, center + width / 2, dens];
  ORR.RINGS = {
    // Saturn (Cassini mission radii): water ice, bright
    saturn: ringSystem(66900, 140400, { color: '#e8d5a0', alpha: 0.35, made: 'ice' }, [
      [66900, 74510, 0.04],   // D ring: barely there
      [74658, 92000, 0.30],   // C ring
      [92000, 117580, 1.00],  // B ring: densest
      [117580, 122170, 0.07], // Cassini Division
      [122170, 133423, 0.75], // A ring
      [133423, 133743, 0.05], // Encke Gap (Pan's lane)
      [133743, 136775, 0.65], // outer A ring
      narrow(140180, 120, 0.45), // F ring, shepherded by Prometheus and Pandora
    ]),
    // Jupiter (Voyager/Galileo): reddish dust knocked off small inner moons, extremely faint
    jupiter: ringSystem(92000, 226000, { color: '#a3896b', alpha: 0.06, made: 'dust' }, [
      [92000, 122500, 0.25],  // halo
      [122500, 129000, 1.00], // main ring
      [129000, 182000, 0.20], // Amalthea gossamer ring
      [182000, 226000, 0.10], // Thebe gossamer ring
    ]),
    // Uranus (stellar occultations 1977, Voyager 2): narrow rings of charcoal-dark material
    uranus: ringSystem(41700, 51300, { color: '#aaa7a2', alpha: 0.45, made: 'dark ice' }, [
      narrow(41837, 2, 0.4),  // ring 6
      narrow(42234, 2, 0.4),  // ring 5
      narrow(42571, 2, 0.4),  // ring 4
      narrow(44718, 7, 0.6),  // α
      narrow(45661, 8, 0.6),  // β
      narrow(47176, 2, 0.4),  // η
      narrow(47627, 3, 0.45), // γ
      narrow(48300, 6, 0.55), // δ
      narrow(50023, 2, 0.35), // λ
      narrow(51149, 58, 1.00), // ε: the widest and brightest (20–96 km)
    ]),
    // Neptune (Voyager 2): faint, dark, dusty; the Adams ring holds the famous clumpy arcs
    neptune: ringSystem(40900, 63000, { color: '#8c7466', alpha: 0.12, made: 'dust' }, [
      [40900, 42900, 0.25],    // Galle: broad, faint
      narrow(53200, 113, 0.6), // Le Verrier
      [53300, 57100, 0.12],    // Lassell: a faint sheet
      narrow(57200, 100, 0.3), // Arago
      narrow(62932, 35, 0.7),  // Adams (its arcs are not modeled)
    ]),
  };

  // Keplerian elements at J2000 (JPL approximate elements).
  // a: AU, e: eccentricity, i: inclination deg, L: mean longitude deg,
  // peri: longitude of perihelion deg, node: longitude of ascending node deg.
  // r: body radius in AU. m: mass in solar masses.
  ORR.SOLAR_SYSTEM = [
    { name: 'Sun', lore: "Born 4.6 billion years ago from a collapsing cloud of gas — possibly nudged into being by a nearby supernova. It holds 99.86% of everything here, and it is about halfway through its hydrogen.", kind: 'star', m: 1, r: 4.6524e-3, color: '#ffd27d', rot: 609.1 },
    { name: 'Mercury', lore: "A cratered relic that may once have been larger — an ancient giant impact likely stripped much of its rock away. Its slow 3:2 spin makes a single solar day last two of its years.", rot: 1407.6, tilt: 0.03, az: 0, kind: 'planet', m: 1.6601e-7, r: 1.6310e-5, color: '#b7a9a0',
      el: { a: 0.38709893, e: 0.20563069, i: 7.00487, L: 252.25084, peri: 77.45645, node: 48.33167 } },
    { name: 'Venus', lore: "Earth's twin that went wrong. It may have had oceans once, before a runaway greenhouse boiled them into the sky. It spins backwards, so slowly that its day outlasts its year.", rot: -5832.5, atmoType: 'CO2', atmo: 3, co2: 89, tilt: 177.4, az: 30, kind: 'planet', m: 2.4478e-6, r: 4.0455e-5, color: '#e8c572',
      el: { a: 0.72333199, e: 0.00677323, i: 3.39471, L: 181.97973, peri: 131.53298, node: 76.68069 } },
    { name: 'Earth', lore: "Born dry, watered by icy impacts, struck by a Mars-sized world named Theia whose debris became the Moon. Around 2.4 billion years ago, tiny photosynthesizers flooded the sky with oxygen — every breath since has been borrowed from them.", rot: 23.93, life: 'photosynthetic', habYears: 500000, atmoType: 'N2O2', atmo: 1, co2: 0.0004, tilt: 23.44, az: 100, water: 0.7, kind: 'planet', m: 3.0035e-6, r: 4.2587e-5, color: '#6fa8dc',
      el: { a: 1.00000011, e: 0.01671022, i: 0.00005, L: 100.46435, peri: 102.94719, node: -11.26064 } },
    { name: 'Moon', lore: "Born from the debris of the Theia impact 4.5 billion years ago. It has steadied Earth's tilt ever since, and drifts a few centimeters farther every year.", rot: 655.7, kind: 'moon', parent: 'Earth', m: 3.694e-8, r: 1.1611e-5, color: '#c9c9c9',
      el: { a: 0.0025696, e: 0.0549, i: 5.145, L: 218.316, peri: 83.353, node: 125.045 } },
    { name: 'Mars', lore: "There were rivers here once — the dry valleys still trace them. When its magnetic field died, the solar wind stripped its air away, and the water followed. It has the tallest volcano in the solar system.", rot: 24.62, atmoType: 'CO2', atmo: 0.0003, co2: 0.0057, tilt: 25.19, az: 251, water: 0.06, kind: 'planet', m: 3.2271e-7, r: 2.2660e-5, color: '#d96a45',
      el: { a: 1.52366231, e: 0.09341233, i: 1.85061, L: 355.45332, peri: 336.04084, node: 49.57854 } },
    { name: 'Jupiter', atmoType: 'H2He', lore: "The firstborn, grown fat on the young disk's gas before it blew away. It has flung comets, shepherded asteroids, and hosted a storm larger than Earth for at least two centuries.", rot: 9.93, rings: [ORR.RINGS.jupiter], tilt: 3.13, az: 20, kind: 'planet', m: 9.5479e-4, r: 4.6732e-4, color: '#d9a066',
      el: { a: 5.20336301, e: 0.04839266, i: 1.30530, L: 34.40438, peri: 14.75385, node: 100.55615 } },
    { name: 'Io', lore: "The most volcanic world known — kneaded relentlessly by Jupiter's tides until its interior melts. Its surface is younger than almost anything else in the solar system; it repaves itself constantly.", rot: 42.5, kind: 'moon', parent: 'Jupiter', m: 4.49e-8, r: 1.218e-5, color: '#d8c85a',
      el: { a: 0.002819, e: 0.0041, i: 2.2, L: 100, peri: 50, node: 40 } },
    { name: 'Europa', lore: "A cracked shell of ice over a global ocean that holds more water than all of Earth's seas combined. Something could live there. Nobody knows yet.", water: 0.9, rot: 85.2, kind: 'moon', parent: 'Jupiter', m: 2.41e-8, r: 1.043e-5, color: '#d8cfc0',
      el: { a: 0.004486, e: 0.009, i: 2.1, L: 220, peri: 120, node: 40 } },
    { name: 'Ganymede', lore: "The largest moon in the solar system — bigger than Mercury — and the only one with a magnetic field of its own.", water: 0.6, rot: 171.7, kind: 'moon', parent: 'Jupiter', m: 7.45e-8, r: 1.761e-5, color: '#a89f91',
      el: { a: 0.007155, e: 0.0013, i: 2.1, L: 10, peri: 200, node: 40 } },
    { name: 'Callisto', lore: "The most heavily cratered world known. Nothing has resurfaced it in four billion years; it is a museum of every impact it ever suffered.", water: 0.5, rot: 400.5, kind: 'moon', parent: 'Jupiter', m: 5.41e-8, r: 1.611e-5, color: '#7d746a',
      el: { a: 0.012585, e: 0.0074, i: 2.2, L: 300, peri: 80, node: 40 } },
    { name: 'Saturn', atmoType: 'H2He', lore: "Lighter than water, crowned by rings that may be shockingly young — perhaps a moon or comet shredded within the last few hundred million years. The dinosaurs may have missed them.", rot: 10.66, rings: [ORR.RINGS.saturn], tilt: 26.73, az: 45, kind: 'planet', m: 2.8586e-4, r: 3.8925e-4, color: '#e8d5a0',
      el: { a: 9.53707032, e: 0.05415060, i: 2.48446, L: 49.94432, peri: 92.43194, node: 113.71504 } },
    { name: 'Titan', lore: "Under the orange smog: methane rain, rivers, and cold hydrocarbon seas — the only other world with standing liquid on its surface. Its air is thicker than Earth's.", atmoType: 'CH4', atmo: 1.5, water: 0.5, rot: 382.7, kind: 'moon', parent: 'Saturn', m: 6.76e-8, r: 1.721e-5, color: '#d8a54a',
      el: { a: 0.008168, e: 0.0288, i: 27.7, L: 150, peri: 170, node: 169 } },
    { name: 'Uranus', atmoType: 'H2He', lore: "Something enormous struck it long ago and knocked it fully on its side. Each pole now takes a 42-year turn facing the Sun.", rot: -17.24, rings: [ORR.RINGS.uranus], tilt: 97.77, az: 170, kind: 'planet', m: 4.3662e-5, r: 1.6954e-4, color: '#9fd8de',
      el: { a: 19.19126393, e: 0.04716771, i: 0.76986, L: 313.23218, peri: 170.96424, node: 74.22988 } },
    { name: 'Neptune', atmoType: 'H2He', lore: "Discovered by mathematics before telescopes — predicted from the wobbles it caused in Uranus's orbit. Its winds are the fastest in the solar system.", rot: 16.11, rings: [ORR.RINGS.neptune], tilt: 28.32, az: 200, kind: 'planet', m: 5.1514e-5, r: 1.6459e-4, color: '#6081e8',
      el: { a: 30.06896348, e: 0.00858587, i: 1.76917, L: 304.88003, peri: 44.97135, node: 131.72169 } },
    { name: 'Triton', lore: "It orbits backwards — a captured world from the Kuiper belt, not a native. The capture is slowly failing: one distant day it will spiral in and be shredded into a ring.", water: 0.6, rot: 141.0, kind: 'moon', parent: 'Neptune', m: 1.08e-8, r: 9.047e-6, color: '#d8c0b8',
      el: { a: 0.002371, e: 0.00002, i: 157, L: 60, peri: 0, node: 178 } }, // retrograde!
    { name: 'Pluto', lore: "King of the Kuiper belt, with a glacier of frozen nitrogen shaped like a heart. Demoted in 2006 by the cleared-neighborhood rule — the same rule this simulation enforces, live.", rot: -153.3, tilt: 122.5, az: 60, water: 0.3, kind: 'dwarf planet', m: 6.58e-9, r: 7.941e-6, color: '#c4b39e',
      el: { a: 39.48168677, e: 0.24880766, i: 17.14175, L: 238.92881, peri: 224.06676, node: 110.30347 } },
    { name: 'Charon', lore: "Half the size of Pluto itself — less a moon than a partner. The two orbit a point between them, faces locked toward each other forever.", water: 0.3, rot: 153.3, kind: 'moon', parent: 'Pluto', m: 7.97e-10, r: 4.05e-6, color: '#9a8f8a',
      el: { a: 1.3096e-4, e: 0.0002, i: 112.9, L: 30, peri: 100, node: 223 } },
    { name: 'Halley', lore: "Humanity's comet: recorded since 240 BC, stitched into the Bayeux Tapestry, returning every 75 years like an appointment. Next perihelion: 2061.", kind: 'comet', m: 1.1e-16, r: 7.4e-8, color: '#bfe3ff', water: 0.8,
      el: { a: 17.83, e: 0.967, i: 162.26, L: 236.7, peri: 169.75, node: 58.42 } },
  ];

  // Mass -> typical radius, via log-log interpolation through real anchor bodies.
  // Captures the fun physics: rocky worlds grow slowly, gas giants/brown dwarfs
  // all sit near Jupiter's radius (degenerate matter!), stars puff up again.
  const ANCHORS = [
    [3.694e-8, 1.1611e-5],  // Moon
    [3.0035e-6, 4.2587e-5], // Earth
    [5.1514e-5, 1.6459e-4], // Neptune
    [9.5479e-4, 4.6732e-4], // Jupiter
    [7.63e-2, 4.90e-4],     // 80 Mjup: still ~Jupiter-sized
    [1.0, 4.6524e-3],       // Sun
    [10.0, 2.8e-2],         // massive star
  ];
  ORR.radiusForMass = function (m) {
    const lm = Math.log10(Math.max(m, 1e-12));
    let k = 0;
    while (k < ANCHORS.length - 2 && lm > Math.log10(ANCHORS[k + 1][0])) k++;
    const [m0, r0] = ANCHORS[k], [m1, r1] = ANCHORS[k + 1];
    const t = (lm - Math.log10(m0)) / (Math.log10(m1) - Math.log10(m0));
    return Math.pow(10, Math.log10(r0) + t * (Math.log10(r1) - Math.log10(r0)));
  };

  // luminosity in solar units: main-sequence stars follow ~M^3.5, brightening
  // with age (the faint-young-sun effect: 70% at birth, 130% near the end,
  // then ballooning through the red-giant phase). age=0.5 = today's Sun.
  ORR.luminosity = function (m, kind, age = 0.5) {
    if (kind === 'black hole') return 0; // it emits nothing — it only takes
    if (kind === 'white dwarf') return 1e-3;
    if (kind === 'neutron star') return 2e-4;
    if (ORR.isStar(kind)) {
      const a = Math.min(Math.max(age, 0), 1.2);
      const mult = a <= 1 ? 0.7 + 0.6 * a : 1.3 * (1 + 250 * Math.pow((a - 1) / 0.2, 2));
      return Math.pow(m, 3.5) * mult;
    }
    if (kind === 'brown dwarf') return 1e-5 * Math.pow(m / ORR.DEUTERIUM_LIMIT, 2);
    return 0;
  };

  // greenhouse warming in Kelvin for surface pressure P (bar), calibrated so
  // Earth's 1 bar adds ~8 K on top of our zero-albedo base (-> ~15 °C) and
  // Venus's 92 bar adds ~+440 K. Scales with available starlight (TK).
  ORR.greenhouseK = function (P, TK) {
    return P > 0 ? 8 * Math.pow(P, 0.85) * (TK / 278.6) : 0;
  };

  ORR.fmtAtmo = function (P) {
    if (!P) return 'none';
    if (P < 0.01) return (P * 1000).toPrecision(2) + ' mbar · a wisp';
    if (P < 0.5) return P.toPrecision(2) + ' bar · thin';
    if (P < 5) return P.toPrecision(2) + ' bar · Earth-like';
    if (P < 30) return P.toPrecision(2) + ' bar · thick';
    return Math.round(P) + ' bar · crushing';
  };

  // TRAPPIST-1: seven real Earth-sized worlds around an ultracool red dwarf,
  // forty light-years away. Orbits, masses and radii are the measured values;
  // temperatures follow OUR star physics (which runs a touch dim — the garden
  // band sits closer in than NASA's maps). Atmospheres and water are honest guesses.
  // Kepler-16: the two-sun world. A K-dwarf and a red dwarf in a 41-day
  // waltz, and a real Saturn-sized planet circling BOTH — the first
  // circumbinary planet ever confirmed (2011). All values are the measured
  // ones (Doyle et al., Science 333). Temperatures follow this simulation's
  // own star physics.
  ORR.KEPLER16 = [
    { name: 'Kepler-16 A', lore: "A calm orange dwarf, cooler and dimmer than our Sun, in a 41-day orbit with a red companion. The pair eclipse each other like clockwork \u2014 those tiny dips in its starlight are what led the Kepler telescope here.", kind: 'star', m: 0.6897, r: 3.019e-3, color: '#ffc584', rot: 842 },
    { name: 'Kepler-16 B', lore: "The small red partner \u2014 a third of its sibling's mass, a fraction of its light. The two stars whip around a shared point in empty space, and everything else in this system answers to them both.", kind: 'star', m: 0.20255, r: 1.0525e-3, color: '#ff8a5c',
      el: { a: 0.22431, e: 0.15944, i: 0, L: 0, peri: 0, node: 0 } },
    { name: 'Kepler-16 b', lore: "The first world confirmed to circle two suns at once. Science fiction promised such skies for decades \u2014 this one is real: a cold gas world the size of Saturn, 245 light-years away, whose every evening ends twice. Its discoverers could not resist the comparison either; the press conference had a Star Wars poster.", kind: 'planet', m: 3.179e-4, r: 3.5227e-4, rot: 10.5, atmoType: 'H2He', color: '#d8c49a', tilt: 2,
      about: ['Kepler-16 A', 'Kepler-16 B'],
      el: { a: 0.7048, e: 0.0069, i: 0, L: 90, peri: 0, node: 0 } },
  ];

  ORR.TRAPPIST1 = [
    { name: 'TRAPPIST-1', lore: "An ultracool red dwarf barely larger than Jupiter, forty light-years away in Aquarius. In 2016\u20132017, astronomers found seven Earth-sized worlds huddled around it \u2014 the richest planetary haul of any known system. All seven are tidally locked, and their years click together in a near-perfect chain of resonances. Orbits here are the real measured values; temperatures follow this simulation's own, slightly dimmer star physics.", kind: 'star', m: 0.0898, r: 5.5457e-4, color: '#ff8f6a', rot: 79.2 },
    { name: 'TRAPPIST-1 b', lore: "Innermost of the seven, circling its dim sun in a day and a half. JWST looked for an atmosphere and found, most likely, bare hot rock.", kind: 'planet', m: 4.127e-6, r: 4.753e-5, rot: 36.3, atmoType: 'CO2', co2: 0.005,
      el: { a: 0.01154, e: 0.006, i: 0, L: 0, peri: 0, node: 0 } },
    { name: 'TRAPPIST-1 c', lore: "Second out \u2014 likely another thin-aired rock. In this simulation's cooler star model it sits nearest the warm edge, so watch it closely.", kind: 'planet', m: 3.929e-6, r: 4.672e-5, rot: 58.1, atmoType: 'CO2', atmo: 0.1, co2: 0.05, water: 0.02,
      el: { a: 0.01580, e: 0.007, i: 0, L: 137, peri: 0, node: 0 } },
    { name: 'TRAPPIST-1 d', lore: "Small and light \u2014 its low density hints at water or a thick envelope. A twilight-ring world if there ever was one.", kind: 'planet', m: 1.165e-6, r: 3.356e-5, rot: 97.2, atmoType: 'CO2', atmo: 0.3, co2: 0.1, water: 0.35, 
      el: { a: 0.02227, e: 0.008, i: 0, L: 74, peri: 0, node: 0 } },
    { name: 'TRAPPIST-1 e', lore: "NASA's habitable-zone darling: dense enough to be honest rock, well-placed for liquid water. In our dimmer model the warmth arrives a little short \u2014 see for yourself.", kind: 'planet', m: 2.078e-6, r: 3.918e-5, rot: 146.4, atmoType: 'N2O2', atmo: 0.6, co2: 0.01, water: 0.55,
      el: { a: 0.02925, e: 0.005, i: 0, L: 211, peri: 0, node: 0 } },
    { name: 'TRAPPIST-1 f', lore: "A water-rich suspect \u2014 perhaps an ocean under haze, perhaps a shell of ice. Nobody has seen its face; here it wears our best guess.", kind: 'planet', m: 3.121e-6, r: 4.450e-5, rot: 221, atmoType: 'CO2', atmo: 0.9, co2: 0.2, water: 0.75,
      el: { a: 0.03849, e: 0.010, i: 0, L: 148, peri: 0, node: 0 } },
    { name: 'TRAPPIST-1 g', lore: "The largest of the seven and far from the warmth \u2014 likely ice over deep water. Its year clicks into the resonance chain like a gear tooth.", kind: 'planet', m: 3.968e-6, r: 4.808e-5, rot: 296.4, atmoType: 'CO2', atmo: 1.1, co2: 0.3, water: 0.8,
      el: { a: 0.04683, e: 0.002, i: 0, L: 285, peri: 0, node: 0 } },
    { name: 'TRAPPIST-1 h', lore: "The runt at the cold edge, three times closer to its star than Mercury is to ours \u2014 and still frozen. Small stars keep small kingdoms.", kind: 'planet', m: 9.791e-7, r: 3.215e-5, rot: 450.6, atmoType: 'CO2', atmo: 0.15, co2: 0.05, water: 0.65,
      el: { a: 0.06189, e: 0.006, i: 0, L: 322, peri: 0, node: 0 } },
  ];

  ORR.starColor = function (m) {
    if (m < 0.45) return '#ff8a5c';   // M — red dwarf
    if (m < 0.8) return '#ffb36b';    // K — orange dwarf
    if (m < 1.04) return '#ffd27d';   // G — sunlike yellow
    if (m < 1.4) return '#ffe9c2';    // F — yellow-white
    if (m < 2.1) return '#f4f6ff';    // A — white
    return '#bcd2ff';                 // B/O — blue
  };

  // real spectral classes, by mass (display flavor for the panel)
  ORR.spectralName = function (m, age = 0.5) {
    if (age > 1) return 'red giant';
    if (m < 0.45) return 'M-type red dwarf';
    if (m < 0.8) return 'K-type orange dwarf';
    if (m < 1.04) return 'G-type yellow star';
    if (m < 1.4) return 'F-type yellow-white star';
    if (m < 2.1) return 'A-type white star';
    if (m < 16) return 'B-type blue giant';
    return 'O-type blue monster';
  };

  ORR.fmtMass = function (m) {
    if (m < 1e-11) return (m * 1.989e30 / 1e12).toPrecision(2) + ' billion tonnes';
    if (m >= 0.05) return (m).toPrecision(3) + ' suns';
    if (m >= 2e-4) return (m / ORR.MJUP).toPrecision(3) + ' × Jupiter'; // real giant territory
    if (m >= 5e-8) return (m / ORR.MEARTH).toPrecision(3) + ' × Earth'; // super-Earths stay in Earths
    return (m / ORR.MMOON).toPrecision(3) + ' × Moon';
  };

  // does this text mention this exact name? (word-boundary aware, so
  // "Embryo I" does not haunt the stories of Embryo II through XIII)
  ORR.mentions = function (text, name) {
    let idx = 0;
    while ((idx = text.indexOf(name, idx)) !== -1) {
      const before = idx === 0 ? ' ' : text[idx - 1];
      const after = text[idx + name.length] || ' ';
      if (!/[A-Za-z0-9]/.test(before) && !/[A-Za-z0-9]/.test(after)) return true;
      idx += name.length;
    }
    return false;
  };

  // full Roman numerals (the old table stopped at X, so comet 100 was ten X's in a row).
  // Past 3999 Roman runs out of honest symbols — plain digits take over.
  ORR.roman = function (n) {
    n = Math.floor(n);
    if (!(n >= 1)) return 'I';
    if (n > 3999) return String(n);
    const R = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
      [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let s = '';
    for (const [v, sym] of R) while (n >= v) { s += sym; n -= v; }
    return s;
  };
})();

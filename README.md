# Orrery

**A solar system you can break — and watch the physics answer.**

Orrery is an n-body planetary-system simulator that runs in the browser. Gravity is the only script:
planets, moons, comets and stars move under full Newtonian gravity (plus first-order general
relativity near stars), and everything else — climate, atmospheres, ice ages, tidal locking, what
counts as a planet — is derived from that motion rather than assigned: computed from physics where
it can be, and by clearly labelled approximations where it can't.

**[Open Orrery →](https://szyzgz.github.io/Orrery/)** · plain HTML/CSS/JavaScript · no build step ·
no dependencies · works offline (installable PWA)

![The inner solar system in March 2000, with Earth's profile open](docs/solar-system.png)

---

## What you can do

- **Start from real data**: the solar system on 1 January 2000 (JPL J2000 elements), TRAPPIST-1's
  seven worlds, or Kepler-16, the first planet confirmed to orbit two suns.
- **Grow a system from dust**: a young star and a thousand crumbs of rock and ice. Embryos condense,
  sweep up pebbles, cross the frost line, become giants or get ejected. Nothing is placed by hand.
- **Interfere**: add a body, change a mass, move a planet inward, delete the Moon — or, as a thought
  experiment, compress Jupiter until deuterium ignites in his core — then watch what follows.
- **Watch chaos happen**: *ghost futures* run copies of the system side by side, each nudged by 15 km,
  and measure how fast they diverge.
- **Read each world**: every body has a profile with its classification, climate, orbit,
  habitability, and a chronicle of what happened to it. The logbook keeps every event in the
  system, filterable by kind, so nothing that flashes past at high warp is lost.

![The Jupiter Squeezer, a thought experiment: Jupiter compressed to 7 % of his size until deuterium ignites in his core; Io glows at 277 °C and Europa's oceans begin to boil](docs/jupiter-squeezer.png)

## The physics, briefly

Units are AU, years and solar masses, with G = 4π².

| Part | How |
|---|---|
| **Integrator** | Velocity-Verlet with an adaptive global timestep set by the tightest pair's orbital timescale. Verlet is symplectic only at a fixed step, so adapting it gives up that guarantee: energy conservation is measured, not assumed (below) |
| **Gravity** | Full n-body Newtonian; first post-Newtonian GR correction for star–body pairs |
| **Events** | Mergers conserve momentum; oblique impacts leave debris moons; bodies inside the Roche limit become rings |
| **High warp** | Tight moons and isolated binaries switch to exact analytic two-body orbits (Kepler propagation) and rejoin the integrator when time slows down |
| **Belts** | ~1,460 test particles (asteroid belt, Trojans, Kuiper belt) feel gravity without exerting it |
| **Climate** | Self-consistent surface temperature: summed starlight, greenhouse, water-vapour and ice–albedo feedback, tidal heating, thermal inertia, seasons from real axial tilt |
| **Atmospheres** | Kept or lost by Jeans escape; stripped by the stellar wind without a magnetic dynamo; free oxygen decays unless life renews it (abiotic oxygen buildup is not modeled) |
| **Classification** | Re-evaluated continuously against the IAU criteria — Pluto is a dwarf planet because it has not cleared its orbital neighbourhood (Neptune dominates the lane it crosses): *derived*, not hardcoded |

The full inventory — every mechanism, its equations and calibration, and what is deliberately
**not** simulated — is in **[PHYSICS.md](PHYSICS.md)**. Each mechanism there is marked as real
physics, a rule-based approximation, or time-compressed.

## Checked against measurement

![Kepler-16: a gas giant circling both stars of a binary, around their shared barycenter](docs/kepler-16.png)

Asserted by the test suite on every push:

| Quantity | Orrery | Reference |
|---|---|---|
| Mercury's relativistic perihelion precession | 43.1″ / century | 43.0″ / century |
| Kepler-16 binary period | 41.1 d | 41.08 d (Doyle et al. 2011) |
| Kepler-16 b orbital period | 228.8 d | 228.8 d |
| Halley's comet period | 75.3 yr, retrograde | 75.3 yr |
| Moon's orbital period | 27.28 d | 27.32 d |
| Venus surface temperature (runaway greenhouse) | 495 °C | ~464 °C |
| Energy drift, full solar system over 8 years | 7 × 10⁻¹¹ | 0 (exact in theory) |

Measured during development and documented in [PHYSICS.md](PHYSICS.md):

- **Kepler-16's eclipsing-binary light curve**: ~12 % and ~1.4 % dips vs. the observed ~13 % and
  ~1.6 %, untuned.
- **Emergent Milankovitch cycle**: over a 180,000-year run, Earth's eccentricity oscillates
  0.002–0.038 on its own (real range 0.00–0.06), and the polar caps grow and shrink in answer.
- **Eclipse geometry**: the Moon on the Sun–Earth line covers 91.2 % of the Sun — the near-coincidence
  of apparent sizes behind annular eclipses, found by the geometry.

## Run it

**Nothing to install:** open **[szyzgz.github.io/Orrery](https://szyzgz.github.io/Orrery/)** in any
modern browser — desktop, tablet or phone. Mouse, trackpad and touch all work.

### From source

```sh
open index.html               # or double-click it; no server needed
node test/test_physics.js     # physics suite, headless (Node 18+)
```

The suite replays the same universe on every run (all random draws go through one seeded generator)
and checks the engine against the values above, plus conservation laws, climate feedbacks,
classification, save/restore and planet formation. Speed benchmarks are strict on a local machine and
informational on shared CI runners.

## Layout

```
index.html          markup and panels
style.css           styling
js/data.js          initial conditions: solar system (J2000), TRAPPIST-1, Kepler-16
js/kepler.js        two-body solver: state vectors ⇄ orbital elements, propagation
js/physics.js       the engine: integrator, collisions, climate, atmospheres, classification
js/render.js        canvas map, orbits, procedural planet portraits
js/ui.js            panels, editing, saves, time controls
js/title.js         title screen and presets
js/main.js          startup, input (mouse, trackpad, touch), main loop
test/               headless physics suite
```

## Data sources

- Planetary orbits: JPL, *Keplerian Elements for Approximate Positions of the Major Planets* (J2000).
- Kepler-16: Doyle et al. 2011, *Science* 333, 1602.
- TRAPPIST-1: measured orbits, masses and radii (Agol et al. 2021, *Planet. Sci. J.* 2, 1);
  atmospheres and water are labelled guesses.

## Credits

**Concept, direction and testing:** Jacqueline Richter<br>
**Code and physics engine:** Claude (Anthropic): Claude Fable 5, later Claude Opus 5.5

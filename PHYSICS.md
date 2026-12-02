# The Physics of Orrery — the complete inventory

Everything the simulator actually considers, with the real numbers. Units throughout:
AU (distance), years (time), solar masses M☉ (mass). G = 4π² in these units.

Legend: ● computed from physical law or measured data · ◐ physically motivated rule or calibrated
approximation · ○ time-compressed (slow processes sped up, causal order kept)

Most of the climate, geology, atmosphere and stellar-evolution mechanisms below are ◐: compact rules,
calibrated so the real planets come out right, not comprehensive models. The orbital dynamics are ●.

---

## 1. Gravity & motion

- ● **Full n-body gravity** — every body pulls on every other body, Newtonian. No rails, no scripts.
- ● **Velocity-Verlet integration** (symplectic at a fixed step; the adaptive step below gives that guarantee
  up, so energy conservation is measured rather than assumed: drift ~1e-10/decade in the tests), with an
  **adaptive global timestep**: dt = τ/50, with τ = √(d³ / (G·(m₁+m₂))) the tightest pair's orbital timescale. Close
  encounters automatically get resolved finely.
- ◐ **Collisions**: bodies merge when surfaces touch; momentum conserved exactly; radii combine by volume.
- ◐ **Debris moons** (the Theia mechanism): an *oblique* impact (impact parameter > 0.4 of combined radii)
  between comparably-sized bodies (mass ratio 0.005–1) leaves ~8% of the impactor in orbit as a new moon,
  spawned at 12 radii (real moons form closer, then tidally migrate outward within ~10 Myr — we skip the wait).
- ◐ **The Roche limit**: a small body inside d = 1.26·R·∛(m_big/m_small) is tidally shredded into a **ring**
  instead of colliding. This is where ring systems come from; sungrazing comets meet it too.
- ● **Hill spheres, emergently**: a planet only holds moons within ~⅓–½ of its Hill radius
  (a·∛(m/3M★)) — not enforced by a rule; the n-body dynamics simply destroys transgressing moons
  (the designer warns at 0.45·R_H, where test moons placed farther out were repeatedly lost).
- ● **Hyperwarp** (≥1000 yr/s): tightly-bound moons and the belt switch onto *exact analytic two-body
  orbits* (Kepler propagation), freeing the integrator to take planet-sized steps — ~50× speedup.
  Their mutual perturbations pause (announced honestly); everything rejoins full n-body when you slow down.
- ● **Test particles** (~1,460): the asteroid belt, Jupiter Trojans, Kuiper belt. They feel gravity from
  major bodies but exert none — honest, since the real belt totals ~3% of the Moon's mass.
- ● **Ghost futures**: full parallel copies of the system, each perturbed ±15 km, integrating side by side —
  deterministic chaos made visible. Divergence is measured and reported; stable systems demonstrate stability.
- ● **Initial conditions**: JPL J2000 orbital elements — the planets are where they truly were on
  Jan 1, 2000. Halley's comet returns in 2061, on schedule.
- ● **General relativity, first post-Newtonian order**: near a star, spacetime curvature bends orbits
  beyond Newton — the extra acceleration **a** = (GM / c²r³)·[(4GM/r − v²)·**r** + 4(**r**·**v**)·**v**] (**r**, **v**: the
  body's position and velocity relative to the star) makes perihelia precess.
  Verified against the classic test of general relativity: Mercury precesses at a measured **43.1″/century** vs the famous
  43.0 that Le Verrier couldn't explain (he blamed a hidden planet, "Vulcan"; there was no planet — space
  itself was bending). Applied to star–body pairs within 5 AU·√m★, where it matters.
- ◐ **Interstellar visitors** ('Oumuamua and kin): every few centuries something falls in from another
  star's family on a hyperbolic path (e > 1 — it was NEVER bound), rounds the sun, and leaves forever.
  Discovered like the real one was: announced only when it crosses ~5 AU, sometimes after its perihelion
  has already happened. Not a user edit — even locked systems receive visitors, because nature sends them.
- ● **The conservation ledger** (bodies pane, bottom line): live relative drift of total energy and
  angular momentum — what nature conserves exactly, the integrator conserves almost, and the 'almost'
  is displayed rather than hidden. Collisions and user edits legitimately change the totals, so the
  ledger rebases after each event and shows drift *since*.
- ● **Seeded dice**: every physically random draw (planet births, ghost nudges, visitor arrivals) goes
  through one seedable generator, so the test suite replays the exact same universe every run —
  reproducibility is part of honesty.
- ● **Binary stars, done right** (Kepler-16 preset — the real "Tatooine", first circumbinary planet ever
  confirmed): the engine understands that a world with two suns orbits their common **barycenter** with
  their **combined mass** — elements about one star alone would wobble and lie about the period. Both
  periods land on the discovery paper's measurements (binary 41.1 d, planet 228.8 d, Doyle et al. 2011).
  Emergent and unprogrammed: the binary's rotating pull *forces* the planet's eccentricity to breathe
  (0.007 → ~0.10), exactly as the circumbinary literature predicts. Warmth from both suns was already
  honest — flux always summed every star in the sky.
- ● **Pair rails**: a tight, isolated binary is an exact two-body problem, so at high warp the pair's
  waltz is solved analytically instead of stepped — the barycenter (carrying both masses) stays in the
  integrator, both suns are painted at their true positions every step, and the timestep pacer is freed
  (~200× in the twin nursery). Starlight, rendering, and disk-stirring all read the painted truth; the
  planet's orbit doesn't change by more than a part in a thousand across the fold.
- ● **The twin nursery** (preset): two newborn suns sharing one planet-forming disk. The binary's
  stirring carves the inner cavity live — the circumbinary stability edge, the same line Kepler-16b
  parks just outside of in real life — and any embryo that condenses is born with two suns over it.

## 2. Stars

- ◐ **Fusion thresholds**: 13 Jupiter-masses → deuterium fusion (brown dwarf); 80 M♃ (0.0763 M☉) →
  hydrogen fusion (star).
- ◐ **Luminosity** L = M^3.5 (main-sequence mass–luminosity relation), scaled by **age**:
  70% at birth (the faint-young-Sun effect) → 130% near the end, then a red-giant ramp to ~×325.
  Luminosity is *derived*, never set — mass and age are the only dials, as in reality.
- ◐ **Lifetimes**: 10·M^−2.5 Gyr (the Sun: 10 Gyr; a 10 M☉ brute: ~30 Myr). Age editable in % or Gyr.
- ◐ **Spectral classes** by mass: M (red dwarf) < 0.45 < K (orange) < 0.8 < G (yellow, the Sun) < 1.04 <
  F < 1.4 < A < 2.1 < B < 16 < O. Colors follow.
- ◐ **Stellar death** at 120% of lifetime: below 8 M☉ → **white dwarf** (keeps ~55% of mass — the shed
  envelope loosens every orbit in the system); at 8 M☉+ → **supernova**: a 1.4 M☉ neutron star remains,
  the lost mass unbinds surviving planets, and the blast sears every atmosphere, ocean, and biosphere.
- ◐ **Stellar surfaces, as the eye would see them** — the disc's color is the blackbody color of the
  star's effective temperature, derived from what the simulation already knows (L = 4πR²σT⁴: the Sun
  5,772 K, TRAPPIST-1 ~2,000 K in this model's slightly dim red-dwarf physics). Limb darkening follows
  the Sun's measured quadratic law, per color — blue darkens most toward the edge, red least — so the
  limb glows warm while the center looks white. Sunspots come in bipolar groups at low latitudes, as
  many as the star's activity sets (§12), renew about monthly, and ride **differential rotation** (the
  Sun's law: equator 25.4 d, poles ~35 d); faculae brighten around them toward the limb. Stars spin
  at measured rates (the Sun 25.4 d, Kepler-16 A 35.1 d, TRAPPIST-1 3.3 d). Stylized: granulation is
  drawn far coarser than real granules (~1,000 km, 1/700 of the Sun's radius, which would be
  invisible), spots up to ~2× real size, and the same limb-darkening law serves every star.

## 2b. The Jupiter Squeezer — a speculative thought experiment

Not a validated fusion model: a "what if" built from one physically motivated scaling, kept because
the question it answers is a good one. Deuterium burning is also not hydrogen burning — a squeezed
Jupiter flickers like a young brown dwarf; it never becomes a star.

- ◐ **Compression**: any world can be squeezed below (or relaxed above) its natural radius
  (0.05–1.5×). Density, surface gravity, escape velocity and gas retention all follow from the
  new radius with no special cases.
- ◐ **Deuterium flash by virial temperature**: a core ignites at a *temperature*, and T_core
  scales as M/R. A natural 13 M♃ body reaches deuterium-burning conditions by mass alone; a
  crushed gas giant can fake the same M/R — Jupiter lights at roughly 1/13 of his natural size.
  The flash shines at ~1.2×10⁻⁴ L☉ (young-brown-dwarf bright), which genuinely roasts nearby
  moons (Io: ~×376 flux at full squeeze). Release the squeeze and the core cools and goes dark.
- ○ **Finite fuel**: the deuterium inventory burns down over ~30,000 squeezed years — compressed
  (time-compressed like everything else here), and once spent, no squeezing ever relights it.
- Honesty note: real degenerate-matter physics would strongly resist this compression; the
  Squeezer assumes an unexplained external pressure. It answers the question "could Jupiter
  become a star?" — briefly, under enough compression, and at the cost of his moons' climates.

## 2c. The radio sky — a star as a radio telescope sees it

In visible light we see the photosphere. At radio wavelengths the view climbs: millimetre waves come
from the low chromosphere, centimetre waves from the upper chromosphere, metre waves from the corona,
which is opaque to them. The radio Sun is hotter and larger the longer the wavelength, and its limb
brightens instead of darkening.

- ● **Free-free opacity of the corona**: κ = 9.78×10⁻³·n²/(ν²T^1.5)·(18.2 + ln T^1.5 − ln ν) (cgs; the
  coronal Gaunt factor, Dulk 1985), integrated through an exponential corona with the values fitted to
  the quiet Sun by Zirin, Baumert & Hurford (1991): T = 10⁶ K, base density 3.2×10⁸ cm⁻³, scale height
  5×10⁹ cm.
- ● **Radiative transfer**: T_b = T_cor·(1 − e^(−τ/μ)) + T_chr·e^(−τ/μ), μ = cos of the angle from disc
  centre. The slanting path through the corona near the limb is what brightens it: at 21 cm the model's
  limb (μ = 0.2) is ~3.5× brighter than the centre.
- ◐ **Chromosphere temperature by frequency**: higher frequencies look deeper and cooler. Anchored to
  measurements and interpolated in log ν: ~11,000 K across 1.4–18 GHz (Owens Valley, Zirin et al. 1991),
  7,300 K at 100 GHz and ~6,000 K at 230 GHz (ALMA). Tests at 100 and 230 GHz therefore check the
  calibration; the tests at 1.4–18 GHz and at metre waves check the physics.
- ◐ **Radio size**: where the corona's optical depth reaches 1. A single scale height understates the
  metre-wave Sun (model 1.03 R☉ at 150 MHz; observed ~1.2–1.3 R☉, where refraction, scattering and the
  corona's slower falloff matter), so sizes grow in the right direction but not by the right amount.
- Disc-centre values from the model: 7,300 K at 3 mm · 11,100 K at 1.8 cm · 16,400 K at 10.7 cm ·
  32,700 K at 21 cm · ~890,000 K at 2 m. The visible surface is 5,772 K.
- Not yet modelled: active regions (bright at centimetre wavelengths over sunspots, the reverse of visible
  light), the 10.7 cm activity index (needs the whole disc and the corona above the limb integrated),
  radio bursts from flares, and other stars (every star currently wears the solar template).

## 3. Temperature & climate (rocky worlds)

- ● **EMERGENT ICE AGES (Milankovitch cycles)** — measured, not scripted (the orbital cycle is pure n-body;
  the climate's answer runs on the ◐ rules below): over a 180,000-year
  hyperwarp run, Earth's eccentricity oscillated 0.002→0.038 all by itself (the Laplace–Lagrange
  secular cycle, straight out of raw n-body gravity; real Earth: 0.00–0.06 per ~100 kyr), the
  thermal-memory ocean cooled ~2 °C in answer, and the ice-albedo feedback quintupled the polar
  caps (2.8%→13.7%). Orbital forcing → thermal memory → glacial response, assembled from parts
  that were never told about each other. A narrator announces glacial onsets (caps ≥18%, held
  400 yr) and releases (≤10%): "an ice age tightens its grip…"
- ◐ **Thermal inertia**: the thermometer reads a *lagged* temperature that relaxes toward radiative
  equilibrium with a memory timescale τ — bare rock ~a week (instant at our cadence), thick air adds
  ~0.15 yr per bar, liquid oceans add up to ~8 yr. Eccentric seasons therefore wobble airless worlds
  hard (real: Mars's insolation swings ~±20% per lap) while ocean worlds coast through them
  (tested: same orbit, dry rock swings ~69 °C, ocean world ~7 °C). Direct edits re-appraise
  instantly — user edits happen outside simulated time.

Surface temperature is solved **self-consistently** — a damped iteration, because the ingredients feed back
on each other. The runaway states are *found by the solver*, not scripted.

- ● **Base**: blackbody equilibrium from summed starlight of every luminous body (278.6 K at 1 AU per L☉).
- ◐ **Tidal heating** added in quadrature (T⁴): T_tidal = 102·(R·m_parent²·e²/a⁶)^¼ K — calibrated so Io
  glows with ~80 K of internal friction, Europa ~57 K, our Moon a negligible 19 K. An eccentric moon of a
  gas giant can be genuinely warm at 5 AU.
- ◐ **Greenhouse**: ΔT = 8·P^0.85·(T_base/278.6) K, over total pressure (set atmosphere + volcanic CO₂ +
  water vapor). Calibrated: Earth's 1 bar → ~15 °C; Venus's 92 bar → ~490 °C.
- ◐ **Water-vapor feedback**: saturation vapor pressure via Clausius–Clapeyron (1 bar at 100 °C). Warm
  oceans evaporate → vapor traps heat → warmer. Converges for temperate worlds; **runs away** for hot ones.
- ◐ **The moist greenhouse** (~40–80 °C): oceans stay liquid while vapor reaches the stratosphere, gets
  photolyzed, and hydrogen escapes — the world dries out ○ (~an ocean per 20k yr per bar of vapor;
  Venus's actual first wound). Below 40 °C the **cold trap** keeps water safe — why Earth still has oceans.
- ◐ **Ice–albedo feedback**: polar caps grow as a world cools — iceFrac = (15 − T)/45 — and reflect
  sunlight (cooling ×(1 − 0.12·water·iceFrac)), which grows them further. Caps are a *slow* variable
  (τ ≈ 400 yr ○) so seasons don't flicker them. Past ~90% coverage: **snowball**, self-sustaining
  (the hysteresis is emergent — the solver simply finds the cold branch until forcing overpowers it).
- ◐ **Seasons**: hemisphere temperatures from real geometry — axis orientation · star direction — with
  amplitude 0.11·T_K·sin(tilt), calibrated to Earth's ±12 °C. Earth's January is northern winter, correctly.
- ◐ **Day/night sides**: tidally-locked worlds and very slow rotators (>400 h) show eternal day/night
  temperatures instead; atmosphere ferries heat to the night side (redistribution 0.15 + 0.65·√P).

## 4. Geology

- ◐ **Plate tectonics** on big rocky worlds (0.3 Earth-masses and up): the **carbonate–silicate
  thermostat**. Volcanoes exhale CO₂ (+1 bar per 150k yr ○); rain weathering warm rock inhales it
  (timescale 2,000·2^((15−T)/10) yr — faster when hot).
- ◐ **Consequences**: frozen worlds can't weather → CO₂ banks under the ice until the greenhouse cracks
  the snowball open (the real escape). Worlds that lose their water lose the inhale forever → volcanism
  buries them under a crushing CO₂ sky — Venus-like worlds emerge on their own. Small worlds:
  stagnant crust, no thermostat (as on Mars).

## 5. Atmospheres — earned, not chosen

- ◐ **Jeans escape**: a gas is retained only if escape velocity ≥ 6.8× the thermal speed of its molecules
  (0.157·√(T/μ) km/s; μ: CO₂ 44, N₂/O₂ 28, CH₄ 16, H₂/He 2.4). The threshold is calibrated needle-fine:
  Earth keeps N₂ (ratio 22) but leaks hydrogen (6.5); frigid Titan keeps methane (7.1); the Moon can hold
  nothing (4.8). Losing gases bleed with 5–50k-yr half-lives ○.
- ◐ **Giants capture primordial H₂/He** — at ≥10 Earth-masses it's not a choice.
- ◐ **Oxygen as a biosignature**: O₂ reacts with rock and vanishes in ~120k yr ○ unless living
  photosynthesis renews it. Earth's breathable sky exists *because* Earth's data includes its biosphere.
  In the model only life sustains O₂; real worlds can also build up oxygen without life (see the
  honesty appendix).
- ◐ **Magnetic shields**: a molten-core dynamo needs ≥0.25 Earth-masses *and* rotation faster than ~200 h
  (Venus, at 243 days/turn, correctly has none). Unshielded worlds near a star are stripped by the stellar
  wind (100k-yr half-life ○) — the Mars story — unless the atmosphere is thick enough to self-shield (>2 bar).
- ◐ **Volcanic CO₂** is tracked as its own reservoir and counts toward everything: greenhouse, pressure,
  habitability, escape.

## 6. Rotation, tilt & spin

- ● Real rotation periods (Venus −5,832 h retrograde; Jupiter 9.9 h) and real axial tilts
  (Uranus 97.8°, Venus 177.4°).
- ● **Tidal locking is a STATE, not a stamp**: a world counts as locked when its actual day matches its
  actual year within 2%. Every major moon carries its real measured rotation — and each one locks on real
  data alone (the Moon's true 655.7 h day vs its simulated 654.8 h orbit: 0.13% apart). Mercury is
  correctly NOT locked — her 1,407.6 h day is the famous 3:2 resonance, not synchronism (an earlier
  distance-zone rule wrongly stamped her locked; this fixed it).
- ◐ **Tidal spin-down**: the parent's pull raises a bulge, the bulge lags, the lag is a brake. Spin relaxes
  toward synchronous in frequency space with timescale τ = 500 Myr · (a/0.387 AU)⁶ / m_parent² —
  so Mercury despins in ~500 Myr, Earth is safe for ~150 Gyr, a re-spun moon of Jupiter is recaptured in
  decades–centuries, and TRAPPIST-1 worlds are re-locked almost immediately. Day length is now EARNED:
  give a close-in world a custom day and watch the tides grind it back. A retrograde spinner brakes
  through an enormous stalled day (the sim caps it at ten million hours) before spinning up prograde —
  Venus's far future. An emergent consequence: as a world despins past a ~200 h day it loses its
  dynamo (§ below), the magnetic shield fails, and the stellar wind begins stripping its air.
  Tidal locking changes more than the day length — it removes the world's protection.
- ◐ **Obliquity chaos** (Laskar): a rocky planet's tilt random-walks ~12° per √Myr — *unless* a large moon
  (≥0.5% of its mass, nearby) anchors it. Earth's Moon is a load-bearing moon. Mars wanders. Delete the
  Moon and wait.

## 7. Classification — titles are earned

Every body is continuously re-evaluated against the actual criteria:

- ◐ Fusion classes (star flavors, brown dwarf), remnants (white dwarf, neutron star)
- ◐ Gas giant ≥ 0.2 M♃ · ice giant ≥ 10 M⊕ · below ~Ceres-mass (roundness limit): asteroid
- ◐ **Comet** = sub-round + icy + eccentric (e > 0.5); comets grow tails near stars (pointing *away* —
  blown by light), spend ice each pass, and sputter out into dark rocks
- ● Moon = orbits a non-stellar body · rogue = bound to no star (ejections name their culprit)
- ◐ **The Pluto rule**: a round star-orbiter is a *planet* only if it has cleared its orbital zone — no
  comparable rival sharing the lane (3× mass dominance, ±3% zone margin) and, in the hatchery, not too
  much rubble (with 2× hysteresis so titles don't flap). **Pluto is demoted because it has not cleared its
  orbital neighbourhood — Neptune dominates the lane Pluto crosses. Derived, not hardcoded.**

## 8. Habitability

A report, not a vibe — and deliberately Earth-centric: it asks whether life *as we know it* could live
there. Essentials: liquid water · total air pressure 0.1–20 bar · enough mass to hold it.
Comforts (each missing one downgrades to "harsh but livable"): temperature roughly 5–38 °C · breathable
N₂/O₂ at 0.3–5 bar with CO₂ below choking levels · magnetic shield · not star-locked · sane tilt (<54°) ·
tame orbit (e < 0.3) · a star that doesn't flare (≥0.25 M☉). Special verdicts: **"subsurface ocean?"** for
icy tidally-heated worlds (Europa's real story) and "dead world" for anything without a surface.

## 9. Life

○ Timescales compressed (real life took ~1 Gyr), mechanism honest:

- Stay habitable ~50k years → **microbial life** (needs liquid water — *not* oxygen; early Earth's
  microbes rose under a CO₂ sky).
- ~250k calm years → **photosynthesis**, which *oxygenates the atmosphere* — in the model, the only way
  to a breathable sky that lasts. Planets visibly turn green.
- If the climate turns hostile for long enough, life dies out, and the log records it.

## 10. Planet formation (the hatchery)

- ◐ **Streaming instability**: the disk starts as a star + 1,000 mass-carrying crumbs (62 M⊕ total) and
  *nothing else*; knots collapse into embryos (~1 per 1,500 yr, up to 14) — each born from a real crumb at
  its real position, icy beyond the **frost line** (2.5·√L AU).
- ◐ **Pebble accretion**: during the gas era, embryos sweep a fraction (0.25) of their *Hill radius* — the
  real mechanism, ~100× their physical cross-section — so growth runs away: the big get bigger.
- ◐ **Ice delivery**: icy crumbs carry water; outer embryos form waterlogged, inner ones dry — the actual
  reason Earth is rocky and dry-ish.
- ◐ **Core accretion**: reach ~8 M⊕ *while the gas disk lasts* (80k yr ○) and the embryo drinks gas,
  ballooning toward gianthood — which is why a giant must form early, before the gas is gone.
- ◐ **The giant-impact era**: when the gas blows away, drag ends and the leftover rubble *stirs* the
  young planets until orbits cross — collisions, debris moons (free-range Theias), ejections.
- ◐ **Planethood, earned live**: every embryo starts a dwarf planet wading in rubble and is promoted by
  the same cleared-neighborhood rule that demoted Pluto.

## 11. Appearance is diagnosis

Nothing is painted. Colors derive from state: photosynthetic + oceans = green · rusted dry worlds ·
sulfur volcano-moons (dry + tidally kneaded) · methane smog (hides the ice — Titan) · blinding thick
clouds (Venus) · snowballs · lava glow (≥600 °C) · temperature-banded giants (Neptune blue → Jupiter tan) ·
airless crater-gray. Polar caps render at the actual tilted poles; rings, comet tails, and spectral star
colors follow the physics.

- ◐ **Planetary rings, at measured radii** — all four giants carry their real ring systems:
  Saturn's D, C and B rings, the Cassini Division (117,580–122,170 km), the A ring with the Encke
  Gap, and the narrow F ring; Jupiter's faint dusty halo, main ring and gossamer rings; Uranus's ten
  narrow, charcoal-dark rings (6, 5, 4, α, β, η, γ, δ, λ, ε — the ε ring at 51,149 km brightest);
  Neptune's faint dusty Galle, Le Verrier, Lassell, Arago and Adams rings. Rings lie in the planet's
  equatorial plane, so from above the ecliptic each projects to an ellipse squashed by |cos tilt|:
  Saturn's (26.7°) look nearly round, Uranus's (97.8°) stand as a narrow ellipse across the planet,
  and the near half passes in front of the globe. The planet's shadow falls across the far side.
  Brightness is compressed: Saturn's main rings are roughly a million times more opaque than
  Jupiter's, which at true contrast would be invisible, so the faint systems are drawn at the edge
  of visibility, in the right order. Not modeled: the clumpy arcs in Neptune's Adams ring, spokes,
  and ring particles' orbital motion (invisible in a uniform ring). Rings made by the Roche limit
  (§1) use a generic profile.

## 12. Shadows, scars, glows — hidden physics made visible

Everything in this section is *derived from state already in the simulation*; nothing is drawn on.

- ● **Eclipses & transits** — for each (star, world) pair, every third body between them is tested
  geometrically: angular radius of the occluder (R/along) vs the star's (R/d), perpendicular miss
  angle, and the exact circle–circle overlap area ÷ star area = fraction of that star's light hidden.
  Overlapping shadows take the max (never past total). This factor multiplies that star's term in the
  world's flux — an eclipse is a real dimming the climate feels. Rendered as a darkening of the world's
  disc by exactly the light lost. Verified: Moon on the Sun–Earth line covers 91.2% (apparent radii
  0.00452 vs 0.00473 rad — the real annular near-coincidence, found by the geometry); Moon behind Earth
  → 100%. Jupiter's Galileans eclipse on their real schedule (silently — routine clockwork; only a body
  crossing between a *planet* and its sun earns a headline).
- ● **Eclipsing-binary light curve** — for a stellar pair, the combined brightness a distant edge-on
  observer measures (line of sight fixed in the orbital plane). Kepler-16 yields a 41.1-day period with
  ~12% primary and ~1.4% secondary dips (observed: ~13% / ~1.6%) — untuned; it falls out of the real
  masses, radii and orbit. Shown on each star's profile.
- ◐ **Impact scars & impact winter** — collision severity = ½·μ·Δv² (reduced mass, real relative
  velocity) ÷ 0.6·G·M²/r (survivor binding energy), clamped 0–1. Rocky survivors record a permanent scar
  (size ∝ √severity) and an ejecta veil: opacity ∝ √severity, decaying exp(−t/τ) with τ = 2 + 40·severity
  yr (Chicxulub-scale: years; Moon-forming: decades). The veil multiplies incoming flux by (1 − 0.7·veil)
  — a real cooling. Measured: a 0.1 M⊕ impactor on Earth → severity 0.22, Earth 16 → −11 °C, veil gone
  by ~50 yr; the grown ice caps then held Earth cold on their own (emergent ice-albedo lock — the
  simulator's own snowball mechanism, not scripted).
- ◐ **Aurorae** — strength = air × wind × field. Field: the dynamo rule (mass ≥ 0.25 M⊕ and rotation
  < 200 h). Air: (P/0.3 bar)^½ capped at 1 (giants count as full air). Wind: stellar flux^0.35 with a
  floor. Color by composition, as the eye would see it: N₂/O₂ green-teal (the 557.7 nm oxygen line)
  with a red-magenta fringe; CO₂ green as well (freed oxygen, same line — Mars's first visible
  aurora, seen by Perseverance in 2024); H₂/He pink (hydrogen's H-alpha at 656 nm, with a lavender
  H-beta fringe — the familiar purple Jupiter aurorae are Hubble's ultraviolet in false color);
  nitrogen-methane air blue-violet (ionized N₂, 391/428 nm). Ovals ~20° from each pole in the tilted frame, brightest on the night
  side. Earth 0.78, Jupiter 0.49 > Saturn 0.41 > Uranus 0.34 > Neptune 0.32 (wind fades with distance);
  Mars, Venus, Titan, Moon: 0.
- ◐ **Tidal heating, graded** — the existing tidal temperature T = 102·(R·M_parent²·e²/a⁶)^¼ K now
  drives the rendering: vent count/size/heat ∝ (T − 22)/70, active plumes above ~57 K, and a map-view
  ember. Io 79.7 K, Europa 56.6, Titan 25.5, Moon 18.6, Ganymede 12.2, Earth 1.1. Circularize Io
  (e → 0) and T → 0: the vents, plumes and sulfur color all go.
- ◐ **Stellar activity & flares** — activity = 0.05 + 0.55·(1−age)^1.6 + 0.75·lowMass·(0.8+0.6·youth),
  lowMass ramping in below 0.6 M☉ (Skumanich spin-down + fully-convective dwarfs). Sun 0.23 (newborn Sun
  0.58); TRAPPIST-1 0.98. Flares roll per integrator step on the star's *own* seeded dice (never the shared
  physical stream — see below): rate 60·activity³ per year (Sun ≈ 1/yr, an M-dwarf ≈ 1/6 days), amplitude
  activity·(0.05 + 0.6·rand·activity) of the star's luminosity, e-fold 1.7–8.8 h. A flare multiplies that
  star's term in every world's flux — aurorae brighten in step. Starspots: count ≈ act²·22 + act·4, low
  latitudes, riding the real rotation.

---

## What is deliberately NOT simulated (honesty appendix)

- GR for star–star pairs (the correction below is the light-partner approximation; binary pulsar
  timing is a different simulator), gravitational lensing, and relativity on Kepler rails (at extreme
  warp, bodies ride analytic orbits and the GR correction is not applied)
- Weather, clouds, oceans as fluids; atmospheric circulation beyond one redistribution number
- Magnetic shielding is modeled as all-or-nothing: a dynamo world is spared stellar-wind stripping
  entirely. Real fields don't stop all loss (Earth still leaks hydrogen and oxygen at its poles), and the
  dynamo itself depends on far more than mass and spin (core composition, heat flow, convection)
- Thresholds are single numbers where nature has ranges: plate tectonics at 0.3 Earth-masses, a dynamo
  at 0.25, deuterium fusion at 13 Jupiter-masses (really ~11–16, depending on composition), the planet
  criterion's mass-dominance proxy. Each was chosen to reproduce the real Solar System
- Abiotic oxygen: water split by starlight, its hydrogen escaping to space, can leave oxygen behind
  without any life (proposed for early Venus and for planets of active red dwarfs). Here only life
  sustains O₂, so an oxygen-rich sky in Orrery always means a biosphere
- Dust-phase disk evolution (formation starts at the planetesimal stage)
- Moon–moon resonances *during hyperwarp* (they pause on their Kepler rails; announced in-app)
- Mutual tidal locking (Pluto–Charon face each other; we model Charon's side only)
- While a binary rides pair rails, lesser bodies' tiny tugs on the pair pause (same honest trade
  moons make) — the pair's own pull on everything stays real
- Galaxy-scale dynamics (out of scope for a planetary-system simulator)
- Eclipse shadows carry no atmospheric refraction or limb darkening; penumbra is the plain overlap fraction
- Impact winters, aurorae, starspots and flares are stylized renderings of derived quantities — not
  radiative transfer, not a stellar dynamo model. Flare *rates* are plausibility-tuned; flare *timing*
  is stochastic on a per-star seeded generator kept separate from the physical dice, so two otherwise
  identical systems (the ghosts test) integrate identically
- Aurorae take the spin axis as the magnetic axis (Earth's is 11° off; Uranus's is wildly off)
- Binary mutual eclipses are computed for one fixed edge-on line of sight (the light curve), and stars
  are allowed to shadow each other's light to third bodies; the pair's own discs are not rendered
  overlapping in the top-down map (we look at the plane from above)

## Time compressions (all marked ○ above)

Slow real processes are compressed to be *watchable* while keeping their causal structure: ocean loss,
oxygen decay, atmospheric stripping, CO₂ outgassing, life's emergence, disk lifetimes, snowball escapes.
Ratios between processes were chosen so the *stories* play out in the right order, as they did for the
real planets. Roughly: 1 sim-century of "slow geology" ≈ 1 real megayear.

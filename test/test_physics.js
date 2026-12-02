// Headless verification of the Orrery engine against real solar system facts.
const fs = require('fs');
const path = require('path');
const home = path.join(__dirname, '..');
for (const f of ['data', 'kepler', 'physics', 'radio']) eval(fs.readFileSync(path.join(home, 'js', f + '.js'), 'utf8'));

ORR.seedRand(4242); // deterministic dice: same universe every run

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  ok  ${name}${detail ? '  (' + detail + ')' : ''}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  (' + detail + ')' : ''}`); }
}
// speed benchmarks measure wall-clock throughput, which depends on the MACHINE, not the code.
// They must not fail the build on unknown hardware (CI runners are slow and shared) — but a
// regression should still be visible. So: strict on a developer machine, informational under CI.
const CI = !!process.env.CI;
function bench(name, rate, floor, detail) {
  if (rate > floor) { pass++; console.log(`  ok  ${name}${detail ? '  (' + detail + ')' : ''}`); }
  else if (CI) { console.log(`  ~~  ${name}  (${detail} — below the ${floor} yr/s floor, but this is a shared CI runner; not counted)`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? '  (' + detail + ')' : ''}`); }
}

const sys = ORR.createSolarSystem();
const idx = name => sys.meta.findIndex(b => b.name === name);

// --- initial sanity: osculating elements match the input data
for (const [name, a, e] of [['Mercury', 0.3871, 0.2056], ['Earth', 1.0, 0.0167], ['Neptune', 30.069, 0.0086]]) {
  const el = sys.orbitOf(idx(name));
  check(`${name} initial a`, Math.abs(el.a - a) / a < 0.01, `a=${el.a.toFixed(4)} vs ${a}`);
  check(`${name} initial e`, Math.abs(el.e - e) < 0.01, `e=${el.e.toFixed(4)} vs ${e}`);
}
const moonEl = sys.orbitOf(idx('Moon'));
check('Moon orbits Earth', sys.meta[moonEl.attractor].name === 'Earth', sys.meta[moonEl.attractor].name);
check('Moon period ~27.3 d', Math.abs(moonEl.period * 365.25 - 27.3) < 1.0, (moonEl.period * 365.25).toFixed(2) + ' d');

// --- new moons: sanity on periods and parents
for (const [name, parent, days] of [['Io', 'Jupiter', 1.77], ['Europa', 'Jupiter', 3.55], ['Ganymede', 'Jupiter', 7.15], ['Callisto', 'Jupiter', 16.69], ['Titan', 'Saturn', 15.95], ['Triton', 'Neptune', 5.88], ['Charon', 'Pluto', 6.39]]) {
  const el = sys.orbitOf(idx(name));
  check(`${name} orbits ${parent}, P~${days} d`,
    sys.meta[el.attractor].name === parent && Math.abs(el.period * 365.25 - days) / days < 0.03,
    `${sys.meta[el.attractor].name}, ${(el.period * 365.25).toFixed(2)} d`);
}

// --- integrate 8 years, check stability + energy conservation
const E0 = sys.totalEnergy();
const t0 = performance.now();
while (sys.t < 8) sys.advance(1, 1e9);
const wall = (performance.now() - t0) / 1000;
const E1 = sys.totalEnergy();
console.log(`  -- integrated 8 yr in ${wall.toFixed(2)} s wall (${(8 / wall).toFixed(1)} yr/s)`);
check('energy drift < 1e-5', Math.abs((E1 - E0) / E0) < 1e-5, ((E1 - E0) / E0).toExponential(2));
check('no bodies lost', sys.n === 19, `n=${sys.n}`);

const earthEl = sys.orbitOf(idx('Earth'));
check('Earth a stable after 8 yr', Math.abs(earthEl.a - 1.0) < 0.005, `a=${earthEl.a.toFixed(5)}`);
check('Earth period ~1 yr', Math.abs(earthEl.period - 1.0) < 0.005, `T=${earthEl.period.toFixed(5)} yr`);
const mercEl = sys.orbitOf(idx('Mercury'));
check('Mercury a stable', Math.abs(mercEl.a - 0.3871) < 0.004, `a=${mercEl.a.toFixed(4)}`);
check('Mercury period ~88 d', Math.abs(mercEl.period * 365.25 - 88.0) < 1.5, (mercEl.period * 365.25).toFixed(1) + ' d');
const moonEl2 = sys.orbitOf(idx('Moon'));
check('Moon still bound to Earth after 8 yr', sys.meta[moonEl2.attractor].name === 'Earth' && moonEl2.e < 0.2,
  `e=${moonEl2.e.toFixed(3)}`);
const ioEl2 = sys.orbitOf(idx('Io'));
check('Io still bound to Jupiter after 8 yr', sys.meta[ioEl2.attractor].name === 'Jupiter' && ioEl2.e < 0.05,
  `e=${ioEl2.e.toFixed(4)}`);

// --- head-on collision merges with momentum conservation
{
  const s = new ORR.System();
  s.addBody({ name: 'A', kind: 'planet', m: 3e-6, r: 4.3e-5, color: '#fff' }, { x: -1e-3, y: 0, z: 0, vx: 0.3, vy: 0, vz: 0 });
  s.addBody({ name: 'B', kind: 'planet', m: 1e-6, r: 3e-5, color: '#fff' }, { x: 1e-3, y: 0, z: 0, vx: -0.3, vy: 0, vz: 0 });
  s.rebuild();
  const px0 = 3e-6 * 0.3 - 1e-6 * 0.3;
  s.advance(0.5, 1e9);
  check('head-on: bodies merged', s.n === 1, `n=${s.n}`);
  check('head-on: momentum conserved', Math.abs(s.m[0] * s.vx[0] - px0) / Math.abs(px0) < 1e-9, (s.m[0] * s.vx[0]).toExponential(3));
  check('head-on: no debris moon (not glancing)', s.meta.length === 1);
}

// --- oblique impact spawns a debris moon on a bound orbit
{
  const s = new ORR.System();
  s.addBody({ name: 'Terra', kind: 'planet', m: 3e-6, r: 4.3e-5, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  const b = 1.3 * (4.3e-5 + 2.3e-5); // extra offset: gravity focuses the path inward
  s.addBody({ name: 'Impactor', kind: 'planet', m: 3.2e-7, r: 2.3e-5, color: '#fff' }, { x: 8e-4, y: b, z: 0, vx: -1.0, vy: 0, vz: 0 });
  s.rebuild();
  s.advance(0.1, 1e9);
  const moon = s.meta.find(m => m.kind === 'moon');
  check('oblique: debris moon formed', !!moon, moon ? moon.name : 'none');
  if (moon) {
    const mi = s.meta.indexOf(moon);
    const el = s.orbitOf(mi);
    check('debris moon on bound orbit', el && el.bound && el.e < 0.9, el ? `e=${el.e.toFixed(3)}` : 'no orbit');
    check('debris moon mass ~8% of impactor', Math.abs(moon.m - 0.08 * 3.2e-7) / (0.08 * 3.2e-7) < 1e-6);
  }
  const events = s.events.map(e => e.kind);
  check('collision + moon events logged', events.includes('collision') && events.includes('moon'));
}

// --- fusion classification
{
  const s = ORR.createSolarSystem();
  const j = idx('Jupiter');
  s.setMass(j, 15 * ORR.MJUP);
  check('15 Mjup -> brown dwarf', s.meta[j].kind === 'brown dwarf', s.meta[j].kind);
  s.setMass(j, 85 * ORR.MJUP);
  check('85 Mjup -> red dwarf star', s.meta[j].kind === 'red dwarf' && ORR.isStar(s.meta[j].kind), s.meta[j].kind);
  s.setMass(j, 1 * ORR.MJUP);
  check('back down -> gas giant', s.meta[j].kind === 'gas giant', s.meta[j].kind);
  check('radius model: Jupiter-ish radius at 40 Mjup',
    Math.abs(ORR.radiusForMass(40 * ORR.MJUP) / 4.67e-4 - 1) < 0.15,
    (ORR.radiusForMass(40 * ORR.MJUP) / 4.67e-4).toFixed(2) + ' Rjup');
}

// --- temperatures & climate events
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const tE = s.tempOf(ix('Earth'));
  check('Earth temp ~15 °C (with greenhouse)', Math.abs(tE - 15) < 5, tE.toFixed(1) + ' °C');
  const tV = s.tempOf(ix('Venus'));
  check('Venus ~460-540 °C (runaway CO2)', tV > 400 && tV < 560, tV.toFixed(0) + ' °C');
  check('Venus scorched', s.meta[ix('Venus')].climate === 'scorched', s.meta[ix('Venus')].climate);
  check('gas giants: no greenhouse applied', Math.abs(s.tempOf(ix('Neptune')) - (278.6 / Math.sqrt(30.1) - 273.15)) < 3,
    s.tempOf(ix('Neptune')).toFixed(0) + ' °C');
  const tMars = s.tempOf(ix('Mars'));
  const iM = ix('Mars');
  const dM = Math.hypot(s.x[iM] - s.x[0], s.y[iM] - s.y[0], s.z[iM] - s.z[0]);
  const expM = 278.6 / Math.sqrt(dM) - 273.15; // blackbody at Mars's current distance
  check('Mars temp matches its current distance', Math.abs(tMars - expM) < 2, `${tMars.toFixed(1)} °C at ${dM.toFixed(2)} AU (expect ${expM.toFixed(1)})`);
  check('Mercury starts scorched (silently)', s.meta[ix('Mercury')].climate === 'scorched', s.meta[ix('Mercury')].climate);
  check('Neptune starts frozen (silently)', s.meta[ix('Neptune')].climate === 'frozen', s.meta[ix('Neptune')].climate);
  check('no climate events at startup', !s.events.some(e => e.kind === 'climate'));
  s.setMass(ix('Sun'), 1.7); // hotter sun -> Earth should scorch immediately
  check('hot sun: Earth scorched', s.meta[ix('Earth')].climate === 'scorched', s.tempOf(ix('Earth')).toFixed(0) + ' °C');
  check('hot sun: climate event logged', s.events.some(e => e.kind === 'climate' && /Earth/.test(e.text)));
  s.setMass(ix('Sun'), 0.01); // kill the sun -> everything freezes, sun demoted
  check('dead sun no longer a star', !ORR.isStar(s.meta[ix('Sun')].kind), s.meta[ix('Sun')].kind);
  check('dead sun: Earth frozen', s.meta[ix('Earth')].climate === 'frozen');
}

// --- sandbox: spawn a planet around a lone star, verify its aimed orbit
{
  const s = new ORR.System();
  s.addBody({ name: 'Sun', kind: 'star', m: 1, r: 4.6524e-3, color: '#ffd27d' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  s.advance(1, 1e9); // lone star: time should still pass
  check('lone star: clock advances', s.t >= 1, `t=${s.t}`);
  const b = s.spawnBody(
    { name: 'Planet 1', kind: 'planet', m: ORR.MEARTH, r: ORR.radiusForMass(ORR.MEARTH), color: '#8fd6a8' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 }); // circular-orbit speed at 1 AU
  const el = s.orbitOf(s.meta.indexOf(b));
  check('spawned planet: a~1 AU circular', Math.abs(el.a - 1) < 0.01 && el.e < 0.01, `a=${el.a.toFixed(3)} e=${el.e.toFixed(4)}`);
  s.advance(5, 1e9);
  const el2 = s.orbitOf(s.meta.indexOf(b));
  check('spawned planet stable after 5 yr', el2.bound && Math.abs(el2.a - 1) < 0.01, `a=${el2.a.toFixed(3)}`);
  check('spawn event-ready (climate init, no crash)', s.meta[s.meta.indexOf(b)].climate === 'ok', s.meta[s.meta.indexOf(b)].climate);
}

// --- water: states follow climate, steam escapes forever
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  check('Earth starts with liquid oceans', s.meta[ix('Earth')].waterState === 'liquid', s.meta[ix('Earth')].waterState);
  check('Mars water is ice', s.meta[ix('Mars')].waterState === 'ice', s.meta[ix('Mars')].waterState);
  check('Europa water is ice', s.meta[ix('Europa')].waterState === 'ice', s.meta[ix('Europa')].waterState);
  check('Mercury is dry', !s.meta[ix('Mercury')].water);
  s.setMass(ix('Sun'), 1.8); // hot sun
  check('hot sun: Earth water boiling', s.meta[ix('Earth')].waterState === 'steam',
    s.meta[ix('Earth')].waterState);
  check('boil event logged', s.events.some(e => /boiling/.test(e.text) && /Earth/.test(e.text)));
}
{
  // scorched world loses its water permanently over ~30k years
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.addBody({ name: 'Hotworld', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.5 },
    { x: 0.3, y: 0, z: 0, vx: 0, vy: 2 * Math.PI / Math.sqrt(0.3), vz: 0 });
  s.rebuild();
  const hw = () => s.meta.find(b => b.name === 'Hotworld');
  check('hotworld starts scorched + steam', hw().climate === 'scorched' && hw().waterState === 'steam',
    `${hw().climate}/${hw().waterState}`);
  s.advance(100, 1e9);
  const wMid = hw().water;
  check('water escaping (steam world drains fast)', wMid > 0 && wMid < 0.5, `water=${wMid.toFixed(3)} after 100 yr`);
  s.advance(1500, 1e9);
  check('water gone within ~1.5k yr at full steam', hw().water === 0, `water=${hw().water}`);
  check('dry-forever event logged', s.events.some(e => /dry now — forever/.test(e.text)));
  s.advance(2000, 1e9);
  check('no water resurrection', hw().water === 0 && hw().waterState == null);
}

// --- greenhouse feedbacks: runaway steam + snowball albedo
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  // temperate world at 0.8 AU; then the star brightens and tips it over the edge
  s.addBody({ name: 'Runaway', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.5, atmo: 1 },
    { x: 0.8, y: 0, z: 0, vx: 0, vy: 2 * Math.PI / Math.sqrt(0.8), vz: 0 });
  s.rebuild();
  const rw = () => s.meta.find(b => b.name === 'Runaway');
  check('runaway: starts temperate + liquid', rw().climate === 'ok' && rw().waterState === 'liquid',
    `${rw().climate}/${rw().waterState}, ${s.tempOf(s.meta.indexOf(rw())).toFixed(0)} °C`);
  s.setMass(0, 1.3); // star brightens ~2.5x
  check('runaway: water boils after star brightens', rw().waterState === 'steam', rw().waterState);
  const T = s.tempOf(s.meta.indexOf(rw()));
  check('runaway: vapor feedback superheats the surface', T > 120, T.toFixed(0) + ' °C');
  check('runaway event logged', s.events.some(e => /runaway greenhouse/.test(e.text)));
}
{
  // snowball: same world, colder orbit — ice albedo keeps it extra cold
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.addBody({ name: 'Snowball', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1 },
    { x: 1.35, y: 0, z: 0, vx: 0, vy: 2 * Math.PI / Math.sqrt(1.35), vz: 0 });
  s.rebuild();
  const sb = s.meta.find(b => b.name === 'Snowball');
  const i = s.meta.indexOf(sb);
  check('snowball: water frozen', sb.waterState === 'ice', sb.waterState);
  const Tice = s.tempEq(i);
  sb.water = 0; // hypothetically dry: how warm would the rock be?
  const Tdry = s.tempEq(i);
  sb.water = 0.7;
  check('snowball: ice albedo makes it colder than dry rock', Tice < Tdry - 10,
    `iced ${Tice.toFixed(0)} °C vs dry ${Tdry.toFixed(0)} °C`);
}

// --- classification by real criteria (the Pluto rule, derived!)
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const kind = name => s.meta[ix(name)].kind;
  check('Sun classified: star', kind('Sun') === 'star', kind('Sun'));
  check('Earth classified: planet (zone cleared)', kind('Earth') === 'planet', kind('Earth'));
  check('Jupiter classified: gas giant', kind('Jupiter') === 'gas giant', kind('Jupiter'));
  check('Neptune classified: ice giant', kind('Neptune') === 'ice giant', kind('Neptune'));
  check('Pluto DERIVED as dwarf planet (crosses Neptune)', kind('Pluto') === 'dwarf planet', kind('Pluto'));
  check('Moon classified: moon', kind('Moon') === 'moon', kind('Moon'));
  check('no classification events at startup', !s.events.some(e => e.kind === 'star' || e.kind === 'world'));

  // spawn a Ceres-sized crumb -> asteroid; an Earth in the belt-ish clear zone -> planet
  const crumb = s.spawnBody({ name: 'Crumb', kind: 'planet', m: 1e-10, r: ORR.radiusForMass(1e-10), color: '#fff' },
    { x: 2.8, y: 0, z: 0, vx: 0, vy: 2 * Math.PI / Math.sqrt(2.8), vz: 0 });
  check('tiny body classified: asteroid', crumb.kind === 'asteroid', crumb.kind);

  // a second Earth sharing Earth's orbit: neither has a cleared zone anymore
  const rival = s.spawnBody({ name: 'Rival', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff' },
    { x: -1.0, y: 0, z: 0, vx: 0, vy: -2 * Math.PI, vz: 0 });
  check('orbit-sharing rival: dwarf planet', rival.kind === 'dwarf planet', rival.kind);
  s.classifyAll(false);
  check('Earth demoted by rival', s.meta[ix('Earth')].kind === 'dwarf planet', s.meta[ix('Earth')].kind);
}

// --- edit orbit distance in place
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const e0 = s.orbitOf(ix('Earth')).e;
  const ok = s.setOrbitDistance(ix('Earth'), 1.5);
  const el = s.orbitOf(ix('Earth'));
  check('orbit rescale: a -> 1.5', ok && Math.abs(el.a - 1.5) < 0.001, `a=${el.a.toFixed(4)}`);
  check('orbit rescale: eccentricity preserved', Math.abs(el.e - e0) < 1e-6, `e=${el.e.toFixed(5)} vs ${e0.toFixed(5)}`);
  check('orbit rescale: temp drops', s.tempOf(ix('Earth')) < 0, s.tempOf(ix('Earth')).toFixed(1) + ' °C');
  check('orbit rescale: rejects diving into the sun', s.setOrbitDistance(ix('Earth'), 0.003) === false);
  // the Moon should have been left behind at 1 AU... actually it stays with Earth? No — rescale moves only Earth.
  // Moon keeps Earth as attractor only if still nearby; just verify sim keeps running
  s.advance(0.5, 1e9);
  check('system integrates after rescale', s.t > 0.4);
}

// --- moist greenhouse: the 0.8 AU Earth-clone scenario
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Steamy', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2', tilt: 23 },
    { x: 1.0, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  const i = () => s.meta.indexOf(p);
  check('starts temperate at 1 AU', s.tempOf(i()) < 20 && p.waterState === 'liquid', s.tempOf(i()).toFixed(1) + ' °C');
  s.setOrbitDistance(i(), 0.8); // drag it inward
  const T = s.tempOf(i());
  check('0.8 AU: vapor feedback pushes past 40 °C', T > 40 && T < 70, T.toFixed(1) + ' °C');
  check('0.8 AU: water still liquid (not boiling)', p.waterState === 'liquid', p.waterState);
  const h = s.habitabilityOf(i());
  check('0.8 AU: NOT habitable — moist greenhouse', h.tier === 'harsh but livable' && /moist/.test(h.notes[0]), `${h.tier}: ${h.notes[0]}`);
  const w0 = p.water;
  s.advance(10000, 1e9);
  check('0.8 AU: water leaking to space while liquid', p.water < w0 - 0.02 && p.water > 0,
    `${w0} -> ${p.water.toFixed(3)} after 10k yr`);
  check('moist greenhouse event logged', s.events.some(e => /moist greenhouse/.test(e.text)));
  check('Earth at 1 AU still keeps its water', (() => {
    const s2 = ORR.createSolarSystem();
    const e = s2.meta.findIndex(b => b.name === 'Earth');
    return s2.tempOf(e) < 20 && s2.habitabilityOf(e).tier === 'habitable';
  })());
}

// --- ice-albedo cascade: the 1.1 AU "-2 °C but temperate?" scenario
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const mk = (name, a) => s.spawnBody({ name, kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2', tilt: 23 },
    { x: a, y: 0, z: 0, vx: 0, vy: 2 * Math.PI / Math.sqrt(a), vz: 0 });
  const cold = mk('Chilly', 1.1);
  const ci = () => s.meta.indexOf(cold);
  const T = s.tempOf(ci());
  check('1.1 AU: ice-albedo cascade pulls it far below -2', T < -10, T.toFixed(1) + ' °C');
  check('1.1 AU: majority ice coverage', cold.iceFrac > 0.55, Math.round(cold.iceFrac * 100) + '% ice');
  const h = s.habitabilityOf(ci());
  check('1.1 AU: NOT habitable (ice age)', h.tier !== 'habitable' && h.notes.some(n => /cold|ice age/.test(n)), `${h.tier}: ${h.notes[0]}`);
  // Earth-distance control keeps small caps and stays habitable
  const home = mk('Home', 1.0);
  const hi = s.meta.indexOf(home);
  check('1.0 AU: small polar caps', home.iceFrac > 0.01 && home.iceFrac < 0.25, Math.round(home.iceFrac * 100) + '% ice');
  check('1.0 AU: still habitable', s.habitabilityOf(hi).tier === 'habitable', s.habitabilityOf(hi).tier);
  // full snowball further out, and warming the star melts it back
  const ball = mk('Snowy', 1.25);
  const bi = () => s.meta.indexOf(ball);
  s.checkClimate();
  check('1.25 AU: full snowball', ball.waterState === 'ice', `${ball.waterState}, ${Math.round(ball.iceFrac * 100)}%`);
  s.setMass(0, 1.2); // brighter star (~1.9x luminosity)
  s.advance(2500, 1e9); // glaciers take centuries to retreat now
  check('brighter star: snowball thaws (over centuries)', ball.waterState === 'liquid', `${ball.waterState}, T=${s.tempOf(bi()).toFixed(0)} °C, ice=${Math.round(ball.iceFrac * 100)}%`);
  check('thaw event logged', s.events.some(e => /melted into liquid oceans/.test(e.text)));
}

// --- plate tectonics: the carbonate-silicate thermostat
{
  const mkSys = () => {
    const s = new ORR.System();
    s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    s.rebuild();
    return s;
  };
  const tick = (s, b, years) => { b._wT = s.t - years; s.checkClimate(); }; // fake a stretch of geologic time

  // temperate active world: CO2 settles at a modest weathering equilibrium
  const s1 = mkSys();
  const temperate = s1.spawnBody({ name: 'Steady', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  check('tectonics active on Earth-mass world', s1.tectonicsActive(s1.meta.indexOf(temperate)));
  for (let k = 0; k < 25; k++) tick(s1, temperate, 500);
  check('CO2 settles at weathering equilibrium', temperate.co2 > 0.004 && temperate.co2 < 0.05, temperate.co2.toPrecision(2) + ' bar');
  check('...and stays breathable + habitable', s1.habitabilityOf(s1.meta.indexOf(temperate)).tier === 'habitable',
    s1.habitabilityOf(s1.meta.indexOf(temperate)).tier);

  // snowball rescue: frozen world banks volcanic CO2 until the ice cracks
  const s2 = mkSys();
  const snow = s2.spawnBody({ name: 'Rescueme', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2' },
    { x: 1.25, y: 0, z: 0, vx: 0, vy: 2 * Math.PI / Math.sqrt(1.25), vz: 0 });
  s2.checkClimate();
  check('starts as a snowball', snow.waterState === 'ice', snow.waterState);
  for (let k = 0; k < 14; k++) tick(s2, snow, 50000); // 700k years of banked volcanism
  check('snowball rescue: volcanic CO2 thawed it', snow.waterState === 'liquid',
    `${snow.waterState}, co2=${(snow.co2 || 0).toFixed(2)} bar, T=${s2.tempOf(s2.meta.indexOf(snow)).toFixed(0)} °C`);
  check('CO2-buildup warning logged', s2.events.some(e => /piling up/.test(e.text)));

  // dry active world: nothing inhales, volcanoes win -> a new Venus
  const s3 = mkSys();
  const dry = s3.spawnBody({ name: 'Doomed', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0, atmo: 1, atmoType: 'CO2' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  for (let k = 0; k < 8; k++) tick(s3, dry, 500000); // 4 Myr of unopposed volcanism
  check('dry world becomes a new Venus (co2 > 20 bar)', dry.co2 > 20, dry.co2.toFixed(1) + ' bar');
  check('new-Venus event logged', s3.events.some(e => /new Venus/.test(e.text)));
  check('and it is now scorching', s3.tempOf(s3.meta.indexOf(dry)) > 100, s3.tempOf(s3.meta.indexOf(dry)).toFixed(0) + ' °C');

  // Mars-mass world: stagnant crust, no thermostat
  const s4 = ORR.createSolarSystem();
  check('Mars: stagnant crust', !s4.tectonicsActive(s4.meta.findIndex(b => b.name === 'Mars')));
  check('Earth: active plates', s4.tectonicsActive(s4.meta.findIndex(b => b.name === 'Earth')));
  check('Venus flagged as already-Venus silently', !s4.events.some(e => /new Venus/.test(e.text)));
}

// --- tidal heating as real heat + locked day/night sides
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const tIo = s.tidalTK(ix('Io')), tEu = s.tidalTK(ix('Europa')), tMoon = s.tidalTK(ix('Moon'));
  check('Io tidal glow ~80 K', tIo > 55 && tIo < 110, tIo.toFixed(0) + ' K');
  check('Europa tidal glow moderate', tEu > 30 && tEu < 80, tEu.toFixed(0) + ' K');
  check('Moon: negligible tidal heat', tMoon < 25, tMoon.toFixed(0) + ' K');
  check('Io warmer than Callisto (same sunlight, more kneading)',
    s.tempOf(ix('Io')) - s.tempOf(ix('Callisto')) > 2,
    `${s.tempOf(ix('Io')).toFixed(1)} vs ${s.tempOf(ix('Callisto')).toFixed(1)} °C`);
}
{
  // a habitable moon OUTSIDE the habitable zone, warmed by tidal friction
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const gj = s.spawnBody({ name: 'Bigboy', kind: 'planet', m: ORR.MJUP, r: 4.67e-4, color: '#fff' },
    { x: 5, y: 0, z: 0, vx: 0, vy: 2 * Math.PI / Math.sqrt(5), vz: 0 });
  const gi = s.meta.indexOf(gj);
  // moon on an eccentric close orbit: perihelion-style kneading
  const rel = ORR.elementsToState({ a: 0.003, e: 0.04, i: 0, L: 90, peri: 0, node: 0 }, ORR.G * (ORR.MJUP + 0.5 * ORR.MEARTH));
  const moon = s.spawnBody({ name: 'Warmheart', kind: 'moon', m: 0.5 * ORR.MEARTH, r: ORR.radiusForMass(0.5 * ORR.MEARTH), color: '#fff', water: 0.6, atmo: 1, atmoType: 'N2O2' },
    { x: s.x[gi] + rel.x, y: s.y[gi] + rel.y, z: s.z[gi] + rel.z, vx: s.vx[gi] + rel.vx, vy: s.vy[gi] + rel.vy, vz: s.vz[gi] + rel.vz });
  const mi = s.meta.indexOf(moon);
  const T = s.tempOf(mi);
  check('tidally heated moon at 5 AU is warm', T > 5 && T < 60, T.toFixed(1) + ' °C (bare sunlight there: -151 °C)');
  check('moon of a giant, liquid water', moon.waterState === 'liquid', moon.waterState);
  const h = s.habitabilityOf(mi);
  check('habitable(ish) moon outside the HZ!', h.tier === 'habitable' || h.tier === 'harsh but livable', `${h.tier} ${JSON.stringify(h.notes)}`);
}
{
  // locked worlds: day side and night side instead of seasons
  const s = new ORR.System();
  s.addBody({ name: 'Wolf', kind: 'star', m: 0.2, r: 1.2e-3, color: '#f00' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Eyeball', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2', tilt: 23, rot: 253 },
    { x: 0.055, y: 0, z: 0, vx: 0, vy: 2 * Math.PI * Math.sqrt(0.2 / 0.055), vz: 0 });
  const se = s.seasonOf(s.meta.indexOf(p));
  check('locked world reports day/night', se.locked === true);
  check('day side warmer than night side', se.TN - se.TS > 15, `day ${se.TN.toFixed(0)} °C, night ${se.TS.toFixed(0)} °C`);
  // Earth is not locked: normal seasons
  const s2 = ORR.createSolarSystem();
  check('Earth: not locked, normal seasons', !s2.seasonOf(s2.meta.findIndex(b => b.name === 'Earth')).locked);
}

// --- cap inertia: seasons must NOT melt and refreeze the caps every year
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  // noticeably eccentric orbit -> big seasonal temperature swing
  const el = ORR.elementsToState({ a: 1.0, e: 0.09, i: 0, L: 0, peri: 0, node: 0 }, ORR.G * (1 + ORR.MEARTH));
  const p = s.spawnBody({ name: 'Wobbly', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2' }, el);
  s.advance(1500, 1e9); // let the glaciers find their orbit-averaged size first
  let lo = 1, hi = 0;
  for (let k = 0; k < 12; k++) {
    s.advance(0.25, 1e9);
    lo = Math.min(lo, p.iceFrac); hi = Math.max(hi, p.iceFrac);
  }
  check('caps stable across 3 orbits of seasons', hi - lo < 0.05, `ice ${Math.round(lo * 100)}–${Math.round(hi * 100)}%`);
  check('caps present and sane', p.iceFrac > 0.01 && p.iceFrac < 0.6, Math.round(p.iceFrac * 100) + '%');
}

// --- unshielded atmospheres get stripped by the stellar wind
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Marslike', kind: 'planet', m: 0.1 * ORR.MEARTH, r: 2.3e-5, color: '#fff', atmo: 0.5, atmoType: 'CO2' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  check('small world: no magnetic shield', !s.magneticShield(s.meta.indexOf(p)));
  p._wT = -300000; // pretend 300k years passed
  s.checkClimate();
  check('unshielded air stripped over 300k yr', p.atmo < 0.1, p.atmo.toFixed(3) + ' bar left');
  check('stripping event logged', s.events.some(e => /stripped/.test(e.text)));
  // control: Earth-mass world keeps its air
  const q = s.spawnBody({ name: 'Shielded', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', atmo: 1, atmoType: 'N2O2' },
    { x: -1.4, y: 0, z: 0, vx: 0, vy: -2 * Math.PI / Math.sqrt(1.4), vz: 0 });
  q._wT = -300000;
  s.checkClimate();
  check('shielded world keeps its air', q.atmo > 0.99, q.atmo + ' bar');
}

// --- habitability: the full report card
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const hab = name => s.habitabilityOf(ix(name));
  check('Earth: habitable', hab('Earth').tier === 'habitable', hab('Earth').tier + ' ' + JSON.stringify(hab('Earth').notes));
  check('Venus: hostile (no water, crushing air)', hab('Venus').tier === 'hostile', JSON.stringify(hab('Venus').notes));
  check('Mars: hostile (frozen, thin air)', hab('Mars').tier === 'hostile', JSON.stringify(hab('Mars').notes));
  check('Europa: subsurface ocean (tidal heating!)', hab('Europa').tier === 'subsurface ocean?', hab('Europa').tier);
  check('Jupiter: dead world (no surface)', hab('Jupiter').tier === 'dead world', hab('Jupiter').tier);
  check('Sun: dead world', hab('Sun').tier === 'dead world', hab('Sun').tier);
  check('Moon: tidally locked to Earth', s.lockedTo(ix('Moon')) === ix('Earth'));
  check('Io: tidal heating flagged', s.tidalHeat(ix('Io')) === true);
  check('Earth: not tidally heated', s.tidalHeat(ix('Earth')) === false);
  check('Earth: has magnetic shield', s.magneticShield(ix('Earth')) === true);
  check('Mars: core froze, no shield', s.magneticShield(ix('Mars')) === false);
  // ruin Earth's air: swap to CO2 -> loses "habitable"
  s.meta[ix('Earth')].atmoType = 'CO2';
  const h2 = s.habitabilityOf(ix('Earth'));
  check('CO2 Earth: harsh but livable', h2.tier === 'harsh but livable' && /unbreathable/.test(h2.notes[0]), JSON.stringify(h2.notes));
}
{
  // tidal spin-down: locking is EARNED. A fast-spinning world close to a quiet
  // sun gets its day ground down to synchronous; Mercury (3:2) and Venus
  // (backwards) keep their strange days on any humane timescale.
  const s = new ORR.System();
  s.addBody({ name: 'Sol', kind: 'star', m: 1, r: 4.65e-3, color: '#ffd27d' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Grinder', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', atmo: 0.1, atmoType: 'CO2', rot: 500 },
    { x: 0.05, y: 0, z: 0, vx: 0, vy: 2 * Math.PI * Math.sqrt(1 / 0.05), vz: 0 });
  const i = s.meta.indexOf(p);
  const P = s.orbitOf(i).period * 8766;
  check('newborn close world: NOT yet locked', s.lockedTo(i) === -1, `day 500 h vs year ${P.toFixed(0)} h`);
  // tau at 0.05 AU around 1 sun ~ 2300 yr: advance 12,000 yr in climate-cadence jumps
  for (let k = 0; k < 12; k++) { s.t += 1000; s.checkClimate(); }
  check('tides grind the day toward the year', Math.abs(p.rot - P) / P < 0.02, `day now ${p.rot.toFixed(1)} h vs year ${P.toFixed(1)} h`);
  check('locked state is now TRUE (earned)', s.lockedTo(i) === 0);
  check('the lock made the news', s.chronicle.some(e => /tides have won.*Grinder/.test(e.text)), 'event fired once');

  const s2 = ORR.createSolarSystem();
  const merc = s2.meta.findIndex(b => b.name === 'Mercury');
  const ven = s2.meta.findIndex(b => b.name === 'Venus');
  check('Mercury is NOT tidally locked (3:2 waltz, day != year)', s2.lockedTo(merc) === -1,
    `day ${s2.meta[merc].rot} h vs year ${(s2.orbitOf(merc).period * 8766).toFixed(0)} h`);
  for (const nm of ['Moon', 'Io', 'Europa', 'Ganymede', 'Callisto', 'Titan', 'Triton', 'Charon']) {
    const mi = s2.meta.findIndex(b => b.name === nm);
    check(`${nm}: real rotation data = locked`, s2.lockedTo(mi) === s2.orbitOf(mi).attractor);
  }
  for (let k = 0; k < 10; k++) { s2.t += 1000; s2.checkClimate(); }
  check('Mercury keeps its 3:2 day over 10 kyr', Math.abs(s2.meta[merc].rot - 1407.6) < 15, `${s2.meta[merc].rot.toFixed(1)} h`);
  check('Venus still spins backwards after 10 kyr', s2.meta[ven].rot < -5000, `${s2.meta[ven].rot.toFixed(0)} h`);
}
{
  // Einstein's perihelion: a lone Sun + Mercury, integrated twice with the SAME
  // fixed step — once with GR, once without — so the integrator's own numerical
  // precession cancels exactly. The difference must be the famous 43″/century
  // (here: ~100 orbits ≈ 24 yr → 5.02e-5 rad).
  const run = gr => {
    ORR.GR = gr;
    const s = new ORR.System();
    s.addBody({ name: 'Sol', kind: 'star', m: 1, r: 4.65e-3, color: '#ffd27d' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    s.rebuild();
    const a = 0.3871, e = 0.2056, q = a * (1 - e);
    const vp = Math.sqrt(ORR.G * (1 + e) / q); // vis-viva at perihelion
    s.spawnBody({ name: 'Mercury', kind: 'planet', m: 1.66e-7, r: 1.63e-5, color: '#b7a9a0' }, { x: q, y: 0, z: 0, vx: 0, vy: vp, vz: 0 });
    const i = 1;
    const evecAngle = () => { // Laplace–Runge–Lenz vector: points at perihelion
      const rx = s.x[i] - s.x[0], ry = s.y[i] - s.y[0];
      const wx = s.vx[i] - s.vx[0], wy = s.vy[i] - s.vy[0];
      const gm = ORR.G, r = Math.hypot(rx, ry), v2 = wx * wx + wy * wy, rv = rx * wx + ry * wy;
      return Math.atan2((v2 - gm / r) * ry / gm - rv * wy / gm, (v2 - gm / r) * rx / gm - rv * wx / gm);
    };
    const th0 = evecAngle();
    for (let k = 0; k < 120400; k++) s.step(2e-4); // 24.08 yr = 100 orbits
    return evecAngle() - th0;
  };
  const dGR = run(true) - run(false);
  ORR.GR = true;
  const expect = 6 * Math.PI * ORR.G / (ORR.C2_AU_YR * 0.3871 * (1 - 0.2056 ** 2)) * 100;
  check('Mercury GR precession = 43″/century', Math.abs(dGR - expect) / expect < 0.05,
    `measured ${(dGR * 2.063e5 * 100 / 24.08).toFixed(1)}″/century vs 43.0 expected`);
}
{
  // an interstellar visitor: hyperbolic in, around the star, gone forever
  const s = new ORR.System();
  s.addBody({ name: 'Sol', kind: 'star', m: 1, r: 4.65e-3, color: '#ffd27d' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const v = s.spawnVisitor();
  const el0 = s.orbitOf(s.meta.indexOf(v));
  check('visitor path is hyperbolic (e > 1, unbound)', !el0.bound && el0.e > 1, `e=${el0.e.toFixed(2)}`);
  let minR = Infinity, seenNews = false;
  for (let k = 0; k < 400000 && s.meta.includes(v); k++) {
    s.step(5e-4);
    if (k % 40 === 0) {
      const i = s.meta.indexOf(v);
      minR = Math.min(minR, Math.hypot(s.x[i] - s.x[0], s.y[i] - s.y[0], s.z[i] - s.z[0]));
      s.checkVisitor();
      if (s.t >= (s._nextVisit ?? Infinity)) s._nextVisit = s.t + 9e9; // one guest at a time in this test
    }
  }
  check('visitor rounded the star (perihelion < 1.5 AU)', minR < 1.5, `q=${minR.toFixed(2)} AU`);
  check('visitor left the system forever', !s.meta.includes(v));
  check('arrival made the news', s.chronicle.some(e => /only passing through/.test(e.text)));
  check('the log said goodbye', s.chronicle.some(e => /only ever passing through/.test(e.text)));
  const d = s.serialize();
  check('visitor schedule survives saves', typeof d.nextVisit === 'number');
  // a long game: past the named five, visitors take short IAU-style names (nI) and stop
  // shouting — one quiet, identical line each, so the log stacks them instead of scrolling
  s._visN = 46;
  const routine = s.spawnVisitor();
  check('47th visitor is named 47I (IAU style, short forever)', routine.name === '47I', routine.name);
  const before = s.chronicle.length;
  for (let k = 0; k < 400000 && s.meta.includes(routine); k++) {
    s.step(5e-4);
    if (k % 40 === 0) { s.checkVisitor(); if (s.t >= (s._nextVisit ?? Infinity)) s._nextVisit = s.t + 9e9; }
  }
  const said = s.chronicle.slice(before);
  check('a routine visitor logs one quiet line (no pause, no goodbye)',
    said.length === 1 && !said[0].major && said[0].text === 'Another interstellar visitor is passing through.',
    said.map(e => e.text).join(' | ') || 'nothing');
}
// Roman numerals for embryos, debris moons and comets: complete, not "ten X's" for 100
check('Roman numerals: 4 → IV, 49 → XLIX, 100 → C, 1999 → MCMXCIX',
  ORR.roman(4) === 'IV' && ORR.roman(49) === 'XLIX' && ORR.roman(100) === 'C' && ORR.roman(1999) === 'MCMXCIX',
  [4, 49, 100, 1999].map(ORR.roman).join(' '));
check('past 3999, plain digits', ORR.roman(5000) === '5000');
{
  // the conservation ledger's foundation: L is conserved as tightly as E
  const s = ORR.createSolarSystem();
  const E0 = s.totalEnergy(), L0 = s.totalAngMom();
  for (let k = 0; k < 20000; k++) s.step(5e-4); // 10 years
  check('angular momentum conserved (< 1e-9)', Math.abs((s.totalAngMom() - L0) / L0) < 1e-9, ((s.totalAngMom() - L0) / L0).toExponential(1));
  check('energy conserved alongside (< 1e-5, symplectic oscillation at fixed dt)', Math.abs((s.totalEnergy() - E0) / E0) < 1e-5, ((s.totalEnergy() - E0) / E0).toExponential(1));
}
{
  // Kepler-16: the two-sun world, against the discovery paper (Doyle 2011)
  const s = ORR.createKepler16();
  const ix = n => s.meta.findIndex(b => b.name === n);
  const elB = s.orbitOf(ix('Kepler-16 B'));
  check('Kepler-16 binary: 41.1-day waltz', Math.abs(elB.period * 365.25 - 41.08) < 0.5, (elB.period * 365.25).toFixed(1) + ' d');
  check('Kepler-16 binary: measured eccentricity', Math.abs(elB.e - 0.159) < 0.01, elB.e.toFixed(3));
  const ip = ix('Kepler-16 b');
  const elP = s.orbitOf(ip);
  check('planet orbits BOTH suns (circumbinary elements)', elP.pair >= 0 && Math.abs(elP.mAtt - 0.8923) < 0.01, `pair=${s.meta[elP.pair]?.name}, M=${elP.mAtt.toFixed(3)}`);
  check('planet period = 228.8 d, as measured', Math.abs(elP.period * 365.25 - 228.8) < 3, (elP.period * 365.25).toFixed(1) + ' d');
  check('planet a = 0.7048 AU, as measured', Math.abs(elP.a - 0.7048) < 0.005, elP.a.toFixed(4) + ' AU');
  check('a cold gas world', s.meta[ip].kind === 'gas giant' && s.tempOf(ip) < -15, `${s.meta[ip].kind}, ${s.tempOf(ip).toFixed(0)} °C`);
  // stability: 30 years of honest n-body — bound, and the binary's rotating
  // pull FORCES an eccentricity wobble (real circumbinary physics, unprogrammed)
  let eMax = 0, lostPair = 0, worstE = 0;
  for (let k = 0; k < 200000; k++) {
    s.step(1.5e-4);
    if (k % 50 === 0) { // fine sampling (~2.7 d): a brief dropout must not hide between samples
      const el = s.orbitOf(ip);
      if (el.pair < 0) { lostPair++; worstE = Math.max(worstE, el.e); }
      if (k % 5000 === 0) eMax = Math.max(eMax, el.e);
    }
  }
  // the planet must be seen as circling BOTH suns at every phase — including when it swings
  // nearest the small star while the binary is wide apart (an early pair test dropped A there,
  // read a one-star e ~0.9, and raised a false "destabilizing" warning in the first months)
  check('circumbinary pairing holds at every phase', lostPair === 0, lostPair ? `${lostPair} samples lost the pair, e up to ${worstE.toFixed(2)}` : '4000 samples over 30 yr');
  const el2 = s.orbitOf(ix('Kepler-16 b'));
  check('circumbinary orbit survives 30 yr of n-body', el2.bound && Math.abs(el2.a - 0.7048) / 0.7048 < 0.02, `a=${el2.a.toFixed(4)}`);
  check('binary forces an eccentricity wobble (emergent)', eMax > 0.02 && eMax < 0.15, `e max ${eMax.toFixed(3)} (literature: forced e ~0.03-0.06)`);
  // and the books stay balanced with two suns
  const L0 = s.totalAngMom();
  for (let k = 0; k < 20000; k++) s.step(1.5e-4);
  check('two-sun system: angular momentum conserved', Math.abs((s.totalAngMom() - L0) / L0) < 1e-8, ((s.totalAngMom() - L0) / L0).toExponential(1));
  // save and reload: still a two-sun world
  const r = ORR.deserialize(s.serialize());
  const elR = r.orbitOf(r.meta.findIndex(b => b.name === 'Kepler-16 b'));
  check('two suns survive save/load', elR.pair >= 0 && elR.bound, `pair=${r.meta[elR.pair]?.name}`);
}
{
  // the twin nursery: a disk around BOTH newborn suns, embryos born circumbinary
  const s = ORR.createBinaryDisk();
  check('twin nursery: two suns, shared disk', s.n === 2 && s.particles.n === 1000 && s.isHatchery);
  // crumbs seeded about the barycenter, outside 2×a_bin — none deep in the pair's blender
  let minR = Infinity, unbound = 0;
  const M = s.m[0] + s.m[1];
  const bx = (s.m[0] * s.x[0] + s.m[1] * s.x[1]) / M, by = (s.m[0] * s.y[0] + s.m[1] * s.y[1]) / M;
  for (let k = 0; k < s.particles.n; k++) {
    const r = Math.hypot(s.particles.x[k] - bx, s.particles.y[k] - by);
    minR = Math.min(minR, r);
    const v2 = s.particles.vx[k] ** 2 + s.particles.vy[k] ** 2 + s.particles.vz[k] ** 2;
    if (v2 > 2 * ORR.G * M / r) unbound++;
  }
  check('disk starts outside the blender (r ≥ ~0.4 AU)', minR > 0.38, `innermost crumb ${minR.toFixed(2)} AU`);
  check('every crumb is bound to the pair', unbound === 0, `${unbound} unbound`);
  // force a birth: the embryo that condenses is CIRCUMBINARY from its first breath
  const emb = s.spawnEmbryoFromCrumb();
  const el = s.orbitOf(s.meta.indexOf(emb));
  check('embryo is born with two suns (circumbinary elements)', el && el.bound && el.pair >= 0, `pair=${el && s.meta[el.pair]?.name}, a=${el && el.a.toFixed(2)}`);
}
{
  // pair rails: at hyperwarp a tight binary rides its exact two-body solution.
  // The barycenter (with combined mass) stays in the integrator; both suns'
  // true positions are painted back — and the planet must not notice a thing.
  const s = ORR.createKepler16();
  const ix = n => s.meta.findIndex(b => b.name === n);
  const ia = ix('Kepler-16 A'), ib = ix('Kepler-16 B'), ip = ix('Kepler-16 b');
  const dtFree0 = (() => { s.computeAccel(); return s.minTau / 50; })();
  s.setHyperwarp(true);
  check('pair folds onto rails', !!s.meta[ib].kepler && s.meta[ib].kepler.pairScale != null && s.folded[ib] === 1);
  check('anchor slot carries both suns', Math.abs(s.m[ia] - 0.8923) < 0.01 && s.m[ib] === 0, `slot mass ${s.m[ia].toFixed(3)}`);
  s.computeAccel();
  check('pacer freed by the fold', s.minTau / 50 > 4 * dtFree0, `dt ${(dtFree0).toExponential(1)} -> ${(s.minTau / 50).toExponential(1)}`);
  // ride the rails for ~120 years
  for (let k = 0; k < 60000; k++) s.step(2e-3);
  s.updateFolded();
  const sep = Math.hypot(
    s.x[ib] - s.x[ia] - s.meta[ia]._pairOff.x,
    s.y[ib] - s.y[ia] - s.meta[ia]._pairOff.y,
    s.z[ib] - s.z[ia] - s.meta[ia]._pairOff.z);
  check('painted suns keep their true separation', sep > 0.2243 * 0.83 && sep < 0.2243 * 1.17, sep.toFixed(3) + ' AU');
  const elP = s.orbitOf(ip);
  check('planet unbothered after 120 yr on rails', elP.bound && Math.abs(elP.a - 0.7048) / 0.7048 < 0.02, `a=${elP.a.toFixed(4)}`);
  const T = s.tempOf(ip);
  check('two-sun warmth intact during fold', T > -45 && T < -15, T.toFixed(0) + ' °C');
  // step off the rails: masses, positions, and honesty restored
  s.setHyperwarp(false);
  check('unfold restores the twin', s.m[ib] > 0.2 && !s.meta[ib].kepler && !s.meta[ia]._pairOff, `m_B=${s.m[ib].toFixed(3)}`);
  const el2 = s.orbitOf(ix('Kepler-16 B'));
  check('binary waltz intact after unfold', el2.bound && Math.abs(el2.period * 365.25 - 41.08) < 1.5, (el2.period * 365.25).toFixed(1) + ' d');
  const d = ORR.deserialize(s.serialize());
  check('save after the ride is clean', d.n === 3 && d.orbitOf(2) && d.orbitOf(2).bound);
}
{
  // red dwarf system: habitable-zone planet ends up tidally locked (the classic trap)
  const s = new ORR.System();
  s.addBody({ name: 'Wolf', kind: 'star', m: 0.2, r: 1.2e-3, color: '#f00' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  // HZ for L=0.2^3.5=0.0036: T=15C at d where 278.6*(L/d^2)^.25=288 -> d=sqrt(L^.5/1.07)... place at 0.055 AU
  const p = s.spawnBody({ name: 'Hope', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2', rot: 253 },
    { x: 0.055, y: 0, z: 0, vx: 0, vy: 2 * Math.PI * Math.sqrt(0.2 / 0.055), vz: 0 });
  const i = s.meta.indexOf(p);
  const h = s.habitabilityOf(i);
  check('red dwarf HZ world: liquid water', p.waterState === 'liquid', `${p.waterState}, ${s.tempOf(i).toFixed(0)} °C`);
  check('red dwarf HZ world: tidally locked + flares', h.tier === 'harsh but livable' &&
    h.notes.some(n => /locked/.test(n)) && h.notes.some(n => /flare/.test(n)), JSON.stringify(h.notes));
}

// --- save / restore round trip
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  s.advance(2, 1e9);
  s.setMass(ix('Jupiter'), 20 * ORR.MJUP); // brown dwarf, for flavor
  s.meta[ix('Earth')].tilt = 41.7;
  const E0 = s.totalEnergy();
  const d = JSON.parse(JSON.stringify(s.serialize())); // force a real JSON round trip
  const r = ORR.deserialize(d);
  const rx = name => r.meta.findIndex(b => b.name === name);
  check('restore: body count', r.n === s.n, `n=${r.n}`);
  check('restore: sim time', Math.abs(r.t - s.t) < 1e-9, `t=${r.t.toFixed(3)}`);
  check('restore: Jupiter still a brown dwarf', r.meta[rx('Jupiter')].kind === 'brown dwarf', r.meta[rx('Jupiter')].kind);
  check('restore: Earth tilt preserved', r.meta[rx('Earth')].tilt === 41.7, r.meta[rx('Earth')].tilt + '°');
  check('restore: water preserved', Math.abs(r.meta[rx('Earth')].water - 0.7) < 0.01 && Math.abs(r.meta[rx('Europa')].water - 0.9) < 0.01,
    `Earth ${r.meta[rx('Earth')].water.toFixed(3)}, Europa ${r.meta[rx('Europa')].water.toFixed(4)} (brown-dwarf Jupiter kneads Europa warm now!)`);
  check('restore: atmosphere preserved', r.meta[rx('Venus')].atmo === 3 && Math.abs(r.meta[rx('Venus')].co2 - 89) < 0.01,
    `${r.meta[rx('Venus')].atmo} + ${r.meta[rx('Venus')].co2.toFixed(2)} bar CO2`);
  check('restore: energy identical', Math.abs((r.totalEnergy() - E0) / E0) < 1e-12, ((r.totalEnergy() - E0) / E0).toExponential(1));
  const eE = s.orbitOf(ix('Earth')), eR = r.orbitOf(rx('Earth'));
  check('restore: Earth orbit identical', Math.abs(eE.a - eR.a) < 1e-12 && Math.abs(eE.e - eR.e) < 1e-12);
  r.advance(1, 1e9);
  check('restored system integrates on', r.t > s.t + 0.99, `t=${r.t.toFixed(2)}`);
}

// --- axial tilt: seasons + moonless obliquity wander
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const seJan = s.seasonOf(ix('Earth'));
  check('Earth in January: northern winter', seJan.TN < seJan.TS, `N=${seJan.TN.toFixed(1)} S=${seJan.TS.toFixed(1)}`);
  check('Earth seasonal swing ~Earth-like', seJan.swing > 7 && seJan.swing < 18, `±${seJan.swing.toFixed(1)} °C`);
  while (s.t < 0.5) s.advance(0.1, 1e9);
  const seJul = s.seasonOf(ix('Earth'));
  check('Earth in July: northern summer', seJul.TN > seJul.TS, `N=${seJul.TN.toFixed(1)} S=${seJul.TS.toFixed(1)}`);
  check('Uranus lies on its side', s.meta[ix('Uranus')].tilt > 90, s.meta[ix('Uranus')].tilt + '°');
  check('untilted Sun has no seasons row', s.seasonOf(ix('Sun')) === null);

  // wander: force a fake million-year gap and re-check
  const mars = s.meta[ix('Mars')], earth = s.meta[ix('Earth')];
  const t0m = mars.tilt, t0e = earth.tilt;
  let maxDev = 0;
  for (let k = 0; k < 20; k++) {
    s.meta.forEach(b => b._tiltT = s.t - 1e6); // pretend 1 Myr passed since last check
    s.checkTiltWander();
    maxDev = Math.max(maxDev, Math.abs(mars.tilt - t0m));
  }
  check('moonless Mars: tilt wandered over 20 Myr', maxDev > 1, `${t0m}° -> ${mars.tilt.toFixed(1)}° (max dev ${maxDev.toFixed(1)}°)`);
  check('tilt stays in [0,180]', mars.tilt >= 0 && mars.tilt <= 180, mars.tilt.toFixed(1));
  check('Earth: Moon holds tilt steady', earth.tilt === t0e, `still ${earth.tilt}°`);
  check('Mercury: solar tides hold tilt', s.meta[ix('Mercury')].tilt === 0.03, s.meta[ix('Mercury')].tilt + '°');
  check('Jupiter: giants do not wander', s.meta[ix('Jupiter')].tilt === 3.13, s.meta[ix('Jupiter')].tilt + '°');
}

// --- rotation: Venus loses her (undeserved) magnetic field, keeps her air
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  check('Venus: slow spin, no shield', !s.magneticShield(ix('Venus')));
  check('Earth: fast spin, shield', s.magneticShield(ix('Earth')));
  const v = s.meta[ix('Venus')];
  v._wT = -500000; s.checkClimate();
  check('Venus: thick air self-shields (keeps 92 bar)', v.atmo + v.co2 > 80, (v.atmo + v.co2).toFixed(0) + ' bar');
  const seV = s.seasonOf(ix('Venus'));
  check('Venus: day/night mode, tiny contrast (thick air)', seV.dayNight && Math.abs(seV.TN - seV.TS) < 40,
    `day ${seV.TN.toFixed(0)} night ${seV.TS.toFixed(0)}`);
  const seM = s.seasonOf(ix('Mercury'));
  check('Mercury: day/night mode, huge contrast (no air)', seM.dayNight && seM.TN - seM.TS > 150,
    `day ${seM.TN.toFixed(0)} night ${seM.TS.toFixed(0)}`);
}

// --- Roche limit: too close means shredded into a ring
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Terra', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  const pi = () => s.meta.indexOf(p);
  // moonlet at 5e-5 AU: outside the surface, inside the Roche limit
  const d = 5.5e-5;
  s.spawnBody({ name: 'Doomling', kind: 'moon', m: 1e-9, r: ORR.radiusForMass(1e-9), color: '#fff' },
    { x: s.x[pi()] + d, y: s.y[pi()], z: 0, vx: s.vx[pi()], vy: s.vy[pi()] + Math.sqrt(ORR.G * ORR.MEARTH / d), vz: 0 });
  s.advance(0.01, 1e9);
  check('Roche: moonlet shredded', !s.meta.some(b => b.name === 'Doomling'));
  check('Roche: planet gained a ring', p.rings && p.rings.length === 1, JSON.stringify(p.rings));
  check('Roche: event logged', s.events.some(e => /Roche limit/.test(e.text)));
  const s2 = ORR.createSolarSystem();
  check('Saturn has her rings', !!s2.meta.find(b => b.name === 'Saturn').rings);
}

// --- comets: Halley is real, tails cost ice
{
  const s = ORR.createSolarSystem();
  const hi = s.meta.findIndex(b => b.name === 'Halley');
  check('Halley exists and is classified comet', s.meta[hi].kind === 'comet', s.meta[hi].kind);
  const el = s.orbitOf(hi);
  check('Halley period ~75 yr, retrograde', Math.abs(el.period - 75.3) < 3, el.period.toFixed(1) + ' yr');
  // drag a comet close to the sun and let it sublimate
  const h = s.meta[hi];
  s.setOrbitDistance(hi, 2.0); // much closer orbit -> steady flux
  const w0 = h.water;
  h._wT = s.t - 20000; s.checkClimate();
  check('comet near star loses ice', h.water < w0, `${w0} -> ${h.water.toFixed(3)}`);
  h.water = 0.04; s.classifyAll(false);
  check('spent comet reclassifies as asteroid', h.kind === 'asteroid', h.kind);
}

// --- stellar aging and death
{
  check('young sun is faint (70%)', Math.abs(ORR.luminosity(1, 'star', 0) - 0.7) < 0.01);
  check('today\'s sun is 100%', Math.abs(ORR.luminosity(1, 'star', 0.5) - 1.0) < 0.01);
  check('red giant is huge and bright', ORR.luminosity(1, 'star', 1.2) > 200, ORR.luminosity(1, 'star', 1.2).toFixed(0) + 'x');
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  s.meta[ix('Sun')].age = 1.1;
  s.checkClimate();
  check('aging sun scorches Earth', s.tempOf(ix('Earth')) > 100, s.tempOf(ix('Earth')).toFixed(0) + ' °C');
  s.endStar(ix('Sun'));
  check('sun dies -> white dwarf', s.meta[ix('Sun')].kind === 'white dwarf', s.meta[ix('Sun')].kind);
  check('white dwarf is dim', ORR.luminosity(s.m[ix('Sun')], 'white dwarf') < 0.01);
  check('Earth freezes under a dead sun', s.tempOf(ix('Earth')) < -150, s.tempOf(ix('Earth')).toFixed(0) + ' °C');
  // supernova
  const s3 = new ORR.System();
  s3.addBody({ name: 'Giant', kind: 'star', m: 10, r: 0.028, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s3.rebuild();
  const pl = s3.spawnBody({ name: 'Victim', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1 },
    { x: 30, y: 0, z: 0, vx: 0, vy: 2 * Math.PI * Math.sqrt(10 / 30), vz: 0 });
  s3.endStar(0);
  check('supernova -> neutron star, mass 1.4', s3.meta[0].kind === 'neutron star' && s3.m[0] === 1.4, `${s3.meta[0].kind}, ${s3.m[0]} Msun`);
  check('supernova sears the planet', pl.atmo < 0.05 && pl.water < 0.1, `atmo ${pl.atmo.toFixed(3)}, water ${pl.water.toFixed(3)}`);
  check('supernova event logged', s3.events.some(e => /supernova/i.test(e.text)));
  const el = s3.orbitOf(s3.meta.indexOf(pl));
  check('mass loss unbinds the planet', !el || !el.bound || el.e > 0.5, el ? `e=${el.e.toFixed(2)}` : 'free');
}

// --- life emerges on long-calm worlds
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Eden', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'CO2', tilt: 20 },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  const tick = (years) => { p._wT = s.t - years; s.checkClimate(); s.checkHabitability(); };
  tick(1); // init habitability
  for (let k = 0; k < 4 && !p.life; k++) tick(20000);
  check('life emerges after ~60k calm years', p.life === 'microbial', p.life);
  check('life event logged', s.events.some(e => /life has begun/.test(e.text)));
  for (let k = 0; k < 12 && p.life !== 'photosynthetic'; k++) tick(25000);
  check('life goes photosynthetic', p.life === 'photosynthetic', p.life);
  check('life oxygenates the CO2 sky', p.atmoType === 'N2O2', p.atmoType);
  check('oxygen event logged', s.events.some(e => /exhaling oxygen/.test(e.text)));
}

// --- the belt: particles orbit, Trojans hold their post
{
  const s = ORR.createSolarSystem();
  check('belt initialized (~1460 particles)', s.particles && s.particles.n > 1300, s.particles.n + '');
  const n0 = s.particles.n;
  s.advance(3, 1e9);
  check('belt survives integration', s.particles.n > n0 - 30, `${n0} -> ${s.particles.n}`);
  let finite = true;
  for (let p = 0; p < s.particles.n; p++) if (!Number.isFinite(s.particles.x[p] + s.particles.vy[p])) finite = false;
  check('all particles finite', finite);
  // round trip through save/restore
  const d = JSON.parse(JSON.stringify(s.serialize()));
  const r = ORR.deserialize(d);
  check('particles survive save/restore', r.particles && r.particles.n === s.particles.n, r.particles.n + '');
}

// --- hyperwarp: moons ride Kepler rails, megayear speeds unlock
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const relMoon = () => {
    const m = ix('Moon'), e = ix('Earth');
    return Math.hypot(s.x[m] - s.x[e], s.y[m] - s.y[e], s.z[m] - s.z[e]);
  };
  const tauBefore = s.minTau;
  s.setHyperwarp(true);
  check('hyperwarp: moons folded', !!(s.meta[ix('Moon')].kepler && s.meta[ix('Io')].kepler && s.meta[ix('Charon')].kepler));
  check('hyperwarp: timestep pacer freed', s.minTau > tauBefore * 3, `tau ${tauBefore.toExponential(1)} -> ${s.minTau.toExponential(1)}`);
  // the belt is DECOUPLED from hyperwarp: it stays live (Trojans keep librating under
  // Jupiter's real pull) and only folds onto rails via setBeltRails at deep-time warp
  check('hyperwarp: belt stays live (not folded by moon-fold)', !s.particles.kep);
  s.setBeltRails(true);
  check('deep-time: belt on rails via setBeltRails', !!s.particles.kep);
  s.setBeltRails(false);
  check('deep-time off: belt unfolds', !s.particles.kep);
  check('hyperwarp: Earth carries the Moon\'s weight', Math.abs(s.m[ix('Earth')] - (3.0035e-6 + 3.694e-8)) < 1e-9);

  // hyperwarp with the belt LIVE: 1460 asteroids feel every planet's real pull (this is
  // what keeps the Trojans librating), so it costs — but must still clear the old un-folded
  // baseline (~1.5 yr/s) by a wide margin
  const w0 = performance.now();
  s.advance(2000, 1e9);
  const rate = 2000 / ((performance.now() - w0) / 1000);
  check('hyperwarp: 2000 yr in, moon still with Earth', relMoon() < 0.004 && relMoon() > 0.001, relMoon().toExponential(2) + ' AU');
  bench('hyperwarp (belt live): faster than un-folded baseline ~1.5 yr/s', rate, 5, rate.toFixed(0) + ' yr/s');
  // deep-time (belt on rails): the pacer is fully freed — this is where the big speeds live
  s.setBeltRails(true);
  const w1 = performance.now();
  s.advance(2000, 1e9);
  const rate2 = 2000 / ((performance.now() - w1) / 1000);
  s.setBeltRails(false);
  bench('deep-time (belt railed): fast', rate2, 40, rate2.toFixed(0) + ' yr/s');
  const eE = s.orbitOf(ix('Earth'));
  check('hyperwarp: Earth orbit stable over 2000 yr', Math.abs(eE.a - 1) < 0.01 && eE.e < 0.06, `a=${eE.a.toFixed(4)} e=${eE.e.toFixed(3)}`);
  check('hyperwarp: Moon still classified moon', s.meta[ix('Moon')].kind === 'moon', s.meta[ix('Moon')].kind);
  check('hyperwarp: Moon still anchors Earth tilt', s.hasBigMoon(ix('Earth')));

  // save/restore mid-hyperwarp must come back sane and unfolded
  const d = JSON.parse(JSON.stringify(s.serialize()));
  const r = ORR.deserialize(d);
  const rMoon = r.meta.findIndex(b => b.name === 'Moon');
  check('hyperwarp: save/restore lands unfolded + intact', !r.meta[rMoon].kepler && r.m[rMoon] > 3e-8,
    `m=${r.m[rMoon].toExponential(2)}`);

  // drop out of hyperwarp: full n-body resumes seamlessly
  s.setHyperwarp(false);
  check('unfold: Moon mass restored to arrays', Math.abs(s.m[ix('Moon')] - 3.694e-8) < 1e-12);
  s.advance(1, 1e9);
  const elM = s.orbitOf(ix('Moon'));
  check('unfold: Moon resumes n-body around Earth', s.meta[elM.attractor].name === 'Earth' && elM.e < 0.15, `e=${elM.e.toFixed(3)}`);
  check('unfold: belt integrating again', !s.particles.kep && s.particles.n > 1300);
}
{
  // parent dies while its moon is on rails -> the moon is released, not lost
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  s.setHyperwarp(true);
  const e = ix('Earth'), j = ix('Jupiter');
  s.x[e] = s.x[j]; s.y[e] = s.y[j]; s.z[e] = s.z[j]; // teleport Earth into Jupiter
  s.snapshotStates(); s.rebuild(); s.advance(0.001, 1e9);
  const moon = s.meta.find(b => b.name === 'Moon');
  check('orphaned rail-rider released alive', !!moon && !moon.kepler, moon ? 'released' : 'LOST');
  if (moon) {
    const mi = s.meta.indexOf(moon);
    check('released moon has its mass back', s.m[mi] > 3e-8, s.m[mi].toExponential(2));
  }
}

// --- ghost futures: chaos diverges, stability holds
{
  // stable control: lone star + one planet — ghosts should hug the original
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  s.spawnBody({ name: 'Calm', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  const ghosts = ORR.spawnGhosts(s, 2, 1e-7);
  check('ghosts spawned as real systems', ghosts.length === 2 && ghosts[0].n === 2);
  const d0 = ORR.ghostDivergence(s, ghosts);
  check('ghosts start within a hair', d0.max < 5e-7, d0.max.toExponential(1) + ' AU');
  s.advance(200, 1e9);
  for (const g of ghosts) g.advance(s.t - g.t, 1e9);
  const d1 = ORR.ghostDivergence(s, ghosts);
  check('stable system: futures agree after 200 yr', d1.max < 2e-3, d1.max.toExponential(2) + ' AU');
}
{
  // chaotic case: binary stars + a planet threading between them
  const mk = () => {
    const s = new ORR.System();
    s.addBody({ name: 'StarA', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    s.rebuild();
    s.spawnBody({ name: 'StarB', kind: 'star', m: 0.9, r: 4.4e-3, color: '#fff' },
      { x: 4, y: 0, z: 0, vx: 0, vy: 2 * Math.PI * Math.sqrt(1.9 / 4) * 0.7, vz: 0 });
    s.spawnBody({ name: 'Wanderer', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff' },
      { x: 2, y: 0.5, z: 0, vx: 0, vy: 2 * Math.PI * 0.5, vz: 0 });
    return s;
  };
  const s = mk();
  const ghosts = ORR.spawnGhosts(s, 2, 1e-7);
  s.advance(300, 1e9);
  for (const g of ghosts) g.advance(s.t - g.t, 1e9);
  const d = ORR.ghostDivergence(s, ghosts);
  check('chaotic system: futures part ways fast', d.max > 2e-3 || d.missing, `Δ=${d.max.toExponential(2)} AU${d.missing ? ' (existence disagreement: ' + d.missing + ')' : ''}`);
}
{
  // ghosts of the real solar system (belt stripped, moons foldable)
  const s = ORR.createSolarSystem();
  const ghosts = ORR.spawnGhosts(s, 2, 1e-7);
  check('solar ghosts carry no belt', !ghosts[0].particles || !ghosts[0].particles.n);
  s.setHyperwarp(true);
  ghosts.forEach(g => g.setHyperwarp(true));
  s.advance(500, 1e9);
  for (const g of ghosts) g.advance(s.t - g.t, 1e9);
  const d = ORR.ghostDivergence(s, ghosts);
  check('solar system: still in agreement after 500 yr (stability is real)', d.max < 0.05 && !d.missing, d.max.toExponential(2) + ' AU');
}

// --- atmospheres must be EARNED: Jeans escape + oxygen-needs-life
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  check('Earth holds N2/O2 easily', s.jeansRatio(ix('Earth')) > 6, s.jeansRatio(ix('Earth')).toFixed(1));
  check('Earth would leak hydrogen', s.jeansRatio(ix('Earth'), 'H2He') < 6.8, s.jeansRatio(ix('Earth'), 'H2He').toFixed(1));
  check('cold Titan keeps its methane', s.jeansRatio(ix('Titan')) >= 6.8, s.jeansRatio(ix('Titan')).toFixed(1));
  check('Venus holds her CO2', s.jeansRatio(ix('Venus'), 'CO2') > 6, s.jeansRatio(ix('Venus'), 'CO2').toFixed(1));
  check('the Moon cannot hold nitrogen', s.jeansRatio(ix('Moon'), 'N2O2') < 6.8, s.jeansRatio(ix('Moon'), 'N2O2').toFixed(1));
  check('Earth is photosynthetic from the start (hence the O2)', s.meta[ix('Earth')].life === 'photosynthetic');

  // give Earth a hydrogen sky: physics takes it away
  const e = s.meta[ix('Earth')];
  e.atmoType = 'H2He';
  e._wT = s.t - 150000; s.checkClimate();
  e._wT = s.t - 150000; s.checkClimate();
  check('hydrogen sky bleeds off Earth', e.atmo < 0.05, e.atmo.toFixed(3) + ' bar left');
  check('escape event logged', s.events.some(ev => /bleeding into space/.test(ev.text)));
}
{
  // oxygen without life rusts back to CO2; with life it persists
  const mk = (life) => {
    const s = new ORR.System();
    s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    s.rebuild();
    const p = s.spawnBody({ name: 'World', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'N2O2' },
      { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
    if (life) { p.life = 'photosynthetic'; p.habYears = 300000; }
    return { s, p };
  };
  const dead = mk(false);
  for (let k = 0; k < 4; k++) { dead.p._wT = dead.s.t - 50000; dead.s.checkClimate(); }
  check('lifeless world: oxygen rusts to CO2', dead.p.atmoType === 'CO2', dead.p.atmoType);
  check('rust event logged', dead.s.events.some(ev => /rusted away/.test(ev.text)));
  const alive = mk(true);
  for (let k = 0; k < 4; k++) { alive.p._wT = alive.s.t - 50000; alive.s.checkClimate(); alive.s.checkHabitability(); }
  check('living world keeps its oxygen', alive.p.atmoType === 'N2O2', alive.p.atmoType);
}

// --- surface colors derived from physics, not assigned
{
  const s = ORR.createSolarSystem();
  const ix = name => s.meta.findIndex(b => b.name === name);
  const col = name => s.meta[ix(name)].color;
  check('Earth: green (photosynthetic + oceans)', col('Earth') === '#4f9e6b', col('Earth'));
  check('Mars: rust-red desert', col('Mars') === '#c1663e', col('Mars'));
  check('Venus: pale crushing clouds', col('Venus') === '#e8c572', col('Venus'));
  check('Io: sulfur volcano yellow', col('Io') === '#d8c85a', col('Io'));
  check('Titan: orange smog', col('Titan') === '#d8a54a', col('Titan'));
  check('Mercury/Moon: airless gray', col('Mercury') === '#9a9188' && col('Moon') === '#9a9188');
  check('Jupiter: ammonia tan', col('Jupiter') === '#d9a066', col('Jupiter'));
  check('Neptune: methane blue', col('Neptune') === '#6081e8', col('Neptune'));
  check('Europa: ice-shell pale', col('Europa') === '#dcebff', col('Europa'));
}
{
  // a world greening as life takes hold
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Verdant', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.7, atmo: 1, atmoType: 'CO2' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  const before = p.color;
  const tick = (years) => { p._wT = s.t - years; s.checkClimate(); s.checkHabitability(); };
  tick(1);
  for (let k = 0; k < 20 && p.life !== 'photosynthetic'; k++) tick(30000);
  check('world turns green when life goes photosynthetic', p.life === 'photosynthetic' && p.color === '#4f9e6b',
    `${before} -> ${p.color} (${p.life})`);
}

// --- the hatchery: planets must EARN their existence
{
  const s = ORR.createDisk();
  check('hatchery: begins with ONLY a star and dust', s.n === 1 && s.meta[0].age < 0.1, `n=${s.n}`);
  check('hatchery: massy disk of 1000 crumbs', s.particles.n === 1000 && s.particles.pm > 0);
  const icyCount = s.particles.icy.reduce((a, b) => a + b, 0);
  check('hatchery: frost line splits the disk', icyCount > 150 && icyCount < 850, icyCount + ' icy');
  check('hatchery: gas clock ticking', s.gasUntil === 80000 && s.isHatchery);
  // knots collapse: embryos are BORN from crumbs, not pre-placed
  const b1 = s.spawnEmbryoFromCrumb();
  check('embryo condenses from a crumb', s.n === 2 && s.particles.n === 999 && b1.name === 'Embryo I', b1.name);
  check('birth event logged', s.events.some(e => /knot in the dust/.test(e.text)));
  const waters = [b1.water];
  for (let k = 0; k < 25; k++) waters.push(s.spawnEmbryoFromCrumb().water);
  check('births inherit crumb ice (both kinds appear)', waters.some(w => w > 0.2) && waters.some(w => w < 0.02),
    waters.filter(w => w > 0.2).length + ' icy of ' + waters.length);
  check('every embryo starts a humble dwarf planet', s.meta.slice(1).every(b => b.kind === 'dwarf planet'));
}
{
  // accretion: an embryo in a dense crumb ring grows and gets the crumbs' ice
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff', age: 0.02 }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const emb = s.spawnBody({ name: 'Hungry', kind: 'dwarf planet', m: 0.05 * ORR.MEARTH, r: ORR.radiusForMass(0.05 * ORR.MEARTH), color: '#fff', water: 0.005 },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  s.isHatchery = true;
  s.gasUntil = 1e9;
  // dense icy ring right in Hungry's lane
  const N = 90, F = () => new Float64Array(N);
  const P = { n: N, x: F(), y: F(), z: F(), vx: F(), vy: F(), vz: F(), pm: 0.02 * ORR.MEARTH, icy: new Uint8Array(N).fill(1) };
  for (let k = 0; k < N; k++) {
    const el = ORR.elementsToState({ a: 0.97 + Math.random() * 0.06, e: Math.random() * 0.03, i: Math.random() * 0.5, L: Math.random() * 360, peri: Math.random() * 360, node: Math.random() * 360 }, ORR.G);
    P.x[k] = el.x; P.y[k] = el.y; P.z[k] = el.z; P.vx[k] = el.vx; P.vy[k] = el.vy; P.vz[k] = el.vz;
  }
  s.particles = P;
  const m0 = emb.m, w0 = emb.water, n0 = P.n;
  s.advance(600, 1e9);
  check('embryo sweeps up crumbs', emb.m > m0 * 1.2 && P.n < n0, `m ${(m0 / ORR.MEARTH).toFixed(2)} -> ${(emb.m / ORR.MEARTH).toFixed(2)} ME, crumbs ${n0} -> ${P.n}`);
  check('icy crumbs deliver water', emb.water > w0 * 2, `water ${w0} -> ${emb.water.toFixed(3)}`);
}
{
  // gas era mechanics via fake geologic time
  const s = ORR.createDisk();
  for (let k = 0; k < 8; k++) s.spawnEmbryoFromCrumb(); // populate the nursery
  const big = s.meta[3];
  big.m = 9 * ORR.MEARTH; s.m[3] = big.m; // a core big enough to drink gas
  big._wT = s.t - 15000; s.checkClimate();
  check('big core balloons toward gianthood', big.m > 20 * ORR.MEARTH, (big.m / ORR.MEARTH).toFixed(0) + ' ME');
  check('giant birth event logged', s.events.some(e => /drinking the gas disk/.test(e.text)));
  check('newborn giant wears H2/He', big.atmoType === 'H2He');
  // eccentric embryo gets circularized by gas drag
  const ecc = s.meta[6];
  const i6 = 6;
  const el0 = s.orbitOf(i6);
  // pump its eccentricity by nudging velocity outward
  s.vx[i6] *= 1.25; s.vy[i6] *= 1.25;
  const ePumped = s.orbitOf(i6).e;
  ecc._wT = s.t - 40000; s.checkClimate();
  const eDamped = s.orbitOf(i6).e;
  check('gas drag circularizes orbits', ePumped > 0.2 && eDamped < ePumped * 0.5, `e ${ePumped.toFixed(2)} -> ${eDamped.toFixed(2)}`);
  // the gas runs out
  s.gasUntil = 1; s.meta.forEach(b => b._wT = s.t - 10);
  s.t = 10; s.checkClimate();
  check('gas-disk-gone event fires', s.events.some(e => /gas disk has blown away/.test(e.text)));
  // round trip preserves hatchery state
  const d = JSON.parse(JSON.stringify(s.serialize()));
  const r = ORR.deserialize(d);
  check('hatchery survives save/restore', r.isHatchery && r.particles.pm > 0 && r.particles.icy && r._gasGone === true);
}

// --- epochs: the real system knows its date; fresh ones count from zero
{
  const s = ORR.createSolarSystem();
  check('solar system: J2000 epoch', s.epoch === 'j2000');
  const h = ORR.createDisk();
  check('hatchery: counts from Year 0', h.epoch === 'zero');
  const blank = new ORR.System();
  check('fresh systems default to Year 0', blank.epoch === 'zero');
  const d = JSON.parse(JSON.stringify(h.serialize()));
  check('epoch survives save/restore', ORR.deserialize(d).epoch === 'zero');
  const old = JSON.parse(JSON.stringify(s.serialize()));
  delete old.epoch;
  check('legacy saves assume J2000', ORR.deserialize(old).epoch === 'j2000');
}

// --- volcanic CO2 counts as air (an accounting catch from play-testing)
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const p = s.spawnBody({ name: 'Vulcan', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff', water: 0.5, atmo: 0, atmoType: 'CO2' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  p.co2 = 1.15; // a sky exhaled entirely by volcanoes
  s.checkClimate(); s.checkHabitability();
  const h = s.habitabilityOf(s.meta.indexOf(p));
  check('volcanic CO2 sky counts as air', !h.notes.some(n => /air too thin/.test(n)), JSON.stringify(h.notes));
  p.co2 = 40; // and a crushing one is crushing, wherever it came from
  const h2 = s.habitabilityOf(s.meta.indexOf(p));
  check('40 bar of volcanic CO2 is crushing', h2.notes.some(n => /crushing/.test(n)), JSON.stringify(h2.notes));
}

// --- titles are earned by persistence: no demotion for a fly-by (a play-testing catch)
{
  const s = new ORR.System();
  s.addBody({ name: 'Star', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' }, { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
  s.rebuild();
  const home = s.spawnBody({ name: 'Home', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff' },
    { x: 1, y: 0, z: 0, vx: 0, vy: 2 * Math.PI, vz: 0 });
  const hi = () => s.meta.indexOf(home);
  check('starts a planet (clear lane)', home.kind === 'planet', home.kind);

  // an invader crosses the lane — cadence sees it, but a moment is not a title
  const rel = ORR.elementsToState({ a: 1.05, e: 0.3, i: 0, L: 180, peri: 0, node: 0 }, ORR.G * (1 + ORR.MEARTH));
  const rival = s.spawnBody({ name: 'Invader', kind: 'planet', m: ORR.MEARTH, r: 4.26e-5, color: '#fff' }, rel);
  s.classifyAll(true); // rate-limited cadence path
  check('brief overlap does NOT demote instantly', home.kind === 'planet', home.kind);
  s.t += 200;
  s.classifyAll(true);
  check('persistent overlap DOES demote (after 150 yr)', home.kind === 'dwarf planet', home.kind);

  // invader leaves; promotion also needs patience
  s.removeIndex(s.meta.indexOf(rival));
  s.classifyAll(true);
  check('clear lane does not re-promote instantly', s.meta[hi()].kind === 'dwarf planet', s.meta[hi()].kind);
  s.t += 200;
  s.classifyAll(true);
  check('...but earns the title back with persistence', s.meta[hi()].kind === 'planet', s.meta[hi()].kind);

  // direct user edits still reclassify instantly (slider feedback)
  s.setMass(hi(), 15 * ORR.MEARTH);
  check('direct edits still instant (15 ME -> ice giant)', s.meta[hi()].kind === 'ice giant', s.meta[hi()].kind);
}
{
  // honest units: a super-Earth reads in Earths, giants in Jupiters
  check('5 ME reads in Earths', /× Earth/.test(ORR.fmtMass(5 * ORR.MEARTH)), ORR.fmtMass(5 * ORR.MEARTH));
  check('Neptune reads in Earths', /× Earth/.test(ORR.fmtMass(5.15e-5)), ORR.fmtMass(5.15e-5));
  check('Saturn reads in Jupiters', /× Jupiter/.test(ORR.fmtMass(2.86e-4)), ORR.fmtMass(2.86e-4));
}

{
  // TRAPPIST-1: real measured orbits under our physics
  const t = ORR.createTrappist1();
  const idx = n => t.meta.findIndex(b => b.name === n);
  check('TRAPPIST-1 loads 8 bodies', t.n === 8, `n=${t.n}`);
  check('TRAPPIST-1 uses the generic epoch', t.epoch === 'zero', t.epoch);
  const pb = t.orbitOf(idx('TRAPPIST-1 b')).period * 365.25;
  check('b period ~1.51 d from raw elements', Math.abs(pb - 1.511) < 0.02, pb.toFixed(3) + ' d');
  const ph = t.orbitOf(idx('TRAPPIST-1 h')).period * 365.25;
  check('h period ~18.77 d', Math.abs(ph - 18.77) < 0.2, ph.toFixed(2) + ' d');
  let allBound = true, allLocked = true;
  for (let i = 1; i < t.n; i++) {
    const el = t.orbitOf(i);
    if (!el || !el.bound) allBound = false;
    if (t.lockedTo(i) !== 0) allLocked = false;
  }
  check('all seven planets bound', allBound);
  check('all seven tidally locked to the star (the 0.5·∛m rule)', allLocked);
  check('solar preset unaffected by the builder refactor', ORR.createSolarSystem().n === 19);
}

{
  // locked realism mode: the vow survives save/load
  const s = ORR.createSolarSystem();
  s.locked = true;
  const back = ORR.deserialize(JSON.parse(JSON.stringify(s.serialize())));
  check('locked realism survives save/load', back.locked === true);
  check('systems are unlocked by default', ORR.createTrappist1().locked !== true);
}

{
  // thermal inertia: on the same eccentric seasons, a bare rock's thermometer
  // swings while an ocean world's barely moves — heat banks smooth the year
  const defs = [
    { name: 'Lamp', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' },
    { name: 'Rock', kind: 'planet', m: 3.0035e-6, r: 4.2587e-5, water: 0, atmoType: 'CO2',
      el: { a: 1.05, e: 0.25, i: 0, L: 0, peri: 0, node: 0 } },
    { name: 'Sea', kind: 'planet', m: 3.0035e-6, r: 4.2587e-5, water: 0.8, atmo: 1, atmoType: 'N2O2',
      el: { a: 1.0, e: 0.25, i: 0, L: 0, peri: 0, node: 0 } },
  ];
  const s = ORR.buildPreset(defs, { epoch: 'zero' });
  const ir = s.meta.findIndex(b => b.name === 'Rock'), is2 = s.meta.findIndex(b => b.name === 'Sea');
  let guard0 = 0;
  while (s.t < 16 && guard0++ < 40) s.advance(1); // let the newborn sea settle to its mean first
  let rMin = 1e9, rMax = -1e9, sMin = 1e9, sMax = -1e9, guard = 0;
  while (s.t < 22 && guard++ < 40) {
    s.advance(0.5);
    rMin = Math.min(rMin, s.tempOf(ir)); rMax = Math.max(rMax, s.tempOf(ir));
    sMin = Math.min(sMin, s.tempOf(is2)); sMax = Math.max(sMax, s.tempOf(is2));
  }
  const rSwing = rMax - rMin, sSwing = sMax - sMin;
  check('bare rock feels its eccentric seasons', rSwing > 15, rSwing.toFixed(1) + ' °C swing');
  check('ocean world coasts through the same seasons', sSwing < rSwing / 4, `${sSwing.toFixed(1)} vs ${rSwing.toFixed(1)} °C swing`);
}

{
  // THE JUPITER SQUEEZER — the origin story, made honest
  const s = ORR.createSolarSystem();
  const j = s.meta.findIndex(b => b.name === 'Jupiter');
  const io = s.meta.findIndex(b => b.name === 'Io');
  const sat = s.meta.findIndex(b => b.name === 'Saturn');
  const f0 = s.fluxAt(io);
  const rho0 = s.meta[j].m / Math.pow(s.meta[j].r, 3);
  s.setCompression(j, 0.07);
  check('crushed Jupiter ignites a deuterium flash', s.meta[j]._dflash === true);
  check('density follows the squeeze (~2900×)', s.meta[j].m / Math.pow(s.meta[j].r, 3) > 2000 * rho0);
  check('the flash roasts the Galilean moons', s.fluxAt(io) > 50 * f0, `Io flux ×${(s.fluxAt(io) / f0).toFixed(0)}`);
  check('flash event logged', s.chronicle.some(e => /flickers alight/.test(e.text)));
  s.setCompression(j, 1);
  check('released, the core goes dark', s.meta[j]._dflash === false);
  s.setCompression(sat, 0.05);
  check('Saturn at max squeeze stays dark — too little mass', s.meta[sat]._dflash !== true);
  // finite fuel: a nearly-spent core dies mid-squeeze and never relights
  s.setCompression(j, 0.07);
  s.meta[j]._deut = 0.001;
  let guard = 0;
  while (s.meta[j]._dflash && guard++ < 40) s.advance(5);
  check('the deuterium runs out', s.meta[j]._dflash === false && s.meta[j]._deut <= 0, `deut=${s.meta[j]._deut}`);
  check('spent core never relights', (s.setCompression(j, 0.05), s.meta[j]._dflash !== true));
}

{
  const s = ORR.createSolarSystem();
  check('giants breathe primordial H2/He', s.meta.find(b => b.name === 'Jupiter').atmoType === 'H2He'
    && s.meta.find(b => b.name === 'Neptune').atmoType === 'H2He');
}

{
  // core temperature: anchored to the real bodies, and the Squeezer heats hearts
  const s = ORR.createSolarSystem();
  const ix = n => s.meta.findIndex(b => b.name === n);
  const Tsun = s.coreTempOf(ix('Sun')), Tj = s.coreTempOf(ix('Jupiter')), Te = s.coreTempOf(ix('Earth'));
  check('Sun core ~15.7 MK', Math.abs(Tsun - 1.57e7) < 2e6, (Tsun / 1e6).toFixed(1) + ' MK');
  check('Jupiter core ~20,000 K', Math.abs(Tj - 2e4) < 6e3, Math.round(Tj) + ' K');
  check('Earth core ~5,700 K', Math.abs(Te - 5700) < 1500, Math.round(Te) + ' K');
  s.setCompression(ix('Jupiter'), 0.07);
  check('crushed Jupiter core crosses deuterium ignition (~260k K)', s.coreTempOf(ix('Jupiter')) > 2.6e5, Math.round(s.coreTempOf(ix('Jupiter')) / 1000) + 'k K');
}

{
  // 🕳️ the black hole (Dream item): the death ladder's top rung
  check('Schwarzschild radius of the Sun ~2.95 km', Math.abs(ORR.SCHWARZSCHILD(1) - 1.9742e-8) < 1e-10);
  const defs = [
    { name: 'Doombringer', kind: 'star', m: 25, r: 4.6e-3, color: '#fff' },
    { name: 'Witness', kind: 'planet', m: 3e-6, r: 4.2e-5, el: { a: 3, e: 0, i: 0, L: 0, peri: 0, node: 0 } },
  ];
  const s = ORR.buildPreset(defs, { epoch: 'zero' });
  s.endStar(0);
  const bh = s.meta[s.meta.findIndex(b => b.name === 'Doombringer')];
  check('a ≥20-sun corpse is a black hole', bh.kind === 'black hole', bh.kind);
  check('its radius IS its event horizon', Math.abs(bh.r - ORR.SCHWARZSCHILD(bh.m)) < 1e-12, bh.r.toExponential(2));
  check('it emits nothing', ORR.luminosity(bh.m, 'black hole') === 0);
  // feeding time: drop a snack just inside the capture cross-section
  const bi = s.meta.indexOf(bh);
  s.addBody({ name: 'Snack', kind: 'planet', m: 1e-6, r: 3e-5, color: '#fff' },
    { x: s.x[bi] + 3e-3, y: s.y[bi], z: 0, vx: s.vx[bi], vy: s.vy[bi] + 1, vz: s.vz[bi] });
  s.rebuild();
  const mBefore = bh.m, nBefore = s.n;
  let guard = 0;
  while (s.n === nBefore && guard++ < 200) s.advance(0.001, 50);
  check('the hole eats what strays too close', s.n === nBefore - 1, `n ${nBefore}→${s.n}`);
  check('and grows by exactly the meal', Math.abs(s.meta[s.meta.findIndex(b => b.name === 'Doombringer')].m - (mBefore + 1e-6)) < 1e-9);
  check('the meal made the news', s.chronicle.some(e => /event horizon — gone/.test(e.text)));
  // the TOV limit: overfeed a neutron star
  const d2 = [
    { name: 'Pulse', kind: 'star', m: 10, r: 4.6e-3, color: '#fff' },
  ];
  const s2 = ORR.buildPreset(d2, { epoch: 'zero' });
  s2.endStar(0);
  check('8–20 suns leaves a neutron star', s2.meta[0].kind === 'neutron star', s2.meta[0].kind);
  s2.setMass(0, 2.5);
  check('feeding a neutron star past 2.2 suns collapses it', s2.meta[0].kind === 'black hole', s2.meta[0].kind);
}

{
  // ice ages get a narrator: enters when glaciers persist, releases when they retreat
  const defs = [
    { name: 'Chill', kind: 'star', m: 1, r: 4.65e-3, color: '#fff' },
    { name: 'Winterhome', kind: 'planet', m: 3.0035e-6, r: 4.2587e-5, water: 0.7, atmo: 1, atmoType: 'N2O2', tilt: 23,
      el: { a: 1.0, e: 0.01, i: 0, L: 0, peri: 0, node: 0 } },
  ];
  const s = ORR.buildPreset(defs, { epoch: 'zero' });
  const w = 1;
  check('a temperate world starts outside its ice age', s.meta[w]._iceAge !== true, `iceFrac ${(s.meta[w].iceFrac || 0).toFixed(2)}`);
  s.setOrbitDistance(w, 1.13); // nudged into the cold — glaciers take centuries to answer
  let guard = 0;
  while (!s.meta[w]._iceAge && s.meta[w].waterState === 'liquid' && guard++ < 60) s.advance(50);
  check('a cooling world declares its ice age', s.meta[w]._iceAge === true && s.chronicle.some(e => /ice age sets in on Winterhome/.test(e.text)),
    `iceFrac ${(s.meta[w].iceFrac || 0).toFixed(2)} after ${Math.round(s.t)} yr`);
  s.setOrbitDistance(w, 0.98); // the sun's warmth returns
  guard = 0;
  while (s.meta[w]._iceAge && guard++ < 60) s.advance(50);
  check('and the release is announced', s.meta[w]._iceAge === false && s.chronicle.some(e => / eases /.test(e.text)),
    `iceFrac ${(s.meta[w].iceFrac || 0).toFixed(2)}`);
}

{
  const s = ORR.createSolarSystem();
  check('Saturn\'s rings know they are ice', s.meta.find(b => b.name === 'Saturn').rings[0].made === 'ice');
}

{
  // the resonance detector: the map learns to hear the music it always kept
  const s = ORR.createSolarSystem();
  const ix = n => s.meta.findIndex(b => b.name === n);
  const io = s.findResonance(ix('Io'));
  check('Io hears its 2:1 with Europa', io && io.a === 2 && io.b === 1 && io.name === 'Europa', io && `${io.a}:${io.b} ${io.name}`);
  const pl = s.findResonance(ix('Pluto'));
  check('Pluto hears its 2:3 with Neptune', pl && pl.a === 2 && pl.b === 3 && pl.name === 'Neptune', pl && `${pl.a}:${pl.b} ${pl.name}`);
  const t = ORR.createTrappist1();
  const tb = t.findResonance(t.meta.findIndex(b => b.name === 'TRAPPIST-1 b'));
  check('the TRAPPIST chain rings (b near 8:5 with c)', tb && tb.a === 8 && tb.b === 5, tb && `${tb.a}:${tb.b} ${tb.name}`);
}
{
  // --- rings: all four giants wear their real ones, at their measured radii
  const s = ORR.createSolarSystem();
  const AU_KM = 1.495978707e8;
  const ringOf = n => s.meta.find(b => b.name === n).rings?.[0];
  const bandAt = (rg, km) => rg.bands.find(([a, b]) => a * AU_KM <= km && km <= b * AU_KM);
  check('every giant has a ring system', ['Jupiter', 'Saturn', 'Uranus', 'Neptune'].every(n => ringOf(n)?.bands?.length));
  const sat = ringOf('Saturn');
  const cassini = bandAt(sat, 120000), bRing = bandAt(sat, 105000);
  check("Saturn: the Cassini Division sits at 117,580–122,170 km, nearly empty",
    cassini && Math.abs(cassini[0] * AU_KM - 117580) < 50 && Math.abs(cassini[1] * AU_KM - 122170) < 50 && cassini[2] < 0.1 && bRing[2] === 1,
    cassini && `${Math.round(cassini[0] * AU_KM)}–${Math.round(cassini[1] * AU_KM)} km, brightness ${cassini[2]} vs B ring ${bRing[2]}`);
  const eps = bandAt(ringOf('Uranus'), 51149);
  check('Uranus: the ε ring at 51,149 km is the brightest of the narrow rings', eps && eps[2] === 1 && (eps[1] - eps[0]) * AU_KM < 100,
    eps && `${Math.round((eps[1] - eps[0]) * AU_KM)} km wide`);
  check('rings lie outside their planet', ['Jupiter', 'Saturn', 'Uranus', 'Neptune'].every(n => ringOf(n).r0 > s.R[s.meta.findIndex(b => b.name === n)]));
  const d = s.serialize();
  check('ring bands survive a save', ORR.deserialize(d).meta.find(b => b.name === 'Uranus').rings[0].bands.length === 10);
  // an OLD save (before measured rings): Saturn wore one generic ring, the others none, and
  // Jupiter had picked up a debris ring in play. Loading it upgrades the giants, keeps the debris.
  const old = JSON.parse(JSON.stringify(d));
  const ob = n => old.bodies.find(b => b.name === n);
  ob('Saturn').rings = [{ r0: 4.5e-4, r1: 9.4e-4, color: '#e8d5a0', alpha: 0.35, made: 'ice' }];
  ob('Jupiter').rings = [{ r0: 1e-3, r1: 1.4e-3, color: '#888', alpha: 0.35, made: 'moon rubble' }];
  ob('Uranus').rings = null; ob('Neptune').rings = null;
  const up = ORR.deserialize(old), ub = n => up.meta.find(b => b.name === n);
  check('old saves gain the real ring systems on load',
    ub('Saturn').rings.length === 1 && ub('Saturn').rings[0].bands && ub('Uranus').rings[0].bands.length === 10 && ub('Neptune').rings[0].bands,
    `Saturn ${ub('Saturn').rings.length} system(s), Uranus ${ub('Uranus').rings[0].bands.length} rings`);
  check('debris rings from play survive the upgrade',
    ub('Jupiter').rings.length === 2 && ub('Jupiter').rings.some(rg => rg.made === 'moon rubble'), ub('Jupiter').rings.map(rg => rg.made).join(' + '));
}

// --- the radio sky (js/radio.js): the quiet Sun against measured brightness temperatures
{
  const R = ORR.radio, K = t => Math.round(t).toLocaleString('en') + ' K';
  const t17 = R.tb(17), t100 = R.tb(100), t230 = R.tb(230);
  check('radio: 17 GHz quiet Sun ~10⁴ K (Nobeyama; OVRO chromosphere ~11,000 K)', t17 > 9000 && t17 < 12500, K(t17));
  check('radio: 100 GHz within ALMA disc-centre range 6,860–8,380 K', t100 > 6860 && t100 < 8380, K(t100));
  check('radio: 230 GHz within ALMA range ~5,500–7,400 K', t230 > 5500 && t230 < 7400, K(t230));
  const t14 = R.tb(1.4), t28 = R.tb(2.8), t18 = R.tb(18);
  check('radio: centimetre Sun hotter at longer wavelengths (1.4 > 2.8 > 18 GHz)', t14 > t28 && t28 > t18, `${K(t14)} > ${K(t28)} > ${K(t18)}`);
  check('radio: 1.4 GHz well above the chromosphere, corona showing through', t14 > 20000 && t14 < 60000, K(t14));
  const t015 = R.tb(0.15);
  check('radio: metre waves see an opaque corona, T_b approaches 10⁶ K', t015 > 5e5 && t015 <= 1e6, K(t015));
  check('radio: never colder than the visible surface at mm–cm', [230, 100, 17, 2.8, 1.4].every(f => R.tb(f) > 5772));
  check('radio: limb brighter than centre at 1.4 GHz (the reverse of visible light)', R.tb(1.4, 0.2) > R.tb(1.4, 1), `${K(R.tb(1.4, 0.2))} vs ${K(R.tb(1.4, 1))}`);
  check('radio: limb brightening grows toward long wavelengths', R.tb(1.4, 0.2) / R.tb(1.4) > R.tb(17, 0.2) / R.tb(17));
  const r015 = R.radius(0.15), r14 = R.radius(1.4), r17 = R.radius(17);
  check('radio: Sun larger at 2 m than at 21 cm than at 1.8 cm', r015 > r14 && r14 >= r17 && r17 >= 1, `${r015.toFixed(3)} > ${r14.toFixed(3)} ≥ ${r17.toFixed(3)} R☉`);
  check('radio: no runaway sizes (one scale height understates the metre-wave Sun)', r015 < 1.5, r015.toFixed(3) + ' R☉');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

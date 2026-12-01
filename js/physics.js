// Orrery — n-body engine: velocity-Verlet integrator with adaptive timestep,
// momentum-conserving mergers, debris-moon formation, fusion classification.
var ORR = globalThis.ORR = globalThis.ORR || {};
(function () {
  const G = ORR.G;

  let nextId = 1;

  // saturation vapor pressure of water in bar (Clausius–Clapeyron fit:
  // 1 bar at 100 °C, ~0.017 bar at 15 °C), capped at a steam-world ceiling
  function vaporP(TK) {
    return Math.min(60, Math.exp(-5300 * (1 / Math.max(TK, 150) - 1 / 373.15)));
  }

  // the dice: every physical random draw goes through ORR.rand so tests can
  // seed it (mulberry32) and replay the exact same universe. Visual glitter
  // in the renderer may stay wild; physics must be reproducible.
  ORR.rand = Math.random;
  ORR.seedRand = function (seed) {
    let s = seed >>> 0;
    ORR.rand = function () {
      s = s + 0x6D2B79F5 | 0;
      let t = Math.imul(s ^ s >>> 15, 1 | s);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
    return ORR.rand;
  };

  function randn() {
    let u = 0, v = 0;
    while (!u) u = ORR.rand();
    while (!v) v = ORR.rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // climate bands in °C, with hysteresis so eccentric orbits don't spam the log
  function climateBand(T, prev) {
    const H = 12;
    const molten = prev === 'molten' ? 600 - H : 600;
    const scorched = (prev === 'scorched' || prev === 'molten') ? 80 - H : 80;
    const frozen = prev === 'frozen' ? -60 + H : -60;
    if (T >= molten) return 'molten';
    if (T >= scorched) return 'scorched';
    if (T <= frozen) return 'frozen';
    return 'ok';
  }

  class System {
    constructor() {
      this.meta = [];   // per-body: {id, name, kind, baseKind, color, baseColor, r, densityFactor, moonCount, warned}
      this.n = 0;
      this.t = 0;       // sim time in years since J2000
      this.events = []; // {t, kind, text} — drained by the UI
      this.chronicle = []; // long memory of events, for per-body stories
      this.fx = [];     // visual effects — drained/aged by the renderer
      this.minTau = 0.01;
      this._pending = [];
      this.hyper = false; // hyperwarp: tight satellites ride analytic Kepler rails
      this.epoch = 'zero'; // fresh systems count from Year 0; the real one knows its date
    }

    addBody(meta, state) {
      meta.id = nextId++;
      meta.baseKind = meta.baseKind || meta.kind;
      meta.baseColor = meta.baseColor || meta.color;
      meta.moonCount = meta.moonCount || 0;
      meta.warned = meta.warned || 0;
      meta.water = meta.water || 0;      // surface water inventory, 0..1
      meta.waterState = meta.waterState ?? null; // liquid | ice | steam — preserved across saves (bistable climates!)
      meta.atmo = meta.atmo || 0;        // surface atmospheric pressure in bar
      meta.atmoType = meta.atmoType || 'CO2'; // what the air is made of
      meta.iceFrac = meta.iceFrac || 0;  // polar cap coverage — slow state, saved
      meta.co2 = meta.co2 || 0;          // volcanic CO₂ partial pressure (bar) — geology-driven
      meta.rot = meta.rot ?? 24;         // day length in hours (negative = retrograde spin)
      meta.age = meta.age ?? 0.5;        // stars: fraction of main-sequence life lived
      meta.remnant = meta.remnant || null; // 'white dwarf' | 'neutron star' after stellar death
      meta.life = meta.life || null;     // null | 'microbial' | 'photosynthetic'
      meta.habYears = meta.habYears || 0;
      meta.rings = meta.rings || null;   // [{r0, r1, color, alpha}] in AU around this body
      meta.tilt = meta.tilt || 0;        // axial tilt in degrees (>90 = retrograde spin)
      meta.axisAz = meta.axisAz || 0;    // where the axis leans, degrees in the ecliptic
      meta._tiltReported = meta.tilt;
      meta.densityFactor = meta.r / ORR.radiusForMass(meta.m);
      meta.state = state; // temporary stash until rebuild()
      this.meta.push(meta);
      return meta;
    }

    rebuild() {
      const n = this.meta.length;
      this.n = n;
      const F = () => new Float64Array(n);
      const [x, y, z, vx, vy, vz, ax, ay, az, m, R] = [F(), F(), F(), F(), F(), F(), F(), F(), F(), F(), F()];
      this.meta.forEach((b, i) => {
        const s = b.state || { x: this.x[b._i], y: this.y[b._i], z: this.z[b._i], vx: this.vx[b._i], vy: this.vy[b._i], vz: this.vz[b._i] };
        x[i] = s.x; y[i] = s.y; z[i] = s.z; vx[i] = s.vx; vy[i] = s.vy; vz[i] = s.vz;
        m[i] = b.m; R[i] = b.r;
        delete b.state; b._i = i;
      });
      Object.assign(this, { x, y, z, vx, vy, vz, ax, ay, az, m, R });
      this.collisions = [];
      this.shreds = [];
      // hyperwarp bookkeeping: folded satellites lend their mass to the parent
      // and vanish from the integrator (their positions become analytic)
      this.folded = new Uint8Array(n);
      this.meta.forEach((b, i) => {
        if (!b.kepler) return;
        const pj = this.indexOf(b.kepler.parentId);
        if (pj < 0 || this.meta[pj].kepler) { b.kepler = null; return; } // parent gone — release
        b.kepler.pi = pj;
        if (b.kepler.pairScale != null) {
          // stellar pair rails: the anchor slot becomes the pair's BARYCENTER
          // (carrying both suns' mass for everyone else's gravity); the true
          // positions of both suns are painted back each step by updateFolded
          const Mp = m[pj] + m[i], fB = m[i] / Mp;
          const ox = x[pj], oy = y[pj], oz = z[pj], ovx = vx[pj], ovy = vy[pj], ovz = vz[pj];
          x[pj] += (x[i] - x[pj]) * fB; y[pj] += (y[i] - y[pj]) * fB; z[pj] += (z[i] - z[pj]) * fB;
          vx[pj] += (vx[i] - vx[pj]) * fB; vy[pj] += (vy[i] - vy[pj]) * fB; vz[pj] += (vz[i] - vz[pj]) * fB;
          this.meta[pj]._pairOff = { x: ox - x[pj], y: oy - y[pj], z: oz - z[pj], vx: ovx - vx[pj], vy: ovy - vy[pj], vz: ovz - vz[pj] };
        }
        m[pj] += m[i];
        m[i] = 0;
        this.folded[i] = 1;
      });
      if (n) { this.computeAccel(); this.checkClimate(); }
    }

    indexOf(id) { return this.meta.findIndex(b => b.id === id); }

    // stash current array state back onto meta objects so rebuild() can re-read it
    snapshotStates() {
      this.meta.forEach(bb => {
        // a pair-fold anchor's slot holds the BARYCENTER; its true position is
        // slot + offset — states (and saves) must always be true positions
        const o = bb._pairOff;
        bb.state = {
          x: this.x[bb._i] + (o ? o.x : 0), y: this.y[bb._i] + (o ? o.y : 0), z: this.z[bb._i] + (o ? o.z : 0),
          vx: this.vx[bb._i] + (o ? o.vx : 0), vy: this.vy[bb._i] + (o ? o.vy : 0), vz: this.vz[bb._i] + (o ? o.vz : 0),
        };
      });
    }

    spawnBody(meta, state) {
      this.snapshotStates();
      const b = this.addBody(meta, state);
      this.rebuild();
      this.zeroMomentum();
      this.updateClass(this.meta.indexOf(b));
      return b;
    }

    computeAccel() {
      const { n, x, y, z, vx, vy, vz, ax, ay, az, m, R } = this;
      ax.fill(0); ay.fill(0); az.fill(0);
      // stellar flags for the GR term, refreshed per step (kinds can change:
      // ignition, collapse) — never per pair, string checks don't belong in
      // the hot loop
      let stf = null;
      if (ORR.GR) {
        stf = this._stf && this._stf.length >= n ? this._stf : (this._stf = new Uint8Array(n + 16));
        for (let i = 0; i < n; i++) stf[i] = ORR.isStellar(this.meta[i].kind) ? 1 : 0;
      }
      this.collisions.length = 0;
      this.shreds.length = 0;
      let minTauM = Infinity, minI = 0, minJ = 0; // tightest pair: min of d^3/(m_i+m_j)
      const fold = this.folded;
      for (let i = 0; i < n; i++) {
        if (fold[i]) continue; // riding a Kepler rail — not the integrator's problem
        const xi = x[i], yi = y[i], zi = z[i], mi = m[i], Ri = R[i];
        let axi = 0, ayi = 0, azi = 0;
        for (let j = i + 1; j < n; j++) {
          if (fold[j]) continue;
          const dx = x[j] - xi, dy = y[j] - yi, dz = z[j] - zi;
          const d2 = dx * dx + dy * dy + dz * dz + 1e-20;
          const d = Math.sqrt(d2);
          const d3 = d2 * d;
          const msum = mi + m[j];
          if (d3 < minTauM * msum) { minTauM = d3 / msum; minI = i; minJ = j; }
          const bhCap = (this.meta[i].kind === 'black hole' || this.meta[j].kind === 'black hole') ? 5e-3 : 0;
          if (d < Ri + R[j] + bhCap) this.collisions.push(i, j);
          else if (d2 < 0.0025) {
            // Roche check: a small body deep in a big one's tidal grip gets shredded
            const big = m[i] > m[j] ? i : j, sm = big === i ? j : i;
            if (m[sm] < 0.05 * m[big] && m[sm] < 1e-5) {
              const roche = 1.26 * R[sm] * Math.cbrt(m[big] / m[sm]);
              if (d < roche) this.shreds.push(big, sm);
            }
          }
          const f = G / d3;
          const fj = f * m[j], fi = f * mi;
          axi += fj * dx; ayi += fj * dy; azi += fj * dz;
          ax[j] -= fi * dx; ay[j] -= fi * dy; az[j] -= fi * dz;
          // general relativity, first post-Newtonian order: near a star,
          // spacetime curvature bends the path beyond Newton and orbits
          // precess — Mercury's famous 43″/century, the anomaly Le Verrier
          // couldn't explain and Einstein could. Applied to the lighter
          // partner of star–body pairs (star–star stays Newtonian).
          if (stf && stf[i] !== stf[j] && d2 < 25 * (stf[i] ? mi : m[j])) {
            {
              const s = stf[i] ? i : j, pl = stf[i] ? j : i;
              const gm = G * m[s];
              const rx = x[pl] - x[s], ry = y[pl] - y[s], rz = z[pl] - z[s];
              const wx = vx[pl] - vx[s], wy = vy[pl] - vy[s], wz = vz[pl] - vz[s];
              const v2 = wx * wx + wy * wy + wz * wz;
              const rv = rx * wx + ry * wy + rz * wz;
              const k = gm / (ORR.C2_AU_YR * d3);
              const rad = 4 * gm / d - v2;
              if (pl === i) {
                axi += k * (rad * rx + 4 * rv * wx);
                ayi += k * (rad * ry + 4 * rv * wy);
                azi += k * (rad * rz + 4 * rv * wz);
              } else {
                ax[pl] += k * (rad * rx + 4 * rv * wx);
                ay[pl] += k * (rad * ry + 4 * rv * wy);
                az[pl] += k * (rad * rz + 4 * rv * wz);
              }
            }
          }
        }
        ax[i] += axi; ay[i] += ayi; az[i] += azi;
      }
      this.minTau = Math.sqrt(minTauM / G);
      this.minPairI = minI; this.minPairJ = minJ;
    }

    step(dt) {
      const { n, x, y, z, vx, vy, vz, ax, ay, az, folded } = this;
      const h = 0.5 * dt;
      for (let i = 0; i < n; i++) {
        if (folded[i]) continue;
        vx[i] += ax[i] * h; vy[i] += ay[i] * h; vz[i] += az[i] * h;
        x[i] += vx[i] * dt; y[i] += vy[i] * dt; z[i] += vz[i] * dt;
      }
      this.computeAccel();
      for (let i = 0; i < n; i++) {
        if (folded[i]) continue;
        vx[i] += ax[i] * h; vy[i] += ay[i] * h; vz[i] += az[i] * h;
      }
      this.t += dt;
    }

    // Advance sim time by simDt years, stopping early if budgetMs of wall time elapses.
    advance(simDt, budgetMs) {
      const t0 = this.t, tEnd = this.t + simDt;
      const start = performance.now();
      let steps = 0;
      while (this.t < tEnd && this.n > 0) {
        const dt = Math.min(Math.max(this.minTau / 50, 1e-7), 0.02, tEnd - this.t);
        this.step(dt);
        if (this.particles && this.particles.kep) {
          this._pAcc = 0; // belt is on rails; nothing to integrate
        } else {
          this._pAcc = (this._pAcc || 0) + dt;
          while (this._pAcc >= 1 / 150) { this.stepParticles(1 / 150); this._pAcc -= 1 / 150; }
        }
        if (this.shreds.length) this.handleShred();
        if (this.collisions.length) this.handleCollision();
        // flares are HOUR-scale — roll them per step (a handful of stars, cheap), not in the
        // half-year housekeeping where they'd be missed. At huge warps a step spans months and a
        // flare is sub-resolution: we still roll (so climate feels the dose) but nobody sees it.
        if (this._hasActiveStar !== false) this.checkFlares();
        if ((++steps & 31) === 0 && performance.now() - start > budgetMs) break;
        // housekeeping paced by SIM TIME, not step count — with few bodies the
        // steps are huge and a step-counted cadence would starve (found the
        // hard way: a lone star whose nursery never fired)
        if (this.t - (this._cadT ?? -1e9) >= 0.5) {
          this._cadT = this.t;
          this.updateFolded(); this.checkEjections(); this.checkVisitor(); this.checkClimate(); this.checkTiltWander(); this.classifyAll(true); this.checkHabitability(); this.checkNursery();
        }
      }
      this.updateFolded(); // leave every rail-rider exactly where its orbit says
      return this.t - t0;
    }

    pushEvent(kind, text, major = false) {
      const ev = { t: this.t, kind, text, major };
      this.events.push(ev);
      this.chronicle.push(ev);
      if (this.chronicle.length > 1500) this.chronicle.shift();
    }

    handleCollision() {
      // handle the first colliding pair; pile-ups resolve over subsequent steps
      let a = this.collisions[0], b = this.collisions[1];
      if (this.m[b] > this.m[a]) [a, b] = [b, a]; // a = survivor (more massive)
      const A = this.meta[a], B = this.meta[b];
      const { x, y, z, vx, vy, vz, m } = this;

      // impact geometry (for the debris-moon rule), before merging
      const drx = x[b] - x[a], dry = y[b] - y[a], drz = z[b] - z[a];
      const dvx = vx[b] - vx[a], dvy = vy[b] - vy[a], dvz = vz[b] - vz[a];
      const cvx = dry * dvz - drz * dvy, cvy = drz * dvx - drx * dvz, cvz = drx * dvy - dry * dvx;
      const dv = Math.sqrt(dvx * dvx + dvy * dvy + dvz * dvz) || 1e-12;
      const impactParam = Math.sqrt(cvx * cvx + cvy * cvy + cvz * cvz) / dv;
      const q = m[b] / m[a];

      // momentum-conserving merge
      const M = m[a] + m[b];
      const nvx = (m[a] * vx[a] + m[b] * vx[b]) / M;
      const nvy = (m[a] * vy[a] + m[b] * vy[b]) / M;
      const nvz = (m[a] * vz[a] + m[b] * vz[b]) / M;
      const nx = (m[a] * x[a] + m[b] * x[b]) / M;
      const ny = (m[a] * y[a] + m[b] * y[b]) / M;
      const nz = (m[a] * z[a] + m[b] * z[b]) / M;
      const nr = Math.cbrt(A.r ** 3 + B.r ** 3);

      const isStar = ORR.isStar(A.kind);
      const isBH = A.kind === 'black hole';
      if (isBH) A._flareT = this.t; // the accretion flare: a scream of light on the way down
      this.pushEvent('collision', isBH
        ? `${B.name} crossed ${A.name}'s event horizon — gone, not even wreckage. The hole grows.`
        : isStar
          ? `${B.name} fell into ${A.name}.`
          : `${B.name} slammed into ${A.name}!`, true);
      this.fx.push({ bodyId: A.id, born: performance.now(), kind: 'impact' });

      // debris-moon rule: oblique hit, meaningful mass ratio, survivor isn't a star
      const glancing = impactParam > 0.4 * (A.r + B.r);
      const makeMoon = !isStar && glancing && q >= 0.005 && q <= 1 && m[b] * 0.08 > 1e-9;

      // the impact leaves its mark — derived from the real event, not scripted.
      // Severity = the collision's kinetic energy against the survivor's own gravitational
      // binding energy: a pebble on a giant is nothing; a Mars-sized body on Earth is the
      // Moon-forming impact. Rocky survivors keep a permanent scar (rock remembers) and throw
      // up an ejecta veil that dims their sun for years — a real impact winter that fades.
      if (!isStar && !isBH) {
        const mu = (m[a] * m[b]) / M;                    // reduced mass
        const Ek = 0.5 * mu * dv * dv;                   // impact kinetic energy (sim units)
        const Ebind = 0.6 * G * M * M / Math.max(nr, 1e-9); // survivor's binding energy (uniform sphere)
        const sev = Math.min(1, Math.max(0, Ek / Ebind)); // 0..1
        const giant = M >= 1e-5;                         // no surface to scar
        if (!giant && sev > 0.002) {
          (A.scars = A.scars || []).push({ u: ORR.rand() * 2 * Math.PI, v: (ORR.rand() - 0.5) * 2.4, s: Math.min(0.55, 0.06 + Math.sqrt(sev) * 0.55), t: this.t });
          if (A.scars.length > 6) A.scars.shift(); // the newest six — older ones erode from view
        }
        // dust veil: opacity ∝ severity^½, decays with an e-folding that grows with the blow
        // (Chicxulub's veil: years; a Moon-forming hit: much longer). Stacks with any veil still up.
        const veil = Math.min(0.92, Math.sqrt(sev) * 0.95);
        if (veil > 0.02) {
          A._dust = Math.min(0.95, (A._dust || 0) + veil * (1 - (A._dust || 0)));
          A._dustTau = Math.max(A._dustTau || 0, 2 + 40 * sev);  // years
          A._dustAt = this.t;
        }
        A._lastImpact = { t: this.t, sev, by: B.name };
      }

      A.m = M; A.r = nr;
      A.densityFactor = nr / ORR.radiusForMass(M);
      A.water = (m[a] * (A.water || 0) + m[b] * (B.water || 0)) / M; // pooled inventories
      A.atmo = (m[a] * (A.atmo || 0) + m[b] * (B.atmo || 0)) / M;
      A.co2 = (m[a] * (A.co2 || 0) + m[b] * (B.co2 || 0)) / M;
      A.waterState = null; // re-derive on the next climate check, silently
      const survivor = { ...A };
      const survState = { x: nx, y: ny, z: nz, vx: nvx, vy: nvy, vz: nvz };

      let moonMeta = null, moonState = null;
      if (makeMoon) {
        const mm = 0.08 * m[b];
        // orbit normal from the impact angular momentum
        let hn = Math.sqrt(cvx * cvx + cvy * cvy + cvz * cvz);
        let ux, uy, uz;
        if (hn < 1e-14) { ux = 0; uy = 0; uz = 1; hn = 1; }
        else { ux = cvx / hn; uy = cvy / hn; uz = cvz / hn; }
        // pick a direction perpendicular to the orbit normal (u × ẑ)
        let px = uy, py = -ux, pz = 0;
        let pn = Math.sqrt(px * px + py * py + pz * pz);
        if (pn < 1e-8) { px = 1; py = 0; pz = 0; pn = 1; }
        px /= pn; py /= pn; pz /= pn;
        const wx = uy * pz - uz * py, wy = uz * px - ux * pz, wz = ux * py - uy * px;
        // real debris moons form close then tidally migrate outward within
        // ~10 Myr; we spawn post-migration so the new moon doesn't strangle
        // the timestep with an hours-long orbit
        const d = 12 * nr;
        const vc = Math.sqrt(G * M / d);
        survivor.m = M - mm;
        moonMeta = {
          name: `${A.name} ${ORR.roman(++A.moonCount)}`,
          kind: 'moon', baseKind: 'moon',
          m: mm, r: ORR.radiusForMass(mm), color: '#b8b2a8', baseColor: '#b8b2a8',
        };
        moonState = {
          x: nx + px * d, y: ny + py * d, z: nz + pz * d,
          vx: nvx + wx * vc, vy: nvy + wy * vc, vz: nvz + wz * vc,
        };
        // keep total momentum exact: survivor absorbs the moon's kick
        survState.vx = nvx - (mm * (wx * vc)) / survivor.m;
        survState.vy = nvy - (mm * (wy * vc)) / survivor.m;
        survState.vz = nvz - (mm * (wz * vc)) / survivor.m;
        survivor.densityFactor = A.densityFactor;
        this.pushEvent('moon', `Debris from the impact coalesced into a new moon: ${moonMeta.name}.`, true);
        this.fx.push({ bodyId: A.id, born: performance.now(), kind: 'debris' });
      }

      // rebuild body list without b, with updated a (and maybe a new moon)
      survivor.state = survState;
      survivor.moonCount = A.moonCount;
      this.snapshotStates();
      this.meta = this.meta.filter((bb, i) => i !== a && i !== b);
      this.meta.push(survivor);
      if (moonMeta) this.addBody(moonMeta, moonState);
      this.rebuild();
      const si = this.meta.indexOf(survivor);
      this.updateClass(si);
      this.postMassChange(si);
    }

    // total stellar flux arriving at body i, in (solar luminosities / AU^2)
    // how much of star j's disk is hidden from body i by some third body k standing
    // between them — 0 = clear sky, 1 = total eclipse. Pure geometry: k's angular
    // radius vs the star's, and how far off the star's line k sits. Circle-overlap,
    // no scripting; the shadows are wherever the orbits happen to put them.
    occlusion(i, j) {
      const { n, x, y, z, R } = this;
      if (this.isHatchery && n > 40) return 0; // a hundred embryos ×each other: not worth the O(n²) — dust storms, not eclipses
      const oj = this.meta[j]._pairOff;
      const sx = x[j] + (oj ? oj.x : 0) - x[i], sy = y[j] + (oj ? oj.y : 0) - y[i], sz = z[j] + (oj ? oj.z : 0) - z[i];
      const d2 = sx * sx + sy * sy + sz * sz; if (d2 <= 0) return 0;
      const d = Math.sqrt(d2);
      const rStar = R[j] / d; // star's angular radius as seen from i (small-angle)
      let hidden = 0;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j || !(R[k] > 0)) continue;
        // a star CAN stand in front of another star (an eclipsing binary — Kepler-16's pair does it
        // every 41 days). It blocks the other's light here while adding its own via its own term.
        const ok = this.meta[k]._pairOff;
        const kx = x[k] + (ok ? ok.x : 0) - x[i], ky = y[k] + (ok ? ok.y : 0) - y[i], kz = z[k] + (ok ? ok.z : 0) - z[i];
        const along = (kx * sx + ky * sy + kz * sz) / d; // how far k is along the line to the star
        if (along <= 0 || along >= d) continue;      // behind us, or beyond the star
        const rk = R[k] / along;                        // k's angular radius from i
        if (rk < rStar * 0.02) continue;                // a speck against the disk — nothing to see
        // perpendicular miss distance from the line of sight, as an angle
        const px = kx - sx * along / d, py = ky - sy * along / d, pz = kz - sz * along / d;
        const sep = Math.sqrt(px * px + py * py + pz * pz) / along;
        if (sep >= rk + rStar) continue;                // clean miss
        // fraction of the star's disk covered (circle-circle overlap ÷ star area)
        let frac;
        if (sep <= Math.abs(rk - rStar)) frac = rk >= rStar ? 1 : (rk * rk) / (rStar * rStar);
        else {
          const r1 = rStar, r2 = rk, dd = sep;
          const a1 = r1 * r1 * Math.acos((dd * dd + r1 * r1 - r2 * r2) / (2 * dd * r1));
          const a2 = r2 * r2 * Math.acos((dd * dd + r2 * r2 - r1 * r1) / (2 * dd * r2));
          const a3 = 0.5 * Math.sqrt(Math.max(0, (-dd + r1 + r2) * (dd + r1 - r2) * (dd - r1 + r2) * (dd + r1 + r2)));
          frac = (a1 + a2 - a3) / (Math.PI * r1 * r1);
        }
        hidden = Math.max(hidden, frac); // overlapping shadows don't add up past total
        if (hidden >= 1) break;
      }
      return Math.min(1, Math.max(0, hidden));
    }

    // how dark body i is right now, 0..1: each star's occlusion weighted by how much of
    // i's light that star supplies — a world under two suns is only dark if both are hidden
    // for a stellar PAIR: how much of star j is hidden behind star k, as seen from body i.
    // Pure geometry (same overlap math as occlusion). Lets the map draw the pair's own eclipses —
    // the dips that led the Kepler telescope to Kepler-16 in the first place.
    starOcclusion(i, j, k) {
      const { x, y, z, R } = this;
      const sx = x[j] - x[i], sy = y[j] - y[i], sz = z[j] - z[i];
      const d = Math.hypot(sx, sy, sz); if (d <= 0) return 0;
      const kx = x[k] - x[i], ky = y[k] - y[i], kz = z[k] - z[i];
      const along = (kx * sx + ky * sy + kz * sz) / d;
      if (along <= 0 || along >= d) return 0;
      const rStar = R[j] / d, rk = R[k] / along;
      const px = kx - sx * along / d, py = ky - sy * along / d, pz = kz - sz * along / d;
      const sep = Math.hypot(px, py, pz) / along;
      if (sep >= rk + rStar) return 0;
      if (sep <= Math.abs(rk - rStar)) return rk >= rStar ? 1 : (rk * rk) / (rStar * rStar);
      const r1 = rStar, r2 = rk, dd = sep;
      const a1 = r1 * r1 * Math.acos((dd * dd + r1 * r1 - r2 * r2) / (2 * dd * r1));
      const a2 = r2 * r2 * Math.acos((dd * dd + r2 * r2 - r1 * r1) / (2 * dd * r2));
      const a3 = 0.5 * Math.sqrt(Math.max(0, (-dd + r1 + r2) * (dd + r1 - r2) * (dd - r1 + r2) * (dd + r1 + r2)));
      return Math.min(1, Math.max(0, (a1 + a2 - a3) / (Math.PI * r1 * r1)));
    }

    // an eclipsing binary's LIGHT CURVE, as a distant edge-on observer would see it — the combined
    // brightness of a stellar pair viewed from within their orbital plane. Every 41 days Kepler-16 B
    // crosses A (a deep dip) and then hides behind it (a shallow one). This is the exact
    // observable that led the Kepler telescope to the system: derived, not drawn. Returns
    // {frac, dip} where frac = combined light ÷ maximum (1 = clear), or null if no pair.
    binaryLightCurve() {
      const stars = [];
      for (let i = 0; i < this.n; i++) if (ORR.isStar(this.meta[i].kind) && !this.meta[i].remnant && this.m[i] > 0) stars.push(i);
      if (stars.length !== 2) return null;
      const [a, c] = stars;
      const La = ORR.luminosity(this.meta[a].m, this.meta[a].kind, this.meta[a].age);
      const Lc = ORR.luminosity(this.meta[c].m, this.meta[c].kind, this.meta[c].age);
      // observer far away along the +x direction of the orbital plane (a fixed edge-on line of sight)
      const ox = 1e6, oy = 0, oz = 0;
      const seenFrom = (j, k) => { // fraction of star j hidden by star k for that observer
        const sx = this.x[j] - ox, sy = this.y[j] - oy, sz = this.z[j] - oz; const d = Math.hypot(sx, sy, sz);
        const kx = this.x[k] - ox, ky = this.y[k] - oy, kz = this.z[k] - oz;
        const along = (kx * sx + ky * sy + kz * sz) / d;
        if (along <= 0 || along >= d) return 0;
        const rS = this.R[j] / d, rK = this.R[k] / along;
        const px = kx - sx * along / d, py = ky - sy * along / d, pz = kz - sz * along / d;
        const sep = Math.hypot(px, py, pz) / along;
        if (sep >= rK + rS) return 0;
        if (sep <= Math.abs(rK - rS)) return rK >= rS ? 1 : (rK * rK) / (rS * rS);
        const r1 = rS, r2 = rK, dd = sep;
        const a1 = r1 * r1 * Math.acos((dd * dd + r1 * r1 - r2 * r2) / (2 * dd * r1));
        const a2 = r2 * r2 * Math.acos((dd * dd + r2 * r2 - r1 * r1) / (2 * dd * r2));
        const a3 = 0.5 * Math.sqrt(Math.max(0, (-dd + r1 + r2) * (dd + r1 - r2) * (dd - r1 + r2) * (dd + r1 + r2)));
        return Math.min(1, Math.max(0, (a1 + a2 - a3) / (Math.PI * r1 * r1)));
      };
      const hideA = seenFrom(a, c), hideC = seenFrom(c, a);
      const light = La * (1 - hideA) + Lc * (1 - hideC);
      const frac = light / (La + Lc);
      return { frac, dip: 1 - frac, hideA, hideC, a, c };
    }

    eclipseOf(i) {
      const { n, x, y, z } = this;
      let Ftot = 0, Fhid = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const L = ORR.luminosity(this.meta[j].m, this.meta[j].kind, this.meta[j].age);
        if (!L) continue;
        const o = this.meta[j]._pairOff;
        const dx = x[j] + (o ? o.x : 0) - x[i], dy = y[j] + (o ? o.y : 0) - y[i], dz = z[j] + (o ? o.z : 0) - z[i];
        const f = L / (dx * dx + dy * dy + dz * dz + 1e-20);
        Ftot += f; Fhid += f * this.occlusion(i, j);
      }
      return Ftot > 0 ? Fhid / Ftot : 0;
    }
    // who is casting the deepest shadow on i (for the announcer's wording)
    eclipserOf(i) {
      const { n, x, y, z, R } = this;
      let best = -1, bestFrac = 0;
      for (let j = 0; j < n; j++) {
        if (j === i || !ORR.luminosity(this.meta[j].m, this.meta[j].kind, this.meta[j].age)) continue;
        for (let k = 0; k < n; k++) {
          if (k === i || k === j || ORR.isStellar(this.meta[k].kind) || !(R[k] > 0)) continue;
          // reuse the geometry by asking occlusion with only k present would be wasteful;
          // instead cheaply test k against the star line and keep the biggest angular cover
          const sx = x[j] - x[i], sy = y[j] - y[i], sz = z[j] - z[i], d = Math.hypot(sx, sy, sz);
          const kx = x[k] - x[i], ky = y[k] - y[i], kz = z[k] - z[i];
          const along = (kx * sx + ky * sy + kz * sz) / d;
          if (along <= 0 || along >= d) continue;
          const rk = R[k] / along, rStar = R[j] / d;
          const px = kx - sx * along / d, py = ky - sy * along / d, pz = kz - sz * along / d;
          const sep = Math.hypot(px, py, pz) / along;
          if (sep >= rk + rStar) continue;
          const cover = Math.min(1, rk / rStar);
          if (cover > bestFrac) { bestFrac = cover; best = k; }
        }
      }
      return best;
    }

    fluxAt(i) {
      const { n, x, y, z, m } = this;
      let F = 0;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        // TRUE mass, not the array slot: a pair-fold anchor's slot carries both
        // suns' mass for gravity, but it shines only as bright as itself —
        // its folded twin shines separately from its painted position
        let L = ORR.luminosity(this.meta[j].m, this.meta[j].kind, this.meta[j].age);
        if (this.meta[j]._dflash) L += 1.2e-4; // a deuterium flash, young-brown-dwarf bright
        if (this.meta[j]._flareT != null && this.t - this.meta[j]._flareT < 120) L += 0.3; // accretion flare: the meal screams
        const fb = this.flareBoost(j); if (fb > 0) L *= 1 + fb; // a stellar flare: a real, brief spike in the light every world receives
        if (!L) continue;
        const o = this.meta[j]._pairOff; // a pair-fold anchor shines from its true spot
        const dx = x[j] + (o ? o.x : 0) - x[i], dy = y[j] + (o ? o.y : 0) - y[i], dz = z[j] + (o ? o.z : 0) - z[i];
        // an eclipse is a real dimming: whatever sits between i and this star takes its share of the light
        const shade = 1 - this.occlusion(i, j);
        F += shade * L / (dx * dx + dy * dy + dz * dz + 1e-20);
      }
      return F;
    }

    // surface temperature in °C: blackbody equilibrium (278.6 K at 1 AU from
    // 1 Sun), then — for rocky worlds — ice-albedo cooling and a SELF-CONSISTENT
    // greenhouse: warm oceans evaporate, vapor traps heat, which evaporates more.
    // The loop settles for temperate worlds and runs away for hot ones. That IS
    // the runaway greenhouse — it emerges, it isn't scripted.
    // what the thermometer reads: surface temperature with thermal memory.
    // Oceans are heat banks (years), thick air remembers for months, bare rock
    // forgets by lunchtime — so eccentric seasons wobble rocks but not oceans.
    tempOf(i) {
      const b = this.meta[i];
      return b && b._Ts != null ? b._Ts : this.tempEq(i);
    }

    // how long this world remembers warmth, in years
    thermalTau(i, b) {
      if (b.m >= 1e-5) return 3; // giant cloud decks: deep, slow heat reservoirs
      const Ptot = (b.atmo || 0) + (b.co2 || 0) + (b._vapor || 0);
      let tau = 0.02 + 0.15 * Math.min(Ptot, 10);
      if (b.waterState === 'liquid') tau += 8 * (b.water || 0);
      else if (b.waterState === 'ice') tau += 0.6 * (b.water || 0);
      return tau;
    }

    // instantaneous radiative equilibrium — the temperature the world is heading toward
    // how much of an impact's ejecta veil still hangs in the air right now (0..1) — decays
    // exponentially from the blow; a real impact winter, fading on its own timescale
    dustNow(b) {
      if (!b || !(b._dust > 0)) return 0;
      const age = this.t - (b._dustAt || this.t);
      const d = b._dust * Math.exp(-age / Math.max(0.5, b._dustTau || 5));
      if (d < 0.005) { b._dust = 0; return 0; } // settled out — forget it
      return d;
    }

    tempEq(i) {
      const b = this.meta[i];
      // an ejecta veil blocks a share of the sunlight while it lasts — the world cools
      const dust = b ? this.dustNow(b) : 0;
      let TKbase = 278.6 * Math.pow(this.fluxAt(i) * (1 - 0.7 * dust) + 1e-12, 0.25);
      if (!(b && b.m < 1e-5 && !ORR.isStellar(b.kind))) return TKbase - 273.15;
      const Tt = this.tidalTK(i); // starlight + internal tidal friction add as T⁴
      if (Tt > 1) TKbase = Math.pow(TKbase ** 4 + Tt ** 4, 0.25);
      const P0 = (b.atmo || 0) + (b.co2 || 0);
      const w = b.water || 0;
      const iceF = w > 0 ? (b.iceFrac || 0) : 0; // caps are slow — use their current extent
      const base = TKbase * (1 - 0.12 * w * iceF);
      let TK = b.waterState === 'steam' ? base * 1.5 : base;
      let Pv = 0;
      for (let k = 0; k < 16; k++) { // vapor is fast — solve it in place
        Pv = w * (1 - iceF) * vaporP(TK);
        const TN = base + ORR.greenhouseK(P0 + Pv, base);
        if (Math.abs(TN - TK) < 0.05) { TK = TN; break; }
        TK = 0.5 * TK + 0.5 * TN; // damped step keeps the iteration stable
      }
      b._vapor = Pv;
      return TK - 273.15;
    }

    // where the caps WANT to be: the full self-consistent temperature+ice solve.
    // Seeded from the current branch — a frozen world stays on the cold solution
    // until it genuinely stops existing (that asymmetry IS snowball hysteresis).
    iceEquilibrium(i) {
      const b = this.meta[i];
      let TKbase = 278.6 * Math.pow(this.fluxAt(i) + 1e-12, 0.25);
      if (!(b && b.m < 1e-5 && !ORR.isStellar(b.kind)) || !(b.water > 0)) return 0;
      const Tt = this.tidalTK(i);
      if (Tt > 1) TKbase = Math.pow(TKbase ** 4 + Tt ** 4, 0.25);
      const P0 = (b.atmo || 0) + (b.co2 || 0), w = b.water;
      let TK = b.waterState === 'ice' ? TKbase * (1 - 0.12 * w)
        : b.waterState === 'steam' ? TKbase * 1.5
        : TKbase;
      let iceF = 0;
      for (let k = 0; k < 20; k++) {
        const T = TK - 273.15;
        iceF = Math.min(1, Math.max(0, (15 - T) / 45)); // caps grow as it cools
        const base = TKbase * (1 - 0.12 * w * iceF);    // ...and reflect sunlight
        const Pv = w * (1 - iceF) * vaporP(TK);         // frozen oceans don't evaporate
        const TN = base + ORR.greenhouseK(P0 + Pv, base);
        if (Math.abs(TN - TK) < 0.05) break;
        TK = 0.5 * TK + 0.5 * TN;
      }
      return iceF;
    }

    checkClimate() {
      for (let i = 0; i < this.n; i++) {
        const b = this.meta[i];
        const elapsed = Math.max(0, this.t - (b._wT ?? this.t));
        b._wT = this.t;
        if (ORR.isStellar(b.kind)) { b.climate = null; continue; }
        // glaciers have inertia: relax toward equilibrium over ~centuries, so the
        // caps average over seasons instead of melting and refreezing every year
        if (b.m < 1e-5 && b.water > 0) {
          const eq = this.iceEquilibrium(i);
          if (b.climate == null) b.iceFrac = eq; // first look: snap
          else b.iceFrac += (eq - (b.iceFrac || 0)) * (1 - Math.exp(-elapsed / 400));
        } else b.iceFrac = 0;
        const first = b.climate == null;
        const Teq = this.tempEq(i);
        // no elapsed time = a re-appraisal after a direct edit, not evolution:
        // god-acts happen outside time and apply instantly (house doctrine)
        if (first || b._Ts == null || elapsed <= 0) b._Ts = Teq;
        else b._Ts += (Teq - b._Ts) * (1 - Math.exp(-elapsed / Math.max(this.thermalTau(i, b), 1e-3)));
        const T = b._Ts;
        const c = climateBand(T, b.climate);
        const quiet = b.m < ORR.ROUND_MASS || b.m >= 1e-5; // crumbs and giants: no surface, no headlines
        // a band change is only NEWS if the world actually stays there: eccentric
        // orbits cross band edges every lap (perihelion summer, aphelion winter),
        // and that is weather, not a headline — announce only after ~150 held years
        if (first) b._annBand = c;
        if (!first && !quiet && c !== (b._annBand ?? b.climate)) {
          if (b._pendBand !== c) { b._pendBand = c; b._pendBandT = this.t; }
          else if (this.t - b._pendBandT >= 150 && this.t - (b._climEventT ?? -1e9) > 100) {
            b._annBand = c;
            b._climEventT = this.t;
            const Tr = Math.round(T);
            this.pushEvent('climate', {
              molten: `${b.name}'s surface has melted into glowing rock (~${Tr} °C).`,
              scorched: `${b.name} now bakes at ~${Tr} °C — too hot for life as we know it.`,
              frozen: `${b.name} has frozen solid (~${Tr} °C).`,
              ok: `${b.name}'s climate is temperate again (~${Tr} °C). Life could find a way.`,
            }[c]);
          }
        } else {
          b._pendBand = null;
        }
        b.climate = c;
        if (b.m < 1e-5) this.checkWater(b, c, T, first || quiet, elapsed); // quiet bodies update silently
        // ice ages: when the slow cap variable crosses deep thresholds AND STAYS —
        // on worlds with real orbital forcing these now emerge from Milankovitch-style
        // eccentricity cycles (measured: Earth's caps quintuple as e climbs to ~0.04)
        if (b.m < 1e-5 && b.water > 0.02 && b.waterState === 'liquid') {
          if (first) { b._iceAge = b.iceFrac >= 0.18; b._iceAgeT = null; }
          const deepening = !b._iceAge && b.iceFrac >= 0.18;
          const releasing = b._iceAge && b.iceFrac <= 0.10;
          if (deepening || releasing) {
            if (b._iceAgeT == null) b._iceAgeT = this.t;
            else if (this.t - b._iceAgeT >= 400 && !first) {
              b._iceAge = deepening;
              b._iceAgeT = null;
              this.pushEvent('climate', deepening
                ? `An ice age sets in on ${b.name} — glaciers now cover ${Math.round(b.iceFrac * 100)}% of the surface.`
                : `The ice age on ${b.name} eases — the glaciers retreat toward the poles.`);
            }
          } else {
            b._iceAgeT = null;
          }
        }
        this.checkSqueeze(i, b, elapsed, first);
        this.checkTides(i, b, elapsed, first);
        this.stripAtmo(i, b, elapsed, first);
        this.checkEscape(i, b, T, first, elapsed);
        this.checkGeology(i, b, T, first, elapsed);
        this.checkComet(i, b, first, elapsed);
        this.checkLife(i, b, first, elapsed);
        this.checkFormation(i, b, first, elapsed);
        b.color = this.surfaceColor(i, this.tempOf(i)); // looks follow physics
      }
    }

    // the streaming instability, rule-based: every so often a knot in the
    // dust collapses under its own gravity and a planetesimal embryo is born —
    // from a real crumb, at its real position, icy if beyond the frost line
    checkNursery() {
      if (!this.isHatchery) return;
      const el = this.t - (this._nurT ?? this.t);
      this._nurT = this.t;
      if (el <= 0) return;
      if (!(this.gasUntil && this.t < this.gasUntil)) return; // no gas, no knots
      const P = this.particles;
      if (!P || P.n < 50) return;
      if ((this.embryoCount || 0) >= 14) return;
      if (ORR.rand() > el / 1500) return; // ~one birth per 1,500 years
      this.spawnEmbryoFromCrumb();
    }

    spawnEmbryoFromCrumb() {
      const P = this.particles;
      if (!P || !P.n) return null;
      const p = Math.floor(ORR.rand() * P.n);
      this.embryoCount = (this.embryoCount || 0) + 1;
      const icy = !!(P.icy && P.icy[p]);
      const name = 'Embryo ' + ORR.roman(this.embryoCount);
      const b = this.spawnBody({
        name, kind: 'dwarf planet', m: P.pm, r: ORR.radiusForMass(P.pm), color: '#9a9188',
        water: icy ? 0.35 : 0.005, atmo: 0, atmoType: 'CO2',
        tilt: Math.round(ORR.rand() * 40), axisAz: Math.round(ORR.rand() * 360), rot: 10 + ORR.rand() * 30,
      }, { x: P.x[p], y: P.y[p], z: P.z[p], vx: P.vx[p], vy: P.vy[p], vz: P.vz[p] });
      // the crumb IS the embryo now
      const L = --P.n;
      P.x[p] = P.x[L]; P.y[p] = P.y[L]; P.z[p] = P.z[L];
      P.vx[p] = P.vx[L]; P.vy[p] = P.vy[L]; P.vz[p] = P.vz[L];
      if (P.icy) P.icy[p] = P.icy[L];
      this.pushEvent('info', `A knot in the dust has collapsed — ${name} is born${icy ? ', icy and far from the star' : ''}.`);
      return b;
    }

    // the hatchery's gas-disk era: drag calms young orbits, and any embryo
    // that grows a big core in time drinks the gas and becomes a giant.
    // When the gas blows away, the calm ends — giant impacts follow.
    checkFormation(i, b, first, elapsed) {
      if (!this.isHatchery || first || elapsed <= 0) return;
      const gas = this.gasUntil && this.t < this.gasUntil;
      if (!gas) {
        if (!this._gasGone) {
          this._gasGone = true;
          this.pushEvent('star', 'The gas disk has blown away. The quiet years are over — the era of giant impacts begins.', true);
        }
        // leftover planetesimals keep nudging the survivors — this stirring is
        // what tangles the orbits and brings on the giant impacts (and moons!)
        const P = this.particles;
        if (P && P.n > 80 && !ORR.isStellar(b.kind) && b.m < 1e-5 && this.t < this.gasUntil + 500000) {
          const kick = 0.0012 * Math.sqrt(elapsed / 0.5) * Math.min(P.n / 600, 1.5);
          this.vx[i] += kick * randn();
          this.vy[i] += kick * randn();
        }
        return;
      }
      if (ORR.isStellar(b.kind)) return;
      // gas drag: gently circularize young orbits
      const j = this.attractorOf(i);
      if (j >= 0 && ORR.isStellar(this.meta[j].kind) && b.m < 60 * ORR.MEARTH) {
        const dx = this.x[i] - this.x[j], dy = this.y[i] - this.y[j], dz = this.z[i] - this.z[j];
        const r = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
        const vx = this.vx[i] - this.vx[j], vy = this.vy[i] - this.vy[j], vz = this.vz[i] - this.vz[j];
        const vr = (vx * dx + vy * dy + vz * dz) / r;
        let tx = vx - vr * dx / r, ty = vy - vr * dy / r, tz = vz - vr * dz / r;
        const tn = Math.hypot(tx, ty, tz) || 1;
        const vc = Math.sqrt(G * (this.m[j] + this.m[i]) / r);
        const k = 1 - Math.exp(-elapsed / 25000);
        this.vx[i] += ((tx / tn) * vc - vx) * k;
        this.vy[i] += ((ty / tn) * vc - vy) * k;
        this.vz[i] += ((tz / tn) * vc - vz) * k;
      }
      // runaway gas accretion: a core of ~8 Earths starts drinking the disk
      if (b.m >= 8 * ORR.MEARTH && b.m < 2 * ORR.MJUP) {
        b.m = Math.min(b.m * Math.exp(elapsed / 9000), 2 * ORR.MJUP);
        this.m[i] = b.m;
        b.atmoType = 'H2He';
        b.r = ORR.radiusForMass(b.m) * (b.densityFactor || 1);
        this.R[i] = b.r;
        if (!b._giantEvt) {
          b._giantEvt = true;
          this.pushEvent('star', `${b.name} is drinking the gas disk — a giant is being born.`);
        }
      }
    }

    // what a world LOOKS like, derived from what it IS — color as diagnosis
    surfaceColor(i, T) {
      const b = this.meta[i];
      if (b._dflash) return '#e8865a'; // deuterium flash: lit from within
      if (b.m >= 1e-5) { // giants: cloud color follows temperature
        return T < -215 ? '#6081e8'   // frigid methane blue (Neptune)
          : T < -195 ? '#9fd8de'      // pale cyan (Uranus)
          : T < -60 ? '#d9a066'       // ammonia-cloud tan (Jupiter, Saturn)
          : T < 200 ? '#c9a06a'       // warm and dusty
          : '#8a6a52';                // hot-Jupiter murk
      }
      if (T >= 600) return '#ff5a3c';                                  // molten rock glows
      if (b.life === 'photosynthetic' && b.waterState === 'liquid') return '#4f9e6b'; // it's ALIVE
      if (b.atmoType === 'CH4' && b.atmo > 0.1) return '#d8a54a';      // orange smog hides everything (Titan)
      if (b.waterState === 'ice' && b.water > 0.25) return '#dcebff';  // snowball
      if (b.atmo + (b.co2 || 0) > 10) return '#e8c572';                // blinding pale clouds (Venus)
      if (b.water <= 0.02 && this.tidalHeat(i)) return '#d8c85a';      // sulfur volcano world (Io)
      if (b.water <= 0.02 && b.atmo + (b.co2 || 0) < 0.05) return '#9a9188'; // airless cratered gray
      if (b.water < 0.15 && b.atmo + (b.co2 || 0) < 0.1) return '#c1663e';   // rusted desert (Mars)
      return '#8a7f66'; // damp rock — the oceans paint it blue on top
    }

    // Jeans escape parameter: escape velocity vs the thermal jitter of the gas.
    // Below ~6 the atmosphere leaks to space — hot small worlds can't keep light
    // gases (why the Moon is airless, Earth leaks hydrogen, cold Titan keeps CH₄)
    jeansRatio(i, type) {
      const b = this.meta[i];
      const TK = Math.max(this.tempOf(i) + 273.15, 30);
      const mu = ORR.ATMO_MU[type || b.atmoType] || 28;
      const vesc = Math.sqrt(2 * G * b.m / b.r) * 4.74;  // km/s
      const vth = 0.157 * Math.sqrt(TK / mu);            // km/s
      return vesc / vth;
    }

    checkEscape(i, b, T, first, elapsed) {
      if (first || elapsed <= 0 || b.m >= 1e-5) return;
      // thermal escape of the chosen bulk gas
      if (b.atmo > 1e-4) {
        const ratio = this.jeansRatio(i);
        if (ratio >= 6.8) b._leak = false;
        else {
          const hl = ratio < 4.5 ? 5000 : 50000; // half-life in years
          const before = b.atmo;
          b.atmo *= Math.exp(-elapsed * 0.693 / hl);
          if (!b._leak) {
            b._leak = true;
            this.pushEvent('climate', `${b.name}'s ${(ORR.ATMO_TYPES[b.atmoType] || 'air').split(' ')[0]} is bleeding into space — too light a gas for so small and warm a world.`);
          }
          if (before >= 0.01 && b.atmo < 0.01) {
            this.pushEvent('climate', `${b.name} has lost its atmosphere to thermal escape.`, true);
          }
        }
      }
      // volcanic CO2 obeys the same physics (heavier, so it usually stays)
      if (b.co2 > 1e-4 && this.jeansRatio(i, 'CO2') < 6.8) {
        b.co2 *= Math.exp(-elapsed * 0.693 / 20000);
      }
      // oxygen is chemically restless: without living photosynthesis renewing
      // it, it oxidizes into the rocks within ~100k years (why O2 = biosignature)
      if (b.atmoType === 'N2O2' && b.life !== 'photosynthetic' && b.atmo > 1e-3) {
        b._o2Y = (b._o2Y || 0) + elapsed;
        if (b._o2Y > 120000) {
          b.atmoType = 'CO2';
          b._o2Y = 0;
          this.pushEvent('climate', `Nothing breathes on ${b.name} — its oxygen has rusted away into the rocks. The sky is CO₂ again.`);
        }
      } else b._o2Y = 0;
    }

    // comets spend themselves: every pass near the star boils off a little ice
    checkComet(i, b, first, elapsed) {
      if (b.kind !== 'comet' || first || elapsed <= 0 || b.water <= 0) return;
      const F = this.fluxAt(i);
      if (F < 0.08) return;
      const before = b.water;
      b.water = Math.max(0, b.water - elapsed * F * 0.001);
      if (before >= 0.05 && b.water < 0.05) {
        this.pushEvent('climate', `${b.name} has sputtered out — its ice is spent. Just a dark rock now.`);
      }
    }

    // stay habitable long enough and something stirs; life then rewrites the sky.
    // (Timescales compressed like all our slow processes — real life took ~1 Gyr.)
    checkLife(i, b, first, elapsed) {
      if (b.m >= 1e-5 || ORR.isStellar(b.kind)) return;
      if (first || elapsed <= 0) return;
      const cozy = b.habTier === 'habitable' || b.habTier === 'harsh but livable';
      b.habYears = cozy ? (b.habYears || 0) + elapsed : Math.max(0, (b.habYears || 0) - 3 * elapsed);
      // life doesn't need breathable air to start — early Earth's microbes rose
      // under a CO₂ sky; oxygen is their gift, not their prerequisite
      if (!b.life && cozy && b.waterState === 'liquid' && b.habYears > 50000) {
        b.life = 'microbial';
        this.pushEvent('climate', `Something is stirring in ${b.name}'s waters — life has begun.`, true);
      } else if (b.life === 'microbial' && b.habYears > 250000) {
        b.life = 'photosynthetic';
        if (b.atmoType !== 'N2O2') {
          b.atmoType = 'N2O2';
          this.pushEvent('climate', `Life on ${b.name} is exhaling oxygen — its skies are turning breathable.`, true);
        } else {
          this.pushEvent('climate', `${b.name}'s life has gone green — photosynthesis keeps its oxygen flowing.`);
        }
      } else if (b.life && b.habYears === 0) {
        this.pushEvent('climate', `The last life on ${b.name} has died.`, true);
        b.life = null;
      }
    }

    // ---- hyperwarp: satellites and belt particles ride exact Kepler rails ----
    // A moon deep in its planet's grip is, to excellent approximation, on a
    // two-body orbit. At extreme warp we solve that orbit analytically instead
    // of stepping it — the integrator's timestep is freed to match the planets.
    // The tradeoff (moon-moon nudges and solar tides pause) is honest and small.
    setHyperwarp(on) {
      if (on === this.hyper) return;
      this.hyper = on;
      if (on) this.foldSatellites();
      else this.unfoldSatellites();
    }

    // The belt rides rails on a SEPARATE, higher threshold than the moons. Moons pace the
    // integrator (fold them early for speed); the belt does not (2–47 AU), and folding it
    // onto Sun-only 2-body rails strips Jupiter's grip and lets the TROJANS drift out of
    // their L4/L5 clusters. So keep the belt live through normal warp — only rail it when
    // you're blitzing (≥1000 yr/s), where nobody's watching the Trojans librate anyway.
    setBeltRails(on) {
      if (on === !!this._beltRailed) return;
      this._beltRailed = on;
      if (on) this.foldParticles(); else this.unfoldParticles();
    }

    foldSatellites() {
      let count = 0;
      // ---- stellar pair rails: a tight, isolated binary is an exact two-body
      // problem. Solve its waltz analytically and the integrator's pacer is
      // freed — the pair's pull on everything stays real (barycenter monopole
      // for the majors, both painted suns for the disk crumbs).
      let pairFolded = 0;
      {
        const stars = [];
        for (let i = 0; i < this.n; i++) {
          if (ORR.isStellar(this.meta[i].kind) && this.m[i] > 0 && !this.meta[i].kepler) stars.push(i);
        }
        if (stars.length === 2) {
          let [ia, ib] = stars;
          if (this.m[ib] > this.m[ia]) [ia, ib] = [ib, ia];
          const dAB = Math.hypot(this.x[ib] - this.x[ia], this.y[ib] - this.y[ia], this.z[ib] - this.z[ia]);
          const M = this.m[ia] + this.m[ib];
          const bx = (this.m[ia] * this.x[ia] + this.m[ib] * this.x[ib]) / M;
          const by = (this.m[ia] * this.y[ia] + this.m[ib] * this.y[ib]) / M;
          const bz = (this.m[ia] * this.z[ia] + this.m[ib] * this.z[ib]) / M;
          let clear = true; // no major body may live near the pair's blender
          for (let k = 0; k < this.n && clear; k++) {
            if (k === ia || k === ib || this.m[k] <= 0) continue;
            if (Math.hypot(this.x[k] - bx, this.y[k] - by, this.z[k] - bz) < 2.2 * dAB) clear = false;
          }
          if (clear) {
            const k = ORR.orbitBasis(
              this.x[ib] - this.x[ia], this.y[ib] - this.y[ia], this.z[ib] - this.z[ia],
              this.vx[ib] - this.vx[ia], this.vy[ib] - this.vy[ia], this.vz[ib] - this.vz[ia],
              G * M);
            if (k) {
              this.meta[ib].kepler = { parentId: this.meta[ia].id, k, t0: this.t, pairScale: this.m[ia] / M };
              pairFolded = 1;
              this.pushEvent('info', 'hyperwarp: the twin stars now ride exact orbits — small tugs from other bodies pause, but their own pull on everything stays real.');
            }
          }
        }
      }
      for (let i = 0; i < this.n; i++) {
        const b = this.meta[i];
        if (b.kepler || this.m[i] <= 0) continue;
        const el = this.orbitOf(i);
        if (!el || !el.bound) continue;
        const j = el.attractor;
        if (this.meta[j].kepler) continue;
        // a body orbiting a STAR folds only if it's a minor body (comet/asteroid): a
        // swarm of live comets throttles the integrator's pacer with their fast perihelion
        // dives. On rails their (negligible) perturbations pause and warp stays fast.
        // Planets and moons of a star never fold — their pull must stay real.
        if (ORR.isStellar(this.meta[j].kind) &&
            !(this.m[i] < ORR.ROUND_MASS && (b.kind === 'comet' || b.kind === 'asteroid'))) continue;
        if (this.m[i] > 0.2 * this.m[j]) continue;
        const k = ORR.orbitBasis(
          this.x[i] - this.x[j], this.y[i] - this.y[j], this.z[i] - this.z[j],
          this.vx[i] - this.vx[j], this.vy[i] - this.vy[j], this.vz[i] - this.vz[j],
          G * (this.m[i] + this.m[j]));
        if (!k) continue;
        b.kepler = { parentId: this.meta[j].id, k, t0: this.t };
        count++;
      }
      if (count || pairFolded) {
        this.snapshotStates();
        this.rebuild(); // applies the mass transfer + folded flags
        if (count) this.pushEvent('info', `hyperwarp: ${count} tight orbit${count > 1 ? 's' : ''} fold onto exact rails — their small perturbations pause.`);
      }
      // NOTE: the belt is NOT folded here anymore — it rails on its own threshold (setBeltRails)
    }

    unfoldSatellites() {
      this.updateFolded();
      let any = false;
      for (const b of this.meta) if (b.kepler) { b.kepler = null; any = true; }
      if (any) {
        this.snapshotStates(); // pair offsets fold back into true states here
        for (const b of this.meta) delete b._pairOff;
        this.rebuild();
        this.zeroMomentum();
      }
      // belt un-rails separately (setBeltRails), so a moon-unfold doesn't disturb it
    }

    // write analytic positions into the arrays so every consumer (renderer,
    // panel, climate) sees satellites exactly where their orbits put them
    updateFolded() {
      for (let i = 0; i < this.n; i++) {
        const b = this.meta[i];
        if (!b.kepler) continue;
        const pj = b.kepler.pi;
        const rel = ORR.propagateOrbit(b.kepler.k, this.t - b.kepler.t0);
        if (b.kepler.pairScale != null) {
          // pair rails: the anchor slot is the barycenter. Rider sits at
          // bary + rel·(m_anchor/M); the anchor's true spot is bary − rel·(m_rider/M),
          // carried as an offset so the integrator's slot stays the barycenter.
          const s = b.kepler.pairScale, f = 1 - s;
          this.x[i] = this.x[pj] + rel.x * s; this.y[i] = this.y[pj] + rel.y * s; this.z[i] = this.z[pj] + rel.z * s;
          this.vx[i] = this.vx[pj] + rel.vx * s; this.vy[i] = this.vy[pj] + rel.vy * s; this.vz[i] = this.vz[pj] + rel.vz * s;
          this.meta[pj]._pairOff = { x: -rel.x * f, y: -rel.y * f, z: -rel.z * f, vx: -rel.vx * f, vy: -rel.vy * f, vz: -rel.vz * f };
          continue;
        }
        this.x[i] = this.x[pj] + rel.x; this.y[i] = this.y[pj] + rel.y; this.z[i] = this.z[pj] + rel.z;
        this.vx[i] = this.vx[pj] + rel.vx; this.vy[i] = this.vy[pj] + rel.vy; this.vz[i] = this.vz[pj] + rel.vz;
      }
      const P = this.particles;
      if (P && P.kep) {
        const s0 = this.indexOf(P.kep.starId);
        if (s0 >= 0) {
          for (let p = 0; p < P.n; p++) {
            if (!P.kep.ok[p]) continue;
            const rel = ORR.propagateOrbit({
              a: P.kep.a[p], e: P.kep.e[p], n: P.kep.nn[p], M0: P.kep.M0[p],
              px: P.kep.px[p], py: P.kep.py[p], pz: P.kep.pz[p],
              qx: P.kep.qx[p], qy: P.kep.qy[p], qz: P.kep.qz[p],
            }, this.t - P.kep.t0);
            P.x[p] = this.x[s0] + rel.x; P.y[p] = this.y[s0] + rel.y; P.z[p] = this.z[s0] + rel.z;
            P.vx[p] = this.vx[s0] + rel.vx; P.vy[p] = this.vy[s0] + rel.vy; P.vz[p] = this.vz[s0] + rel.vz;
          }
        }
      }
    }

    foldParticles() {
      const P = this.particles;
      if (this.isHatchery) return; // hatchery crumbs are dinner, not decoration — keep them live
      if (!P || !P.n || P.kep) return;
      let s0 = 0;
      for (let j = 1; j < this.n; j++) if (this.m[j] > this.m[s0]) s0 = j;
      const N = P.n, F = () => new Float64Array(N);
      const kep = { starId: this.meta[s0].id, t0: this.t, ok: new Uint8Array(N), a: F(), e: F(), nn: F(), M0: F(), px: F(), py: F(), pz: F(), qx: F(), qy: F(), qz: F() };
      const mu = G * this.m[s0];
      for (let p = 0; p < N; p++) {
        const k = ORR.orbitBasis(
          P.x[p] - this.x[s0], P.y[p] - this.y[s0], P.z[p] - this.z[s0],
          P.vx[p] - this.vx[s0], P.vy[p] - this.vy[s0], P.vz[p] - this.vz[s0], mu);
        if (!k) continue; // unbound stragglers just hold still until we slow down
        kep.ok[p] = 1;
        kep.a[p] = k.a; kep.e[p] = k.e; kep.nn[p] = k.n; kep.M0[p] = k.M0;
        kep.px[p] = k.px; kep.py[p] = k.py; kep.pz[p] = k.pz;
        kep.qx[p] = k.qx; kep.qy[p] = k.qy; kep.qz[p] = k.qz;
      }
      P.kep = kep;
    }

    unfoldParticles() {
      const P = this.particles;
      if (!P || !P.kep) return;
      this.updateFolded(); // final analytic positions become the new true state
      P.kep = null;
    }

    // stellar death, triggered when a star is aged past ~120% of its life
    collapseToBlackHole(i, why) {
      const b = this.meta[i];
      b.remnant = 'black hole'; b.kind = 'black hole'; b.baseKind = 'black hole';
      b.color = '#0a0c14'; b.baseColor = '#0a0c14';
      b.r = ORR.SCHWARZSCHILD(b.m); this.R[i] = b.r;
      this.pushEvent('star', why, true);
    }

    // after any mass change: neutron stars past the TOV limit collapse,
    // and a black hole's horizon always matches its mass
    postMassChange(i) {
      const b = this.meta[i];
      if (!b) return;
      if (b.remnant === 'neutron star' && b.m > 2.2) {
        this.collapseToBlackHole(i, `${b.name} has been fed past the neutron-star limit. It collapses through its own event horizon — a black hole.`);
      }
      if (b.kind === 'black hole') { b.r = ORR.SCHWARZSCHILD(b.m); this.R[i] = b.r; }
    }

    endStar(i) {
      const b = this.meta[i];
      if (!b || b.remnant || !ORR.isStar(b.kind)) return;
      if (b.m >= 8) {
        this.pushEvent('star', `${b.name} has gone supernova. The blast sears every sky in the system.`, true);
        for (let k = 0; k < this.n; k++) {
          if (k === i || ORR.isStellar(this.meta[k].kind)) continue;
          const o = this.meta[k];
          o.atmo *= 0.02; o.co2 = (o.co2 || 0) * 0.02; o.water *= 0.1;
          if (o.life) { o.life = null; o.habYears = 0; }
        }
        if (b.m >= 20) {
          // too heavy even for neutron pressure: the core keeps falling forever
          b.m = Math.max(2.5, b.m * 0.5); this.m[i] = b.m;
          this.collapseToBlackHole(i, `${b.name}'s core is too heavy to stop falling. It has become a black hole.`);
        } else {
          b.remnant = 'neutron star';
          b.m = 1.4; this.m[i] = 1.4; // the envelope is blown away — orbits everywhere loosen
          b.r = 6.7e-8; this.R[i] = b.r;
          b.color = '#cfe0ff';
        }
      } else {
        this.pushEvent('star', `${b.name} has shed its outer layers. A white dwarf remains — small, dense, and dim.`, true);
        b.remnant = 'white dwarf';
        b.m *= 0.55; this.m[i] = b.m;
        b.r = 4.3e-5; this.R[i] = b.r;
        b.color = '#e8f0ff';
      }
      b.age = 1.25;
      this.zeroMomentum();
      this.updateClass(i, false);
      this.checkClimate();
      this.checkHabitability();
    }

    // big rocky worlds keep a churning mantle: active plates, working volcanoes
    tectonicsActive(i) {
      const b = this.meta[i];
      return b.m >= 0.3 * ORR.MEARTH && b.m < 1e-5 && !ORR.isStellar(b.kind);
    }

    // the carbonate–silicate thermostat: volcanoes exhale CO₂ at a steady drip;
    // rain on warm rock inhales it (faster when hot, stopped when frozen or dry).
    // Frozen worlds bank CO₂ until the greenhouse cracks the ice — the real
    // snowball escape. Dry worlds bank it forever — the real Venus.
    checkGeology(i, b, T, first, elapsed) {
      if (!this.tectonicsActive(i)) return;
      if (first) { b._venus = b.co2 > 20; b._co2warn = false; return; }
      if (elapsed <= 0) return;
      b.co2 = Math.min(100, (b.co2 || 0) + elapsed / 150000); // volcanic outgassing
      if (b.waterState === 'liquid' && b.water > 0.02) {
        const tau = 2000 * Math.pow(2, (15 - T) / 10); // weathering, faster when warm
        b.co2 *= Math.exp(-elapsed / tau);
        b._co2warn = false;
      } else if (b.waterState === 'ice' && b.co2 > 1 && !b._co2warn) {
        b._co2warn = true;
        this.pushEvent('climate', `Volcanic CO₂ is piling up under ${b.name}'s frozen sky — the ice's days are numbered.`);
      }
      if (b.co2 > 20 && !b._venus) {
        b._venus = true;
        this.pushEvent('climate', `${b.name}'s volcanoes have buried it under a crushing CO₂ sky — a new Venus.`, true);
      } else if (b.co2 < 10) b._venus = false;
    }

    // water follows the climate — and above ~40 °C the stratosphere gets wet:
    // sunlight splits the vapor, hydrogen escapes, and the ocean bleeds to space
    // even while it is still liquid (the moist greenhouse — Venus's first wound)
    checkWater(b, band, T, first, elapsed) {
      if (b.water <= 0) return;
      // fully frozen once the caps run past ~90% coverage (glaciers at the equator)
      const ws = (band === 'scorched' || band === 'molten') ? 'steam'
        : (b.iceFrac ?? 0) >= 0.9 ? 'ice' : 'liquid';
      if (b.water > (b._wMax || 0)) b._wMax = b.water; // high-water mark
      if (!first && ws !== 'ice' && T > 40 && elapsed > 0) {
        const Pv = Math.min(60, vaporP(T + 273.15)) * b.water;
        b.water = Math.max(0, b.water - elapsed * Pv / 20000); // 1 bar of vapor drains an ocean in ~20k yr
        if (b.water < 0.01) b.water = 0; // the last puddles don't linger
        if (b.water === 0) {
          // only eulogize real oceans — embryos sizzling off trace moisture
          // they just ate is weather, not tragedy
          if ((b._wMax || 0) >= 0.05) {
            this.pushEvent('climate', `${b.name}'s last water has escaped to space. It is dry now — forever.`, true);
          }
          b._wMax = 0;
          b.waterState = null;
          b._moist = false;
          return;
        }
      }
      if (ws === 'liquid') {
        if (T > 42 && !b._moist) {
          b._moist = true;
          if (!first) this.pushEvent('climate', `${b.name} slipped into a moist greenhouse — sunlight is splitting its water and the hydrogen is escaping to space.`);
        } else if (T < 38) b._moist = false;
        if (b.iceFrac > 0.55 && !b._iceage) {
          b._iceage = true;
          if (!first) this.pushEvent('climate', `${b.name} is sliding into an ice age — glaciers reach past the tropics.`);
        } else if (b.iceFrac < 0.45) b._iceage = false;
      } else { b._moist = false; b._iceage = false; }
      if (first || b.waterState == null) { b.waterState = ws; return; }
      if (ws === b.waterState) return;
      const prev = b.waterState;
      b.waterState = ws;
      this.pushEvent('climate', {
        liquid: prev === 'ice' ? `${b.name}'s ice melted into liquid oceans.` : `Rain fell on ${b.name} — its oceans have returned.`,
        ice: prev === 'steam' ? `${b.name}'s steam froze out as snow.` : `${b.name}'s oceans froze over.`,
        steam: b.water > 0.15
          ? `${b.name}'s oceans are boiling — the steam traps heat, and a runaway greenhouse has begun.`
          : `${b.name}'s water is boiling off into steam.`,
      }[ws]);
    }

    // no magnetic shield + close to a star = the stellar wind slowly sandblasts
    // the atmosphere away (this is what happened to Mars)
    stripAtmo(i, b, elapsed, first) {
      if (first || elapsed <= 0 || (b.atmo + (b.co2 || 0)) <= 1e-4 || b.m >= 1e-5) return;
      if (b.atmo + (b.co2 || 0) > 2) return; // a thick atmosphere self-shields (Venus keeps hers)
      if (this.magneticShield(i) || this.fluxAt(i) < 0.2) return;
      const before = b.atmo + (b.co2 || 0);
      const f = Math.exp(-elapsed / 150000); // unshielded half-life ~100k years
      b.atmo *= f;
      b.co2 = (b.co2 || 0) * f;
      if (before >= 0.1 && b.atmo + b.co2 < 0.1) {
        this.pushEvent('climate', `${b.name}'s unshielded atmosphere has been stripped to a wisp by the stellar wind.`);
      }
    }

    // seasons: how the tilted axis leans relative to the brightest nearby star.
    // s = axis·(direction to star) swings ±sin(tilt) over one orbit; hemisphere
    // temps offset by ~0.11·T_Kelvin·s (calibrated to Earth's ±12 °C swing)
    seasonOf(i) {
      const b = this.meta[i];
      if (ORR.isStellar(b.kind)) return null;
      const { n, x, y, z, m } = this;
      let j = -1, bestF = 0;
      for (let k = 0; k < n; k++) {
        if (k === i) continue;
        const L = ORR.luminosity(m[k], this.meta[k].kind, this.meta[k].age);
        if (!L) continue;
        const dx = x[k] - x[i], dy = y[k] - y[i], dz = z[k] - z[i];
        const F = L / (dx * dx + dy * dy + dz * dz + 1e-20);
        if (F > bestF) { bestF = F; j = k; }
      }
      if (j < 0) return null;
      const T = this.tempOf(i);
      // star-locked worlds (and very slow spinners like Venus and Mercury) don't
      // have seasons — they have a day side and a night side, moderated only by
      // how much atmosphere ferries the heat around
      const lock = this.lockedTo(i);
      const starLocked = lock >= 0 && ORR.isStellar(this.meta[lock].kind);
      if (starLocked || Math.abs(b.rot ?? 24) > 400) {
        const P = (b.atmo || 0) + (b.co2 || 0) + (b._vapor || 0);
        const redist = Math.min(0.95, 0.15 + 0.65 * Math.sqrt(Math.min(P, 4)));
        const TK = T + 273.15;
        const day = TK * (1 + 0.19 * (1 - redist)) - 273.15;
        const night = TK * (1 - 0.7 * (1 - redist)) - 273.15;
        return { locked: starLocked, dayNight: true, s: 0, TN: day, TS: night, swing: (day - night) / 2 };
      }
      let ux = x[j] - x[i], uy = y[j] - y[i], uz = z[j] - z[i];
      const d = Math.hypot(ux, uy, uz) || 1;
      ux /= d; uy /= d; uz /= d;
      const e = b.tilt * Math.PI / 180, az = b.axisAz * Math.PI / 180;
      const s = Math.sin(e) * (Math.cos(az) * ux + Math.sin(az) * uy) + Math.cos(e) * uz;
      const amp = 0.11 * (T + 273.15);
      return { s, TN: T + amp * s, TS: T - amp * s, swing: amp * Math.abs(Math.sin(e)) };
    }

    // does a decently-sized moon orbit nearby? (it steadies the axis)
    // uses meta masses so a hyperwarp-folded Moon still counts as an anchor
    hasBigMoon(i) {
      const { n, x, y, z } = this;
      const mi = this.meta[i].m;
      for (let j = 0; j < n; j++) {
        const mj = this.meta[j].m;
        if (j === i || mj >= mi || mj < 0.005 * mi) continue;
        const dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i];
        if (dx * dx + dy * dy + dz * dz < 0.05 * 0.05) return true;
      }
      return false;
    }

    // Laskar-style obliquity chaos: without a large moon, a rocky planet's tilt
    // random-walks (~12° per √Myr). The Moon is Earth's tilt anchor — delete it
    // and, given a few million years, the seasons go feral.
    checkTiltWander() {
      for (let i = 0; i < this.n; i++) {
        const b = this.meta[i];
        const elapsed = this.t - (b._tiltT ?? this.t);
        b._tiltT = this.t;
        if (elapsed <= 0) continue;
        if (b.kind !== 'planet' && b.kind !== 'dwarf planet') continue;
        if (b.m >= 1e-5) continue;                    // giants precess too fast to wander
        if (this.hasBigMoon(i)) continue;             // stabilized
        const j = this.attractorOf(i);
        if (j >= 0 && this.meta[j].kind === 'star') { // solar tides damp close-in spins
          const dx = this.x[j] - this.x[i], dy = this.y[j] - this.y[i], dz = this.z[j] - this.z[i];
          if (dx * dx + dy * dy + dz * dz < 0.25) continue;
        }
        let t2 = b.tilt + 12 * Math.sqrt(elapsed / 1e6) * randn();
        if (t2 < 0) t2 = -t2;
        if (t2 > 180) t2 = 360 - t2;
        b.tilt = t2;
        if (Math.abs(b.tilt - b._tiltReported) >= 10) {
          b._tiltReported = b.tilt;
          this.pushEvent('warn', `${b.name}'s axis is wandering — no large moon steadies it. Tilt is now ${Math.round(b.tilt)}°.`);
        }
      }
    }

    // tidal locking is a STATE, not a zone: a world is locked when its spin has
    // actually surrendered to its year (within 2%). checkTides does the grinding;
    // this just reads the verdict. Real data agrees: every major moon's true
    // rotation matches its orbit here, and Mercury (3:2, day ≠ year) stays free.
    lockedTo(i) {
      const el = this.orbitOf(i);
      if (!el || !el.bound) return -1;
      const P = el.period * 8766;
      const rot = Math.abs(this.meta[i].rot ?? 24);
      return Math.abs(rot - P) / P < 0.02 ? el.attractor : -1;
    }

    // tidal braking: the parent's pull raises a bulge, the bulge lags, the lag is
    // a brake. Spin grinds toward synchronous with rate ∝ m_parent²/a⁶ —
    // calibrated so Mercury despins in ~500 Myr, Earth is safe for ~150 Gyr,
    // a moon of Jupiter re-locks in decades–centuries, and TRAPPIST worlds are
    // recaptured almost immediately. Retrograde spinners brake through an
    // enormous stalled day before spinning up the right way (Venus's far future).
    // God-acts (elapsed <= 0) don't advance tides — braking needs time.
    checkTides(i, b, elapsed, first) {
      if (ORR.isStellar(b.kind) || b.m >= 1e-5) return; // giants: braking timescale dwarfs the sim
      const el = this.orbitOf(i);
      if (first || !el || !el.bound) { b._lockAnn = first && el && el.bound ? this.lockedTo(i) >= 0 : false; return; }
      if (elapsed <= 0) return;
      const P = el.period * 8766; // the synchronous day, hours
      const mp = this.m[el.attractor];
      const tau = Math.max(50, 5e8 * Math.pow(el.a / 0.387, 6) / (mp * mp));
      const w = 1 / (b.rot ?? 24); // signed spin frequency, 1/h
      const w2 = w + (1 / P - w) * (1 - Math.exp(-elapsed / tau));
      b.rot = Math.abs(w2) > 1e-7 ? 1 / w2 : 1e7; // near-zero spin: the day stalls at ten million hours
      // announce a tidal lock exactly ONCE. The flag never resets on a momentary flicker
      // (the spin jittering across the sync threshold) — a lock is permanent, so re-announcing
      // it was the log's worst spammer (once fired ×18 for the Moon).
      if (this.lockedTo(i) >= 0 && !b._lockAnn) {
        b._lockAnn = true;
        if (b.m >= ORR.ROUND_MASS) this.pushEvent('info', `The tides have won: ${b.name} now turns one face forever toward ${this.meta[el.attractor].name}.`);
      }
    }

    // tidal kneading (Io, Europa): an eccentric orbit close to a massive parent
    // flexes the body every lap and the friction is real heat. Returns the
    // equivalent internal temperature in K (heat ∝ R·m_parent²·e²/a⁶,
    // calibrated so Io glows at ~80 K worth of internal warmth).
    tidalTK(i) {
      const el = this.orbitOf(i);
      if (!el || !el.bound || el.e <= 0) return 0;
      const q = this.R[i] * this.m[el.attractor] ** 2 * el.e ** 2 / Math.pow(el.a, 6);
      return 102 * Math.pow(Math.max(q, 0), 0.25);
    }

    tidalHeat(i) { return this.tidalTK(i) > 30; }

    // molten-core dynamo: needs a big rocky body (Mars froze out) AND a decent
    // spin to stir it (Venus turns once in 243 days — no dynamo, no shield)
    magneticShield(i) {
      const b = this.meta[i];
      if (b.m < 0.25 * ORR.MEARTH) return false;
      let rotH = Math.abs(b.rot ?? 24);
      const lock = this.lockedTo(i);
      if (lock >= 0) {
        const el = this.orbitOf(i);
        if (el && el.bound) rotH = el.period * 8766; // locked: one day = one orbit
      }
      return rotH < 200;
    }

    // stellar activity 0..1 — how restless a star's surface is. Two real drivers:
    //  · YOUTH: young stars spin fast and their dynamos rage; activity decays with age
    //    (Skumanich: our Sun was far wilder at 100 Myr than it is now)
    //  · LOW MASS: red dwarfs are fully convective and stay hyperactive for billions of years —
    //    Proxima and TRAPPIST-1 flare hard enough to strip atmospheres (why their habitability
    //    is so contested). Massive stars are radiative and quiet.
    // Compact remnants and brown dwarfs: none.
    activityOf(i) {
      const b = this.meta[i];
      if (!b || !ORR.isStar(b.kind) || b.remnant) return 0;
      const age = Math.min(Math.max(b.age ?? 0.5, 0), 1.2); // fraction of main-sequence life
      const youth = Math.pow(1 - Math.min(age, 1), 1.6);      // 1 newborn → 0 at end of life
      const m = b.m;
      const lowMass = m < 0.6 ? Math.min(1, (0.6 - m) / 0.45) : 0; // ramps up below 0.6 M☉, full at 0.15
      const act = 0.05 + 0.55 * youth + 0.75 * lowMass * (0.8 + 0.6 * youth);
      return Math.min(1, act);
    }

    // a flare in progress: a brief luminosity spike that decays over hours. Rolled
    // stochastically in housekeeping from the activity level; the light path (fluxAt) sums it in.
    flareBoost(i) {
      const b = this.meta[i];
      if (!b || b._flareAt == null) return 0;
      const age = this.t - b._flareAt;                     // years
      const tau = b._flareTau || 3e-4;                      // ~2.6 h e-fold by default
      if (age < 0 || age > tau * 8) { b._flareAt = null; return 0; }
      return (b._flareAmp || 0) * Math.exp(-age / tau);
    }
    // flares roll on their OWN dice, seeded from the star's identity — never the shared physical
    // stream (ORR.rand). Otherwise per-step flare rolls would shift every downstream physical draw
    // (a visitor's arrival, a nursery birth) between two otherwise-identical systems, and the
    // ghosts test would read a hours-long flare as orbital chaos. Deterministic per star; separate.
    _flareRand(b) {
      let x = (b._flareSeed ??= ((b.id | 0) * 2654435761 ^ 0x9e3779b9) >>> 0) || 1;
      x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
      b._flareSeed = x; return x / 4294967296;
    }
    checkFlares() {
      const dt = this.t - (this._flareChkT ?? this.t); this._flareChkT = this.t;
      if (dt <= 0) return;
      if (this._hasActiveStarN !== this.n) { // re-scan the cast only when it changes
        this._hasActiveStarN = this.n; this._hasActiveStar = false;
        for (let i = 0; i < this.n; i++) if (ORR.isStar(this.meta[i].kind) && !this.meta[i].remnant && this.activityOf(i) >= 0.08) { this._hasActiveStar = true; break; }
        if (!this._hasActiveStar) return;
      }
      for (let i = 0; i < this.n; i++) {
        const b = this.meta[i];
        if (!ORR.isStar(b.kind) || b.remnant) continue;
        const act = this.activityOf(i);
        if (act < 0.08) continue;
        // expected NOTABLE flares per year scales steeply with activity: a quiet Sun a few a
        // decade; a young red dwarf hundreds. (Only the big ones are rolled — the small ones
        // are just noise below the sim's resolution.)
        const ratePerYr = 60 * Math.pow(act, 3); // act 1 → ~1 notable flare every 6 days; the Sun (0.23) → ~1 a year
        const pFlare = 1 - Math.exp(-ratePerYr * dt);
        if (this._flareRand(b) < pFlare) {
          // amplitude as a fraction of luminosity: dwarfs flare relatively HUGE (a superflare
          // can double an M-dwarf's brightness); a Sun-like star only a whisper
          const amp = act * (0.05 + 0.6 * this._flareRand(b) * act);
          const cur = this.flareBoost(i);
          if (amp > cur) {
            b._flareAt = this.t; b._flareAmp = amp; b._flareTau = 2e-4 + this._flareRand(b) * 8e-4; // 1.7–8.8 h e-fold
            if (amp > 0.35 && !b._superSaid) { b._superSaid = true; this.pushEvent('star', `${b.name} has thrown a superflare — its light nearly doubled for a few hours. Every sky nearby just got a dose.`, false); }
          }
        }
      }
    }

    // aurora strength 0..1 — the meeting of three real things: a magnetic field to funnel
    // the wind to the poles, a stellar wind to funnel, and air to glow in. Earth: all three.
    // Mars: no dynamo, no aurora (true — only faint patchy ones). Jupiter: enormous field, the
    // brightest in the solar system. Kill a world's spin and its aurora dies with the dynamo.
    auroraOf(i) {
      const b = this.meta[i];
      if (!b || ORR.isStellar(b.kind) || b.kind === 'black hole') return 0;
      if (!this.magneticShield(i)) return 0;
      const giant = b.m >= 1e-5;
      // a giant IS atmosphere — its "surface pressure" field is meaningless (0 in the data), the
      // whole body is air, so it always has something to glow in
      const P = giant ? 1 : (b.atmo || 0) + (b.co2 || 0);
      if (P < 0.003) return 0;                                  // nothing to glow
      const air = Math.min(1, Math.pow(P / 0.3, 0.5));           // thin air glows faintly, ~1 bar fully
      // wind: stellar flux as the proxy (∝ 1/d²), with a floor so distant worlds still faintly glow
      const F = this.fluxAt(i);
      const wind = Math.min(1, 0.25 + 0.75 * Math.pow(Math.max(F, 0) / 1.0, 0.35));
      // field strength: giants have colossal dynamos; rocky worlds scale gently with mass
      const field = giant ? 1 : Math.min(1, 0.55 + 0.45 * Math.min(1, b.m / (2 * ORR.MEARTH)));
      return Math.min(1, air * wind * field);
    }

    brightestStarFor(i) {
      const { n, x, y, z, m } = this;
      let best = -1, bestF = 0;
      for (let k = 0; k < n; k++) {
        if (k === i) continue;
        const L = ORR.luminosity(m[k], this.meta[k].kind, this.meta[k].age);
        if (!L) continue;
        const dx = x[k] - x[i], dy = y[k] - y[i], dz = z[k] - z[i];
        const F = L / (dx * dx + dy * dy + dz * dz + 1e-20);
        if (F > bestF) { bestF = F; best = k; }
      }
      return best;
    }

    // the verdict: what would living here actually be like?
    habitabilityOf(i) {
      const b = this.meta[i];
      if (ORR.isStellar(b.kind)) return { tier: 'dead world', notes: ['it is made of fusion'] };
      if (b.kind === 'gas giant' || b.kind === 'ice giant') return { tier: 'dead world', notes: ['no solid surface to stand on'] };
      const T = this.tempOf(i);
      const notes = [];
      // essentials: liquid water, air, gravity
      if (!(b.water > 0.02 && b.waterState === 'liquid')) {
        notes.push(b.water > 0.02
          ? (b.waterState === 'ice' ? 'water frozen solid' : 'runaway greenhouse — the oceans are boiling away')
          : 'no water');
      }
      const Ptot = (b.atmo || 0) + (b.co2 || 0); // volcanic CO₂ counts as air too
      if (Ptot < 0.1) notes.push('air too thin (needs ≥ 0.1 bar)');
      else if (Ptot > 20) notes.push('crushing atmosphere');
      if (b.m < 0.05 * ORR.MEARTH) notes.push('too little gravity to hold air for long');
      const essentials = notes.length === 0;

      // Europa clause: frozen, but tidally kneaded — an ocean may hide under the ice
      if (!essentials && b.water > 0.05 && b.waterState === 'ice' && this.tidalHeat(i)) {
        return { tier: 'subsurface ocean?', notes: ['tidal heating could keep a liquid ocean beneath the ice'] };
      }
      if (!essentials) {
        if (b.water <= 0.02 && this.tidalHeat(i)) notes.push('tidally kneaded — restless volcanoes');
        return { tier: 'hostile', notes };
      }

      // comforts: breathability, shielding, sane days and seasons
      const cNotes = [];
      if (T > 38) cNotes.push('sweltering moist greenhouse — its water is leaking to space');
      if (T < 5) cNotes.push('bitter cold — the glaciers are advancing');
      else if (b.iceFrac > 0.45) cNotes.push('deep ice age — glaciers past the tropics');
      if (b.atmoType !== 'N2O2') cNotes.push(`unbreathable air (${(ORR.ATMO_TYPES[b.atmoType] || b.atmoType).split(' ')[0]})`);
      else if (b.co2 > 0.05) cNotes.push('CO₂-choked air');
      else if (b.atmo < 0.3 || b.atmo > 5) cNotes.push('breathable mix, wrong pressure');
      if (!this.magneticShield(i)) cNotes.push('no magnetic field — stellar wind slowly steals the sky');
      if (!this.tectonicsActive(i)) cNotes.push('stagnant crust — no volcanic thermostat to steady the climate');
      const lock = this.lockedTo(i);
      if (lock >= 0 && ORR.isStellar(this.meta[lock].kind)) cNotes.push('tidally locked — one eternal day side, one eternal night');
      if (b.tilt > 54 && b.tilt < 126) cNotes.push('extreme seasons (spins on its side)');
      const el = this.orbitOf(i);
      if (el && el.bound && el.e > 0.3) cNotes.push('wildly eccentric orbit — climate whiplash');
      const st = this.brightestStarFor(i);
      if (st >= 0 && this.m[st] < 0.25) cNotes.push('flare-prone red dwarf sun');
      if (cNotes.length === 0) return { tier: 'habitable', notes: [] };
      return { tier: 'harsh but livable', notes: cNotes };
    }

    checkHabitability() {
      for (let i = 0; i < this.n; i++) {
        const b = this.meta[i];
        const h = this.habitabilityOf(i);
        const was = b.habTier;
        b.habTier = h.tier;
        b.habNotes = h.notes;
        if (was === undefined || was === h.tier) continue;
        if (this.t - (b._habEventT ?? -1e9) < 50) continue;
        b._habEventT = this.t;
        if (h.tier === 'habitable') this.pushEvent('climate', `${b.name} is habitable — liquid water under a breathable sky.`);
        else if (h.tier === 'subsurface ocean?') this.pushEvent('climate', `${b.name} may hide a liquid ocean beneath its ice, kept warm by tides.`);
        else if (was === 'habitable' || was === 'harsh but livable') this.pushEvent('climate', `${b.name} is no longer habitable — ${h.notes[0] || 'conditions turned'}.`);
      }
    }

    // barycenter of the system — ejections and drift are measured from here
    barycenter() {
      const { n, x, y, z, m } = this;
      let M = 0, cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < n; i++) { M += m[i]; cx += m[i] * x[i]; cy += m[i] * y[i]; cz += m[i] * z[i]; }
      return M > 0 ? [cx / M, cy / M, cz / M] : [0, 0, 0];
    }

    // remove any net drift (mass edits change total momentum) — pure frame shift,
    // the physics is unchanged, but the system stays centered instead of sailing off
    zeroMomentum() {
      const { n, vx, vy, vz, m } = this;
      let M = 0, px = 0, py = 0, pz = 0;
      for (let i = 0; i < n; i++) { M += m[i]; px += m[i] * vx[i]; py += m[i] * vy[i]; pz += m[i] * vz[i]; }
      if (M <= 0) return;
      for (let i = 0; i < n; i++) { vx[i] -= px / M; vy[i] -= py / M; vz[i] -= pz / M; }
    }

    // tidal disruption: the small body is pulled apart and smeared into a ring
    handleShred() {
      const big = this.shreds[0], sm = this.shreds[1];
      const A = this.meta[big], B = this.meta[sm];
      const dx = this.x[sm] - this.x[big], dy = this.y[sm] - this.y[big], dz = this.z[sm] - this.z[big];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      A.rings = A.rings || [];
      const made = B.kind === 'comet' ? 'comet ice'
        : (B.water || 0) > 0.3 ? 'ice'
        : (B.water || 0) > 0.05 ? 'ice and rock'
        : 'rock dust';
      A.rings.push({ r0: d * 0.8, r1: d * 1.15, color: B.baseColor || B.color, alpha: 0.35, made });
      if (A.rings.length > 4) A.rings.shift();
      A.m += this.m[sm]; // the ring's mass rides with its planet
      A.water = (A.water * (A.m - this.m[sm]) + (B.water || 0) * this.m[sm]) / A.m;
      this.pushEvent('collision', `${B.name} strayed inside ${A.name}'s Roche limit and was torn into a ring.`, true);
      this.fx.push({ bodyId: A.id, born: performance.now(), kind: 'debris' });
      this.snapshotStates();
      this.meta.splice(sm, 1);
      this.rebuild();
    }

    checkEjections() {
      const { n, x, y, z } = this;
      const [bx, by, bz] = this.barycenter();
      for (let i = n - 1; i >= 0; i--) {
        const dx = x[i] - bx, dy = y[i] - by, dz = z[i] - bz;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > ORR.EJECT_DIST * ORR.EJECT_DIST) {
          const b = this.meta[i];
          this.pushEvent('eject', `${b.name} drifted off into interstellar space, never to return.`, true);
          this.removeIndex(i);
        }
      }
    }

    removeIndex(i) {
      this.snapshotStates();
      this.meta.splice(i, 1);
      this.rebuild();
      this.zeroMomentum(); // departed bodies take momentum with them; keep the camera frame centered
    }

    setMass(i, newMass) {
      const b = this.meta[i];
      if (b.kepler || this.hyper) this.setHyperwarp(false); // edits need the real integrator
      b.m = newMass;
      b.r = ORR.radiusForMass(newMass) * b.densityFactor;
      this.m[i] = b.m; this.R[i] = b.r;
      this.zeroMomentum();
      this.updateClass(i);
      this.postMassChange(i);
      this.checkClimate(); // slider changes should show consequences immediately
      this.checkHabitability();
    }

    // mean-motion resonance: two orbits locked in a whole-number rhythm —
    // a laps of this body per b laps of a sibling around the same attractor.
    // The Galileans' 1:2:4, Neptune–Pluto's 3:2 and the TRAPPIST chain all
    // live in the integrator already; this just teaches the map to hear them.
    findResonance(i) {
      const el = this.orbitOf(i);
      if (!el || !el.bound) return null;
      const gcd = (x, y) => y ? gcd(y, x % y) : x;
      let best = null;
      for (let j = 0; j < this.n; j++) {
        if (j === i || this.m[j] < 1e-9) continue;
        const ej = this.orbitOf(j);
        if (!ej || !ej.bound || ej.attractor !== el.attractor) continue;
        const r = ej.period / el.period; // my laps per their lap
        for (let a = 1; a <= 8; a++) {
          for (let b = 1; b <= 8; b++) {
            if (gcd(a, b) !== 1) continue;
            const err = Math.abs(a / b - r) / (a / b);
            if (err < 0.012 && (!best || err < best.err || (err === best.err && a + b < best.a + best.b))) {
              best = { a, b, name: this.meta[j].name, err };
            }
          }
        }
      }
      return best;
    }

    // core temperature, order-of-magnitude honest: virial scaling T ∝ M/R,
    // anchored to the real bodies (Sun ~15.7 MK, Jupiter ~20,000 K, Earth ~5,700 K)
    coreTempOf(i) {
      const b = this.meta[i];
      if (!b) return 0;
      if (b.kind === 'black hole') return Infinity; // the singularity keeps its own counsel
      if (ORR.isStellar(b.kind)) return 1.57e7 * b.m / (b.r / 4.6524e-3);
      if (b.m >= 1e-5) return 2.0e4 * (b.m / 9.5479e-4) / (b.r / 4.6732e-4);
      return 5700 * Math.pow(b.m / 3.0035e-6, 0.4) / (b.densityFactor || 1);
    }

    // the Jupiter Squeezer (the origin story): compress a world below the size
    // nature chose for it. Density, gravity and escape velocity follow honestly —
    // and a gas giant crushed hard enough briefly believes it is a star.
    setCompression(i, df) {
      const b = this.meta[i];
      if (!b || ORR.isStellar(b.kind)) return;
      if (b.kepler || this.hyper) this.setHyperwarp(false);
      b.densityFactor = Math.min(1.5, Math.max(0.05, df));
      b.r = ORR.radiusForMass(b.m) * b.densityFactor;
      this.R[i] = b.r;
      this.checkClimate(); // god-acts apply instantly
      this.checkHabitability();
    }

    // core ignition by virial temperature: T_core scales as M/R, and deuterium
    // lights at the conditions a natural 13 M♃ body reaches by mass alone.
    // Compression can fake those conditions — transiently, and the fuel is finite.
    checkSqueeze(i, b, elapsed, first) {
      if (b.kind !== 'gas giant' && !b._dflash) return;
      if (b._deut == null) b._deut = 1;
      const crit = (13 * 9.5479e-4) / 4.6732e-4; // M/R of a natural deuterium burner
      const burning = b._deut > 0 && b.m / Math.max(b.r, 1e-9) >= crit;
      if (burning && !b._dflash) {
        b._dflash = true;
        this.pushEvent('star', `${b.name} flickers alight — deuterium fuses in its crushed core. Not a real star, just pressure doing the trick.`, true);
      } else if (!burning && b._dflash) {
        b._dflash = false;
        this.pushEvent('star', b._deut <= 0
          ? `${b.name}'s deuterium is spent. The core goes dark, and no squeezing will ever light it again.`
          : `${b.name}'s core cools — released from the squeeze, it goes dark.`);
      }
      if (b._dflash && !first && elapsed > 0) {
        b._deut = Math.max(0, b._deut - elapsed / 30000); // ~30,000 years of borrowed starlight
      }
    }

    // derive what this body actually is, by the real criteria:
    // fusion thresholds, roundness, what it orbits, and (for planethood)
    // whether it has cleared its orbital neighborhood — the Pluto rule.
    kindOf(i) {
      const b0 = this.meta[i];
      if (b0.remnant) return b0.remnant; // dead stars stay dead
      const m = b0.m; // meta mass: folded satellites still weigh what they weigh
      if (m >= ORR.IGNITION_LIMIT) return m < 0.45 ? 'red dwarf' : m < 1.5 ? 'star' : 'massive star';
      if (m >= ORR.DEUTERIUM_LIMIT) return 'brown dwarf';
      let el = this.orbitOf(i);
      let j = el ? el.attractor : -1;
      if (!el || !el.bound) {
        // local attractor says unbound (e.g. mid-slingshot) — is it bound to any star?
        let bj = -1, bBind = 0, bel = null;
        for (let k = 0; k < this.n; k++) {
          if (k === i || this.m[k] <= m || !ORR.isStellar(this.meta[k].kind)) continue;
          const e2 = ORR.stateToElements(
            this.x[i] - this.x[k], this.y[i] - this.y[k], this.z[i] - this.z[k],
            this.vx[i] - this.vx[k], this.vy[i] - this.vy[k], this.vz[i] - this.vz[k],
            G * (m + this.m[k]));
          if (e2 && e2.bound) {
            const bind = this.m[k] / e2.a;
            if (bind > bBind) { bBind = bind; bj = k; bel = e2; }
          }
        }
        if (!bel) return 'rogue body';
        el = bel; j = bj;
      }
      if (!ORR.isStellar(this.meta[j].kind)) return 'moon';
      if (m >= 0.2 * ORR.MJUP) return 'gas giant';
      if (m >= 10 * ORR.MEARTH) return 'ice giant';
      if (m < ORR.ROUND_MASS) return (this.meta[i].water > 0.05 && el.e > 0.5) ? 'comet' : 'asteroid';
      return this.cleared(i, j, el.a, el.e) ? 'planet' : 'dwarf planet';
    }

    // IAU planet criterion (c): no significant rival shares its orbital zone.
    // Zones get a 3% margin so borderline cases (Pluto grazing Neptune) don't
    // flap between planet and dwarf planet with every orbital wobble.
    cleared(i, j, a, e) {
      this._clearWhy = null;
      const qi = a * (1 - e) * 0.97, Qi = a * (1 + e) * 1.03;
      for (let k = 0; k < this.n; k++) {
        if (k === i || k === j) continue;
        if (this.m[k] * 3 <= this.m[i]) continue;  // clearly dominant over this rival — it'll get scattered
        if (this.attractorOf(k) === i) continue;     // its own satellite
        const ek = this.orbitOf(k);
        if (!ek || !ek.bound || ek.attractor !== j) continue;
        const qk = ek.a * (1 - ek.e), Qk = ek.a * (1 + ek.e);
        if (qi <= Qk && qk <= Qi) {                  // zones overlap, rival is significant
          this._clearWhy = `${this.meta[k].name} crowds its lane`;
          return false;
        }
      }
      // in the hatchery, the crumb disk itself counts: you're not a planet
      // until you've swept your lane (this IS the IAU criterion, literally).
      // Hysteresis: once promoted, it takes twice the rubble to get demoted —
      // no title flip-flopping at the threshold.
      const P = this.particles;
      if (P && P.n && P.pm > 0) {
        const limit = this.meta[i].kind === 'planet' ? this.m[i] / 1.5 : this.m[i] / 3;
        let zoneMass = 0;
        for (let p = 0; p < P.n; p++) {
          const dx = P.x[p] - this.x[j], dy = P.y[p] - this.y[j], dz = P.z[p] - this.z[j];
          const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (d >= qi && d <= Qi) {
            zoneMass += P.pm;
            if (zoneMass > limit) {
              this._clearWhy = `still ~${(zoneMass / ORR.MEARTH).toFixed(1)}+ Earths of rubble in its lane`;
              return false;
            }
          }
        }
      }
      return true;
    }

    updateClass(i, rateLimited) {
      const b = this.meta[i];
      if (!b) return;
      const was = b.kind;
      const kind = this.kindOf(i);
      const first = !b._kindKnown;
      b._kindKnown = true;
      if (kind === was) { b._pendKind = null; return; }
      // bookkeeping reclassifications (planet<->dwarf etc.) must PERSIST for
      // 150 years before they commit — a close fly-by wobbles the measured
      // orbit for a moment, and a moment shouldn't cost anyone their title.
      // Fusion changes and direct user edits still apply instantly.
      const fusionFlip = ORR.isStellar(kind) || ORR.isStellar(was);
      if (!first && rateLimited && !fusionFlip) {
        if (b._pendKind !== kind) { b._pendKind = kind; b._pendT = this.t; return; }
        if (this.t - b._pendT < 150) return;
      }
      b._pendKind = null;
      b.kind = kind;
      if (ORR.isStar(kind)) b.color = ORR.starColor(b.m);
      else if (kind === 'brown dwarf') b.color = '#a2503f';
      else b.color = b.baseColor;
      if (ORR.isStar(kind)) {
        if (b.water > 0 && !first) this.pushEvent('climate', `Whatever water ${b.name} had is now plasma.`);
        b.water = 0; b.waterState = null; b.atmo = 0; b.co2 = 0;
      }
      if (first) return; // the first look just sets the label, quietly
      // fusion transitions always announce; bookkeeping flips are rate-limited
      const fusion = ORR.isStellar(kind) || ORR.isStellar(was);
      if (!fusion && rateLimited && this.t - (b._kindEventT ?? -1e9) < 50) return;
      b._kindEventT = this.t;
      let text;
      if (ORR.isStar(kind) && !ORR.isStar(was)) text = `${b.name} ignited — hydrogen fusion has begun. It is now a ${kind}.`;
      else if (kind === 'brown dwarf') text = ORR.isStar(was)
        ? `${b.name}'s fusion sputtered out. It cooled into a brown dwarf.`
        : `${b.name} began deuterium fusion — it is now a faintly glowing brown dwarf.`;
      else if (ORR.isStellar(was)) text = `${b.name}'s fire has gone out. It is now, by the rules, a ${kind}.`;
      else if (kind === 'dwarf planet' && was === 'planet') text = `${b.name} demoted to dwarf planet — ${this._clearWhy || "its neighborhood isn't cleared"}. Pluto sends its sympathies.`;
      else if (kind === 'planet' && was === 'dwarf planet') { text = `${b.name} has cleared its neighborhood — it is officially a planet!`; this.pushEvent('world', text, true); return; }
      else if (kind === 'moon') { const a2 = this.attractorOf(i); text = `${b.name} has been captured — it is now a moon of ${a2 >= 0 ? this.meta[a2].name : 'someone'}.`; }
      else if (kind === 'rogue body') {
        let cj = -1, best = 0, starPull = 0;
        for (let k = 0; k < this.n; k++) {
          if (k === i) continue;
          const dx = this.x[k] - this.x[i], dy = this.y[k] - this.y[i], dz = this.z[k] - this.z[i];
          const pull = this.meta[k].m / (dx * dx + dy * dy + dz * dz + 1e-20);
          if (ORR.isStellar(this.meta[k].kind)) starPull = Math.max(starPull, pull);
          else if (this.meta[k].m > 3 * b.m && pull > best) { best = pull; cj = k; }
        }
        const blame = cj >= 0 && best > 0.02 * starPull ? ` — flung after a brush with ${this.meta[cj].name}` : '';
        text = `${b.name} is adrift with no star to call home — a rogue body${blame}.`;
      }
      else text = `${b.name} is now classified as: ${kind}.`;
      // fusion transitions are star news (and stop-the-presses); every other reclassification —
      // Mars grown into a gas giant, a demotion, a capture, a rogue — is news about a world
      this.pushEvent(fusion ? 'star' : 'world', text, fusion);
    }

    classifyAll(rateLimited) {
      for (let i = 0; i < this.n; i++) this.updateClass(i, rateLimited);
    }

    // reshape an orbit to a new eccentricity, keeping its size, orientation,
    // and the body's current position angle — for post-placement experiments
    setOrbitEcc(i, eNew) {
      if (this.meta[i].kepler || this.hyper) this.setHyperwarp(false);
      const el = this.orbitOf(i);
      if (!el || !el.bound) return false;
      eNew = Math.min(Math.max(eNew, 0), 0.95);
      const j = el.attractor;
      if (el.a * (1 - eNew) <= (this.R[i] + this.R[j]) * 1.5) return false; // periapsis would dip in
      const mu = G * (this.m[i] + this.m[j]);
      // current true anomaly from the orbit basis
      const rx = this.x[i] - this.x[j], ry = this.y[i] - this.y[j], rz = this.z[i] - this.z[j];
      const th = Math.atan2(rx * el.qx + ry * el.qy + rz * el.qz, rx * el.px + ry * el.py + rz * el.pz);
      const E = 2 * Math.atan2(Math.sqrt(1 - eNew) * Math.sin(th / 2), Math.sqrt(1 + eNew) * Math.cos(th / 2));
      const k = {
        a: el.a, e: eNew, px: el.px, py: el.py, pz: el.pz, qx: el.qx, qy: el.qy, qz: el.qz,
        M0: E - eNew * Math.sin(E), n: Math.sqrt(mu / (el.a ** 3)),
      };
      const s = ORR.propagateOrbit(k, 0);
      this.x[i] = this.x[j] + s.x; this.y[i] = this.y[j] + s.y; this.z[i] = this.z[j] + s.z;
      this.vx[i] = this.vx[j] + s.vx; this.vy[i] = this.vy[j] + s.vy; this.vz[i] = this.vz[j] + s.vz;
      this.zeroMomentum();
      this.computeAccel();
      this.checkClimate();
      this.checkClimate();
      this.updateClass(i, false);
      this.checkHabitability();
      return true;
    }

    // rescale an orbit to a new semi-major axis, keeping its shape and phase:
    // r scales by a'/a, v by sqrt(a/a') — eccentricity and orientation survive
    setOrbitDistance(i, aNew) {
      if (this.meta[i].kepler || this.hyper) this.setHyperwarp(false);
      const el = this.orbitOf(i);
      if (!el || !el.bound || !(aNew > 0)) return false;
      const j = el.attractor;
      if (aNew * (1 - el.e) <= (this.R[i] + this.R[j]) * 1.5) return false; // would dip into the surface
      const s = aNew / el.a, vs = 1 / Math.sqrt(s);
      this.x[i] = this.x[j] + (this.x[i] - this.x[j]) * s;
      this.y[i] = this.y[j] + (this.y[i] - this.y[j]) * s;
      this.z[i] = this.z[j] + (this.z[i] - this.z[j]) * s;
      this.vx[i] = this.vx[j] + (this.vx[i] - this.vx[j]) * vs;
      this.vy[i] = this.vy[j] + (this.vy[i] - this.vy[j]) * vs;
      this.vz[i] = this.vz[j] + (this.vz[i] - this.vz[j]) * vs;
      this.zeroMomentum();
      this.computeAccel();
      this.checkClimate();
      this.checkClimate(); // twice: let ice-albedo / steam feedback settle into the new state
      this.updateClass(i, false);
      this.checkHabitability();
      return true;
    }

    // strongest tidal influence (max m/d^3 among heavier bodies) = "what it orbits"
    attractorOf(i) {
      const { n, x, y, z, m } = this;
      let best = -1, bestV = 0;
      for (let j = 0; j < n; j++) {
        if (j === i || m[j] <= m[i]) continue;
        const dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i];
        const d2 = dx * dx + dy * dy + dz * dz + 1e-20;
        const v = m[j] / (d2 * Math.sqrt(d2));
        if (v > bestV) { bestV = v; best = j; }
      }
      return best;
    }

    orbitOf(i) {
      const j = this.attractorOf(i);
      if (j < 0) return null;
      // binary-aware: when the attractor has a close, comparable companion
      // well inside this body's orbit (Kepler-16 A+B), the body truly circles
      // their common barycenter with their combined mass — elements about one
      // star alone would wobble and lie about the period.
      const { n, x, y, z, vx, vy, vz, m } = this;
      const dij2 = (x[i] - x[j]) ** 2 + (y[i] - y[j]) ** 2 + (z[i] - z[j]) ** 2;
      let M = m[j], cx = x[j] * m[j], cy = y[j] * m[j], cz = z[j] * m[j],
        cvx = vx[j] * m[j], cvy = vy[j] * m[j], cvz = vz[j] * m[j], pair = -1;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j || m[k] < 0.05 * m[j]) continue;
        const djk2 = (x[k] - x[j]) ** 2 + (y[k] - y[j]) ** 2 + (z[k] - z[j]) ** 2;
        const dik2 = (x[i] - x[k]) ** 2 + (y[i] - y[k]) ** 2 + (z[i] - z[k]) ** 2;
        // companion within ~0.45 of my distance to the FARTHER of the two: a tight pair.
        // Measured against the nearer star alone, the pair test failed whenever the planet
        // swung close to the small sun while the binary stood wide — a one-star orbit, a
        // false e ~0.9, and a false "destabilizing" warning. Symmetric now; a far companion
        // (the Sun, seen from the Moon) still sits at ~the same distance as I do, so never pairs.
        if (djk2 < 0.2 * Math.max(dij2, dik2)) {
          M += m[k];
          cx += x[k] * m[k]; cy += y[k] * m[k]; cz += z[k] * m[k];
          cvx += vx[k] * m[k]; cvy += vy[k] * m[k]; cvz += vz[k] * m[k];
          if (pair < 0 || m[k] > m[pair]) pair = k;
        }
      }
      const el = ORR.stateToElements(
        x[i] - cx / M, y[i] - cy / M, z[i] - cz / M,
        vx[i] - cvx / M, vy[i] - cvy / M, vz[i] - cvz / M,
        G * (m[i] + M));
      if (el) { el.attractor = j; el.pair = pair; el.mAtt = M; }
      return el;
    }

    // plain-data snapshot for saving (positions, velocities, and every designed trait)
    serialize() {
      this.snapshotStates();
      return {
        v: 1, t: this.t,
        bodies: this.meta.map(b => ({
          name: b.name, kind: b.kind, baseKind: b.baseKind, m: b.m, r: b.r,
          color: b.color, baseColor: b.baseColor, water: b.water, atmo: b.atmo,
          atmoType: b.atmoType, co2: b.co2, tilt: b.tilt, axisAz: b.axisAz,
          rot: b.rot, age: b.age, remnant: b.remnant, life: b.life, habYears: b.habYears,
          rings: b.rings, moonCount: b.moonCount, warned: b.warned,
          waterState: b.waterState, iceFrac: b.iceFrac, state: b.state, lore: b.lore, _Ts: b._Ts, _deut: b._deut, _dflash: b._dflash, _iceAge: b._iceAge, _visitor: b._visitor, _visSeen: b._visSeen, _visRoutine: b._visRoutine,
          scars: b.scars, _dust: b._dust, _dustTau: b._dustTau, _dustAt: b._dustAt, _lastImpact: b._lastImpact,
          _flareAt: b._flareAt, _flareAmp: b._flareAmp, _flareTau: b._flareTau, _superSaid: b._superSaid, _flareSeed: b._flareSeed,
        })),
        particles: this.particles && this.particles.n ? {
          n: this.particles.n,
          pm: this.particles.pm || 0,
          icy: this.particles.icy ? Array.from(this.particles.icy.slice(0, this.particles.n)) : null,
          x: Array.from(this.particles.x.slice(0, this.particles.n)),
          y: Array.from(this.particles.y.slice(0, this.particles.n)),
          z: Array.from(this.particles.z.slice(0, this.particles.n)),
          vx: Array.from(this.particles.vx.slice(0, this.particles.n)),
          vy: Array.from(this.particles.vy.slice(0, this.particles.n)),
          vz: Array.from(this.particles.vz.slice(0, this.particles.n)),
        } : null,
        chronicle: this.chronicle.slice(-600),
        gasUntil: this.gasUntil || 0,
        isHatchery: !!this.isHatchery,
        gasGone: !!this._gasGone,
        embryoCount: this.embryoCount || 0,
        epoch: this.epoch,
        locked: this.locked || false,
        vowed: this.vowed || false,
        nextVisit: this._nextVisit ?? null,
        visN: this._visN || 0,
      };
    }

    // ---- test particles: the asteroid belt, Trojans, Kuiper belt ----
    // They feel gravity from the big bodies but exert none — physically honest
    // for objects whose combined mass is a rounding error (the whole belt is
    // ~3% of the Moon). Integrated at a fixed step, synced to sim time.
    initParticles(seedFn) {
      const groups = [];
      const jup = this.meta.findIndex(b => b.name === 'Jupiter');
      // main belt
      for (let k = 0; k < 950; k++) groups.push({ a: 2.1 + seedFn() * 1.2, e: seedFn() * 0.15, i: seedFn() * 12 });
      // Trojans, huddled 60° ahead of and behind Jupiter
      if (jup >= 0) {
        const lJ = Math.atan2(this.y[jup], this.x[jup]) * 180 / Math.PI;
        for (const side of [60, -60]) {
          for (let k = 0; k < 130; k++) {
            groups.push({ a: 5.2 * (0.99 + seedFn() * 0.02), e: seedFn() * 0.06, i: seedFn() * 15, L: lJ + side + (seedFn() - 0.5) * 14 });
          }
        }
      }
      // Kuiper belt
      for (let k = 0; k < 250; k++) groups.push({ a: 39 + seedFn() * 8, e: seedFn() * 0.1, i: seedFn() * 15 });
      const N = groups.length;
      const P = { n: N, x: new Float64Array(N), y: new Float64Array(N), z: new Float64Array(N), vx: new Float64Array(N), vy: new Float64Array(N), vz: new Float64Array(N) };
      // anchor to the actual star, which sits slightly off the barycentric origin
      let s0 = 0;
      for (let j = 1; j < this.n; j++) if (this.m[j] > this.m[s0]) s0 = j;
      groups.forEach((g, k) => {
        const s = ORR.elementsToState({ a: g.a, e: g.e, i: g.i, L: g.L ?? seedFn() * 360, peri: seedFn() * 360, node: seedFn() * 360 }, G * this.m[s0]);
        P.x[k] = this.x[s0] + s.x; P.y[k] = this.y[s0] + s.y; P.z[k] = this.z[s0] + s.z;
        P.vx[k] = this.vx[s0] + s.vx; P.vy[k] = this.vy[s0] + s.vy; P.vz[k] = this.vz[s0] + s.vz;
      });
      this.particles = P;
    }

    // add a ring of asteroids around the system's dominant star. They're massless
    // test bodies that feel the REAL gravity of everything here — so the system
    // decides whether they last. Drop a belt into a tight binary, or right where a
    // giant sweeps, and it gets scattered and cleared. Nothing here forces it to survive.
    addBelt(opts = {}) {
      // center on the stars' barycenter with their COMBINED mass, so the belt gets the
      // right circular speed whether it rings one sun or two (a wide circumbinary belt).
      let M = 0, cx = 0, cy = 0, cz = 0, cvx = 0, cvy = 0, cvz = 0, big = -1;
      for (let j = 0; j < this.n; j++) {
        if (!ORR.isStellar(this.meta[j].kind) || this.m[j] <= 0) continue;
        M += this.m[j];
        cx += this.m[j] * this.x[j]; cy += this.m[j] * this.y[j]; cz += this.m[j] * this.z[j];
        cvx += this.m[j] * this.vx[j]; cvy += this.m[j] * this.vy[j]; cvz += this.m[j] * this.vz[j];
        if (big < 0 || this.m[j] > this.m[big]) big = j;
      }
      if (big < 0) { // no star at all — ring the single most massive body instead
        big = 0; for (let j = 1; j < this.n; j++) if (this.m[j] > this.m[big]) big = j;
        M = this.m[big]; cx = this.x[big] * M; cy = this.y[big] * M; cz = this.z[big] * M;
        cvx = this.vx[big] * M; cvy = this.vy[big] * M; cvz = this.vz[big] * M;
      }
      if (M <= 0) return 0; // nothing massive enough to hold a belt
      cx /= M; cy /= M; cz /= M; cvx /= M; cvy /= M; cvz /= M;
      const seed = ORR.rand, mu = G * M;
      // where: an explicit distance (opts.aAU, e.g. the selected body's orbit) — or, by default,
      // the classic main-belt zone scaled to the stars' mass
      const aMid = opts.aAU > 0 ? opts.aAU : (opts.a || 2.7) * Math.sqrt(M);
      const spread = opts.spread ?? 0.42, K = opts.n || 500;
      const oldP = this.particles, oldN = oldP && oldP.n ? oldP.n : 0;
      const N = oldN + K, F = () => new Float64Array(N);
      const P = { n: N, x: F(), y: F(), z: F(), vx: F(), vy: F(), vz: F() };
      if (oldN) {
        for (const f of ['x', 'y', 'z', 'vx', 'vy', 'vz']) P[f].set(oldP[f].subarray(0, oldN));
        if (oldP.icy) { P.icy = new Uint8Array(N); P.icy.set(oldP.icy.subarray(0, oldN)); }
        if (oldP.pm) P.pm = oldP.pm;
      }
      for (let k = 0; k < K; k++) {
        const a = aMid * (1 - spread / 2 + seed() * spread);
        const s = ORR.elementsToState({ a, e: seed() * 0.14, i: seed() * 10, L: seed() * 360, peri: seed() * 360, node: seed() * 360 }, mu);
        const idx = oldN + k;
        P.x[idx] = cx + s.x; P.y[idx] = cy + s.y; P.z[idx] = cz + s.z;
        P.vx[idx] = cvx + s.vx; P.vy[idx] = cvy + s.vy; P.vz[idx] = cvz + s.vz;
        if (P.icy) P.icy[idx] = 0; // fresh rocks, not ice
      }
      this.particles = P; // fresh arrays, no stale kep — re-folds cleanly at deep warp
      this.pushEvent('info', `A belt of ${K} asteroids now rings ${this.meta[big].name} near ${aMid < 10 ? aMid.toFixed(1) : Math.round(aMid)} AU${opts.near ? ` — out where ${opts.near} orbits` : ''}. Whether it holds is up to the system.`);
      return K;
    }

    // a protoplanetary disk: crumbs of rock and ice that CARRY MASS —
    // everything an embryo eats becomes part of it
    initDisk(seedFn, frost, N = 1000, totalME = 55, opts = {}) {
      const F = () => new Float64Array(N);
      const P = { n: N, x: F(), y: F(), z: F(), vx: F(), vy: F(), vz: F(), pm: (totalME / N) * ORR.MEARTH, icy: new Uint8Array(N) };
      // center of the disk: the biggest star — or, around a BINARY, the pair's
      // barycenter with their combined mass (one star's mass alone would give
      // the inner crumbs the wrong circular speed and shred the disk unfairly)
      let mu, c = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
      if (opts.binary) {
        let M = 0;
        for (let j = 0; j < this.n; j++) {
          if (!ORR.isStellar(this.meta[j].kind)) continue;
          M += this.m[j];
          c.x += this.m[j] * this.x[j]; c.y += this.m[j] * this.y[j]; c.z += this.m[j] * this.z[j];
          c.vx += this.m[j] * this.vx[j]; c.vy += this.m[j] * this.vy[j]; c.vz += this.m[j] * this.vz[j];
        }
        for (const f in c) c[f] /= M;
        mu = G * M;
      } else {
        let s0 = 0;
        for (let j = 1; j < this.n; j++) if (this.m[j] > this.m[s0]) s0 = j;
        mu = G * this.m[s0];
        c = { x: this.x[s0], y: this.y[s0], z: this.z[s0], vx: this.vx[s0], vy: this.vy[s0], vz: this.vz[s0] };
      }
      const aMin = opts.aMin ?? 0.35;
      for (let k = 0; k < N; k++) {
        const u = seedFn();
        const a = aMin + (7.95 - aMin) * u * u; // denser toward the middle, like real disks
        P.icy[k] = a > frost ? 1 : 0;
        const s = ORR.elementsToState({ a, e: seedFn() * 0.08, i: seedFn() * 4, L: seedFn() * 360, peri: seedFn() * 360, node: seedFn() * 360 }, mu);
        P.x[k] = c.x + s.x; P.y[k] = c.y + s.y; P.z[k] = c.z + s.z;
        P.vx[k] = c.vx + s.vx; P.vy[k] = c.vy + s.vy; P.vz[k] = c.vz + s.vz;
      }
      this.particles = P;
    }

    stepParticles(dt) {
      const P = this.particles;
      if (!P || !P.n) return;
      const { n, x, y, z, m, R } = this;
      // attractor list: only bodies heavy enough to matter. In the hatchery,
      // embryos count too, and sweep an enhanced cross-section (gravitational
      // focusing) — wider while the gas disk drags material onto them.
      const minHeavy = this.isHatchery ? 1e-8 : 1e-6;
      const gasEra = this.isHatchery && this.gasUntil && this.t < this.gasUntil;
      const heavy = [], hr2 = [], hx = [], hy = [], hz = [], hm = [];
      let s0 = 0;
      for (let j = 1; j < n; j++) if (m[j] > m[s0]) s0 = j;
      for (let j = 0; j < n; j++) {
        if (m[j] >= minHeavy && !this.folded[j]) {
          heavy.push(j);
          // pair-fold anchor: crumbs must feel the TRUE sun at its painted
          // spot with its TRUE mass (the slot holds barycenter + both masses)
          const po = this.meta[j]._pairOff;
          hx.push(x[j] + (po ? po.x : 0)); hy.push(y[j] + (po ? po.y : 0)); hz.push(z[j] + (po ? po.z : 0));
          hm.push(po ? this.meta[j].m : m[j]);
          let acc = R[j] * (ORR.isStellar(this.meta[j].kind) ? 3 : this.isHatchery ? 12 : 3);
          if (gasEra && !ORR.isStellar(this.meta[j].kind)) {
            // pebble accretion: gas-drag funnels crumbs in from a fraction of
            // the Hill radius — vastly wider than the body itself (real!)
            const dx = x[j] - x[s0], dy = y[j] - y[s0], dz = z[j] - z[s0];
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const hill = d * Math.cbrt(m[j] / (3 * m[s0]));
            acc = Math.max(acc, 0.25 * hill);
          }
          hr2.push(acc * acc);
        }
      }
      // the folded twin sun still stirs the disk from its painted position —
      // this is where the circumbinary cavity comes from, so it must not pause
      for (let j = 0; j < n; j++) {
        if (this.folded[j] && ORR.isStellar(this.meta[j].kind) && this.meta[j].m >= minHeavy) {
          heavy.push(j);
          hx.push(x[j]); hy.push(y[j]); hz.push(z[j]); hm.push(this.meta[j].m);
          const acc = R[j] * 3;
          hr2.push(acc * acc);
        }
      }
      const H = heavy.length;
      for (let p = P.n - 1; p >= 0; p--) {
        let axp = 0, ayp = 0, azp = 0, eater = -1, dead = false;
        for (let h = 0; h < H; h++) {
          const dx = hx[h] - P.x[p], dy = hy[h] - P.y[p], dz = hz[h] - P.z[p];
          const d2 = dx * dx + dy * dy + dz * dz + 1e-20;
          if (d2 < hr2[h]) { dead = true; eater = heavy[h]; break; } // swallowed
          const f = G * hm[h] / (d2 * Math.sqrt(d2));
          axp += f * dx; ayp += f * dy; azp += f * dz;
        }
        if (dead || P.x[p] * P.x[p] + P.y[p] * P.y[p] > 40000) { // eaten or ejected past 200 AU
          if (eater >= 0 && P.pm > 0 && !ORR.isStellar(this.meta[eater].kind)) {
            // accretion: the crumb's mass (and its ice) become part of the eater
            const bb = this.meta[eater];
            const before = bb.m;
            bb.m += P.pm; this.m[eater] += P.pm;
            const wCrumb = P.icy && P.icy[p] ? 0.4 : 0.005;
            bb.water = (bb.water * before + wCrumb * P.pm) / bb.m;
            bb.r = ORR.radiusForMass(bb.m) * (bb.densityFactor || 1);
            R[eater] = bb.r;
            if (before < ORR.MEARTH && bb.m >= ORR.MEARTH) {
              this.pushEvent('info', `${bb.name} has swept up a full Earth-mass of material.`);
            }
          }
          const L = --P.n;
          P.x[p] = P.x[L]; P.y[p] = P.y[L]; P.z[p] = P.z[L];
          P.vx[p] = P.vx[L]; P.vy[p] = P.vy[L]; P.vz[p] = P.vz[L];
          if (P.icy) P.icy[p] = P.icy[L];
          continue;
        }
        P.vx[p] += axp * dt; P.vy[p] += ayp * dt; P.vz[p] += azp * dt; // symplectic Euler
        P.x[p] += P.vx[p] * dt; P.y[p] += P.vy[p] * dt; P.z[p] += P.vz[p] * dt;
      }
    }

    totalEnergy() {
      const { n, x, y, z, vx, vy, vz, m } = this;
      let E = 0;
      for (let i = 0; i < n; i++) {
        E += 0.5 * m[i] * (vx[i] * vx[i] + vy[i] * vy[i] + vz[i] * vz[i]);
        for (let j = i + 1; j < n; j++) {
          const dx = x[j] - x[i], dy = y[j] - y[i], dz = z[j] - z[i];
          E -= G * m[i] * m[j] / Math.sqrt(dx * dx + dy * dy + dz * dz);
        }
      }
      return E;
    }

    // total angular momentum about the origin (zeroMomentum keeps the frame
    // honest). With totalEnergy, this is the integrator's oath — the ledger
    // watches what nature conserves.
    totalAngMom() {
      const { n, x, y, z, vx, vy, vz, m } = this;
      let Lx = 0, Ly = 0, Lz = 0;
      for (let i = 0; i < n; i++) {
        Lx += m[i] * (y[i] * vz[i] - z[i] * vy[i]);
        Ly += m[i] * (z[i] * vx[i] - x[i] * vz[i]);
        Lz += m[i] * (x[i] * vy[i] - y[i] * vx[i]);
      }
      return Math.hypot(Lx, Ly, Lz);
    }

    // ---- interstellar visitors: 'Oumuamua and kin ----
    // Every few centuries, something falls in from another star's family on a
    // hyperbolic path, rounds the sun, and leaves forever. Not a god-act:
    // even vowed (locked) systems receive visitors — nature does this.
    spawnVisitor() {
      let s = -1;
      for (let i = 0; i < this.n; i++) if (ORR.isStellar(this.meta[i].kind) && (s < 0 || this.m[i] > this.m[s])) s = i;
      if (s < 0) return null;
      const gm = G * this.m[s];
      const vinf = 3 + ORR.rand() * 4;    // hyperbolic excess: 14–33 km/s
      const q = 0.15 + ORR.rand() * 1.2;  // perihelion, AU
      const bimp = q * Math.sqrt(1 + 2 * gm / (q * vinf * vinf)); // impact parameter that yields q
      const d0 = 38;
      const th = ORR.rand() * 2 * Math.PI;
      const inc = (ORR.rand() - 0.5) * 0.9; // interstellar objects ignore the ecliptic
      const ux = Math.cos(th), uy = Math.sin(th);
      const px = -Math.sin(th) * Math.cos(inc), py = Math.cos(th) * Math.cos(inc), pz = Math.sin(inc);
      const v0 = Math.sqrt(vinf * vinf + 2 * gm / Math.hypot(d0, bimp));
      const names = ["'Oumuamua", 'Borisov', 'Rama', 'the Sojourner', 'the Latecomer'];
      this._visN = (this._visN || 0) + 1;
      // past the named five, the real IAU convention: interstellar objects are numbered nI
      // (1I/'Oumuamua, 2I/Borisov, 3I/ATLAS) — short at any count, and routine from here on
      const routine = this._visN > names.length;
      const name = routine ? `${this._visN}I` : names[this._visN - 1];
      return this.spawnBody({
        name, kind: 'comet', m: 1e-14, r: 8e-8, color: '#b08a68', water: 0.2, _visitor: true, _visRoutine: routine,
        lore: 'A shard of another solar system, thrown out by its own giant planets ages ago and adrift ever since. It owes our sun nothing — one pass, no promises.',
      }, {
        x: this.x[s] + ux * d0 + px * bimp, y: this.y[s] + uy * d0 + py * bimp, z: this.z[s] + pz * bimp,
        vx: this.vx[s] - ux * v0, vy: this.vy[s] - uy * v0, vz: this.vz[s],
      });
    }

    // a stellar flyby: a passing star sweeps through on a hyperbolic path and stirs every
    // orbit it grazes — the grown-up sibling of the comet shower. Real (Scholz's Star grazed
    // our Oort cloud ~70k yr ago; Gliese 710 is coming). Summon-only, because a close pass is
    // a once-in-a-system's-lifetime freak event — but the physics from there is honest, and
    // being a real star, it briefly LIGHTS and warms the worlds it passes (fluxAt sums it in).
    stellarFlyby(opts = {}) {
      let s = -1;
      for (let i = 0; i < this.n; i++) if (ORR.isStellar(this.meta[i].kind) && (s < 0 || this.m[i] > this.m[s])) s = i;
      if (s < 0) return null;                             // nothing to fall toward
      const m = opts.m || (0.15 + ORR.rand() * 0.5);      // 0.15–0.65 Msun: a red/orange dwarf, the common kind
      const gm = G * (this.m[s] + m);                     // relative two-body encounter (the flyby isn't massless)
      const vinf = opts.vinf || (1.4 + ORR.rand() * 2.4); // AU/yr (~7–18 km/s), a realistic peculiar velocity
      const q = opts.q || (4 + ORR.rand() * 28);          // closest approach 4–32 AU — grazes the planets
      const bimp = q * Math.sqrt(1 + 2 * gm / (q * vinf * vinf));
      const d0 = 130;                                     // enters from far out
      const th = ORR.rand() * 2 * Math.PI;
      const inc = (ORR.rand() - 0.5) * 0.5;
      const ux = Math.cos(th), uy = Math.sin(th);
      const px = -Math.sin(th) * Math.cos(inc), py = Math.cos(th) * Math.cos(inc), pz = Math.sin(inc);
      const v0 = Math.sqrt(vinf * vinf + 2 * gm / Math.hypot(d0, bimp));
      const names = ['Nemesis', 'the Wanderer', 'Scholz', 'Gliese 710', 'the Interloper'];
      this._flybyN = (this._flybyN || 0) + 1;
      const name = names[this._flybyN - 1] || 'Passing Star ' + ORR.roman(this._flybyN);
      const kindName = m < 0.4 ? 'red dwarf' : 'orange dwarf';
      const b = this.spawnBody({
        name, kind: 'star', m, r: 4.65e-3 * Math.pow(m, 0.8), color: m < 0.45 ? '#ff8a5c' : '#ffb46a', _flyby: true,
        lore: 'A star passing through — not ours, never was. It was adrift between the stars long before it found us, and it will be gone again within a lifetime. What it stirs on its way, we keep.',
      }, {
        x: this.x[s] + ux * d0 + px * bimp, y: this.y[s] + uy * d0 + py * bimp, z: this.z[s] + pz * bimp,
        vx: this.vx[s] - ux * v0, vy: this.vy[s] - uy * v0, vz: this.vz[s],
      });
      this.pushEvent('star', `A star is passing through — ${name}, a ${kindName} of ${m.toFixed(2)} suns, will graze the system near ${Math.round(q)} AU. Hold onto your worlds.`, true);
      return b;
    }

    // a comet shower: a swarm of the system's own icy bodies, stirred out of the
    // outer dark and sent plunging inward — the real trigger for a late bombardment.
    // Each rides a bound, steep ellipse (a long-period comet). Most miss; a few
    // strike — and an icy strike DELIVERS water and air, honestly, because the merge
    // pools inventories mass-weighted. This is how young worlds first got wet.
    cometShower(opts = {}) {
      let s = -1;
      for (let i = 0; i < this.n; i++) if (ORR.isStellar(this.meta[i].kind) && (s < 0 || this.m[i] > this.m[s])) s = i;
      if (s < 0) return 0;                        // no star to fall toward
      const gm = G * this.m[s];
      const N = opts.count || 22;
      const d0 = opts.d0 || 55;                   // AU — the radius the swarm falls from
      const base = this._showerN || 0;
      let born = 0;
      for (let k = 0; k < N; k++) {
        const q = 0.25 + ORR.rand() * 4.5;        // perihelion — spread across the inner-to-mid system
        const Q = d0 * (1.1 + ORR.rand() * 0.3);  // apoapsis just beyond the launch radius, so it truly falls inward
        const a = (Q + q) / 2, e = 1 - q / a;
        const th = ORR.rand() * 2 * Math.PI;
        const inc = (ORR.rand() - 0.5) * 0.6;     // near-ecliptic scatter, like the real scattered disk
        const ux = Math.cos(th) * Math.cos(inc), uy = Math.sin(th) * Math.cos(inc), uz = Math.sin(inc);
        const tx = -Math.sin(th), ty = Math.cos(th);         // in-plane tangential
        const v = Math.sqrt(gm * (2 / d0 - 1 / a));          // vis-viva speed at r = d0
        const vperp = Math.sqrt(gm * a * (1 - e * e)) / d0;  // from specific angular momentum
        const vrad = -Math.sqrt(Math.max(0, v * v - vperp * vperp)); // inbound
        const spin = ORR.rand() < 0.5 ? 1 : -1;              // prograde or retrograde around the star
        const m = 1e-14 * Math.pow(10, ORR.rand() * 3);      // comet-scale, 1e-14..1e-11 Msun — stays a minor body (well below ROUND_MASS 4e-10)
        const b = this.spawnBody({
          name: 'Comet ' + ORR.roman(base + k + 1),
          kind: 'comet', m, r: 6e-8, color: '#bfe3ff', water: 0.55 + ORR.rand() * 0.4, _shower: true,
        }, {
          x: this.x[s] + ux * d0, y: this.y[s] + uy * d0, z: this.z[s] + uz * d0,
          vx: this.vx[s] + ux * vrad + tx * vperp * spin,
          vy: this.vy[s] + uy * vrad + ty * vperp * spin,
          vz: this.vz[s] + uz * vrad,
        });
        if (b != null) born++;
      }
      this._showerN = base + N;
      if (born) this.pushEvent('info', `A comet shower — ${born} icy bodies falling in from the outer dark. Most will miss; what they strike, they change.`, true);
      this.cullShowerComets(); // a swarm dissipates — keep the population bounded so repeat showers don't choke the sim
      return born;
    }

    // keep at most `cap` shower comets alive; the oldest (first-spawned) dissipate first.
    // O(n^2) forces mean an unbounded swarm tanks the warp, so this is the pressure valve.
    cullShowerComets(cap = 24) {
      const idx = [];
      for (let i = 0; i < this.n; i++) if (this.meta[i]._shower) idx.push(i);
      if (idx.length <= cap) return 0;
      const oldest = idx.slice().sort((a, b) => this.meta[a].id - this.meta[b].id).slice(0, idx.length - cap);
      const removeIdx = oldest.sort((a, b) => b - a); // splice high→low so indices stay valid
      this.snapshotStates();
      for (const i of removeIdx) this.meta.splice(i, 1);
      this.rebuild();
      return removeIdx.length;
    }

    checkVisitor() {
      if (this._nextVisit == null) this._nextVisit = this.t + 400 + ORR.rand() * 1200;
      for (let i = this.n - 1; i >= 0; i--) {
        const b = this.meta[i];
        if (b._flyby) { // a passed star climbs back out and is gone for good
          const r = Math.hypot(this.x[i], this.y[i], this.z[i]);
          if (r > 150 && (this.x[i] * this.vx[i] + this.y[i] * this.vy[i] + this.z[i] * this.vz[i]) > 0) {
            this.pushEvent('star', `${b.name} has passed. It climbs back into the dark between the stars, and it will not come again.`, true);
            this.removeIndex(i);
          }
          continue;
        }
        if (!b._visitor) continue;
        const j = this.brightestStarFor(i);
        if (j == null || j < 0) continue;
        const dx = this.x[i] - this.x[j], dy = this.y[i] - this.y[j], dz = this.z[i] - this.z[j];
        const r = Math.hypot(dx, dy, dz);
        const out = dx * (this.vx[i] - this.vx[j]) + dy * (this.vy[i] - this.vy[j]) + dz * (this.vz[i] - this.vz[j]) > 0;
        // visitors sneak in: announced only once they cross ~5 AU (the real
        // 'Oumuamua was spotted AFTER perihelion — telescopes miss things)
        if (!b._visSeen && r < 5) {
          b._visSeen = true;
          // the first few get the full announcement (and may pause the game); after that a
          // visitor is routine: one quiet line, worded identically so the log stacks it (×12)
          // instead of scrolling a new name past every few centuries at high warp
          if (b._visRoutine) this.pushEvent('info', 'Another interstellar visitor is passing through.');
          else this.pushEvent('info', `${b.name} — a visitor from interstellar space. Its path is hyperbolic: it was born around another star, and it is only passing through.`, true);
        }
        if (out && r > (b._visSeen ? 42 : 60)) {
          // 'info', not 'eject': nothing threw it out — it was never bound, it only passed through
          if (b._visSeen && !b._visRoutine) this.pushEvent('info', `${b.name} is on its way back out to interstellar space. It was only ever passing through.`);
          this.removeIndex(i);
        }
      }
      if (this.t >= this._nextVisit) {
        this._nextVisit = this.t + 400 + ORR.rand() * 1200;
        this.spawnVisitor();
      }
    }
  }

  ORR.System = System;

  // ---- ghost futures: parallel copies of a system, each nudged by a hair ----
  // Chaos theory, live: identical laws, near-identical starts, diverging fates.
  ORR.spawnGhosts = function (sys, count = 3, eps = 1e-7, targetName = null) {
    const base = sys.serialize();
    delete base.particles; // ghosts carry planets, not confetti
    const dirs = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1]];
    const ghosts = [];
    for (let g = 0; g < count; g++) {
      const d = JSON.parse(JSON.stringify(base));
      for (const b of d.bodies) {
        if (targetName) {
          // ghost ONE body: identical futures except this one sits a hair elsewhere
          if (b.name !== targetName) continue;
          const [ux, uy, uz] = dirs[g % dirs.length];
          b.state.x += ux * eps; b.state.y += uy * eps; b.state.z += uz * eps;
        } else {
          b.state.x += (ORR.rand() - 0.5) * 2 * eps;
          b.state.y += (ORR.rand() - 0.5) * 2 * eps;
          b.state.z += (ORR.rand() - 0.5) * 2 * eps;
        }
      }
      const gs = ORR.deserialize(d);
      gs.isGhost = true;
      gs.ghostTarget = targetName;
      ghosts.push(gs);
    }
    return ghosts;
  };

  // how far have the futures drifted apart? max over same-named bodies,
  // plus whether any future disagrees about what still EXISTS
  ORR.ghostDivergence = function (sys, ghosts, targetName = null) {
    let max = 0, argName = null, missing = null;
    const idx = {};
    for (let i = 0; i < sys.n; i++) idx[sys.meta[i].name] = i;
    for (const g of ghosts) {
      const seen = new Set();
      for (let k = 0; k < g.n; k++) {
        const name = g.meta[k].name;
        if (targetName && name !== targetName) continue;
        seen.add(name);
        const i = idx[name];
        if (i === undefined) { missing = missing || name; continue; }
        const dx = g.x[k] - sys.x[i], dy = g.y[k] - sys.y[i], dz = g.z[k] - sys.z[i];
        const dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dd > max) { max = dd; argName = name; }
      }
      if (targetName) { if (!seen.has(targetName) && idx[targetName] !== undefined) missing = missing || targetName; }
      else for (const name in idx) if (!seen.has(name)) missing = missing || name;
    }
    return { max, name: argName, missing };
  };

  // Saves made before the giants carried their measured ring systems: in a solar-system save,
  // Jupiter, Saturn, Uranus and Neptune — if still giants — get their real rings. Saturn's old
  // generic ring (one band, no structure) is replaced; debris rings that formed in play are kept.
  ORR.upgradeRings = function (sys, epoch) {
    if (epoch !== 'j2000' || !ORR.RINGS) return;
    const real = { Jupiter: 'jupiter', Saturn: 'saturn', Uranus: 'uranus', Neptune: 'neptune' };
    for (const b of sys.meta) {
      const key = real[b.name];
      if (!key || (b.kind !== 'gas giant' && b.kind !== 'ice giant' && b.kind !== 'planet')) continue;
      const rings = (b.rings || []).filter(rg => !(key === 'saturn' && !rg.bands && Math.abs(rg.r0 - 4.5e-4) < 1e-6 && Math.abs(rg.r1 - 9.4e-4) < 1e-6));
      if (rings.some(rg => rg.bands)) continue; // already wears its real system
      b.rings = [JSON.parse(JSON.stringify(ORR.RINGS[key])), ...rings];
    }
  };

  ORR.deserialize = function (d) {
    const sys = new System();
    for (const b of d.bodies) sys.addBody({ ...b, state: undefined }, b.state);
    ORR.upgradeRings(sys, d.epoch || 'j2000');
    sys.t = d.t || 0; // before rebuild, so climate/water clocks start at the right era
    sys.rebuild();
    sys.classifyAll(false); // first classification is silent
    sys.checkHabitability();
    if (d.particles && d.particles.n) {
      const p = d.particles;
      sys.particles = {
        n: p.n,
        pm: p.pm || 0,
        icy: p.icy ? Uint8Array.from(p.icy) : null,
        x: Float64Array.from(p.x), y: Float64Array.from(p.y), z: Float64Array.from(p.z),
        vx: Float64Array.from(p.vx), vy: Float64Array.from(p.vy), vz: Float64Array.from(p.vz),
      };
    }
    sys.gasUntil = d.gasUntil || 0;
    sys.isHatchery = !!d.isHatchery;
    sys._gasGone = !!d.gasGone;
    sys.embryoCount = d.embryoCount || 0;
    sys.epoch = d.epoch || 'j2000'; // older saves were all solar-system era
    sys.locked = !!d.locked;
    sys.vowed = !!d.vowed && !sys.locked; // a build-phase vow resumes as building; a sealed one stays sealed
    sys._nextVisit = d.nextVisit ?? null;
    sys._visN = d.visN || 0;
    // saves from before giants knew their own air: they never breathed CO2
    for (const b of sys.meta) {
      if ((b.kind === 'gas giant' || b.kind === 'ice giant') && !b.atmo && b.atmoType === 'CO2') b.atmoType = 'H2He';
    }
    sys.chronicle = Array.isArray(d.chronicle) ? d.chronicle : [];
    // saves from before the biography era: real bodies reclaim their histories
    if (sys.epoch === 'j2000') {
      for (const b of sys.meta) {
        if (b.lore == null) {
          const def = ORR.SOLAR_SYSTEM.find(dd => dd.name === b.name && dd.lore);
          if (def) b.lore = def.lore;
        }
      }
    }
    return sys;
  };

  ORR.buildPreset = function (defs, opts) {
    opts = opts || {};
    const sys = new System();
    const states = {};
    const central = defs.find(d => !d.el); // the anchor body the elements orbit
    for (const def of defs) {
      let s;
      if (!def.el) {
        s = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
      } else if (def.parent) {
        const p = states[def.parent];
        const pm = defs.find(d => d.name === def.parent).m;
        const rel = ORR.elementsToState(def.el, G * (pm + def.m));
        s = { x: p.x + rel.x, y: p.y + rel.y, z: p.z + rel.z, vx: p.vx + rel.vx, vy: p.vy + rel.vy, vz: p.vz + rel.vz };
      } else if (def.about) {
        // circumbinary: the elements are about the BARYCENTER of several
        // bodies (both suns of Kepler-16), with their combined mass
        let M = 0;
        const c = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 };
        for (const nm of def.about) {
          const st = states[nm], mm = defs.find(d => d.name === nm).m;
          M += mm;
          for (const f in c) c[f] += mm * st[f];
        }
        for (const f in c) c[f] /= M;
        const rel = ORR.elementsToState(def.el, G * (M + def.m));
        s = { x: c.x + rel.x, y: c.y + rel.y, z: c.z + rel.z, vx: c.vx + rel.vx, vy: c.vy + rel.vy, vz: c.vz + rel.vz };
      } else {
        s = ORR.elementsToState(def.el, G * ((central ? central.m : 1) + def.m));
      }
      states[def.name] = s;
      sys.addBody({
        name: def.name, kind: def.kind, m: def.m, r: def.r, color: def.color,
        water: def.water || 0, tilt: def.tilt || 0, axisAz: def.az || 0,
        atmo: def.atmo || 0, co2: def.co2 || 0, atmoType: def.atmoType || 'CO2',
        rot: def.rot ?? 24, rings: def.rings ? JSON.parse(JSON.stringify(def.rings)) : null,
        life: def.life || null, habYears: def.habYears || 0, lore: def.lore || null,
      }, s);
    }
    // shift to the barycenter frame so nothing slowly drifts off-screen
    let M = 0, px = 0, py = 0, pz = 0, cx = 0, cy = 0, cz = 0;
    for (const b of sys.meta) {
      const s = b.state;
      M += b.m;
      px += b.m * s.vx; py += b.m * s.vy; pz += b.m * s.vz;
      cx += b.m * s.x; cy += b.m * s.y; cz += b.m * s.z;
    }
    for (const b of sys.meta) {
      b.state.vx -= px / M; b.state.vy -= py / M; b.state.vz -= pz / M;
      b.state.x -= cx / M; b.state.y -= cy / M; b.state.z -= cz / M;
    }
    sys.rebuild();
    sys.classifyAll(false); // derive real labels from the criteria, silently
    sys.checkHabitability();
    if (opts.particles) sys.initParticles(ORR.rand); // the asteroid belt, Trojans, and Kuiper belt
    sys.epoch = opts.epoch || 'zero';
    sys.checkClimate(); // colors, water states, first weather
    return sys;
  };

  ORR.createSolarSystem = () => ORR.buildPreset(ORR.SOLAR_SYSTEM, { epoch: 'j2000', particles: true });
  ORR.createTrappist1 = () => ORR.buildPreset(ORR.TRAPPIST1, { epoch: 'zero' });
  ORR.createKepler16 = () => ORR.buildPreset(ORR.KEPLER16, { epoch: 'zero' });

  // the hatchery: a newborn star and a disk of dust. NOTHING else — the
  // embryos condense out of the disk while you watch, then eat their way up.
  ORR.createDisk = function () {
    const sys = new System();
    sys.addBody({ name: 'Young Sun', kind: 'star', m: 1, r: 4.6524e-3, color: '#ffd27d', age: 0.02 },
      { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    sys.rebuild();
    // frost line of a faint newborn star: beyond it, ice is building material
    const frost = 2.5 * Math.sqrt(ORR.luminosity(1, 'star', 0.02));
    sys.initDisk(ORR.rand, frost, 1000, 62);
    sys.classifyAll(false);
    sys.checkHabitability();
    sys.gasUntil = 80000;
    sys.isHatchery = true;
    sys.embryoCount = 0;
    sys.pushEvent('info', 'A young, faint star and a disk of rock and ice. Nothing else — yet.');
    return sys;
  };

  // the twin nursery: TWO newborn stars sharing one disk. The binary's
  // stirring carves the inner cavity live (the circumbinary stability edge —
  // Kepler-16b lives just outside its own), and any embryo that condenses
  // out here is a born Tatooine.
  ORR.createBinaryDisk = function () {
    const sys = ORR.buildPreset([
      { name: 'Twin A', kind: 'star', m: 0.6897, r: 3.019e-3, color: '#ffc584',
        lore: 'Two stars born from one collapsing cloud — most stars are. This pair kept each other. Every crumb of the disk answers to them both.' },
      { name: 'Twin B', kind: 'star', m: 0.20255, r: 1.0525e-3, color: '#ff8a5c',
        lore: "The smaller twin. Together they stir the inner disk like a spoon in honey — nothing survives too close to the pair. Whatever worlds grow here will rise with two suns.",
        el: { a: 0.2243, e: 0.159, i: 0, L: 0, peri: 0, node: 0 } },
    ], { epoch: 'zero' });
    for (const b of sys.meta) b.age = 0.02;
    const frost = 2.5 * Math.sqrt(ORR.luminosity(0.6897, 'star', 0.02) + ORR.luminosity(0.20255, 'star', 0.02));
    // seed from 2×a_bin: the zone between there and the stability edge
    // (~0.65 AU for this pair) gets cleared by the binary itself, on camera
    sys.initDisk(ORR.rand, frost, 1000, 62, { binary: true, aMin: 0.45 });
    sys.gasUntil = 80000;
    sys.isHatchery = true;
    sys.embryoCount = 0;
    sys.pushEvent('info', 'Two newborn suns and one shared disk. The pair will carve out the middle — what grows beyond that line grows with two shadows.');
    return sys;
  };
})();

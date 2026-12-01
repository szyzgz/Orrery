// Orrery — HUD: time warp, date, body panel, event log
var ORR = globalThis.ORR = globalThis.ORR || {};
(function () {
  const $ = id => document.getElementById(id);

  // the glass frame must not scroll with the content — panes scroll inside it
  ['panel', 'designer', 'editor', 'systems', 'bodies', 'help'].forEach(id => {
    const pane = $(id);
    if (!pane) return;
    const scroller = document.createElement('div');
    scroller.className = 'paneScroll';
    while (pane.firstChild) scroller.appendChild(pane.firstChild);
    pane.appendChild(scroller);
  });

  // number wells get subtle ↑↓ steppers instead of the browser's beige antiques
  function nudge(inp, dir) {
    const attr = parseFloat(inp.step);
    let v = parseFloat(inp.value) || 0;
    let st = Number.isFinite(attr) && attr > 0 ? attr
      : Math.pow(10, Math.floor(Math.log10(Math.max(Math.abs(v), 0.001))) - 1);
    if (!Number.isFinite(st) || st <= 0) st = 1;
    v += dir * st;
    const mn = parseFloat(inp.min), mx = parseFloat(inp.max);
    if (Number.isFinite(mn)) v = Math.max(mn, v);
    if (Number.isFinite(mx)) v = Math.min(mx, v);
    inp.value = +v.toPrecision(6);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }
  document.querySelectorAll('input[type="number"]').forEach(inp => {
    const wrap = document.createElement('span');
    wrap.className = 'stepwrap';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    const col = document.createElement('span');
    col.className = 'steppers';
    for (const [cls, dir] of [['up', 1], ['down', -1]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'stepper ' + cls;
      b.tabIndex = -1;
      b.setAttribute('aria-label', dir > 0 ? 'increase' : 'decrease');
      b.addEventListener('click', () => nudge(inp, dir));
      col.appendChild(b);
    }
    wrap.appendChild(col);
  });

  ORR.WARPS = [
    { label: 'real time', rate: 1 / (365.25 * 24 * 3600) }, // 1 sim second per real second — the true pace
    { label: '1 day/s', rate: 1 / 365.25 },
    { label: '1 week/s', rate: 7 / 365.25 },
    { label: '1 month/s', rate: 1 / 12 },
    { label: '1 yr/s', rate: 1 },
    { label: '10 yr/s', rate: 10 },
    { label: '100 yr/s', rate: 100 },
    { label: '1,000 yr/s', rate: 1000 },
    { label: '10,000 yr/s', rate: 10000 },
  ];

  const ui = ORR.ui = {
    warpIdx: 3, // opens at 1 month/s (index shifted +1 by the new 'real time' step at 0)
    paused: true, // every system opens paused — look around first, then press play
    selectedId: null,
    hoverId: null,
    showLabels: true,
    showOrbits: true,
    deepWarp: false, // opt-in: unlock 1000/10k yr/s (belt/Trojans approximated up there)
    effRate: 0,
  };

  // atmosphere slider <-> pressure in bar (log scale, 1 mbar to 100 bar)
  // slider drag covers the livable range (0.001–10 bar, log curve); Venus-class
  // pressures are typed on purpose — extremes should be decisions, not slips
  const atmoFromSlider = v => v <= 0 ? 0 : Math.pow(10, v * 4 - 3);
  const sliderFromAtmo = P => P <= 0 ? 0 : Math.min(1, (Math.log10(P) + 3) / 4);

  // populate air-type selects
  const atmoOpts = Object.entries(ORR.ATMO_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('atmoType').innerHTML = atmoOpts;
  $('dAtmoType').innerHTML = atmoOpts;
  $('dAtmoType').value = 'N2O2'; // fresh designs get friendly air by default

  // hover a label, learn a thing — gentle tooltips everywhere
  const TIPS = {
    'mass': 'how much stuff — gravity, fusion, and classification all follow from this',
    'radius': 'the body\u2019s size',
    'temperature': 'surface equilibrium: starlight + tides + greenhouse + ice/vapor feedbacks',
    'luminosity': 'how brightly it shines — set entirely by mass and age',
    'stellar age': 'how far through its life; stars brighten as they age, then swell, then die',
    'day length': 'rotation period in hours · negative = spins backwards',
    'water': 'surface water inventory — whether it\u2019s liquid, ice, or steam follows the temperature',
    'atmosphere': 'total surface pressure in bar — thicker air, stronger greenhouse',
    'air type': 'what the air is made of · O\u2082 needs living photosynthesis to persist',
    'geology': 'big rocky worlds run a volcanic CO\u2082 thermostat that steadies the climate',
    'habitability': 'the verdict: liquid water · breathable pressure · shielding · calm climate',
    'life': 'stirs after ~50k calm years; photosynthesis then turns the sky breathable',
    'axial tilt': 'the lean of the spin axis — makes seasons · past 90\u00b0 = spins backwards',
    'seasons': 'both hemispheres\u2019 temperatures right now (or day/night sides, if locked)',
    'distance': 'semi-major axis — edit it to move the whole orbit in or out',
    'eccentricity': '0 = circle · higher = stretched ellipse (expect climate whiplash)',
    'inclination': 'tilt of the orbit\u2019s plane · past 90\u00b0 = orbits backwards',
    'orbits': 'the body it circles',
    'moons': 'everything orbiting this body — click a name to visit',
    'rings': 'shredded debris, worn as jewelry',
    'gravity': 'surface pull, in Earth gravities — from mass and radius alone',
    'density': 'mass \u00f7 volume · rock ~5.5, ice ~1, gas giants ~1.3 g/cm\u00b3',
    'average temp': 'surface equilibrium: starlight + tides + greenhouse + ice/vapor feedbacks',
    'parent body': 'the body it circles — click the name to visit',
    'period': 'one full trip around the parent',
    'surface oceans': 'liquid water on the surface right now — the first thing life asks for',
    'oxygen': 'free O\u2082 in the air · without living photosynthesis it rusts away in ~100k years',
    'ice coverage': 'how much of the surface the polar caps have claimed',
    'classification': 'the habitability verdict, all factors weighed',
    'core temp': 'virial estimate: T_core scales with mass ÷ radius — squeeze a world and its heart heats up',
    'resonance': 'orbital periods locked in a whole-number rhythm — the bodies meet at the same places over and over, like beats in a bar',
  };
  document.querySelectorAll('#panel label, #designer label').forEach(l => {
    const key = l.textContent.split('(')[0].trim().toLowerCase();
    if (TIPS[key]) l.title = TIPS[key];
  });

  const HAB_COLORS = {
    'habitable': '#8fd6a8',
    'harsh but livable': '#e8c572',
    'subsurface ocean?': '#7fd8c8',
    'hostile': '#ff8a5c',
    'dead world': '#8291b5',
  };

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(t) {
    // one shape for every system: MONTH first, then the year. The real solar system
    // knows its calendar ("Jan 2000"); fresh systems count elapsed time ("Jan · Yr 0").
    const zero = ORR.app && ORR.app.sys && ORR.app.sys.epoch === 'zero';
    const y = (zero ? 0 : ORR.EPOCH_YEAR) + t;
    const yi = Math.floor(y);
    // past ~10k years the fractional month is just floating-point noise — drop it, same cutoff everywhere
    if (yi >= 10000) return (zero ? 'Yr ' : 'Year ') + yi.toLocaleString('en-US');
    const m = Math.min(11, Math.floor((y - yi) * 12));
    return zero ? `${MONTHS[m]} · Yr ${yi.toLocaleString('en-US')}` : `${MONTHS[m]} ${yi}`;
  }

  function fmtPeriod(p) {
    if (!isFinite(p)) return '—';
    if (p < 0.5) return (p * 365.25).toPrecision(3) + ' days';
    if (p < 5000) return p.toPrecision(3) + ' years';
    return Math.round(p).toLocaleString('en-US') + ' years';
  }

  function fmtDist(a) {
    if (a < 0.02) return (a * 1.496e8 / 1000).toPrecision(3) + 'k km';
    return a.toPrecision(3) + ' AU';
  }

  // ---- add-body placement mode ----
  const placing = ORR.placing = { active: false, stage: 0, x: 0, y: 0, cx: 0, cy: 0, mass: ORR.MEARTH, wasPaused: false };
  const SPAWN_COLORS = ['#8fd6a8', '#e8a0c8', '#a0b8e8', '#e8c572', '#c8a0e8', '#7fd8c8', '#d97a55', '#9fd8de'];

  const hintEl = document.getElementById('hint');
  // touchscreens get their own words — no scroll wheel, no space bar
  const mq = q => !!(window.matchMedia && window.matchMedia(q).matches);
  const touchFirst = mq('(pointer: coarse)') || (navigator.maxTouchPoints > 0 && !mq('(hover: hover)'));
  const defaultHint = () => touchFirst
    ? 'tap a body · drag to pan · pinch to zoom'
    : 'click a body · drag to pan · scroll to zoom · space to pause';
  ORR.setHint = function (t) {
    hintEl.textContent = t || defaultHint();
    hintEl.classList.toggle('active', !!t);
  };
  ORR.setHint(); // replace the static HTML hint with the right words for this device

  // side panes hang just below the top bar — wherever it actually ends (it wraps on phones,
  // and the "best effort" note can add a line), so their heads are never tucked underneath
  (function trackTopbar() {
    const bar = $('topbar');
    const set = () => document.documentElement.style.setProperty('--tb-bottom', Math.ceil(bar.getBoundingClientRect().bottom + 8) + 'px');
    set();
    if (window.ResizeObserver) new ResizeObserver(set).observe(bar); else window.addEventListener('resize', set);
  })();

  ORR.beginPlacement = function () {
    if (placing.active) { ORR.cancelPlacement(); return; }
    placing.active = true; placing.stage = 1;
    placing.wasPaused = ui.paused;
    ui.paused = true; syncWarp();
    $('addBtn').classList.add('on');
    ORR.setHint('click where the new planet should start · esc to cancel');
  };

  ORR.cancelPlacement = function () {
    placing.active = false; placing.stage = 0;
    ui.paused = placing.wasPaused; syncWarp();
    $('addBtn').classList.remove('on');
    ORR.setHint(null);
  };

  ORR.finishPlacement = function () {
    const sys = ORR.app.sys;
    const vx = (placing.cx - placing.x) * 2 * Math.PI;
    const vy = (placing.cy - placing.y) * 2 * Math.PI;
    ui.spawnCount = (ui.spawnCount || 0) + 1;
    const m = placing.mass;
    const b = sys.spawnBody(
      { name: placing.name || 'Body ' + ui.spawnCount, kind: 'planet', m, r: ORR.radiusForMass(m), color: SPAWN_COLORS[ui.spawnCount % SPAWN_COLORS.length], water: placing.water ?? 0.3, atmo: placing.atmo ?? 1, atmoType: placing.atmoType || 'N2O2', tilt: placing.tilt ?? Math.round(Math.random() * 35), axisAz: Math.round(Math.random() * 360) },
      { x: placing.x, y: placing.y, z: 0, vx, vy, vz: 0 });
    // the orbit it was launched on is intentional — only warn if it gets worse later
    const el = sys.orbitOf(sys.meta.indexOf(b));
    if (el && el.bound) b.warned = el.e > 0.75 ? 2 : el.e > 0.35 ? 1 : 0;
    sys.pushEvent('info', `${b.name} entered the system — a ${b.kind}.`);
    ORR.cancelPlacement();
    ORR.select(b.id);
  };

  // ---- designer dialog: pick every parameter, see the forecast, then launch ----
  const designer = $('designer');

  function openDesigner() {
    if (placing.active) ORR.cancelPlacement();
    if (!designer.classList.contains('hidden')) { designer.classList.add('hidden'); return; }
    const sys = ORR.app.sys;
    // parent choices: heaviest first
    const opts = sys.meta.map((b, i) => ({ b, i })).sort((p, q) => q.b.m - p.b.m);
    $('dParent').innerHTML = opts.map(o => `<option value="${o.b.id}">${o.b.name}</option>`).join('');
    $('dName').value = '';
    $('dName').placeholder = 'Body ' + ((ui.spawnCount || 0) + 1);
    $('editor').classList.add('hidden');
    designer.classList.remove('hidden');
    updateForecast();
  }

  // numbers are the source of truth; sliders are synced convenience handles
  function num(id, fb) {
    const v = parseFloat($(id).value);
    return Number.isFinite(v) ? v : fb;
  }
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

  function readDesigner() {
    const sys = ORR.app.sys;
    let pi = sys.indexOf(+$('dParent').value);
    if (pi < 0) pi = sys.meta.reduce((best, b, i) => sys.m[i] > sys.m[best] ? i : best, 0);
    return {
      pi,
      a: Math.max(num('dDist', 0), 0),
      e: clamp(num('dEccN', 0), 0, 0.99),
      inc: clamp(num('dIncN', 0), 0, 180),
      m: clamp(clamp(num('dMassN', 1), 0.003, 1.1e6) * ORR.MEARTH, 1e-8, 3),
      // giants have no surface for oceans; their 'water' is deep interior chemistry
      water: num('dMassN', 1) >= 10 ? 0 : clamp(num('dWaterN', 30) / 100, 0, 1),
      atmo: clamp(num('dAtmoN', 1), 0, 100),
      // giants don't get a choice: they capture primordial hydrogen and helium
      atmoType: num('dMassN', 1) >= 10 ? 'H2He' : ($('dAtmoType').value || 'N2O2'),
      tilt: clamp(num('dTiltN', 23), 0, 180),
      rot: num('dRotN', 24) || 24,
      name: $('dName').value.trim(),
    };
  }

  // two-way slider <-> number pairing
  function bindPair(numId, sliderId, toSlider, fromSlider) {
    $(sliderId).addEventListener('input', () => {
      $(numId).value = +fromSlider(+$(sliderId).value).toPrecision(4);
      updateForecast();
    });
    $(numId).addEventListener('input', () => {
      const v = parseFloat($(numId).value);
      if (Number.isFinite(v)) $(sliderId).value = toSlider(v);
      updateForecast();
    });
  }
  bindPair('dEccN', 'dEcc', v => v, v => v);
  bindPair('dIncN', 'dInc', v => v, v => v);
  bindPair('dTiltN', 'dTilt', v => v, v => v);
  bindPair('dWaterN', 'dWater', v => v / 100, v => v * 100);
  bindPair('dAtmoN', 'dAtmo', sliderFromAtmo, atmoFromSlider);
  bindPair('dMassN', 'dMass',
    v => Math.log10(Math.max(v, 0.003) * ORR.MEARTH),
    v => Math.pow(10, v) / ORR.MEARTH);

  // what would this design be classified as, by the criteria?
  function predictKind(sys, d) {
    if (d.m >= ORR.IGNITION_LIMIT) return d.m < 0.45 ? 'red dwarf' : d.m < 1.5 ? 'star' : 'massive star';
    if (d.m >= ORR.DEUTERIUM_LIMIT) return 'brown dwarf';
    if (!ORR.isStellar(sys.meta[d.pi].kind)) return 'moon';
    if (d.m >= 0.2 * ORR.MJUP) return 'gas giant';
    if (d.m >= 10 * ORR.MEARTH) return 'ice giant';
    if (d.m < ORR.ROUND_MASS) return 'asteroid';
    const qi = d.a * (1 - d.e), Qi = d.a * (1 + d.e);
    for (let k = 0; k < sys.n; k++) {
      if (k === d.pi || sys.m[k] * 3 <= d.m) continue;
      const ek = sys.orbitOf(k);
      if (!ek || !ek.bound || ek.attractor !== d.pi) continue;
      const qk = ek.a * (1 - ek.e), Qk = ek.a * (1 + ek.e);
      if (qi <= Qk && qk <= Qi) return 'dwarf planet';
    }
    return 'planet';
  }

  function fmtP(p) {
    if (!isFinite(p)) return '—';
    if (p < 0.5) return (p * 365.25).toPrecision(3) + ' days';
    if (p < 5000) return p.toPrecision(3) + ' years';
    return Math.round(p).toLocaleString('en-US') + ' years';
  }

  function updateForecast() {
    const sys = ORR.app.sys;
    const d = readDesigner();
    $('dDistOut').textContent = d.a > 0 && d.a < 0.02 ? (d.a * 1.496e8 / 1000).toPrecision(3) + 'k km' : '';

    const pm = sys.m[d.pi], pr = sys.R[d.pi], pname = sys.meta[d.pi].name;
    const rNew = ORR.radiusForMass(d.m);
    const lines = [];
    let blocked = false;
    if (d.a * (1 - d.e) <= (pr + rNew) * 1.5) {
      lines.push(`<span class="bad">too close — that orbit dips into ${pname}!</span>`);
      blocked = true;
    } else {
      const P = 2 * Math.PI * Math.sqrt(Math.pow(d.a, 3) / (ORR.G * (pm + d.m)));
      const kind = predictKind(sys, d);
      lines.push(`will qualify as: <b>${kind}</b>${kind === 'dwarf planet' ? ' (zone not cleared)' : ''}`);
      // moons must live deep inside their planet's Hill sphere or the star steals them
      if (kind === 'moon') {
        const pe = sys.orbitOf(d.pi);
        if (pe && pe.bound && ORR.isStellar(sys.meta[pe.attractor].kind)) {
          const hill = pe.a * Math.cbrt(pm / (3 * sys.m[pe.attractor]));
          const safe = 0.45 * hill;
          if (d.a * (1 + d.e) > safe) {
            lines.push(`<span class="bad">too far — outside ${pname}'s gravitational grip. The star will tear this moon away within orbits. Moons survive within ~${safe.toPrecision(2)} AU here.</span>`);
          }
        }
      }
      if (d.m < 1e-5) lines.push(d.m >= 0.3 * ORR.MEARTH
        ? 'geology: active plates — a volcanic CO₂ thermostat'
        : 'geology: stagnant crust — no climate thermostat');
      lines.push(`<b>${ORR.fmtMass(d.m)}</b> · ${ORR.fmtAtmo(d.atmo)}${d.inc > 90 ? ' · retrograde orbit' : ''}`);
      lines.push(`period <b>${fmtP(P)}</b> around ${pname}`);
      // temperature forecast: distance to each light source, measured from the parent
      if (ORR.isStar(kind)) lines.push(`<b>it will ignite on arrival</b>`);
      else if (kind === 'brown dwarf') lines.push(`faintly glowing with deuterium fusion`);
      else {
        const rT = ORR.radiusForMass(d.m);
        const tidalK = d.a > 0 && d.e > 0
          ? 102 * Math.pow(rT * pm * pm * d.e * d.e / Math.pow(d.a, 6), 0.25)
          : 0;
        const tempAt = (dist) => {
          let F = 0;
          for (let j = 0; j < sys.n; j++) {
            const L = ORR.luminosity(sys.m[j], sys.meta[j].kind, sys.meta[j].age);
            if (!L) continue;
            let dd;
            if (j === d.pi) dd = dist;
            else {
              const dx = sys.x[j] - sys.x[d.pi], dy = sys.y[j] - sys.y[d.pi], dz = sys.z[j] - sys.z[d.pi];
              dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
            }
            F += L / (dd * dd + 1e-20);
          }
          let TK = 278.6 * Math.pow(F + 1e-12, 0.25);
          if (tidalK > 1) TK = Math.pow(TK ** 4 + tidalK ** 4, 0.25); // tidal kneading is real heat
          if (d.m < 1e-5) TK += ORR.greenhouseK(d.atmo, TK);
          return TK - 273.15;
        };
        const Tp = tempAt(d.a * (1 - d.e)), Ta = tempAt(d.a * (1 + d.e));
        const Tmid = (Tp + Ta) / 2;
        const gh = d.m < 1e-5 && d.atmo > 0 ? ` (incl. +${Math.round(ORR.greenhouseK(d.atmo, Tmid + 273.15))} °C greenhouse)` : '';
        const tTxt = Math.abs(Tp - Ta) < 5 ? `<b>~${Math.round(Tmid)} °C</b>` : `<b>${Math.round(Ta)} to ${Math.round(Tp)} °C</b> over its orbit`;
        const giant = kind === 'gas giant' || kind === 'ice giant';
        let fate = '';
        if (d.water > 0 && !giant) {
          fate = Tmid > 80 ? ' — <span class="bad">runaway greenhouse: its water will boil away</span>'
            : Tmid > 40 ? ' — <span class="bad">moist greenhouse: its water will slowly leak to space</span>'
            : Tmid <= 0 ? ' — <span class="bad">ice-albedo cascade: expect a snowball</span>'
            : Tmid <= 8 ? ' — large ice caps, snowball risk'
            : ' — liquid oceans!';
        }
        lines.push(`temperature ${tTxt}${gh}${fate}`);
        if (tidalK > 20) lines.push(`tidal kneading contributes real warmth here (~${Math.round(tidalK)} K worth)`);
        // gas retention: what can this world's gravity actually hold onto?
        if (!giant && d.atmo > 0) {
          const vesc = Math.sqrt(2 * ORR.G * d.m / ORR.radiusForMass(d.m)) * 4.74;
          const holds = t => vesc / (0.157 * Math.sqrt(Math.max(Tmid + 273.15, 30) / ORR.ATMO_MU[t])) >= 6.8;
          const kept = Object.keys(ORR.ATMO_MU).filter(holds).map(k => ORR.ATMO_TYPES[k].split(' ')[0]);
          if (!holds(d.atmoType)) {
            lines.push(`<span class="bad">its ${(ORR.ATMO_TYPES[d.atmoType] || 'air').split(' ')[0]} will escape to space</span>${kept.length ? ` — it could hold: ${kept.join(' · ')}` : ''}`);
          } else if (d.atmoType === 'N2O2') {
            lines.push(`O₂ needs life to persist — without it, this sky rusts back to CO₂`);
          }
        } else if (giant) {
          lines.push(`captures primordial H₂/He from the disk`);
        }
        // habitability outlook
        const comfy = d.water > 0.02 && Tmid > 6 && Tmid <= 38;
        const survivable = d.water > 0.02 && Tmid > 0 && Tmid <= 80;
        const grav = d.m >= 0.05 * ORR.MEARTH;
        const air = d.atmo >= 0.1 && d.atmo <= 20;
        const locked = ORR.isStellar(sys.meta[d.pi].kind) && d.a < 0.5 * Math.cbrt(pm);
        if (giant) {
          lines.push(`outlook: <b style="color:#8291b5">dead world — no solid surface</b>`);
        } else if (comfy && grav && air) {
          const perfect = d.atmoType === 'N2O2' && d.atmo >= 0.3 && d.atmo <= 5 && !locked && d.tilt <= 54 && d.e <= 0.3 && d.m >= 0.25 * ORR.MEARTH;
          lines.push(perfect
            ? `outlook: <b style="color:#8fd6a8">habitable</b>`
            : `outlook: <b style="color:#e8c572">harsh but livable</b>${locked ? ' · the tides will lock it' : ''}`);
        } else if (survivable && grav && air) {
          lines.push(Tmid > 40
            ? `outlook: <b style="color:#e8c572">harsh — a moist greenhouse, slowly drying out</b>`
            : `outlook: <b style="color:#e8c572">harsh — an ice age gripping toward snowball</b>`);
        } else {
          lines.push(`outlook: <b style="color:#ff8a5c">hostile</b>`);
        }
      }
    }
    $('dForecast').innerHTML = lines.join('<br>');
    $('dLaunch').disabled = blocked || !(d.a > 0);
  }

  ['dParent', 'dDist'].forEach(id =>
    $(id).addEventListener('input', updateForecast));

  $('dLaunch').addEventListener('click', () => {
    const sys = ORR.app.sys;
    const d = readDesigner();
    if (!(d.a > 0)) return;
    ui.spawnCount = (ui.spawnCount || 0) + 1;
    const name = d.name || 'Body ' + ui.spawnCount;
    const pB = sys.meta[d.pi];
    // random phase; conic geometry does the rest
    const el = { a: d.a, e: d.e, i: d.inc, L: Math.random() * 360, peri: Math.random() * 360, node: Math.random() * 360 };
    const rel = ORR.elementsToState(el, ORR.G * (sys.m[d.pi] + d.m));
    const b = sys.spawnBody(
      { name, kind: 'planet', m: d.m, r: ORR.radiusForMass(d.m), color: SPAWN_COLORS[ui.spawnCount % SPAWN_COLORS.length], water: d.water, atmo: d.atmo, atmoType: d.atmoType, tilt: d.tilt, rot: d.rot, axisAz: Math.round(Math.random() * 360) },
      {
        x: sys.x[d.pi] + rel.x, y: sys.y[d.pi] + rel.y, z: sys.z[d.pi] + rel.z,
        vx: sys.vx[d.pi] + rel.vx, vy: sys.vy[d.pi] + rel.vy, vz: sys.vz[d.pi] + rel.vz,
      });
    b.warned = d.e > 0.75 ? 2 : d.e > 0.35 ? 1 : 0;
    sys.pushEvent('info', `${name} was placed in orbit around ${pB.name} — it qualifies as a ${b.kind}.`);
    designer.classList.add('hidden');
    ORR.select(b.id);
  });

  $('dThrow').addEventListener('click', () => {
    const d = readDesigner();
    designer.classList.add('hidden');
    ORR.beginPlacement();
    placing.mass = d.m;
    placing.water = d.water;
    placing.atmo = d.atmo;
    placing.atmoType = d.atmoType;
    placing.tilt = d.tilt;
    placing.name = d.name || null;
  });

  $('dCancel').addEventListener('click', () => designer.classList.add('hidden'));

  $('addBtn').addEventListener('click', () => { if (ORR.guardEdit('adding a body')) return; openDesigner(); });

  $('ghostBtn').addEventListener('click', () => { if (ORR.guardEdit('ghosting')) return; ORR.toggleGhosts(); });

  $('newBtn').addEventListener('click', () => {
    if (placing.active) ORR.cancelPlacement();
    designer.classList.add('hidden');
    ORR.clearGhosts();
    ORR.app.sysName = 'sandbox';
    ui.paused = true; syncWarp();
    const sys = new ORR.System();
    sys.addBody({ name: 'Sun', kind: 'star', m: 1, r: 4.6524e-3, color: '#ffd27d' },
      { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 });
    sys.rebuild();
    ORR.app.sys = sys;
    ui.selectedId = null; ui.hoverId = null; ui.spawnCount = 0;
    // a fresh start opens on the fresh view, not wherever the last system was zoomed to
    ORR.cam.followId = null; ORR.cam.tw = null; ORR.cam.cx = 0; ORR.cam.cy = 0; ORR.cam.scale = ORR.startScale();
    $('log').innerHTML = '';
    addLogLine(0, 'info', 'A fresh star and an empty sky. Build something.');
    syncPanel();
  });

  // ---- systems manager: named saves, loading, forking ----
  const SAVES_KEY = 'orrery.saves.v1';
  const systemsPanel = $('systems');

  function readSaves() {
    try { return JSON.parse(localStorage.getItem(SAVES_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeSaves(saves) {
    try { localStorage.setItem(SAVES_KEY, JSON.stringify(saves)); return true; }
    catch (e) { addLogLine(ORR.app.sys.t, 'warn', 'Save failed — browser storage is full. Delete an old system first.'); return false; }
  }

  function snapshotCurrent() {
    const s = ORR.app.sys.serialize();
    s.spawnCount = ui.spawnCount || 0;
    s.cam = { cx: ORR.cam.cx, cy: ORR.cam.cy, scale: ORR.cam.scale };
    return s;
  }

  ORR.saveSystemAs = function (name) {
    name = (name || '').trim();
    if (!name) return false;
    const saves = readSaves();
    saves[name] = { at: Date.now(), n: ORR.app.sys.n, year: Math.floor((ORR.app.sys.epoch === 'zero' ? 0 : ORR.EPOCH_YEAR) + ORR.app.sys.t), locked: !!ORR.app.sys.locked, data: snapshotCurrent() };
    if (!writeSaves(saves)) return false;
    ORR.app.sysName = name;
    ORR.app.sys.pushEvent('info', `Saved as “${name}”.`);
    renderSaveList();
    return true;
  };

  ORR.loadSystem = function (name) {
    const entry = readSaves()[name];
    if (!entry) return false;
    if (placing.active) ORR.cancelPlacement();
    designer.classList.add('hidden');
    ORR.clearGhosts?.();
    ORR.app.sys = ORR.deserialize(entry.data);
    ui.spawnCount = entry.data.spawnCount || 0;
    if (entry.data.cam) { ORR.cam.cx = entry.data.cam.cx; ORR.cam.cy = entry.data.cam.cy; ORR.cam.scale = entry.data.cam.scale; }
    ORR.cam.followId = null;
    ui.selectedId = null; ui.hoverId = null;
    ORR.app.sysName = name;
    ui.paused = true; syncWarp();
    ORR.app.sys.pushEvent('info', `Loaded “${name}”.`);
    syncPanel();
    renderSaveList();
    return true;
  };

  ORR.deleteSystem = function (name) {
    const saves = readSaves();
    delete saves[name];
    writeSaves(saves);
    renderSaveList();
  };

  ORR.forkSystem = function () {
    const base = ORR.app.sysName || 'system';
    const saves = readSaves();
    let name = `${base} @ ${fmtDate(ORR.app.sys.t)}`;
    let k = 2;
    while (saves[name]) name = `${base} @ ${fmtDate(ORR.app.sys.t)} (${k++})`;
    saves[name] = { at: Date.now(), n: ORR.app.sys.n, year: Math.floor((ORR.app.sys.epoch === 'zero' ? 0 : ORR.EPOCH_YEAR) + ORR.app.sys.t), locked: !!ORR.app.sys.locked, data: snapshotCurrent() };
    if (!writeSaves(saves)) return;
    ORR.app.sys.pushEvent('info', `Forked. “${name}” is frozen safe — this live one is now the experiment.`);
    renderSaveList();
  };

  // ---- carry your saved systems between devices (Mac <-> iPad) ----
  // localStorage never syncs across devices, so these move a bundle by hand:
  // Universal Clipboard (copy here, paste there) or a downloaded file.
  ORR.exportSavesString = function () {
    return JSON.stringify({ orrery: 'saves', v: 1, exportedAt: Date.now(), saves: readSaves() });
  };
  // merge an exported bundle into local saves; returns {added, updated} or null
  ORR.importSavesString = function (str) {
    let obj;
    try { obj = JSON.parse(str); } catch (e) { return null; }
    const incoming = obj && obj.saves && typeof obj.saves === 'object' ? obj.saves
      : (obj && typeof obj === 'object' && !obj.saves ? obj : null); // tolerate a bare dict
    if (!incoming) return null;
    const saves = readSaves();
    let added = 0, updated = 0;
    for (const name in incoming) {
      const e = incoming[name];
      if (!e || !e.data) continue; // must look like a real save entry
      if (name in saves) updated++; else added++;
      saves[name] = e;
    }
    if (!writeSaves(saves)) return null;
    renderSaveList();
    return { added, updated };
  };

  async function copySaves() {
    const names = Object.keys(readSaves());
    if (!names.length) { addLogLine(ORR.app.sys.t, 'info', 'No saved systems to copy yet — save one first.'); return; }
    try {
      await navigator.clipboard.writeText(ORR.exportSavesString());
      addLogLine(ORR.app.sys.t, 'info', `Copied ${names.length} system${names.length > 1 ? 's' : ''} to the clipboard — paste them on your other device.`);
    } catch (e) {
      addLogLine(ORR.app.sys.t, 'warn', 'Clipboard blocked — use “export file” instead.');
    }
  }
  async function pasteSaves() {
    let text;
    try { text = await navigator.clipboard.readText(); }
    catch (e) { addLogLine(ORR.app.sys.t, 'warn', 'Could not read the clipboard — use “import file” instead.'); return; }
    const r = ORR.importSavesString(text);
    if (!r) { addLogLine(ORR.app.sys.t, 'warn', "That clipboard didn't hold Orrery systems."); return; }
    addLogLine(ORR.app.sys.t, 'info', `Merged in ${r.added} new and ${r.updated} updated system${r.added + r.updated === 1 ? '' : 's'}.`);
  }
  function exportFile() {
    const blob = new Blob([ORR.exportSavesString()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'orrery-systems.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    addLogLine(ORR.app.sys.t, 'info', 'Exported your systems — save it to iCloud Drive to reach it from any device.');
  }

  function renderSaveList() {
    $('sCurrent').textContent = (ORR.app.sysName || 'unsaved') + (ORR.app.sys.locked ? ' · locked' : '');
    const saves = readSaves();
    const names = Object.keys(saves).sort((a, b) => saves[b].at - saves[a].at);
    $('sList').innerHTML = names.length ? '' : '<div class="fusion-hint">no saved systems yet</div>';
    for (const name of names) {
      const e = saves[name];
      const row = document.createElement('div');
      row.className = 'srow';
      const info = document.createElement('div');
      info.className = 'sinfo';
      info.innerHTML = `<b></b><span>${e.n} bodies · year ${e.year >= 10000 ? e.year.toLocaleString('en-US') : e.year} · ${new Date(e.at).toLocaleDateString()}${e.locked ? ' · locked' : ''}</span>`;
      info.querySelector('b').textContent = name;
      const loadB = document.createElement('button');
      loadB.textContent = 'load';
      loadB.addEventListener('click', () => ORR.loadSystem(name));
      const delB = document.createElement('button');
      delB.className = 'sdel';
      delB.textContent = '×';
      delB.title = 'delete this save';
      delB.addEventListener('click', () => ORR.deleteSystem(name));
      row.append(info, loadB, delB);
      $('sList').append(row);
    }
  }

  // ---- bodies inventory: everything in the system, sorted by orbit ----
  const bodiesPanel = $('bodies');
  let bodiesTick = 0;
  ui.bodiesFilter = 'all';
  const bodyBucket = k => ORR.isStellar(k) ? 'stars'
    : (k === 'planet' || k === 'gas giant' || k === 'ice giant') ? 'planets'
    : k === 'moon' ? 'moons'
    : 'small'; // dwarf planets, asteroids, comets
  // distances in units that fit: moons speak kilometers, orbits speak AU
  const fmtDistSmart = (a, nested) => {
    if (nested) {
      const km = a * 1.496e8;
      return km >= 1e6 ? +(km / 1e6).toPrecision(2) + 'M km' : Math.round(km / 1000) + 'k km';
    }
    return a >= 1 ? +a.toPrecision(3) + ' AU' : +a.toFixed(3) + ' AU';
  };
  function renderBodies() {
    const sys = ORR.app.sys;
    let s0 = 0;
    for (let j = 1; j < sys.n; j++) if (sys.m[j] > sys.m[s0]) s0 = j;
    const rows = [];
    for (let i = 0; i < sys.n; i++) {
      const b = sys.meta[i];
      const el = sys.orbitOf(i);
      let dStar = Math.hypot(sys.x[i] - sys.x[s0], sys.y[i] - sys.y[s0], sys.z[i] - sys.z[s0]);
      let isMoonOf = false;
      if (el && el.bound && !ORR.isStellar(sys.meta[el.attractor].kind)) {
        // moons file in right after their planet
        const pj = el.attractor;
        dStar = Math.hypot(sys.x[pj] - sys.x[s0], sys.y[pj] - sys.y[s0], sys.z[pj] - sys.z[s0]) + 1e-7 * (i + 1);
        isMoonOf = true;
      }
      const minor = b.kind === 'comet' || b.kind === 'asteroid'; // transient swarm — keep it off the main list
      rows.push({ b, i, a: el && el.bound ? el.a : 1e9, d: ORR.isStellar(b.kind) ? -1 : dStar, nested: isMoonOf, minor });
    }
    // real bodies (planets + their moons) stay on top, ordered outward from the star;
    // comets and asteroids sink below in STABLE creation order, so their restless motion
    // never reshuffles the real bodies above them
    rows.sort((p, q) => (p.minor - q.minor) || (p.minor ? p.b.id - q.b.id : p.d - q.d));
    const f = ui.bodiesFilter;
    const shown = f === 'all' ? rows : rows.filter(r => bodyBucket(r.b.kind) === f);
    $('bCount').textContent = (f === 'all' ? `${sys.n} bodies` : `${shown.length} of ${sys.n} bodies`) +
      (sys.particles && sys.particles.n ? ` · ${sys.particles.n} ${sys.isHatchery ? 'crumbs of disk' : 'belt rocks'}` : '');
    $('bList').innerHTML = '';
    for (const r of shown) {
      const row = document.createElement('div');
      row.className = 'brow';
      const dot = document.createElement('span');
      dot.className = 'bdot';
      dot.style.background = r.b.color;
      const nm = document.createElement('span');
      nm.className = 'bname';
      nm.textContent = (f === 'all' && r.nested ? '\u2003\u21b3 ' : '') + r.b.name;
      const meta = document.createElement('span');
      meta.className = 'bmeta';
      meta.textContent = r.a >= 0 && r.a < 1e8 ? fmtDistSmart(r.a, r.nested) : '\u2014';
      row.append(dot, nm, meta);
      row.addEventListener('click', () => {
        ORR.select(r.b.id);
        ORR.flyToBody(r.b.id); // smoothly pan + zoom to it, then follow
      });
      $('bList').append(row);
    }
  }
  document.querySelectorAll('#bFilters .bfil').forEach(btn => btn.addEventListener('click', () => {
    ui.bodiesFilter = btn.dataset.f;
    document.querySelectorAll('#bFilters .bfil').forEach(x => x.classList.toggle('on', x === btn));
    renderBodies();
  }));
  $('bodiesBtn').addEventListener('click', () => {
    bodiesPanel.classList.toggle('hidden');
    if (!bodiesPanel.classList.contains('hidden')) {
      $('logbook').classList.add('hidden'); // same corner of the screen — one at a time
      systemsPanel.classList.add('hidden');
      designer.classList.add('hidden');
      $('editor').classList.add('hidden');
      renderBodies();
    }
  });
  ORR.refreshBodies = function (now) {
    if (bodiesPanel.classList.contains('hidden')) return;
    if (now - bodiesTick < 1000) return;
    bodiesTick = now;
    renderBodies();
  };

  // ---- logbook: the toasts fade on purpose; the logbook keeps every line ----
  // Reads the system's chronicle (the same memory the per-body stories use; the last 1,500
  // events, 600 of them saved with the system). Newest first, filterable, repeats stacked.
  const logbook = $('logbook');
  ui.logFilter = 'all';
  const LB_VISITOR = /interstellar|passing through|has passed\./;
  const LB_FILTERS = {
    all: () => true,
    major: ev => ev.major,
    worlds: ev => ev.kind === 'climate' || ev.kind === 'world',
    stars: ev => ev.kind === 'star',
    // (older saves logged a visitor's goodbye as an ejection — keep those out of impacts too)
    impacts: ev => (ev.kind === 'collision' || ev.kind === 'moon' || ev.kind === 'eject') && !LB_VISITOR.test(ev.text),
    visitors: ev => LB_VISITOR.test(ev.text),
    warn: ev => ev.kind === 'warn',
  };
  let lbSeen = null, lbSeenLen = -1, lbTick = 0;
  // the body a line is about, if it still exists — longest matching name wins, so
  // "Kepler-16 b" beats "Kepler-16" and "Embryo XII" beats "Embryo I"
  function lbSubject(text) {
    const sys = ORR.app.sys;
    let best = null;
    for (const b of sys.meta) if ((!best || b.name.length > best.name.length) && ORR.mentions(text, b.name)) best = b;
    return best;
  }
  function renderLogbook() {
    const sys = ORR.app.sys, all = sys.chronicle || [];
    const keep = LB_FILTERS[ui.logFilter] || LB_FILTERS.all;
    // newest first; a run of the identical line (routine visitors, a wobbling orbit) stacks
    const rows = [];
    for (let k = all.length - 1; k >= 0; k--) {
      const ev = all[k];
      if (!keep(ev)) continue;
      const last = rows[rows.length - 1];
      if (last && last.ev.text === ev.text) { last.n++; continue; }
      rows.push({ ev, n: 1 });
    }
    const shown = rows.reduce((s, r) => s + r.n, 0);
    $('lbCount').textContent = (ui.logFilter === 'all' ? `${all.length} events` : `${shown} of ${all.length} events`) + ' · newest first';
    const list = $('lbList');
    list.innerHTML = '';
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'lbempty';
      empty.textContent = all.length ? 'Nothing of this kind has happened yet.' : 'Nothing has happened yet. Give it time.';
      list.append(empty);
    }
    for (const r of rows) {
      const row = document.createElement('div');
      row.className = 'lbrow ' + r.ev.kind + (r.ev.major ? ' major' : '');
      const when = document.createElement('span');
      when.className = 'lt';
      when.textContent = fmtDate(r.ev.t);
      row.append(when, document.createTextNode(r.ev.text)); // text, never markup — names are user-chosen
      if (r.n > 1) { const x = document.createElement('span'); x.className = 'lx'; x.textContent = '×' + r.n; row.append(x); }
      const who = lbSubject(r.ev.text);
      if (who) {
        row.classList.add('go');
        row.title = `show ${who.name}`;
        row.addEventListener('click', () => { ORR.select(who.id); ORR.flyToBody(who.id); });
      }
      list.append(row);
    }
    lbSeen = all[all.length - 1] || null; lbSeenLen = all.length;
  }
  function openLogbook() {
    bodiesPanel.classList.add('hidden');
    systemsPanel.classList.add('hidden');
    designer.classList.add('hidden');
    $('editor').classList.add('hidden');
    logbook.classList.remove('hidden');
    $('lbList').scrollTop = 0;
    renderLogbook();
  }
  ORR.toggleLogbook = () => { if (logbook.classList.contains('hidden')) openLogbook(); else logbook.classList.add('hidden'); };
  document.querySelectorAll('#lbFilters .bfil').forEach(btn => btn.addEventListener('click', () => {
    ui.logFilter = btn.dataset.f;
    document.querySelectorAll('#lbFilters .bfil').forEach(x => x.classList.toggle('on', x === btn));
    $('lbList').scrollTop = 0;
    renderLogbook();
  }));
  // a toast you just missed is one click away: clicking any toast opens the logbook
  $('log').addEventListener('click', () => openLogbook());
  ORR.refreshLogbook = function (now) {
    if (logbook.classList.contains('hidden')) return;
    if (now - lbTick < 500) return;
    lbTick = now;
    const all = ORR.app.sys.chronicle || [];
    if (all[all.length - 1] === lbSeen && all.length === lbSeenLen) return; // nothing new
    if ($('lbList').scrollTop > 4) return; // reading older lines — don't yank the list from under you
    renderLogbook();
  };

  // ---- profile tabs: chapters instead of a scroll of parchment ----
  document.querySelectorAll('.ptab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.ptab').forEach(t => t.classList.remove('on'));
      document.querySelectorAll('.tabpane').forEach(p => p.classList.add('hidden'));
      tab.classList.add('on');
      $(tab.dataset.pane).classList.remove('hidden');
    });
  });
  function activateTab(pane) {
    document.querySelectorAll('.ptab').forEach(t => t.classList.toggle('on', t.dataset.pane === pane));
    document.querySelectorAll('.tabpane').forEach(p => p.classList.toggle('hidden', p.id !== pane));
  }

  // ---- the wordmark is home: one click, straight to the title ----
  $('brand').addEventListener('click', () => ORR.showTitle && ORR.showTitle());
  ORR.readSaves = readSaves; // the title's saves sub-menu reads these
  // toggling the pause-at-events setting keeps the options menu open (so you see it flip)
  $('apLabel').addEventListener('click', e => e.stopPropagation());

  // ---- edit dropdown: the home for every way you change the system ----
  const editMenu = $('editMenu'), editBtn = $('editMenuBtn');
  const closeEdit = () => editMenu.classList.add('hidden');
  editBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (editMenu.classList.contains('hidden')) { // anchor it under the button before showing
      $('emGhosts').textContent = (ORR.app.ghosts && ORR.app.ghosts.length) ? 'hide ghosts' : 'ghosts';
      const r = editBtn.getBoundingClientRect(), tr = $('topbar').getBoundingClientRect();
      editMenu.style.left = (r.left - tr.left) + 'px';
    }
    editMenu.classList.toggle('hidden');
  });
  // every action in the edit menu passes the seal gate — a sealed system refuses them all
  $('emBody').addEventListener('click', () => { closeEdit(); if (ORR.guardEdit('adding a body')) return; $('addBtn').click(); });
  $('emGhosts').addEventListener('click', () => { closeEdit(); if (ORR.guardEdit('ghosting')) return; $('ghostBtn').click(); });
  $('emBelt').addEventListener('click', () => {
    closeEdit();
    if (ORR.guardEdit('adding a belt')) return;
    // with a body selected, the belt goes out at THAT body's orbit — anywhere you like.
    // Nothing selected: the classic main-belt zone. Physics decides if it lasts either way.
    const sys = ORR.app.sys, opts = {};
    const si = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (si >= 0 && !ORR.isStellar(sys.meta[si].kind)) {
      const el = sys.orbitOf(si);
      // use the distance to the STAR (a moon's own orbit is around its planet — climb to the planet)
      let ref = si;
      if (el && el.bound && !ORR.isStellar(sys.meta[el.attractor].kind)) ref = el.attractor;
      const er = sys.orbitOf(ref);
      if (er && er.bound && er.a > 0) { opts.aAU = er.a; opts.near = sys.meta[ref].name; }
    }
    const n = sys.addBelt(opts);
    if (!n) showToast('a belt needs a star to ring');
  });
  $('emShower').addEventListener('click', () => {
    closeEdit();
    if (ORR.guardEdit('a comet shower')) return;
    const n = ORR.app.sys.cometShower();
    if (!n) showToast('a comet shower needs a star to fall toward');
  });
  $('emFlyby').addEventListener('click', () => {
    closeEdit();
    if (ORR.guardEdit('a stellar flyby')) return;
    const b = ORR.app.sys.stellarFlyby();
    if (!b) showToast('a flyby needs a star to pass');
  });
  document.addEventListener('click', e => {
    if (!editMenu.classList.contains('hidden') && !editMenu.contains(e.target) && e.target !== editBtn) closeEdit();
  });

  // ---- options dropdown: what you SEE (view toggles + framing), not what you change ----
  const optionsMenu = $('optionsMenu'), optionsBtn = $('optionsMenuBtn');
  const closeOptions = () => optionsMenu.classList.add('hidden');
  optionsBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (optionsMenu.classList.contains('hidden')) {
      $('optOrbits').checked = ui.showOrbits !== false; // reflect current state on open
      $('optLabels').checked = ui.showLabels !== false;
      $('optDeepWarp').checked = !!ui.deepWarp;
      const r = optionsBtn.getBoundingClientRect(), tr = $('topbar').getBoundingClientRect();
      optionsMenu.style.left = (r.left - tr.left) + 'px';
    }
    optionsMenu.classList.toggle('hidden');
  });
  $('optOrbits').addEventListener('change', e => { ui.showOrbits = e.target.checked; });
  $('optLabels').addEventListener('change', e => {
    ui.showLabels = e.target.checked;
    const lc = $('labelsChk'); if (lc) lc.checked = e.target.checked; // keep the bodies-panel checkbox in sync
  });
  $('optDeepWarp').addEventListener('change', e => {
    ui.deepWarp = e.target.checked;
    $('warpSlider').max = ui.deepWarp ? 8 : 6; // unlock / relock 1000 & 10,000 yr/s
    if (!ui.deepWarp && ui.warpIdx > 6) { ui.warpIdx = 6; syncWarp(); } // snap back into the honest range
    if (ui.deepWarp) ORR.app.sys.pushEvent('info', 'Deep-time warp unlocked. Above 100 yr/s the asteroid belt and Jupiter’s Trojans ride approximate rails to keep up — they drift from their true places until you slow back below 100.');
  });
  $('optFrame').addEventListener('click', () => { closeOptions(); ORR.frameSystem(); });
  $('optLog').addEventListener('click', () => { closeOptions(); ORR.toggleLogbook(); });
  $('optCinema').addEventListener('click', () => { closeOptions(); $('cinemaBtn').click(); });
  $('optHelp').addEventListener('click', () => { closeOptions(); $('helpBtn').click(); });
  document.addEventListener('click', e => {
    if (!optionsMenu.classList.contains('hidden') && !optionsMenu.contains(e.target) && e.target !== optionsBtn) closeOptions();
  });

  $('helpBtn').addEventListener('click', () => $('help').classList.toggle('hidden'));

  // every panel's corner × closes it (Esc does too); the profile closes by deselecting
  document.querySelectorAll('.paneClose').forEach(btn => btn.addEventListener('click', () => {
    const pane = btn.closest('#editor, #systems, #designer, #panel, #bodies, #logbook, #help');
    if (!pane) return;
    if (pane.id === 'panel') ORR.select(null); else pane.classList.add('hidden');
  }));

  $('sysBtn').addEventListener('click', () => {
    systemsPanel.classList.toggle('hidden');
    if (!systemsPanel.classList.contains('hidden')) {
      designer.classList.add('hidden');
      $('bodies').classList.add('hidden');
      $('logbook').classList.add('hidden');
      $('editor').classList.add('hidden');
      $('sName').value = ORR.app.sysName && ORR.app.sysName !== 'unsaved' ? ORR.app.sysName : '';
      renderSaveList();
      setTimeout(() => $('sName').focus(), 30); // land in the name field, ready to save
    }
  });
  // ---- quick save: a save button that actually just saves ----
  function showToast(msg) {
    const t = $('toast');
    t.textContent = msg; t.classList.remove('hidden');
    requestAnimationFrame(() => t.classList.add('show'));
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      t.classList.remove('show');
      setTimeout(() => t.classList.add('hidden'), 300);
    }, 1500);
  }
  function openSavePrompt() {
    const cur = ORR.app.sysName;
    $('savePromptInput').value = (cur && cur !== 'unsaved') ? cur : ''; // prefill preset name, editable
    $('savePrompt').classList.remove('hidden');
    setTimeout(() => { const i = $('savePromptInput'); i.focus(); i.select(); }, 20);
  }
  function commitSavePrompt() {
    const name = $('savePromptInput').value.trim();
    if (!name) return;
    if (ORR.saveSystemAs(name)) { $('savePrompt').classList.add('hidden'); showToast('saved'); }
  }
  $('savePromptOk').addEventListener('click', commitSavePrompt);
  $('savePromptCancel').addEventListener('click', () => $('savePrompt').classList.add('hidden'));
  $('savePromptFork').addEventListener('click', () => { ORR.forkSystem(); $('savePrompt').classList.add('hidden'); showToast('copy saved'); });
  $('savePromptInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commitSavePrompt(); }
    if (e.key === 'Escape') $('savePrompt').classList.add('hidden');
  });
  // already-saved systems save in one click; anything you haven't saved yet
  // (a fresh preset included) asks for a name the first time
  ORR.quickSave = function () {
    const name = ORR.app.sysName;
    const alreadySaved = name && name !== 'unsaved' && readSaves()[name];
    if (alreadySaved) { if (ORR.saveSystemAs(name)) showToast('saved'); }
    else openSavePrompt();
  };
  $('sysOpenBtn').addEventListener('click', () => ORR.quickSave());
  ORR.openSave = () => ORR.quickSave(); // ⌘/Ctrl+S
  ORR.loadBinaryHatch = function () {
    if (placing.active) ORR.cancelPlacement();
    designer.classList.add('hidden');
    ORR.clearGhosts?.();
    ORR.app.sys = ORR.createBinaryDisk();
    ORR.app.sysName = 'twin nursery';
    ui.selectedId = null; ui.hoverId = null; ui.spawnCount = 0;
    ORR.cam.followId = null; ORR.cam.tw = null; ORR.cam.cx = 0; ORR.cam.cy = 0;
    ORR.cam.scale = Math.min(window.innerWidth, window.innerHeight) / 18; // frame the whole disk
    ui.warpIdx = 6; ui.paused = true; syncWarp(); // 100 yr/s queued up — press play when ready
    $('log').innerHTML = '';
    systemsPanel.classList.add('hidden');
    syncPanel();
    renderSaveList();
  };

  $('sHatch').addEventListener('click', () => {
    if (placing.active) ORR.cancelPlacement();
    designer.classList.add('hidden');
    ORR.clearGhosts?.();
    ORR.app.sys = ORR.createDisk();
    ORR.app.sysName = 'hatchery';
    ui.selectedId = null; ui.hoverId = null; ui.spawnCount = 0;
    ORR.cam.followId = null; ORR.cam.tw = null; ORR.cam.cx = 0; ORR.cam.cy = 0;
    ORR.cam.scale = Math.min(window.innerWidth, window.innerHeight) / 18; // frame the whole disk
    ui.warpIdx = 6; ui.paused = true; syncWarp(); // 100 yr/s queued up — press play when ready
    $('log').innerHTML = '';
    systemsPanel.classList.add('hidden');
    syncPanel();
    renderSaveList();
  });

  $('sSave').addEventListener('click', () => ORR.saveSystemAs($('sName').value));
  $('sName').addEventListener('keydown', e => { if (e.key === 'Enter') ORR.saveSystemAs($('sName').value); });
  $('sFork').addEventListener('click', () => ORR.forkSystem());
  $('sCopy').addEventListener('click', copySaves);
  $('sPaste').addEventListener('click', pasteSaves);
  $('sExport').addEventListener('click', exportFile);
  $('sImport').addEventListener('click', () => $('sFile').click());
  $('sFile').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      const r = ORR.importSavesString(String(reader.result));
      addLogLine(ORR.app.sys.t, r ? 'info' : 'warn',
        r ? `Imported ${r.added} new and ${r.updated} updated system${r.added + r.updated === 1 ? '' : 's'}.`
          : "That file didn't hold Orrery systems.");
    };
    reader.readAsText(f);
    e.target.value = '';
  });

  // ---- warp / pause / reset ----
  $('warpSlider').addEventListener('input', e => {
    // the slider sets SPEED only — it no longer force-starts a paused sim.
    // adjust the speed while paused, look around, then press play when ready.
    ui.warpIdx = +e.target.value;
    // real time looks frozen because it IS — say so once, so it reads as wonder, not a bug
    if (ui.warpIdx === 0 && !ui._realTimeSeen) {
      ui._realTimeSeen = true;
      ORR.app.sys.pushEvent('info', 'Real time — one second here is one second out there. Nothing seems to move because, at this speed, nothing does.');
    }
    syncWarp();
  });
  $('pauseBtn').addEventListener('click', togglePause);
  $('resetBtn').addEventListener('click', () => {
    if (placing.active) ORR.cancelPlacement();
    designer.classList.add('hidden');
    ORR.app.sysName = 'solar system';
    ORR.app.reset();
    ui.paused = true; syncWarp();
    ui.selectedId = null; ui.hoverId = null; ui.spawnCount = 0;
    // a fresh start opens on the fresh view, not wherever the last system was zoomed to
    ORR.cam.followId = null; ORR.cam.tw = null; ORR.cam.cx = 0; ORR.cam.cy = 0; ORR.cam.scale = ORR.startScale();
    $('log').innerHTML = '';
    addLogLine(0, 'info', 'Simulation reset to January 2000.');
    syncPanel();
  });
  // TRAPPIST-1: seven real worlds, one small angry star
  ORR.loadKepler16 = function () {
    if (placing.active) ORR.cancelPlacement();
    designer.classList.add('hidden');
    ORR.app.sysName = 'Kepler-16';
    ORR.app.sys = ORR.createKepler16();
    ORR.clearGhosts();
    ui.paused = true; syncWarp();
    ui.selectedId = null; ui.hoverId = null; ui.spawnCount = 0;
    ORR.cam.followId = null; ORR.cam.tw = null; ORR.cam.cx = 0; ORR.cam.cy = 0;
    ORR.cam.scale = Math.min(window.innerWidth, window.innerHeight) / 1.8; // both suns and the world that circles them
    $('log').innerHTML = '';
    addLogLine(0, 'info', 'Kepler-16: two suns, a 41-day orbit — and one world that answers to both.');
    syncPanel();
  };

  ORR.loadTrappist = function () {
    if (placing.active) ORR.cancelPlacement();
    designer.classList.add('hidden');
    ORR.app.sysName = 'TRAPPIST-1';
    ORR.app.sys = ORR.createTrappist1();
    ORR.clearGhosts();
    ui.paused = true; syncWarp();
    ui.selectedId = null; ui.hoverId = null; ui.spawnCount = 0;
    ORR.cam.followId = null; ORR.cam.tw = null; ORR.cam.cx = 0; ORR.cam.cy = 0;
    ORR.cam.scale = Math.min(window.innerWidth, window.innerHeight) / 0.16; // a tiny kingdom
    $('log').innerHTML = '';
    addLogLine(0, 'info', 'TRAPPIST-1 — seven worlds, forty light-years from home.');
    syncPanel();
  };

  $('labelsChk').addEventListener('input', e => { ui.showLabels = e.target.checked; });
  try { $('autoPause').checked = localStorage.getItem('orrery.autopause') !== '0'; } catch (e) { }
  $('autoPause').addEventListener('input', e => {
    try { localStorage.setItem('orrery.autopause', e.target.checked ? '1' : '0'); } catch (err) { }
  });

  // cinema mode: everything fades, the universe stays. Moving the mouse ends it.
  let cinemaAt = 0;
  function enterCinema() {
    document.body.classList.add('cinema');
    cinemaAt = performance.now();
  }
  function exitCinema() {
    document.body.classList.remove('cinema');
  }
  $('cinemaBtn').addEventListener('click', enterCinema);
  window.addEventListener('mousemove', () => {
    // a short grace period so the entering click's own jitter doesn't bounce us straight out
    if (document.body.classList.contains('cinema') && performance.now() - cinemaAt > 700) exitCinema();
  });

  window.addEventListener('keydown', e => {
    if (e.code === 'KeyS' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      ORR.openSave();
      return;
    }
    if (e.code === 'KeyZ' && (e.metaKey || e.ctrlKey) && !['pName', 'dName', 'sName'].includes(e.target.id)) {
      e.preventDefault();
      ORR.undo();
      return;
    }
    if (e.code === 'KeyL' && !e.metaKey && !e.ctrlKey && e.target.tagName !== 'INPUT') {
      ORR.toggleLogbook();
      return;
    }
    if (e.code === 'KeyF' && e.target.tagName !== 'INPUT') {
      if (document.body.classList.contains('cinema')) exitCinema(); else enterCinema();
      return;
    }
    if (e.code === 'Escape' && !$('savePrompt').classList.contains('hidden')) { $('savePrompt').classList.add('hidden'); return; }
    if (e.code === 'Escape' && !editMenu.classList.contains('hidden')) { closeEdit(); return; }
    if (e.code === 'Escape' && !optionsMenu.classList.contains('hidden')) { closeOptions(); return; }
    if (e.code === 'Escape' && document.body.classList.contains('cinema')) { exitCinema(); return; }
    if (e.code === 'Escape' && !$('editor').classList.contains('hidden')) { $('editor').classList.add('hidden'); return; }
    if (e.code === 'Escape' && !$('bodies').classList.contains('hidden')) { $('bodies').classList.add('hidden'); return; }
    if (e.code === 'Escape' && !$('logbook').classList.contains('hidden')) { $('logbook').classList.add('hidden'); return; }
    if (e.code === 'Escape' && !$('help').classList.contains('hidden')) { $('help').classList.add('hidden'); return; }
    if (e.code === 'Escape' && !systemsPanel.classList.contains('hidden')) { systemsPanel.classList.add('hidden'); return; }
    if (e.code === 'Escape' && !designer.classList.contains('hidden')) { designer.classList.add('hidden'); return; }
    if (e.code === 'Escape' && placing.active) { ORR.cancelPlacement(); return; }
    if (e.code === 'Space' && e.target.tagName !== 'INPUT') {
      e.preventDefault();
      togglePause();
    }
  });

  // editor mode is a FROZEN moment: you arrange the sky, then time begins when you seal.
  // Otherwise your initial conditions would quietly evolve out from under you while you build.
  function inEditorMode() { const s = ORR.app && ORR.app.sys; return !!(s && s.vowed && !s.locked); }
  function togglePause() {
    if (ui.paused && inEditorMode()) { showToast('time is held while you build — leave editor mode to begin'); return; }
    ui.paused = !ui.paused; syncWarp();
  }
  function syncWarp() {
    if (!ui.paused && inEditorMode()) ui.paused = true; // no path may run time during the build
    $('pauseBtn').textContent = ui.paused ? '▶' : '‖';
    $('warpSlider').value = ui.warpIdx;
    // always show the set speed, so you know what pressing play will do
    $('warpLabel').textContent = ui.paused ? 'paused · ' + ORR.WARPS[ui.warpIdx].label : ORR.WARPS[ui.warpIdx].label;
  }

  // ---- body panel ----
  const panel = $('panel');
  ORR.select = function (id) {
    ui.selectedId = id;
    ui._spinPhase = 0; ui._spinId = id; ui._spinAt = null; ui._spinDrawAt = 0; // fresh rotation for the new face
    syncPanel();
  };

  function syncPanel() {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    const b = sys.meta[i];
    if (document.activeElement !== $('pName')) $('pName').value = b.name;
    $('pType').textContent = ORR.isStar(b.kind) && !b.remnant ? ORR.spectralName(b.m, b.age) : b.kind;
    $('pType').className = 'ptype ' + (ORR.isStar(b.kind) ? 'star' : b.kind === 'brown dwarf' ? 'bd' : '');
    $('massSlider').value = Math.log10(b.m);
    $('followBtn').classList.toggle('off', ORR.cam.followId !== b.id);
    refreshPanelNumbers();
  }

  // compound values: the number holds the rail, the phrase gets its own line
  const rail = (main, sub) => sub ? `${main}<span class="vsub">${sub}</span>` : main;

  function refreshPanelNumbers() {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) {
      if (ui.selectedId != null) { // the selected body no longer exists — close its page
        ui.selectedId = null;
        panel.classList.add('hidden');
        $('editor').classList.add('hidden');
      }
      return;
    }
    const b = sys.meta[i];
    $('editBtn').style.display = sys.locked ? 'none' : '';
    $('removeBtn').style.display = sys.locked ? 'none' : '';
    // the portrait repaints only when the face itself changes
    const pk = [b.id, b.kind, b.color, b.waterState, (b.iceFrac || 0).toFixed(2), (b.water || 0).toFixed(2),
      ((b.atmo || 0) + (b.co2 || 0)).toFixed(2), b.atmoType, Math.round(sys.tempOf(i) / 8), b.life || '',
      b.rings ? b.rings.length : 0, Math.round(b.tilt || 0), b.m.toExponential(2),
      b.scars ? b.scars.length : 0, (sys.dustNow ? sys.dustNow(b) : 0).toFixed(2), (sys.auroraOf ? sys.auroraOf(i) : 0).toFixed(2), (sys.flareBoost ? sys.flareBoost(i) : 0).toFixed(2), Math.round((sys.activityOf ? sys.activityOf(i) : 0) * 20)].join('|'); // a fresh scar, a settling veil, a waking/dying aurora, or a flare repaints|'); // a fresh scar or a settling veil repaints
    if (pk !== ui._portraitKey) { ui._portraitKey = pk; ORR.drawPortrait(sys, i, $('portrait'), ui._spinPhase || 0); }
    $('pType').textContent = ORR.isStar(b.kind) && !b.remnant ? ORR.spectralName(b.m, b.age) : b.kind;
    $('pType').className = 'ptype ' + (ORR.isStar(b.kind) ? 'star' : b.kind === 'brown dwarf' ? 'bd' : '');
    $('massReadout').textContent = ORR.fmtMass(b.m);
    // every body gets its story — stars most of all (ignitions, supernovae...)
    // only the milestones make the biography — the momentary weather (a moist
    // greenhouse, a passing ice age) fades with its toast and is never recorded
    const tale = sys.chronicle.filter(ev => ev.major && ORR.mentions(ev.text, b.name)).slice(-6).reverse();
    const loreHtml = b.lore ? `<div class="lore">${b.lore}</div>` : '';
    $('storyList').innerHTML = loreHtml + (tale.length
      ? tale.map(ev => `<div>${fmtDate(ev.t)} — ${ev.text}</div>`).join('')
      : (b.lore ? '<div class="fusion-hint">…and under your watch: nothing yet.</div>'
                : 'no news is good news — nothing has happened to it yet'));

    // family: who orbits this body, and does it wear a ring?
    const kids = [];
    for (let k = 0; !ORR.isStellar(b.kind) && k < sys.n; k++) {
      if (k === i) continue;
      const ek = sys.orbitOf(k);
      if (ek && ek.bound && ek.attractor === i && !ORR.isStellar(sys.meta[k].kind)) kids.push(sys.meta[k]);
    }
    if (kids.length) {
      $('moonsRow').style.display = '';
      $('moonsList').innerHTML = '';
      kids.slice(0, 8).forEach((kb, idx) => {
        const s = document.createElement('span');
        s.textContent = kb.name + (idx < Math.min(kids.length, 8) - 1 ? ' · ' : '');
        s.addEventListener('click', () => ORR.select(kb.id));
        $('moonsList').append(s);
      });
      if (kids.length > 8) $('moonsList').append(document.createTextNode(` +${kids.length - 8} more`));
    } else {
      $('moonsRow').style.display = 'none';
    }
    if (b.rings && b.rings.length) {
      $('ringsRow').style.display = '';
      const mats = [...new Set(b.rings.map(rg => rg.made || 'debris'))].join(' · ');
      $('ringsVal').innerHTML = rail(mats, b.rings.length > 1 ? b.rings.length + ' bands' : '');
    } else {
      $('ringsRow').style.display = 'none';
    }

    // stars weigh in suns, everything else in Earths — the number box follows
    const stellarMass = ORR.isStellar(b.kind);
    $('pmassLabel').textContent = stellarMass ? 'mass · suns' : 'mass · Earths';
    if (document.activeElement !== $('pmassN')) {
      $('pmassN').value = stellarMass ? +b.m.toPrecision(4) : +(b.m / ORR.MEARTH).toPrecision(4);
      $('pmassN').title = stellarMass ? 'mass in suns' : 'mass in Earth masses';
    }
    $('radiusReadout').textContent = (b.r * 1.496e8).toLocaleString('en-US', { maximumFractionDigits: 0 }) + ' km';
    const RE_AU = 4.2587e-5; // Earth's radius in AU — the yardstick
    const gRel = (b.m / ORR.MEARTH) / Math.pow(b.r / RE_AU, 2);
    $('gravVal').textContent = (gRel >= 1e6 ? gRel.toExponential(2) : gRel >= 100 ? Math.round(gRel) : +gRel.toPrecision(3)) + ' g';
    const rho = (b.m / ORR.MEARTH) / Math.pow(b.r / RE_AU, 3) * 5.51;
    $('densVal').textContent = (rho >= 1e6 ? rho.toExponential(2) : +rho.toPrecision(3)) + ' g/cm³';
    const Tc = sys.coreTempOf(i);
    $('coreVal').textContent = Tc === Infinity ? '∞ · singularity'
      : Tc >= 1e6 ? '~' + (Tc / 1e6).toPrecision(3) + ' MK'
      : '~' + Math.round(Tc).toLocaleString('en-US') + ' K';
    // tidal heat: shown only where it exists — a real kelvin figure, with a plain word for scale
    {
      const tk = ORR.isStellar(b.kind) || b.m >= 1e-5 ? 0 : sys.tidalTK(i);
      const row = $('tidalRow');
      if (tk >= 3) {
        row.style.display = '';
        const word = tk >= 70 ? 'kneaded — restless volcanoes' : tk >= 40 ? 'kneaded — warm inside' : tk >= 15 ? 'gently flexed' : 'faint';
        $('tidalVal').innerHTML = rail(Math.round(tk) + ' K', word);
      } else row.style.display = 'none';
    }
    // stellar activity: how restless the surface is (young / low-mass = wild), and any flare now
    {
      const arow = $('activityRow');
      if (arow) {
        const act = ORR.isStar(b.kind) && !b.remnant ? sys.activityOf(i) : 0;
        if (act > 0) {
          arow.style.display = '';
          const fb = sys.flareBoost(i);
          const word = act >= 0.7 ? 'restless — frequent flares' : act >= 0.4 ? 'active — flares now and then' : act >= 0.15 ? 'moderate — the odd flare' : 'quiet';
          $('activityVal').innerHTML = rail(Math.round(act * 100) + '%', fb > 0.02 ? `flaring now · +${Math.round(fb * 100)}% light` : word);
        } else arow.style.display = 'none';
      }
    }
    if (ORR.isStellar(b.kind)) {
      $('statRow').style.display = '';
      $('statLabel').textContent = 'luminosity';
      const L = ORR.luminosity(b.m, b.kind, b.age);
      $('statVal').textContent = (L >= 0.001 ? L.toPrecision(2) : L.toExponential(1)) + ' × Sun';
      $('waterRow').style.display = 'none';
      $('tiltRow').style.display = 'none';
      $('atmoRow').style.display = 'none';
      $('habRow').style.display = 'none';
      $('geoRow').style.display = 'none';
      $('rotRow').style.display = 'none';
      $('rotHint').textContent = '';
      $('tabBtnWorld').style.display = 'none';
      $('tabBtnLife').style.display = 'none';
      if (!$('tabWorld').classList.contains('hidden') || !$('tabLife').classList.contains('hidden')) activateTab('tabOverview');
      if (ORR.isStar(b.kind) && !b.remnant) {
        $('ageRow').style.display = '';
        if (document.activeElement !== $('ageSlider')) $('ageSlider').value = b.age;
        $('ageReadout').textContent = b.age <= 1
          ? Math.round(b.age * 100) + '% of its life'
          : 'red giant! (' + Math.round(b.age * 100) + '%)';
        if (document.activeElement !== $('pageN')) {
          $('pageN').value = +(b.age * 10 * Math.pow(b.m, -2.5)).toPrecision(3); // billions of years
        }
      } else {
        $('ageRow').style.display = 'none';
      }
    } else {
      $('statRow').style.display = 'none';
      const T = sys.tempOf(i);
      const word = b.m >= 1e-5 ? 'cloud tops'
        : b.waterState === 'steam' ? 'runaway greenhouse'
        : b.waterState === 'ice' ? 'snowball'
        : (b.waterState === 'liquid' && T > 40) ? 'moist greenhouse'
        : (b.waterState === 'liquid' && b.iceFrac > 0.55) ? 'ice age'
        : { molten: 'molten', scorched: 'scorched', frozen: 'frozen', ok: 'temperate' }[b.climate] || '';
      $('climTemp').innerHTML = rail(Math.round(T) + ' °C', word);
      $('waterRow').style.display = b.m < 1e-5 ? '' : 'none'; // giants have no surface to be wet
      if (document.activeElement !== $('waterSlider')) $('waterSlider').value = b.water || 0;
      const wPct = Math.round((b.water || 0) * 100);
      const capsPct = Math.round((b.iceFrac || 0) * 100);
      const wWord = !b.water ? 'dry'
        : b.waterState === 'ice' ? 'frozen solid'
        : b.waterState === 'steam' ? 'boiling away!'
        : capsPct >= 50 ? `${capsPct}% frozen over` // still liquid underneath, ice advancing
        : capsPct >= 3 ? `liquid · ${capsPct}% ice caps`
        : 'liquid oceans';
      $('waterReadout').innerHTML = b.water ? rail(`${wPct}% water`, wWord) : 'dry';

      if (b.m < 1e-5) {
        $('atmoRow').style.display = '';
        if (document.activeElement !== $('atmoSlider')) $('atmoSlider').value = sliderFromAtmo(b.atmo);
        if (document.activeElement !== $('atmoType')) $('atmoType').value = b.atmoType || 'CO2';
        $('airTypeVal').textContent = (ORR.ATMO_TYPES[b.atmoType] || '—').replace(/ \(.*\)/, '');
        const PtotUi = (b.atmo || 0) + (b.co2 || 0);
        const atParts = ORR.fmtAtmo(PtotUi).split(' · ');
        const atSub = [atParts.slice(1).join(' · '),
          b.co2 > 0.01 && b.co2 > (b.atmo || 0) ? 'mostly volcanic CO₂' : '',
          b._vapor > 0.05 ? `+ ${b._vapor.toPrecision(2)} bar steam` : ''].filter(Boolean).join(' · ');
        $('atmoReadout').innerHTML = rail(atParts[0], atSub);
        const TK0 = 278.6 * Math.pow(sys.fluxAt(i) + 1e-12, 0.25); // bare-rock baseline
        const Ptot = b.atmo + (b.co2 || 0);
        const gh = Ptot > 0 ? ORR.greenhouseK(Ptot, TK0) : 0;
        $('atmoHint').textContent = Ptot > 0
          ? `greenhouse: ~+${Math.round(gh)} °C` + (b.waterState === 'steam' ? ' — plus runaway steam!' : '')
          : '';
        $('geoRow').style.display = '';
        const co2Txt = !b.co2 ? 'no CO₂' : b.co2 < 0.01 ? `CO₂ ${(b.co2 * 1000).toPrecision(2)} mbar` : b.co2 < 1 ? `CO₂ ${b.co2.toPrecision(2)} bar` : `CO₂ ${b.co2.toPrecision(3)} bar`;
        $('geoReadout').innerHTML = rail(sys.tectonicsActive(i) ? 'active plates' : 'stagnant crust', co2Txt);
      } else {
        // a giant IS its atmosphere: show what it breathes, not a surface pressure
        $('atmoRow').style.display = '';
        $('atmoReadout').innerHTML = rail('bottomless', 'no surface — pressure only deepens');
        $('airTypeVal').textContent = (ORR.ATMO_TYPES[b.atmoType] || 'H₂/He').replace(/ \(.*\)/, '');
        $('atmoHint').textContent = '';
        $('geoRow').style.display = 'none';
      }

      $('ageRow').style.display = 'none';
      $('tabBtnWorld').style.display = '';
      $('tabBtnLife').style.display = '';
      if (!$('tabLife').classList.contains('hidden')) $('habReport').innerHTML = habReportHtml(sys, i, b);
      $('rotRow').style.display = '';
      $('rotVal').innerHTML = rail(+Math.abs(b.rot ?? 24).toPrecision(4) + ' h', (b.rot ?? 24) < 0 ? 'retrograde — sun rises in the west' : '');
      if (document.activeElement !== $('rotN')) $('rotN').value = b.rot ?? 24;
      const lockIdx = sys.lockedTo(i);
      $('rotHint').textContent = lockIdx >= 0
        ? `tidally locked to ${sys.meta[lockIdx].name} — one day = one orbit`
        : '';
      if (document.activeElement !== $('pwaterN')) $('pwaterN').value = Math.round((b.water || 0) * 1000) / 10;
      if (document.activeElement !== $('patmoN')) $('patmoN').value = +(b.atmo || 0).toPrecision(3);
      if (document.activeElement !== $('ptiltN')) $('ptiltN').value = Math.round(b.tilt * 10) / 10;

      $('habRow').style.display = '';
      $('habStats3').style.display = b.m < 1e-5 ? '' : 'none'; // giants have no surface to report on
      if (b.m < 1e-5) {
        $('oceansVal').textContent = b.water > 0.02 && b.waterState === 'liquid' ? `${wPct}% of surface`
          : b.waterState === 'ice' ? 'frozen solid'
          : b.waterState === 'steam' ? 'boiling away'
          : 'none';
        $('oxygenVal').innerHTML = b.atmoType === 'N2O2' && (b.atmo || 0) > 0.02
          ? rail('yes', b.life === 'photosynthetic' ? 'renewed by life' : 'slowly rusting away')
          : 'none';
        $('iceCovVal').textContent = b.waterState === 'ice' && b.water > 0.25 ? 'global — snowball'
          : capsPct >= 1 ? `${capsPct}% polar caps`
          : 'none';
      }
      const hab = sys.habitabilityOf(i);
      $('habVerdict').textContent = hab.tier;
      $('habVerdict').style.color = HAB_COLORS[hab.tier] || '#dfe6f5';
      $('habNotes').textContent = hab.notes.slice(0, 4).join(' · ');
      if (b.m < 1e-5) {
        $('lifeRow').style.display = '';
        $('lifeReadout').innerHTML = b.life === 'photosynthetic' ? 'photosynthetic'
          : b.life === 'microbial' ? 'microbial'
          : (hab.tier === 'habitable' && b.habYears > 1000) ? rail('none yet', `${Math.round(b.habYears / 1000)}k calm years…`)
          : 'none';
      } else {
        $('lifeRow').style.display = 'none';
      }

      $('tiltRow').style.display = '';
      if (document.activeElement !== $('tiltSlider')) $('tiltSlider').value = b.tilt;
      $('tiltReadout').textContent = b.tilt.toFixed(1) + '°';
      const se = sys.seasonOf(i);
      if (se && se.locked) {
        $('seasonReadout').innerHTML = rail(`day ${Math.round(se.TN)}° · night ${Math.round(se.TS)}°`, 'locked — one face sunward');
      } else if (se && se.swing >= 0.5) {
        const earthy = b.climate === 'ok' && b.waterState !== 'ice';
        const label = se.swing < 2 ? '' : se.swing < 7 ? 'mild' : se.swing < 18 ? (earthy ? 'Earth-like' : 'moderate') : se.swing < 35 ? 'strong' : 'extreme';
        $('seasonReadout').innerHTML = rail(`N ${Math.round(se.TN)}° · S ${Math.round(se.TS)}°`, label);
      } else {
        $('seasonReadout').textContent = 'none';
      }
      $('tiltHint').textContent =
        b.tilt > 54 && b.tilt < 126 ? 'lies on its side — each pole takes turns facing the star' :
        b.tilt >= 126 ? 'spins backwards — the star rises in the west' : '';
    }
    const el = sys.orbitOf(i);
    if (el && el.bound) {
      $('parentRow').style.display = '';
      $('periodRow').style.display = '';
      $('orbitDistRow').style.display = '';
      $('orbitEccRow').style.display = '';
      const pb = sys.meta[el.attractor];
      if (el.pair >= 0) {
        const qb = sys.meta[el.pair];
        $('parentVal').innerHTML = rail(`${pb.name} + ${qb.name}`, 'both suns at once — a circumbinary orbit');
        $('parentVal').onclick = () => ORR.select((sys.m[el.pair] > sys.m[el.attractor] ? qb : pb).id);
      } else {
        $('parentVal').textContent = pb.name;
        $('parentVal').onclick = () => ORR.select(pb.id);
      }
      $('periodVal').textContent = fmtPeriod(el.period);
      const res = sys.findResonance(i);
      $('resRow').style.display = res ? '' : 'none';
      if (res) $('resVal').innerHTML = rail(`${res.a}:${res.b}`, `with ${res.name}`);
      $('distVal').textContent = +el.a.toPrecision(4) + ' AU';
      $('eccVal').textContent = String(+el.e.toPrecision(3));
      if (document.activeElement !== $('orbitDist')) $('orbitDist').value = +el.a.toPrecision(5);
      if (document.activeElement !== $('orbitEcc')) $('orbitEcc').value = +el.e.toPrecision(3);
      $('orbitInfo').innerHTML =
        `<div class="prow"><label title="closest approach — the orbit's nearest point to its parent (the perihelion)">closest</label><span>${+(el.a * (1 - el.e)).toPrecision(4)} AU</span></div>` +
        `<div class="prow"><label title="farthest reach — the orbit's farthest point from its parent (the aphelion)">farthest</label><span>${+(el.a * (1 + el.e)).toPrecision(4)} AU</span></div>`;
    } else if (el) {
      $('resRow').style.display = 'none';
      $('parentRow').style.display = 'none';
      $('periodRow').style.display = 'none';
      $('orbitDistRow').style.display = 'none';
      $('orbitEccRow').style.display = 'none';
      $('orbitInfo').innerHTML = `<b>unbound</b> — on an escape trajectory!`;
    } else {
      $('resRow').style.display = 'none';
      $('parentRow').style.display = 'none';
      $('periodRow').style.display = 'none';
      $('orbitDistRow').style.display = 'none';
      $('orbitEccRow').style.display = 'none';
      let heavier = false;
      for (let k = 0; k < sys.n; k++) if (k !== i && sys.m[k] > sys.m[i]) { heavier = true; break; }
      $('orbitInfo').innerHTML = sys.n === 1
        ? 'alone in the dark — nothing else remains'
        : !heavier
          ? 'the anchor of this system — it does not orbit, it <b>is orbited</b>'
          : 'nothing left to orbit';
    }
    if (!$('editor').classList.contains('hidden')) refreshEditor(sys, i, b);
  }

  // the workshop: sliders live here now, the profile only reads
  function refreshEditor(sys, i, b) {
    $('eTitle').textContent = 'edit · ' + b.name;
    const stellar = ORR.isStellar(b.kind);
    const giant = !stellar && b.m >= 1e-5;
    $('eWaterRow').style.display = !stellar && !giant ? '' : 'none';
    $('eAtmoRow').style.display = !stellar && !giant ? '' : 'none';
    $('eTiltRow').style.display = stellar ? 'none' : '';
    $('eRotRow').style.display = stellar ? 'none' : '';
    $('eAgeRow').style.display = ORR.isStar(b.kind) && !b.remnant ? '' : 'none';
    $('eSqueezeRow').style.display = stellar ? 'none' : '';
    if (document.activeElement !== $('squeezeSlider')) $('squeezeSlider').value = b.densityFactor ?? 1;
    if (document.activeElement !== $('pSqueezeN')) $('pSqueezeN').value = +(b.densityFactor ?? 1).toFixed(2);
    if (b.kind === 'gas giant') {
      const Tc = sys.coreTempOf(i);
      $('squeezeHint').textContent = b._dflash
        ? `deuterium fusing — fuel ${Math.round((b._deut ?? 1) * 100)}% · release to go dark`
        : (b._deut != null && b._deut <= 0)
          ? 'deuterium spent — this core will never light again'
          : `core ~${Math.round(Tc / 1000)}k K · deuterium fuses near 260k K`;
    } else {
      $('squeezeHint').textContent = '';
    }
    const oel = sys.orbitOf(i);
    $('eOrbitRows').style.display = oel && oel.bound ? '' : 'none';
  }
  // locked realism: no slider mercy afterward — observer mode as a philosophy
  // ---- the conservation ledger: the integrator's oath, on display ----
  // Nature conserves energy and angular momentum exactly; a good integrator
  // conserves them almost. This shows the 'almost', live. Collisions and
  // god-acts legitimately change the totals, so any jump rebases the books.
  const ledger = { sys: null, n: 0, E0: 0, L0: 0, lastE: 0 };
  function updateLedger() {
    if (ORR.app && ORR.app.sys && ORR.refreshSealPill) ORR.refreshSealPill(); // the seal badge tracks whichever system is loaded
    const el = $('ledger');
    if (!el || !ORR.app || !ORR.app.sys) return;
    const sys = ORR.app.sys;
    const E = sys.totalEnergy(), L = sys.totalAngMom();
    const jump = Math.abs(E - ledger.lastE) / (Math.abs(ledger.lastE) || 1) > 1e-6;
    if (sys !== ledger.sys || sys.n !== ledger.n || jump) {
      ledger.sys = sys; ledger.n = sys.n; ledger.E0 = E; ledger.L0 = L;
    }
    ledger.lastE = E;
    const dE = Math.abs((E - ledger.E0) / (Math.abs(ledger.E0) || 1));
    const dL = Math.abs((L - ledger.L0) / (Math.abs(ledger.L0) || 1));
    const rails = sys.folded && Array.prototype.some.call(sys.folded, f => f);
    el.textContent = `the books · energy drift ${dE ? dE.toExponential(1) : '0'} · spin drift ${dL ? dL.toExponential(1) : '0'}${rails ? ' · kepler rails active' : ''}`;
  }
  setInterval(updateLedger, 1000);

  // ---- locked realism: build first, then SEAL. ----
  // Vowing at the title opens a BUILD phase (sys.vowed) — add every world you want.
  // Sealing (sys.locked) is a separate, confirmed step. After that, one gate guards
  // every edit path: nothing on this system can be changed by anyone but physics.
  ORR.guardEdit = function (what) {
    const sys = ORR.app.sys;
    if (!sys || !sys.locked) return false;
    showToast(`sealed — ${what || 'that'} is not possible here. Physics is the only editor.`);
    return true;
  };
  ORR.beginVow = function () {
    const sys = ORR.app.sys;
    sys.vowed = true; sys.locked = false;
    ui.paused = true; syncWarp(); // time is held while you build
    refreshSealPill();
    addLogLine(sys.t, 'warn', 'editor mode — time is held while you place your worlds. Leaving editor mode seals the system and starts the clock.');
  };
  ORR.lockSystem = function () {
    const sys = ORR.app.sys;
    sys.locked = true; sys.vowed = false;
    $('editor').classList.add('hidden');
    designer.classList.add('hidden');
    if (placing.active) ORR.cancelPlacement();
    ORR.clearGhosts && ORR.clearGhosts();
    refreshSealPill();
    ui.paused = false; syncWarp(); // sealed — and now it lives
    addLogLine(sys.t, 'warn', 'sealed. Locked realism — every choice here is final now. Time begins.');
  };
  // the build banner lives on screen only during editor mode; once sealed it's simply gone
  // (nothing permanent joins the chrome — the topbar stays the topbar)
  function refreshSealPill() {
    const bb = $('buildBanner'); if (!bb) return;
    const sys = ORR.app.sys;
    const show = !!(sys && sys.vowed && !sys.locked);
    bb.classList.toggle('hidden', !show);
    if (!show) { $('bbConfirm').classList.add('hidden'); $('bbSeal').classList.remove('hidden'); }
  }
  ORR.refreshSealPill = refreshSealPill;
  $('bbSeal').addEventListener('click', () => { $('bbConfirm').classList.remove('hidden'); $('bbSeal').classList.add('hidden'); });
  $('bbYes').addEventListener('click', () => ORR.lockSystem());
  $('bbNo').addEventListener('click', () => { $('bbConfirm').classList.add('hidden'); $('bbSeal').classList.remove('hidden'); });
  $('editBtn').addEventListener('click', () => {
    if (ORR.guardEdit('editing a body')) return;
    $('systems').classList.add('hidden');
    $('bodies').classList.add('hidden');
    designer.classList.add('hidden');
    $('editor').classList.remove('hidden');
    refreshPanelNumbers();
  });
  $('eClose').addEventListener('click', () => $('editor').classList.add('hidden'));

  // ---- undo: the universe keeps twelve receipts of your god-acts ----
  const undoStack = [];
  ORR.snapshotForUndo = function (label) {
    if (ORR.app.sys.locked) return; // vows keep no receipts
    const now = performance.now();
    const top = undoStack[undoStack.length - 1];
    if (top && now - top.at < 1500 && top.label === label) { top.at = now; return; } // one receipt per gesture
    try {
      undoStack.push({ at: now, label, data: JSON.stringify(ORR.app.sys.serialize()) });
      if (undoStack.length > 12) undoStack.shift();
    } catch (e) { /* a snapshot that fails is a snapshot skipped */ }
  };
  ORR.undo = function () {
    if (ORR.app.sys.locked) {
      addLogLine(ORR.app.sys.t, 'warn', 'locked realism — there is no undo. That is the point.');
      return;
    }
    const snap = undoStack.pop();
    if (!snap) { addLogLine(ORR.app.sys.t, 'info', 'nothing to undo.'); return; }
    ORR.app.sys = ORR.deserialize(JSON.parse(snap.data));
    ORR.clearGhosts();
    ui.selectedId = null; ui.hoverId = null;
    ORR.cam.followId = null;
    $('editor').classList.add('hidden');
    syncPanel();
    addLogLine(ORR.app.sys.t, 'info', `undone: ${snap.label}. The universe pretends it never happened.`);
  };
  // capture-phase hooks fire BEFORE the handlers that change the world
  // sealed: no slider or field inside the editor may reach the physics (capture phase, so it wins)
  $('editor').addEventListener('input', e => {
    if (ORR.app.sys && ORR.app.sys.locked) { e.stopImmediatePropagation(); e.preventDefault(); $('editor').classList.add('hidden'); ORR.guardEdit('editing'); return; }
    ORR.snapshotForUndo('an edit');
  }, true);
  designer.addEventListener('click', e => {
    if (e.target.id === 'dLaunch' || e.target.id === 'dThrow') ORR.snapshotForUndo('a creation');
  }, true);
  panel.addEventListener('click', e => {
    if (e.target.id === 'removeBtn') ORR.snapshotForUndo('a removal');
  }, true);
  $('eUndo').addEventListener('click', () => { ORR.undo(); });
  // the Jupiter Squeezer controls
  function applySqueeze(v) {
    const s = selBody(); if (!s) return;
    if (!Number.isFinite(v) || v <= 0) return;
    s.sys.setCompression(s.i, v);
    refreshPanelNumbers();
  }
  $('squeezeSlider').addEventListener('input', e => applySqueeze(+e.target.value));
  $('pSqueezeN').addEventListener('input', e => applySqueeze(parseFloat(e.target.value)));

  $('massSlider').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    sys.setMass(i, Math.pow(10, +e.target.value));
    refreshPanelNumbers();
  });

  function applyStarAge(sys, i, v) {
    const b = sys.meta[i];
    if (!ORR.isStar(b.kind) || b.remnant) return;
    b.age = v;
    if (b.age > 1) { // swelling into a red giant
      b.color = '#ff9a6a';
      b.r = ORR.radiusForMass(b.m) * b.densityFactor * (1 + 99 * Math.pow((Math.min(b.age, 1.2) - 1) / 0.2, 2));
    } else {
      b.color = ORR.starColor(b.m);
      b.r = ORR.radiusForMass(b.m) * b.densityFactor;
    }
    sys.R[i] = b.r;
    if (b.age >= 1.2) sys.endStar(i);
    sys.checkClimate();
    sys.checkHabitability();
  }

  $('ageSlider').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    applyStarAge(sys, i, +e.target.value);
    refreshPanelNumbers();
  });

  $('rotN').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    const v = parseFloat(e.target.value);
    if (Number.isFinite(v) && v !== 0) sys.meta[i].rot = v;
    refreshPanelNumbers();
  });

  // rename: the name field writes straight onto the body
  $('pName').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    const v = e.target.value.trim();
    if (v) sys.meta[i].name = v;
  });

  // the "livable?" page: every threshold, explained softly, with what would help
  function habReportHtml(sys, i, b) {
    if (b.m >= 1e-5) {
      return '<div class="hrep">A giant has no surface to stand on — nothing will ever live ON it. Its moons, however, are another story entirely.</div>';
    }
    const rows = [];
    const row = (cls, label, text) => rows.push(`<div class="hrep ${cls}"><span class="hlab">${label}</span>${text}</div>`);
    const hab = sys.habitabilityOf(i);
    const T = sys.tempOf(i);
    const Ptot = (b.atmo || 0) + (b.co2 || 0);
    rows.push(`<div class="verdictline" style="color:${{'habitable':'#8fd6a8','harsh but livable':'#e8c572','subsurface ocean?':'#7fd8c8','hostile':'#ff8a5c','dead world':'#8291b5'}[hab.tier] || '#fff'}">${hab.tier}</div>`);

    // water
    if (b.water > 0.02 && b.waterState === 'liquid') row('ok', 'water', 'liquid water glitters on the surface');
    else if (b.water > 0.02 && b.waterState === 'ice' && hab.tier === 'subsurface ocean?') row('meh', 'water', 'ice above, but tidal kneading keeps a hidden ocean liquid below — life would be blind, deep, and possible');
    else if (b.water > 0.02 && b.waterState === 'ice') row('bad', 'water', 'its water is locked in ice — more warmth (a closer orbit, a thicker blanket of air) would wake it');
    else if (b.water > 0.02) row('bad', 'water', 'the oceans are boiling into space — only cooling, and quickly, could save what remains');
    else row('bad', 'water', 'bone dry — an icy impactor or a generous comet could deliver water');
    // air
    if (Ptot >= 0.1 && Ptot <= 20) row('ok', 'air', `wrapped in a decent blanket of air (${Ptot.toPrecision(2)} bar)`);
    else if (Ptot < 0.1) row('bad', 'air', 'the sky is nearly vacuum — active volcanoes slowly exhale one, given size and time');
    else row('bad', 'air', 'the air itself is crushing — dozens of bars pressing down');
    // gravity
    if (b.m >= 0.05 * ORR.MEARTH) row('ok', 'gravity', 'a firm enough grip to keep its atmosphere');
    else row('bad', 'gravity', 'too small — whatever air it gains drifts off into space');
    // temperature
    if (T > 5 && T <= 38) row('ok', 'warmth', `temperate (${Math.round(T)} °C) — the narrow ledge where water and patience coexist`);
    else if (T > 80) row('bad', 'warmth', `scorching (${Math.round(T)} °C) — farther from the star, or far less greenhouse, would help`);
    else if (T > 38) row('meh', 'warmth', `sweltering (${Math.round(T)} °C) — a moist greenhouse is quietly stealing its water skyward`);
    else row('meh', 'warmth', `cold (${Math.round(T)} °C) — glaciers advance; a thicker CO₂ blanket or a closer orbit would soften the freeze`);
    // breathability
    if (Ptot < 0.01) row('bad', 'breath', 'no air to speak of — breathability is moot');
    else if (b.atmoType === 'N2O2' && b.atmo >= 0.3 && b.atmo <= 5 && (b.co2 || 0) <= 0.05) row('ok', 'breath', 'the air is breathable — a rare courtesy');
    else if ((b.co2 || 0) > 0.05) row('meh', 'breath', 'too much CO₂ to breathe — though plants would call it a feast');
    else if (b.atmoType !== 'N2O2') row('meh', 'breath', `the air is ${(ORR.ATMO_TYPES[b.atmoType] || 'strange').split(' ')[0]} — life can still arise; only photosynthesis makes oxygen`);
    else row('meh', 'breath', 'a breathable mix at the wrong pressure');
    // shield
    if (sys.magneticShield(i)) row('ok', 'shield', 'a magnetic field shelters the sky from the stellar wind');
    else row('meh', 'shield', 'no magnetic shield — the star slowly sandblasts the air away (a dynamo wants mass and a brisk spin)');
    // locked
    const lk = sys.lockedTo(i);
    if (lk >= 0 && ORR.isStellar(sys.meta[lk].kind)) row('meh', 'day', 'one face forever sunward — life would cling to the twilight ring between fire and ice');
    else row('ok', 'day', 'day and night take turns, as they should');
    // tilt & orbit calm
    if (b.tilt <= 54) row('ok', 'seasons', 'seasons within reason');
    else row('meh', 'seasons', 'spinning nearly sideways — each pole takes a season-long turn facing the star');
    const oe = sys.orbitOf(i);
    if (oe && oe.bound && oe.e <= 0.3) row('ok', 'orbit', 'a calm, nearly-circular orbit — the climate can settle');
    else if (oe && oe.bound) row('meh', 'orbit', 'a stretched orbit — climate whiplash on every lap');
    else row('bad', 'orbit', 'unbound — it is leaving, and taking its chances with it');
    // star temperament
    const st = sys.brightestStarFor(i);
    if (st >= 0 && sys.m[st] < 0.25) row('meh', 'star', 'its sun is a flare-prone red dwarf — small stars have big tempers');
    else if (st >= 0) row('ok', 'star', 'a steady, patient star');
    // life
    if (b.life === 'photosynthetic') row('ok', 'life', 'photosynthetic life keeps the oxygen flowing');
    else if (b.life === 'microbial') row('ok', 'life', `microbial life stirs in the waters (${Math.round((b.habYears || 0) / 1000)}k calm years and counting)`);
    else if (hab.tier === 'habitable') row('meh', 'life', `nothing lives here yet — but ${Math.round((b.habYears || 0) / 1000)}k calm years are on the clock, and life needs about 50`);
    return rows.join('');
  }

  // panel number inputs — precise twins of the sliders, applied live
  function selBody() {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    return i < 0 ? null : { sys, i, b: sys.meta[i] };
  }
  $('pmassN').addEventListener('input', e => {
    const s = selBody(); if (!s) return;
    const v = parseFloat(e.target.value);
    if (!Number.isFinite(v) || v <= 0) return;
    const m = ORR.isStellar(s.b.kind) ? v : v * ORR.MEARTH; // stars type suns, worlds type Earths
    s.sys.setMass(s.i, Math.min(Math.max(m, 1e-8), 40));
    refreshPanelNumbers();
  });
  $('pwaterN').addEventListener('input', e => {
    const s = selBody(); if (!s) return;
    const v = parseFloat(e.target.value);
    if (!Number.isFinite(v)) return;
    s.b.water = Math.min(Math.max(v / 100, 0), 1);
    if (s.b.water === 0) s.b.waterState = null;
    s.sys.checkClimate();
    refreshPanelNumbers();
  });
  $('patmoN').addEventListener('input', e => {
    const s = selBody(); if (!s) return;
    const v = parseFloat(e.target.value);
    if (!Number.isFinite(v)) return;
    s.b.atmo = Math.min(Math.max(v, 0), 100);
    s.sys.checkClimate();
    refreshPanelNumbers();
  });
  $('ptiltN').addEventListener('input', e => {
    const s = selBody(); if (!s) return;
    const v = parseFloat(e.target.value);
    if (!Number.isFinite(v)) return;
    s.b.tilt = Math.min(Math.max(v, 0), 180);
    s.b._tiltReported = s.b.tilt;
    refreshPanelNumbers();
  });
  $('orbitEcc').addEventListener('input', e => {
    const s = selBody(); if (!s) return;
    const v = parseFloat(e.target.value);
    if (Number.isFinite(v) && v >= 0) s.sys.setOrbitEcc(s.i, v);
  });
  $('pageN').addEventListener('input', e => {
    const s = selBody(); if (!s) return;
    const v = parseFloat(e.target.value);
    if (!Number.isFinite(v) || v < 0) return;
    const lifeGyr = 10 * Math.pow(s.b.m, -2.5);
    applyStarAge(s.sys, s.i, Math.min(v / lifeGyr, 1.25));
    refreshPanelNumbers();
  });

  $('atmoType').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    sys.meta[i].atmoType = e.target.value;
    sys.checkHabitability();
    refreshPanelNumbers();
  });

  $('orbitDist').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    const v = parseFloat(e.target.value);
    if (Number.isFinite(v) && v > 0) sys.setOrbitDistance(i, v);
  });

  $('atmoSlider').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    sys.meta[i].atmo = atmoFromSlider(+e.target.value);
    sys.checkClimate();
    refreshPanelNumbers();
  });

  $('tiltSlider').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    const b = sys.meta[i];
    b.tilt = +e.target.value;
    b._tiltReported = b.tilt; // user's choice — only report future drift
    refreshPanelNumbers();
  });

  $('waterSlider').addEventListener('input', e => {
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    const b = sys.meta[i];
    b.water = +e.target.value;
    if (b.water === 0) b.waterState = null;
    sys.checkClimate();
    refreshPanelNumbers();
  });

  $('followBtn').addEventListener('click', () => {
    ORR.cam.followId = ORR.cam.followId === ui.selectedId ? null : ui.selectedId;
    $('followBtn').classList.toggle('off', ORR.cam.followId == null);
  });

  $('removeBtn').addEventListener('click', () => {
    const sys = ORR.app.sys;
    if (ORR.guardEdit('removing a body')) return;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    sys.pushEvent('info', `${sys.meta[i].name} was quietly deleted from existence.`);
    sys.removeIndex(i);
    ui.selectedId = null;
    syncPanel();
  });

  // ---- transient toasts (no persistent log) ----
  // each event surfaces briefly, then fades and is gone. What's worth keeping
  // lives in the body's profile story, not in a running feed.
  const logEl = $('log');
  const TOAST_LIFE = 6500, TOAST_FADE = 800, TOAST_MAX = 4;
  function armFade(div) {
    clearTimeout(div._fade);
    div._fade = setTimeout(() => {
      div.classList.add('out');
      div._gone = setTimeout(() => div.remove(), TOAST_FADE);
    }, TOAST_LIFE);
  }
  function addLogLine(t, kind, text) {
    // the same event on repeat (Mars re-freezing every ice age, a wobbly orbit)
    // collapses into one toast with a count, and its timer resets so it lingers
    const newest = logEl.firstChild;
    if (newest && newest.dataset && newest.dataset.logtext === text) {
      const n = (parseInt(newest.dataset.count, 10) || 1) + 1;
      newest.dataset.count = n;
      newest.innerHTML = `<span class="lt">${fmtDate(t)}</span>${text} <span class="lx">×${n}</span>`;
      newest.classList.remove('out');
      armFade(newest);
      return;
    }
    const div = document.createElement('div');
    div.className = 'logline ' + kind;
    div.dataset.logtext = text;
    div.innerHTML = `<span class="lt">${fmtDate(t)}</span>${text}`;
    logEl.prepend(div);
    requestAnimationFrame(() => div.classList.add('show'));
    armFade(div);
    while (logEl.children.length > TOAST_MAX) { const old = logEl.lastChild; clearTimeout(old._fade); clearTimeout(old._gone); old.remove(); }
  }

  // ---- periodic HUD refresh ----
  let lastTick = 0;
  // the open profile's globe turns at the body's HONEST rate: one revolution per its
  // real rotation period, scaled by the current warp, in its true direction (Venus and
  // Uranus spin backward), about its real tilted axis. Capped so fast warp doesn't blur,
  // and frozen when time is paused — a still world when the clock is still.
  const SPIN_CAP = 2 * Math.PI / 5; // rad/s — at most one turn every 5 seconds
  // every world keeps its own honest spin phase (warp × real rotation, capped, direction from
  // tilt) — the profile portrait and the map faces both read from here, so they turn in step
  const spinPhases = new Map(); // body id -> radians
  let spinAt = null;
  ORR.spinPhaseFor = id => spinPhases.get(id) || 0;
  function advanceSpins(now) {
    const sys = ORR.app.sys;
    const dtReal = spinAt != null ? Math.min((now - spinAt) / 1000, 0.1) : 0;
    spinAt = now;
    if (ui.paused || dtReal <= 0) return; // paused = frozen worlds
    const warpRate = ORR.WARPS[ui.warpIdx].rate; // sim-years per real second
    for (let i = 0; i < sys.n; i++) {
      const b = sys.meta[i];
      const rot = b.rot; if (!rot) continue; // no spin data (stars, comets)
      let omega = 2 * Math.PI * warpRate * 8766 / Math.abs(rot); // 8766 = hours per year
      omega = Math.min(omega, SPIN_CAP);
      // Direction is NOT taken from sign(rot): it comes from the real axial tilt, which the
      // shader already applies (Venus 177°, Uranus 98° spin retrograde on screen on their own).
      spinPhases.set(b.id, (spinPhases.get(b.id) || 0) + omega * dtReal);
    }
  }
  function spinPortrait(now) {
    advanceSpins(now);
    if (panel.classList.contains('hidden')) return;
    const sys = ORR.app.sys;
    const i = ui.selectedId != null ? sys.indexOf(ui.selectedId) : -1;
    if (i < 0) return;
    ui._spinPhase = spinPhases.get(sys.meta[i].id) || 0;
    if (!sys.meta[i].rot || ui.paused) return;
    if (now - (ui._spinDrawAt || 0) >= 33) { // redraw at ~30fps — smooth enough, light on the CPU
      ui._spinDrawAt = now;
      ORR.drawPortrait(sys, i, $('portrait'), ui._spinPhase);
    }
  }

  ORR.uiTick = function (now) {
    const sys = ORR.app.sys;
    spinPortrait(now);
    // drain physics events
    if (sys.events.length) {
      let big = false;
      for (const ev of sys.events) { addLogLine(ev.t, ev.kind, ev.text); if (ev.major) big = true; }
      sys.events.length = 0;
      if (big && $('autoPause').checked && !ui.paused) {
        ui.paused = true;
        syncWarp(); // something important just happened — the universe waits for you to read it
      }
    }
    if (now - lastTick < 125) return;
    lastTick = now;

    $('date').textContent = fmtDate(sys.t);
    // keep the climate graph live while its tab is open
    if (!panel.classList.contains('hidden') && !$('tabWorld').classList.contains('hidden') && ui.selectedId != null) {
      const gi = sys.indexOf(ui.selectedId);
      if (gi >= 0) { ORR.drawClimateGraph(sys, gi, $('climGraph')); ORR.drawWaterGraph(sys, gi, $('waterGraph')); ORR.drawAtmoGraph(sys, gi, $('atmoGraph')); }
    }
    // an eclipsing binary's star carries the pair's light curve on its own tab
    if (!panel.classList.contains('hidden') && ui.selectedId != null) {
      const gi = sys.indexOf(ui.selectedId);
      const blk = $('lcBlock');
      if (blk && gi >= 0) {
        const isBinStar = ORR.isStar(sys.meta[gi].kind) && sys.binaryLightCurve && sys.binaryLightCurve();
        blk.style.display = isBinStar ? '' : 'none';
        if (isBinStar && !$('tabOverview').classList.contains('hidden')) ORR.drawLightCurve(sys, $('lcGraph'));
      }
    }
    ORR.refreshBodies(now);
    ORR.refreshLogbook(now);
    const target = ui.paused ? 0 : ORR.WARPS[ui.warpIdx].rate;
    if (target > 0 && ui.effRate < target * 0.85 && target >= 10) {
      // name the body whose tight orbit paces the simulation
      const pi = sys.meta[sys.minPairI], pj = sys.meta[sys.minPairJ];
      const pacer = pi && pj ? (pi.m < pj.m ? pi : pj) : null;
      $('warpEff').textContent = `best effort: ${Math.round(ui.effRate).toLocaleString('en-US')} yr/s` +
        (pacer ? ` · paced by ${pacer.name}'s tight orbit` : '');
    } else {
      $('warpEff').textContent = '';
    }
    refreshPanelNumbers();

    // orbital-health warnings for the original planets
    for (let i = 0; i < sys.n; i++) {
      const b = sys.meta[i];
      if (!['planet', 'dwarf planet', 'ice giant', 'gas giant'].includes(b.kind)) continue;
      const el = sys.orbitOf(i);
      if (!el) continue;
      // circumbinary planets have wild osculating-eccentricity spikes that are
      // NOT instability (the real orbit stays put) — never cry wolf about them
      if (el.pair >= 0) continue;
      const e0 = b.name === 'Pluto' || b.name === 'Mercury' ? 0.45 : 0.35;
      if (el.bound && el.e > e0 && b.warned < 1) {
        b.warned = 1;
        sys.pushEvent('warn', `${b.name}'s orbit is destabilizing (eccentricity ${el.e.toFixed(2)}).`);
      } else if (el.bound && el.e > 0.75 && b.warned < 2) {
        b.warned = 2;
        sys.pushEvent('warn', `${b.name} is on a wild, plunging orbit now. This rarely ends well.`);
      } else if (el.bound && el.e < e0 * 0.5) {
        b.warned = 0;
      }
    }
  };

  syncWarp();
})();

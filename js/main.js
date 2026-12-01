// Orrery — main loop + pointer input
var ORR = globalThis.ORR = globalThis.ORR || {};
(function () {
  const SAVE_KEY = 'orrery.save.v1';
  const app = ORR.app = {
    sys: null,
    sysName: 'solar system',
    ghosts: [],
    reset() { this.sys = ORR.createSolarSystem(); ORR.clearGhosts(); },
  };

  ORR.clearGhosts = function () {
    app.ghosts = [];
    app.ghostTarget = null;
    app.ghostMainTrail = [];
    ORR.ghostFlags = {};
    const el = document.getElementById('ghostInfo');
    if (el) el.textContent = '';
    document.getElementById('ghostBtn')?.classList.remove('on');
  };

  ORR.toggleGhosts = function () {
    if (app.ghosts.length) { ORR.clearGhosts(); return; }
    // Jackie's 3am design: a body selected → nudge ONLY it, but show everyone
    // (what would Mars cause?); nothing selected → nudge the whole system
    const sel = ORR.ui && ORR.ui.selectedId != null ? app.sys.indexOf(ORR.ui.selectedId) : -1;
    const name = sel >= 0 ? app.sys.meta[sel].name : null;
    app.ghostTarget = name;
    app.ghostMainTrail = [];
    app._mainTrailT = null;
    if (name) {
      const oel = app.sys.orbitOf(sel);
      app.ghostTrailStep = oel && oel.bound ? Math.max(0.001, oel.period / 96) : 0.01; // ~96 crumbs per lap
    }
    app.ghosts = ORR.spawnGhosts(app.sys, 3, 1e-7, name);
    ORR.ghostFlags = {};
    document.getElementById('ghostBtn')?.classList.add('on');
    app.sys.pushEvent('info', name
      ? `Three alternate ${name}s spawned — identical futures, except each ${name} starts 15 km apart. Everyone else will feel the difference.`
      : 'Three whole-system futures spawned — every body nudged by a hair (±15 km). Watch how long they agree.');
  };

  // restore the last session, if there is one
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const d = JSON.parse(raw);
      app.sys = ORR.deserialize(d);
      ORR.ui.spawnCount = d.spawnCount || 0;
      if (d.cam) { ORR.cam.cx = d.cam.cx; ORR.cam.cy = d.cam.cy; ORR.cam.scale = d.cam.scale; }
      app.sysName = d.sysName || 'solar system';
      app.sys.pushEvent('info', 'Picked up right where you left off.');
    }
  } catch (e) { app.sys = null; }
  if (!app.sys) {
    app.sys = ORR.createSolarSystem();
    app.sys.pushEvent('info', 'Welcome to the solar system. It is January 2000 and everything is fine — for now.');
  }

  function saveState() {
    try {
      const s = app.sys.serialize();
      s.spawnCount = ORR.ui.spawnCount || 0;
      s.cam = { cx: ORR.cam.cx, cy: ORR.cam.cy, scale: ORR.cam.scale };
      s.sysName = app.sysName;
      localStorage.setItem(SAVE_KEY, JSON.stringify(s));
    } catch (e) { /* private mode etc. — sim works fine without saving */ }
  }
  window.addEventListener('beforeunload', saveState);

  const canvas = document.getElementById('space');
  const cam = ORR.cam;
  const ui = ORR.ui;

  // ---- pointer: click select / drag pan / wheel zoom / two-finger pinch ----
  let dragging = false, dragMoved = false, lastPx = 0, lastPy = 0;
  // every finger (or mouse) currently down; two of them = a pinch
  const touches = new Map();
  let pinch = null; // { d, mx, my } — finger spread + midpoint at the last move

  function zoomAt(sx, sy, ns) {
    // keep the world point under (sx, sy) fixed while the scale changes
    const [wx, wy] = ORR.screenToWorld(sx, sy);
    ns = Math.min(Math.max(ns, 0.15), 6e7);
    cam.cx = wx - (wx - cam.cx) * (cam.scale / ns);
    cam.cy = wy - (wy - cam.cy) * (cam.scale / ns);
    cam.scale = ns;
  }
  function pinchState() {
    const [a, b] = [...touches.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  }

  canvas.addEventListener('pointerdown', e => {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && !ORR.placing.active) {
      // second finger: the drag becomes a pinch, and it can never count as a tap
      pinch = pinchState();
      dragging = false; dragMoved = true;
      cam.followId = null; cam.tw = null;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) { /* pointer already gone — the pinch still works */ }
      return;
    }
    if (touches.size > 2) return;
    const P = ORR.placing;
    if (P.active) {
      const [wx, wy] = ORR.screenToWorld(e.clientX, e.clientY);
      P.x = wx; P.y = wy; P.cx = wx; P.cy = wy;
      P.stage = 2;
      ORR.setHint('drag to aim — the dashed line is its future orbit · release to launch');
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    dragging = true; dragMoved = false;
    lastPx = e.clientX; lastPy = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size === 2) {
      const now = pinchState();
      zoomAt(now.mx, now.my, cam.scale * (now.d / pinch.d));
      // the midpoint drags the sky along with it
      cam.cx -= (now.mx - pinch.mx) / cam.scale;
      cam.cy += (now.my - pinch.my) / cam.scale;
      pinch = now;
      return;
    }
    const P = ORR.placing;
    if (P.active) {
      const [wx, wy] = ORR.screenToWorld(e.clientX, e.clientY);
      P.cx = wx; P.cy = wy;
      if (P.stage === 1) { P.x = wx; P.y = wy; }
      return;
    }
    if (dragging) {
      const dx = e.clientX - lastPx, dy = e.clientY - lastPy;
      if (Math.abs(dx) + Math.abs(dy) > 3) dragMoved = true;
      if (dragMoved) {
        cam.followId = null; cam.tw = null; // a manual drag cancels any fly-to
        cam.cx -= dx / cam.scale;
        cam.cy += dy / cam.scale;
        lastPx = e.clientX; lastPy = e.clientY;
      }
    } else {
      ui.hoverId = ORR.pickBody(app.sys, e.clientX, e.clientY);
      canvas.style.cursor = ui.hoverId != null ? 'pointer' : 'default';
    }
  });
  function liftFinger(e) {
    touches.delete(e.pointerId);
    if (!pinch) return false;
    if (touches.size < 2) {
      pinch = null;
      // the finger still down carries on as a plain pan, from where it is now
      const rest = [...touches.values()][0];
      if (rest) { dragging = true; dragMoved = true; lastPx = rest.x; lastPy = rest.y; }
    }
    return true;
  }
  canvas.addEventListener('pointercancel', e => { if (!liftFinger(e)) dragging = false; });
  canvas.addEventListener('pointerup', e => {
    if (liftFinger(e)) return;
    if (touches.size > 0) return; // a stray extra finger lifting mid-gesture
    const P = ORR.placing;
    if (P.active) {
      if (P.stage === 2) ORR.finishPlacement();
      return;
    }
    dragging = false;
    if (!dragMoved) {
      const id = ORR.pickBody(app.sys, e.clientX, e.clientY);
      ORR.select(id);
    }
  });
  // double-click a body: select, follow, and zoom right up to it
  canvas.addEventListener('dblclick', e => {
    if (ORR.placing.active) return;
    const id = ORR.pickBody(app.sys, e.clientX, e.clientY);
    if (id == null) return;
    const i = app.sys.indexOf(id);
    if (i < 0) return;
    ORR.select(id);
    cam.followId = id;
    cam.scale = Math.min(90 / app.sys.R[i], 6e7);
  });

  // Wheel events come from three very different hands:
  //  - a mouse wheel: discrete notches, vertical only → zoom (unchanged, it feels right)
  //  - a trackpad pinch: the browser sends it as wheel + ctrlKey, tiny deltas → gentle zoom
  //  - a trackpad two-finger swipe: a stream of small, often diagonal deltas that keeps
  //    coasting after the fingers lift (macOS momentum) → pan, like a map
  // Zooming on every swipe event is what used to race the view to the edge of the
  // zoom range, so swipes pan, and no single event may zoom more than one notch.
  let padUntil = 0; // while a wheel stream is known to come from a trackpad
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    cam.tw = null; // manual zoom cancels any fly-to
    const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? innerHeight : 1; // lines/pages → px
    const dx = e.deltaX * k, dy = e.deltaY * k;
    const clamp = (v, m) => Math.max(-m, Math.min(m, v));

    if (e.ctrlKey) { // trackpad pinch (or ctrl + mouse wheel)
      zoomAt(e.clientX, e.clientY, cam.scale * Math.exp(-clamp(dy, 30) * 0.012));
      return;
    }
    const now = performance.now();
    // a sideways component or a fractional delta only ever comes from a trackpad;
    // once seen, the rest of that stream (including its momentum tail) counts too
    if (e.deltaMode === 0 && (dx !== 0 || !Number.isInteger(dy))) padUntil = now + 300;
    else if (now < padUntil) padUntil = now + 300;

    if (now < padUntil) { // two-finger swipe: move the sky under the fingers
      cam.followId = null;
      cam.cx += dx / cam.scale;
      cam.cy -= dy / cam.scale;
      return;
    }
    // mouse wheel: brisk — the solar system is big. A notch is ~100 px, so the cap
    // leaves the mouse untouched and only stops a runaway burst.
    zoomAt(e.clientX, e.clientY, cam.scale * Math.exp(-clamp(dy, 120) * 0.0026));
  }, { passive: false });

  let lastDivCheck = 0;
  function reportDivergence() {
    const now = performance.now();
    if (now - lastDivCheck < 300) return;
    lastDivCheck = now;
    const d = ORR.ghostDivergence(app.sys, app.ghosts, app.ghostTarget);
    const el = document.getElementById('ghostInfo');
    const flags = ORR.ghostFlags;
    if (el) {
      el.textContent = d.max < 1e-6 ? 'futures agree'
        : d.max < 0.01 ? `Δ ${(d.max * 1.496e8).toPrecision(2)} km (${d.name})`
        : `Δ ${d.max.toPrecision(2)} AU (${d.name})`;
    }
    if (d.max > 0.05 && !flags.parted) {
      flags.parted = true;
      app.sys.pushEvent('warn', `The ghost copies no longer agree — ${d.max.toPrecision(2)} AU apart at ${d.name} now. A 15 km head start became this.`);
    }
    if (d.max > 1 && !flags.dead) {
      flags.dead = true;
      app.sys.pushEvent('warn', `The ghosts are over 1 AU apart now. Past here, prediction is guesswork.`);
    }
    if (d.missing && !flags.missing) {
      flags.missing = true;
      app.sys.pushEvent('warn', `In at least one possible future, ${d.missing} no longer exists.`);
    }
  }

  // ---- main loop ----
  let last = performance.now();
  let lastSave = performance.now();
  function frame(now) {
    if (now - lastSave > 3000) { lastSave = now; saveState(); }
    const dtReal = Math.min((now - last) / 1000, 0.1);
    last = now;

    const rate = ui.paused ? 0 : ORR.WARPS[ui.warpIdx].rate;
    // fold moons/belt onto rails from 1 yr/s up. A folded body still ANIMATES on its rail
    // (painted each frame) — folding only approximates its gravity — and above ~1 week/s a
    // moon is an invisible whir anyway. So this costs no visible motion but lets the upper warp
    // range actually deliver. 1 month/s and slower stay fully live for close moon-watching.
    const hyper = rate >= (app.sys.isHatchery ? 100 : 1);
    app.sys.setHyperwarp(hyper); // moons + tight pairs fold onto rails from 1 yr/s up
    // the belt rails ONLY in opt-in "deep-time" warp (≥1000 yr/s). By default it stays live so
    // the Trojans keep their Lagrange clusters — folding onto Sun-rails unravels them irreversibly.
    // The default slider caps at 100 (all honest); deep-time trades that accuracy for raw speed.
    app.sys.setBeltRails(ui.deepWarp && rate >= 1000);
    const target = rate * dtReal;
    let advanced = 0;
    const mainBudget = app.ghosts.length ? 5 : 9;

    // ghosts catch up first; the real system waits rather than outrun its shadows
    // (comparing futures only means something at the same moment)
    const step = app.ghostTrailStep || 0.01;
    for (const g of app.ghosts) {
      g.setHyperwarp(hyper);
      if (!ui.paused && g.t < app.sys.t && g.n > 0) g.advance(app.sys.t - g.t, 3); // paused = everyone holds still
      g.events.length = 0; // ghosts keep their news to themselves
      g.fx.length = 0;
      // breadcrumbs: each alternate body leaves a trail, so the futures visibly fan out
      if (app.ghostTarget && !ui.paused) {
        if (g._ti == null || g.meta[g._ti]?.name !== app.ghostTarget) g._ti = g.meta.findIndex(b => b.name === app.ghostTarget);
        if (g._ti >= 0 && (!g._trailT || g.t - g._trailT >= step)) {
          (g._trail = g._trail || []).push([g.x[g._ti], g.y[g._ti], g.t]);
          if (g._trail.length > 400) g._trail.shift();
          g._trailT = g.t;
        }
      }
    }
    if (app.ghostTarget && !ui.paused) {
      const mi = app.sys.meta.findIndex(b => b.name === app.ghostTarget);
      if (mi >= 0 && (!app._mainTrailT || app.sys.t - app._mainTrailT >= step)) {
        (app.ghostMainTrail = app.ghostMainTrail || []).push([app.sys.x[mi], app.sys.y[mi], app.sys.t]);
        if (app.ghostMainTrail.length > 400) app.ghostMainTrail.shift();
        app._mainTrailT = app.sys.t;
      }
    }
    const lag = app.ghosts.length ? app.sys.t - Math.min(...app.ghosts.map(g => g.t)) : 0;
    if (target > 0 && app.sys.n > 0 && lag < Math.max(target * 3, 0.1)) {
      advanced = app.sys.advance(target, mainBudget);
    }

    // each major body records its own climate history — the raw material for the graphs,
    // so the log can stop narrating every wiggle. Sampled on sim time (warp-independent);
    // when a buffer fills it halves its resolution and doubles the step, so the graph always
    // spans the WHOLE run in ~90–180 points no matter how long you play.
    if (!ui.paused && advanced > 0 && app.sys.t >= (app._histAt || 0)) {
      app._histStep = app._histStep || 20;
      let maxLen = 0;
      for (let i = 0; i < app.sys.n; i++) {
        const b = app.sys.meta[i];
        if (b.kind === 'comet' || b.kind === 'asteroid') continue;
        (b._hist = b._hist || []).push([app.sys.t, app.sys.tempOf(i), b.iceFrac || 0, b.water || 0, (b.atmo || 0) + (b.co2 || 0)]); // [t, temp°C, ice 0-1, water 0-1, pressure bar]
        if (b._hist.length > maxLen) maxLen = b._hist.length;
      }
      if (maxLen > 180) { // compress everyone in lockstep and stretch the sampling interval
        for (let i = 0; i < app.sys.n; i++) { const b = app.sys.meta[i]; if (b._hist) b._hist = b._hist.filter((_, k) => k % 2 === 0); }
        app._histStep *= 2;
      }
      // an eclipsing binary keeps a light curve too — the system's own instrument
      const lc = app.sys.binaryLightCurve && app.sys.binaryLightCurve();
      if (lc) { (app.sys._lcHist = app.sys._lcHist || []).push([app.sys.t, lc.frac]); if (app.sys._lcHist.length > 180) app.sys._lcHist = app.sys._lcHist.filter((_, k) => k % 2 === 0); }
      app._histAt = app.sys.t + app._histStep;
    }

    // binary light curve, fine-grained: a 41-day eclipse needs sub-day sampling, so this rides
    // the frame loop (sim-time keyed) and keeps roughly the last two orbits of the pair
    if (!ui.paused && advanced > 0 && app.sys.binaryLightCurve) {
      const lc = app.sys.binaryLightCurve();
      if (lc) {
        const buf = app.sys._lcLive = app.sys._lcLive || [];
        const lastT = buf.length ? buf[buf.length - 1][0] : -Infinity;
        // sample cadence: ~240 points per pair orbit
        const per = app.sys._lcPeriod || (app.sys._lcPeriod = (() => { const el = app.sys.orbitOf(lc.c); return el && el.bound ? el.period : 0.1; })());
        if (app.sys.t - lastT >= per / 240) {
          buf.push([app.sys.t, lc.frac]);
          while (buf.length > 2 && app.sys.t - buf[0][0] > per * 2.05) buf.shift();
        }
      }
    }

    // eclipses & transits — announced from what's visibly happening on screen (the sim's
    // half-year housekeeping is far too coarse to catch an hours-long shadow). A moon
    // slipping into its own planet's shadow is routine clockwork (Io does it every 42 hours)
    // — you SEE it go dark, but it earns no headline. Only the rare kind speaks: something
    // crossing between a PLANET and its sun (a transit / solar eclipse), once per event.
    if (!ui.paused && advanced > 0 && !app.sys.isHatchery && (now - (app._eclAt || 0)) > 250) {
      app._eclAt = now;
      const s = app.sys;
      for (let i = 0; i < s.n; i++) {
        const b = s.meta[i];
        if (ORR.isStellar(b.kind) || b.kind === 'comet' || b.kind === 'asteroid' || b.kind === 'moon' || b.m < 1e-9) continue;
        const e = s.eclipseOf(i);
        if (e >= 0.5 && !b._inEcl) {
          b._inEcl = true; b._eclOut = 0;
          const k = s.eclipserOf(i);
          if (k >= 0) {
            const K = s.meta[k], total = e >= 0.98;
            const isKMoonOfB = (s.orbitOf(k) || {}).attractor === i;
            const text = isKMoonOfB
              ? `${K.name} is crossing the face of ${b.name}'s sun — a ${total ? 'total' : 'partial'} solar eclipse sweeps ${b.name}.`
              : `${K.name} passes between ${b.name} and its sun — a ${total ? 'total' : 'partial'} eclipse.`;
            s.pushEvent('info', text);
          }
        } else if (b._inEcl && e < 0.1) {
          // back in the light for a moment before re-arming — one lap, one headline
          if (++b._eclOut > 8) b._inEcl = false;
        }
      }
    }

    // the selected body traces its real path — planet-level orbits only (moons
    // keep their clean ellipse). Perturbed orbits reveal their true rosette.
    const selId = ui.selectedId;
    if (selId == null) { app.selTrail = null; app.selTrailId = null; }
    else {
      if (selId !== app.selTrailId) { // selection changed → start fresh
        app.selTrailId = selId; app.selTrail = []; app._selTrailT = null; app.selTrailStep = 0.01;
        const si = app.sys.indexOf(selId);
        const el = si >= 0 ? app.sys.orbitOf(si) : null;
        app.selTrailOn = !!(el && el.bound && (ORR.isStellar(app.sys.meta[el.attractor].kind) || el.pair >= 0));
        if (app.selTrailOn && el.period) app.selTrailStep = Math.max(0.0008, el.period / 120);
        app.selTrailPeriod = (el && el.period) ? el.period : 0;
      }
      if (app.selTrailOn && !ui.paused) {
        const si = app.sys.indexOf(selId);
        if (si >= 0 && (app._selTrailT == null || app.sys.t - app._selTrailT >= app.selTrailStep)) {
          app.selTrail.push([app.sys.x[si], app.sys.y[si], app.sys.t]);
          // keep exactly ONE lap of trail — by TIME, not point count. At high warp the samples
          // are sparse, so a count cap would span MANY laps and smear into a spirograph; capping
          // by time holds it to a single ring (coarse when blitzing, smooth when watching), which
          // the body still "eats" as it laps.
          const oneLap = app.selTrailPeriod || app.selTrailStep * 118;
          while (app.selTrail.length > 3 && app.sys.t - app.selTrail[0][2] > oneLap) app.selTrail.shift();
          if (app.selTrail.length > 400) app.selTrail.shift(); // hard safety
          app._selTrailT = app.sys.t;
        }
      }
    }
    if (app.ghosts.length && !ui.paused) reportDivergence();
    const inst = dtReal > 0 ? advanced / dtReal : 0;
    ui.effRate += (inst - ui.effRate) * 0.08;

    ORR.render(app.sys, ui.selectedId, ui.hoverId, ui.showLabels, now);
    ORR.uiTick(now);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();

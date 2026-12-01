// Orrery — canvas renderer: starfield, orbit ellipses, glowing bodies, impact fx
var ORR = globalThis.ORR = globalThis.ORR || {};
(function () {
  const canvas = document.getElementById('space');
  const ctx = canvas.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  let starCanvas = null;

  const cam = ORR.cam = {
    cx: 0, cy: 0,            // world center (AU)
    scale: 100,              // px per AU
    followId: null,
    tw: null,               // active fly-to / frame tween
  };

  // smoothly pan + zoom to frame a single body, then lock onto it
  ORR.flyToBody = function (id) {
    const sys = ORR.app.sys, i = sys ? sys.indexOf(id) : -1;
    if (i < 0) return;
    cam.tw = { fromX: cam.cx, fromY: cam.cy, fromS: cam.scale,
      toX: sys.x[i], toY: sys.y[i], toS: Math.min(60 / sys.R[i], 6e7), t: 0, dur: 0.6, followId: id };
    cam.followId = null;
  };
  // pull back to frame every real body (comets excluded so the swarm can't blow out the view)
  ORR.frameSystem = function () {
    const sys = ORR.app.sys; if (!sys || !sys.n) return;
    let minx = 1e30, maxx = -1e30, miny = 1e30, maxy = -1e30, any = false;
    for (let i = 0; i < sys.n; i++) {
      const k = sys.meta[i].kind; if (k === 'comet' || k === 'asteroid') continue;
      any = true;
      if (sys.x[i] < minx) minx = sys.x[i]; if (sys.x[i] > maxx) maxx = sys.x[i];
      if (sys.y[i] < miny) miny = sys.y[i]; if (sys.y[i] > maxy) maxy = sys.y[i];
    }
    if (!any) return;
    const spanX = Math.max(maxx - minx, 0.1), spanY = Math.max(maxy - miny, 0.1);
    cam.tw = { fromX: cam.cx, fromY: cam.cy, fromS: cam.scale,
      toX: (minx + maxx) / 2, toY: (miny + maxy) / 2,
      toS: Math.max(0.15, Math.min(W / (spanX * 1.25), H / (spanY * 1.25))), t: 0, dur: 0.7, followId: null };
    cam.followId = null;
  };

  function resize() {
    dpr = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    makeStars();
    if (!resize.done) {
      cam.scale = ORR.startScale();
      resize.done = true;
    }
  }
  // the opening view of a sun-centered system: Mars's orbit in frame. A phone-narrow screen
  // would squeeze Venus + Mercury under the Sun's disc, so it frames the inner planets instead
  // (Mars still fits; the belt runs off the edge). Every preset that starts at the Sun uses it.
  ORR.startScale = function () {
    const w = window.innerWidth, h = window.innerHeight;
    let s = Math.min(w, h) / 7;
    if (w < 600) s = Math.max(s, w / 4);
    return s;
  };

  let twinkles = [];
  function makeStars() {
    starCanvas = document.createElement('canvas');
    starCanvas.width = W * dpr; starCanvas.height = H * dpr;
    const sc = starCanvas.getContext('2d');
    sc.scale(dpr, dpr);
    let seed = 12345;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    for (let i = 0; i < 550; i++) {
      const x = rnd() * W, y = rnd() * H, r = 0.25 + rnd() * 1.0;
      sc.globalAlpha = 0.15 + rnd() * 0.55;
      sc.fillStyle = rnd() < 0.12 ? '#cfe0ff' : rnd() < 0.24 ? '#ffe9c9' : '#e8ecf5';
      sc.beginPath(); sc.arc(x, y, r, 0, 7); sc.fill();
    }
    // a handful of live twinklers on top of the static field
    twinkles = [];
    for (let i = 0; i < 55; i++) {
      twinkles.push({ x: rnd() * W, y: rnd() * H, r: 0.5 + rnd() * 1.0, ph: rnd() * 6.28, sp: 0.6 + rnd() * 1.6 });
    }
  }

  window.addEventListener('resize', resize);
  resize();

  const sx = wx => (wx - cam.cx) * cam.scale + W / 2;
  const sy = wy => H / 2 - (wy - cam.cy) * cam.scale;
  ORR.screenToWorld = (px, py) => [(px - W / 2) / cam.scale + cam.cx, (H / 2 - py) / cam.scale + cam.cy];

  // orbit paths are recomputed at ~8 Hz and cached relative to the attractor
  let orbitCache = [];   // {attrId, pts: [[dx,dy],...], color, e}
  let orbitCacheAt = -1;
  let _orbitSmooth = new Map(); // id -> smoothed ellipse pts, low-passed frame-to-frame to kill jitter
  let _pnSeed = null, _pnNoise = null; // cached portrait surface noise — reused across spin redraws

  function computeOrbits(sys, now, selectedId) {
    if (now - orbitCacheAt < 120) return;
    orbitCacheAt = now;
    orbitCache = [];
    const prevSmooth = _orbitSmooth; _orbitSmooth = new Map(); // stale entries (removed bodies) drop out
    for (let i = 0; i < sys.n; i++) {
      const el = sys.orbitOf(i);
      if (!el || !el.bound || el.e >= 0.995) continue;
      const j = el.attractor;
      // minor bodies (comets, asteroids) don't each stamp a full orbit ring — a
      // swarm would be a cat's-cradle. Only the selected one shows its path.
      const mb = sys.meta[i];
      if ((mb.kind === 'comet' || mb.kind === 'asteroid') && mb.id !== selectedId) continue;
      // skip drawing satellite orbits when they'd be sub-pixel
      if (el.a * cam.scale < 4) continue;
      const pts = [];
      const NPT = 96;
      const bAxis = el.a * Math.sqrt(Math.max(0, 1 - el.e * el.e));
      for (let k = 0; k <= NPT; k++) {
        // step by ECCENTRIC anomaly, not true anomaly — points stay evenly spaced
        // around the ellipse even at high eccentricity (Halley), so no polygonal aphelion
        const E = k / NPT * 2 * Math.PI;
        const xf = el.a * (Math.cos(E) - el.e), yf = bAxis * Math.sin(E); // measured from the focus (star)
        pts.push([xf * el.px + yf * el.qx, xf * el.py + yf * el.qy]);
      }
      // low-pass the ellipse against last frame so a slowly-perturbed orbit (Pluto's
      // resonance wobble) settles into a steady guide instead of jittering each recompute.
      // BUT only when the change is SMALL — a fast-precessing/chaotic orbit (a body right
      // next to the star) leaps between wildly different ellipses, and averaging those
      // point-by-point smears them into a scribble. On a big leap, snap (leave it raw).
      const sid = sys.meta[i].id, prevP = prevSmooth.get(sid);
      // a circumbinary planet's osculating ellipse BREATHES over the binary period
      // (Kepler-16b feels two moving suns, not one point mass), so its instantaneous
      // guide swings frame-to-frame. For a paired body, widen the snap tolerance and
      // slow the blend — the wobble averages into one steady mean ring instead of jumping.
      const paired = el.pair >= 0;
      const snapT = paired ? el.a * 3 : el.a * 0.25;
      const blend = paired ? 0.05 : 0.1;
      if (prevP && prevP.length === pts.length) {
        let dmax = 0;
        for (let k = 0; k < pts.length; k += 8) { const dx = pts[k][0] - prevP[k][0], dy = pts[k][1] - prevP[k][1]; const d = dx * dx + dy * dy; if (d > dmax) dmax = d; }
        if (Math.sqrt(dmax) < snapT) { // steady enough to smooth; otherwise snap
          for (let k = 0; k < pts.length; k++) { pts[k][0] = prevP[k][0] + (pts[k][0] - prevP[k][0]) * blend; pts[k][1] = prevP[k][1] + (pts[k][1] - prevP[k][1]) * blend; }
        }
      }
      _orbitSmooth.set(sid, pts);
      // a circumbinary orbit is measured about the two stars' BARYCENTER, so it
      // must be drawn there too — else the planet floats off its own line
      orbitCache.push({ id: sys.meta[i].id, attrId: sys.meta[j].id, pairId: el.pair >= 0 ? sys.meta[el.pair].id : null, pts, color: sys.meta[i].color, e: el.e });
    }
  }

  // relative-size floor: even zoomed all the way out, a bigger world reads bigger.
  // Real radii span a vast range (the Sun is ~285× Mercury), so we compress it with a
  // gentle power curve — the ORDER stays honest (Jupiter > Earth > Mercury, always),
  // nothing vanishes, and the Sun doesn't swallow the screen. Zoom in and R*scale takes
  // over: true size returns as you approach.
  const R_REF = 4.26e-5; // Earth's radius in AU — the reference "1×" world
  function sizeMul(R, b) {
    const m = Math.pow((R || R_REF) / R_REF, 0.42);
    // per-class minimums so a dense remnant still reads as a star and no rock disappears
    const floor = ORR.isStar(b.kind) ? 2.0 : (b.kind === 'moon' || b.kind === 'asteroid') ? 0.5 : 0.62;
    return Math.min(8, Math.max(floor, m));
  }
  // real body radii in AU are microscopic, so R*scale never beats the floor at any
  // ordinary zoom. The floor GROWS as you scroll in (zoomBoost), now scaled per-body
  // by real radius (sizeMul) so relative sizes show even with the whole system in frame.
  // Past 16× it keeps growing, only more gently (¼ power): a hard cap left a dead band — for
  // Earth, ~30× of zoom where the floor had stopped growing but true size hadn't caught up yet,
  // so the disc sat frozen at 48 px and zooming looked broken. Now apparent size always answers
  // the zoom, and the floor still hands over smoothly to true size as you close in.
  function zoomBoost() {
    const b = Math.sqrt(cam.scale / 150);
    if (b <= 1) return 1;
    return b <= 16 ? b : 16 * Math.sqrt(b / 16);
  }
  // a moon is drawn only as far as its orbit is RESOLVABLE. Zoomed out, Io's whole orbit is
  // under a pixel — the moon can't honestly be shown apart from Jupiter, so instead of piling
  // it onto his disc (or shrinking him to make room) it simply fades away, and returns as you
  // zoom in and the orbit opens into a ring. The parent never has to lie about its size.
  // 0 = invisible (orbit ≤ ~4px), 1 = fully drawn (orbit ≥ ~14px). Cached per orbit-recompute.
  function moonVisibility(sys, i) {
    const b = sys.meta[i];
    // stars, comets and asteroids never fade this way (comets/asteroids have their own rules)
    if (ORR.isStellar(b.kind) || b.kind === 'comet' || b.kind === 'asteroid') return 1;
    if (b._mvAt === orbitCacheAt && b._mvScale === cam.scale) return b._mv;
    let v = 1;
    const el = sys.orbitOf(i);
    // any bound satellite of ANY parent — a moon around its planet, or an inner planet around
    // its star: zoomed far out, Mercury's whole orbit is inside the Sun's drawn disc, so the
    // Sun would "eat" it just like Jupiter ate Io. Same honest cure: it isn't resolvable, so
    // it fades. For a circumbinary world the parent is the pair — measure from the barycenter.
    if (el && el.bound) {
      const j = el.attractor;
      let cx = sys.x[j], cy = sys.y[j], parentPx;
      if (el.pair >= 0) {
        const k = el.pair, M = sys.m[j] + sys.m[k];
        cx = (sys.m[j] * sys.x[j] + sys.m[k] * sys.x[k]) / M; cy = (sys.m[j] * sys.y[j] + sys.m[k] * sys.y[k]) / M;
        // the pair's "limb" = the farther star's drawn edge from the barycenter
        const dj = Math.hypot(sys.x[j] - cx, sys.y[j] - cy) * cam.scale, dk = Math.hypot(sys.x[k] - cx, sys.y[k] - cy) * cam.scale;
        const rj = drawRadius(sys.R[j], sys.meta[j]), rk = drawRadius(sys.R[k], sys.meta[k]);
        parentPx = Math.max(dj + rj, dk + rk);
      } else {
        parentPx = drawRadius(sys.R[j], sys.meta[j]);
      }
      const distPx = Math.hypot(sys.x[i] - cx, sys.y[i] - cy) * cam.scale;
      // resolvable once its own drawn disc sits clear of the parent's drawn limb: fade over
      // ~10px past it. (Measuring only the moon's CENTER let a big drawn moon slide halfway onto
      // her planet before fading — both discs are enlarged, so both must fit.)
      const selfPx = drawRadius(sys.R[i], b);
      v = Math.min(1, Math.max(0, (distPx - parentPx - selfPx - 2) / 10));
    }
    b._mvAt = orbitCacheAt; b._mvScale = cam.scale; b._mv = v;
    return v;
  }
  ORR.moonVisibility = moonVisibility;
  function drawRadius(R, b, sys, i) {
    let floor = 3.0 * zoomBoost() * sizeMul(R, b);
    // zoomed far out (wider than the opening view), every floor shrinks by the SAME factor — at
    // a fixed ~22 px the Sun swallowed the inner orbits and half the asteroid belt, and shrinking
    // only the stars let Jupiter outgrow the Sun. Together, the order (and ratios) stay honest;
    // a 1.2 px minimum keeps the smallest worlds visible (clicks have a 14 px grab margin anyway).
    floor = Math.max(1.2, floor * Math.min(1, Math.max(0.35, Math.sqrt(cam.scale / 60))));
    return Math.max(R * cam.scale, floor);
  }

  // ---- rings ----
  // A ring system's structure as fractions of its span [f0, f1, brightness]. Real systems carry
  // measured bands (data.js); a fresh debris ring from a shredded moon gets the generic profile
  // tidal spreading produces — a faint inner sheet, a dense middle, a gap, an outer ring.
  const GENERIC_BANDS = [[0, 0.27, 0.35], [0.27, 0.62, 1], [0.62, 0.68, 0.06], [0.68, 0.92, 0.72],
    [0.92, 0.94, 0.10], [0.94, 0.97, 0.60], [0.97, 1, 0.18]];
  const bandCache = new WeakMap();
  function ringBands(rg) {
    if (!rg.bands || !rg.bands.length) return GENERIC_BANDS;
    let f = bandCache.get(rg);
    if (!f) {
      const span = rg.r1 - rg.r0;
      f = rg.bands.map(([a, b, d]) => [(a - rg.r0) / span, (b - rg.r0) / span, d]);
      bandCache.set(rg, f);
    }
    return f;
  }
  ORR.ringBands = ringBands;
  // how much of a ring system's span is actually material, weighted by brightness (0..1-ish),
  // scaled by the system's own opacity: 1 = a Saturn-dense sheet, ~0 = Jupiter's dust
  const shadeCache = new WeakMap();
  function ringShade(rg) {
    let s = shadeCache.get(rg);
    if (s == null) {
      const cover = ringBands(rg).reduce((t, [f0, f1, d]) => t + (f1 - f0) * d, 0);
      s = Math.min(1, (rg.alpha ?? 0.35) * cover / (0.35 * 0.57)); // Saturn's own value → 1
      shadeCache.set(rg, s);
    }
    return s;
  }

  // How far out (screen px, in the ring plane) a planet's rings may reach before they would
  // cover a moon that truly orbits outside them: the closest approach a·(1−e) of the innermost
  // VISIBLE such moon, minus that moon's drawn radius. Orbits rather than current positions, so
  // the limit holds still while the moons go round. Cached per frame (both ring passes use it).
  function ringRoom(sys, i, b) {
    const key = sys.t + '|' + cam.scale;
    if (b._ringRoomKey === key) return b._ringRoom;
    let outer = 0;
    for (const rg of b.rings) outer = Math.max(outer, rg.r1);
    let room = Infinity;
    for (let j = 0; j < sys.n; j++) {
      if (j === i || sys.m[j] >= sys.m[i] || sys.attractorOf(j) !== i) continue;
      const el = sys.orbitOf(j);
      if (!el || !el.bound) continue;
      const peri = el.a * (1 - el.e);
      if (peri <= outer) continue; // a moon genuinely inside the rings (a shepherd): no limit
      if (moonVisibility(sys, j) <= 0) continue; // faded moons don't crowd anything
      room = Math.min(room, peri * cam.scale - drawRadius(sys.R[j], sys.meta[j]) - 4);
    }
    b._ringRoomKey = key; b._ringRoom = room;
    return room;
  }

  // Rings on the map, seen from above the ecliptic: a ring is a circle in the planet's equatorial
  // plane, so from above it projects to an ellipse — squashed by |cos tilt| along the direction the
  // pole leans (Saturn, 26.7°: nearly round; Uranus, 97.8°: a narrow ellipse standing across the
  // planet). Drawn twice: the far half under the globe (front=false), then the near half again
  // over it (front=true, clipped to the disc) — the part of the ring that passes in front.
  function drawMapRings(sys, i, b, px, py, pr, front, fade = 1) {
    const e = (b.tilt || 0) * Math.PI / 180, az = (b.axisAz || 0) * Math.PI / 180;
    const ce = Math.cos(e), squash = Math.max(Math.abs(ce), 0.03);
    // radii in units of the planet's DRAWN radius: the size floor may inflate the disc past its
    // true pixel size, and the rings must inflate with it or they collapse into the limb
    const k = pr / Math.max(sys.R[i] * cam.scale, 1e-9);
    const st = sys.brightestStarFor ? sys.brightestStarFor(i) : -1;
    let shadowAng = null;
    if (st >= 0 && st !== i) {
      const so = sys.meta[st]._pairOff;
      const dxs = sys.x[i] - sys.x[st] - (so ? so.x : 0), dys = sys.y[i] - sys.y[st] - (so ? so.y : 0);
      const ang = Math.atan2(-dys, dxs) + az; // screen anti-star direction, into the ring frame
      shadowAng = Math.atan2(Math.sin(ang), Math.cos(ang) / squash);
    }
    ctx.save();
    if (front) { ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.clip(); }
    const base = ctx.getTransform(); // unsquashed: hairlines are stroked in this frame (below)
    // ring frame: local +x points where the north pole leans (screen angle −az), squashed
    ctx.translate(px, py); ctx.rotate(-az); ctx.scale(squash, 1);
    if (front) {
      // ring points on the pole-ward side sit BELOW the planet's center when the axis tips toward
      // us (cos tilt > 0) — so the near half is the other side; past 90° tilt the halves swap
      ctx.beginPath();
      if (ce >= 0) ctx.rect(-1e6, -1e6, 1e6, 2e6); else ctx.rect(0, -1e6, 1e6, 2e6);
      ctx.clip();
    }
    const room = ringRoom(sys, i, b);
    for (const rg of b.rings) {
      const R0 = Math.max(rg.r0 * cam.scale * k, pr + 2);
      // inflated with the disc, a ring could reach past moons that really orbit far outside it
      // (Jupiter's end at 226,000 km; Io circles at 421,700) — so it is squeezed to fit inside
      // the innermost visible moon's closest approach, or left out when there's no room at all
      const R1 = Math.min(Math.max(rg.r1 * cam.scale * k, R0 + 2), room);
      if (R1 < R0 + 2) continue;
      const span = R1 - R0;
      const col = rg.color && rg.color[0] === '#' ? rg.color : '#c9bfa8';
      const A = rg.alpha ?? 0.35;
      if (span < 3) { // too thin to structure — one soft band
        ctx.beginPath(); ctx.arc(0, 0, (R0 + R1) / 2, 0, Math.PI * 2);
        ctx.strokeStyle = col; ctx.globalAlpha = A * fade; ctx.lineWidth = span; ctx.stroke();
        continue;
      }
      for (const [f0, f1, dens] of ringBands(rg)) {
        const r0b = R0 + f0 * span, r1b = R0 + f1 * span, w = r1b - r0b;
        ctx.strokeStyle = col;
        if (w < 3) {
          // a narrow ring (Uranus's, the F ring): the PATH follows the squashed ellipse, but the
          // stroke is laid in the unsquashed frame — otherwise where the ellipse runs edge-on past
          // the globe a hairline would be foreshortened to a fraction of a pixel and vanish
          ctx.beginPath(); ctx.arc(0, 0, (r0b + r1b) / 2, 0, Math.PI * 2);
          ctx.save(); ctx.setTransform(base);
          ctx.globalAlpha = Math.min(1, A * dens * 1.35 * Math.max(0.35, Math.min(1, w / 0.9))) * fade;
          ctx.lineWidth = Math.max(0.9, w * squash);
          ctx.stroke();
          ctx.restore();
          continue;
        }
        const nSub = Math.max(1, Math.min(14, Math.round(w / 2.2)));
        for (let s = 0; s < nSub; s++) {
          const rr = r0b + (s + 0.5) * w / nSub;
          // ringlet contrast: a gentle deterministic ripple so bands aren't flat paint
          const ripple = 0.8 + 0.2 * Math.sin(rr * 0.9 + s * 1.7);
          ctx.beginPath(); ctx.arc(0, 0, rr, 0, Math.PI * 2);
          ctx.globalAlpha = Math.min(1, A * dens * ripple * 1.35) * fade; ctx.lineWidth = w / nSub + 0.4;
          ctx.stroke();
        }
      }
      // the planet's shadow across the rings: the globe's silhouette swept away from the star,
      // as wide as the disc, its edges softened (the sun is a disc, not a point — the penumbra).
      // A shadow can only take away the light the ring itself reflects, so its depth follows the
      // ring's material: deep on Saturn's dense sheets, nothing on Jupiter's dust or across the
      // empty space between Uranus's hairlines (a fixed-depth shadow there painted a black block
      // over the Sun's glow).
      const shade = ringShade(rg);
      if (shadowAng != null && shade > 0.01) {
        ctx.save();
        ctx.globalAlpha = fade * shade;
        ctx.beginPath(); ctx.arc(0, 0, R1, 0, Math.PI * 2); ctx.arc(0, 0, R0, 0, Math.PI * 2, true); ctx.clip();
        ctx.rotate(shadowAng);
        const half = pr * 1.04;
        const across = ctx.createLinearGradient(0, -half, 0, half);
        across.addColorStop(0.00, 'rgba(4,5,12,0)');
        across.addColorStop(0.16, 'rgba(4,5,12,0.62)');
        across.addColorStop(0.50, 'rgba(4,5,12,0.80)');
        across.addColorStop(0.84, 'rgba(4,5,12,0.62)');
        across.addColorStop(1.00, 'rgba(4,5,12,0)');
        ctx.fillStyle = across;
        ctx.beginPath();
        ctx.moveTo(0, -half); ctx.lineTo(R1 / squash + 2, -half * 0.94); ctx.lineTo(R1 / squash + 2, half * 0.94); ctx.lineTo(0, half); ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1; ctx.lineWidth = 1;
  }

  // seeded value-noise lattice for the portrait shader
  function makePortraitNoise(seed0) {
    const perm = new Uint8Array(512);
    let s = (seed0 >>> 0) || 1;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const p = [...Array(256).keys()];
    for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    const val = (xi, yi) => perm[(perm[xi & 255] + yi) & 255] / 255;
    const sm = t => t * t * (3 - 2 * t);
    return function (x, y) {
      const xi = Math.floor(x), yi = Math.floor(y);
      const xf = x - xi, yf = y - yi;
      const a = val(xi, yi), b = val(xi + 1, yi), cq = val(xi, yi + 1), d = val(xi + 1, yi + 1);
      const u = sm(xf), v = sm(yf);
      return a + (b - a) * u + (cq - a) * v + (a - b - cq + d) * u * v;
    };
  }

  // ---- portraits: a window-seat view of the selected world, every stroke
  // derived from its actual state — ruin the climate and the face changes ----
  function hexA(hex, a) {
    if (hex.length === 4) hex = '#' + [...hex.slice(1)].map(ch => ch + ch).join('');
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  }

  // ---- stars: a real surface, as the eye would see it ----
  // The color of a blackbody at temperature T (K): Tanner Helland's fit to the CIE color curve.
  // The Sun (5,772 K) comes out warm white, a 2,500 K red dwarf orange, a 20,000 K star blue-white.
  function blackbodyRGB(T) {
    const t = T / 100;
    let r, g, bl;
    if (t <= 66) { r = 255; g = 99.4708 * Math.log(t) - 161.1196; }
    else { r = 329.6987 * Math.pow(t - 60, -0.1332); g = 288.1222 * Math.pow(t - 60, -0.0755); }
    if (t >= 66) bl = 255; else if (t <= 19) bl = 0; else bl = 138.5177 * Math.log(t - 10) - 305.0448;
    const k = v => Math.max(0, Math.min(255, v));
    return [k(r), k(g), k(bl)];
  }
  // effective temperature from what the simulation already knows: L = 4πR²σT⁴, in solar units
  ORR.starTeff = function (sys, i) {
    const b = sys.meta[i];
    const L = ORR.luminosity(b.m, b.kind, b.age);
    const Rs = sys.R[i] / 4.6524e-3;
    return 5772 * Math.pow(Math.max(L, 1e-9) / (Rs * Rs), 0.25);
  };
  // cellular (Worley) noise: distance to the nearest and second-nearest of a jittered grid of
  // points. F2 − F1 is ~0 along the borders between cells — the dark intergranular lanes, where
  // cooled gas sinks back down between the bright, rising cell centers.
  function worleyLanes(x, y, seed) {
    const xi = Math.floor(x), yi = Math.floor(y);
    let f1 = 9, f2 = 9;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const gx = xi + k, gy = yi + j;
      let h = Math.imul(gx, 374761393) ^ Math.imul(gy, 668265263) ^ Math.imul(seed, 2246822519);
      h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
      const dx = gx + ((h & 1023) / 1023) - x, dy = gy + (((h >>> 10) & 1023) / 1023) - y;
      const d = dx * dx + dy * dy;
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    return Math.sqrt(f2) - Math.sqrt(f1);
  }
  // the sunspot pattern renews about once a solar rotation (spots live weeks to months)
  const SPOT_EPOCH_YR = 0.08;
  ORR.spotEpoch = (sys) => Math.floor((sys.t || 0) / SPOT_EPOCH_YR);

  // Paints a star's visible surface per pixel into the square around (cx, cy):
  //  · limb darkening, the Sun's measured quadratic law I(μ) = 1 − a(1−μ) − b(1−μ)², PER COLOR:
  //    blue darkens most toward the limb, red least (at the edge the Sun keeps ~44% of its red but
  //    ~20% of its blue) — which is why the limb glows warm while the center looks white
  //  · exposure: a star is blinding, so its light passes through a camera-like response curve that
  //    keeps the center at the star's true color and lets the dim limb fall off softly
  //  · granulation: polygonal convection cells with dark lanes between them — shown far coarser than the
  //    real ~1,000 km granules (1/700 of the Sun's radius would be invisible)
  //  · sunspots in bipolar groups at low latitudes, as many as the star's activity sets, riding
  //    DIFFERENTIAL rotation (the Sun's equator turns in 25 days, its poles in ~35)
  //  · faculae: bright patches around the spot groups, visible toward the limb
  function paintStarSurface(c, sys, i, b, cx, cy, R, d2, phase, seed0) {
    const T = ORR.starTeff(sys, i);
    const core = blackbodyRGB(T).map(v => v / 255);
    const LA = [0.36, 0.47, 0.60], LB = [0.20, 0.23, 0.20]; // quadratic limb-darkening, R / G / B
    const EXPO = 0.5, EXPO_N = 1 / (1 - Math.exp(-EXPO));
    const act = sys.activityOf ? sys.activityOf(i) : 0;
    let noise;
    if (_pnSeed === seed0 && _pnNoise) noise = _pnNoise;
    else { noise = makePortraitNoise(seed0); _pnNoise = noise; _pnSeed = seed0; }
    // spot groups for this epoch: seeded, so the same star at the same date shows the same sky
    let s = ((seed0 * 2654435761) ^ (ORR.spotEpoch(sys) * 40503)) >>> 0 || 1;
    const r01 = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const nSpots = act > 0.06 ? Math.round(act * act * 22 + act * 4) : 0;
    const spots = [];
    for (let g = 0; spots.length < nSpots && g < 40; g++) {
      const hemi = r01() < 0.5 ? -1 : 1;
      const lat = hemi * (0.09 + r01() * 0.5);             // ~5°–35°, both hemispheres
      const lon = r01() * Math.PI * 2;
      const big = 0.022 + r01() * 0.03 * (0.6 + act);      // umbra angular radius (rad)
      spots.push({ lat, lon, ru: big });                    // leader
      if (spots.length < nSpots)                            // follower: trails in longitude, a bit poleward (Joy's law)
        spots.push({ lat: lat + hemi * 0.04, lon: lon - 0.13 - r01() * 0.06, ru: big * (0.6 + r01() * 0.4) });
    }
    for (const sp of spots) { sp.sl = Math.sin(sp.lat); sp.cl = Math.cos(sp.lat); }
    const s0 = Math.ceil((R + 2) * d2) * 2;
    const px0 = Math.round(cx * d2 - s0 / 2), py0 = Math.round(cy * d2 - s0 / 2);
    const img = c.getImageData(px0, py0, s0, s0);
    const data = img.data;
    for (let yy = 0; yy < s0; yy++) {
      for (let xx = 0; xx < s0; xx++) {
        const nx = (xx + 0.5 - s0 / 2) / (R * d2), ny = (yy + 0.5 - s0 / 2) / (R * d2);
        const r2 = nx * nx + ny * ny;
        if (r2 > 1.06) continue;
        const edge = Math.min(1, Math.max(0, (1 - Math.sqrt(r2)) * R * d2 * 0.9 + 0.5));
        if (edge <= 0) continue;
        const mu = Math.sqrt(Math.max(0, 1 - Math.min(r2, 1)));
        const lat = Math.asin(Math.max(-1, Math.min(1, -ny)));
        const sl = Math.sin(lat), s2 = sl * sl;
        const diff = 1 - 0.1625 * s2 - 0.121 * s2 * s2;      // the Sun's differential rotation law
        const lon = Math.atan2(nx, mu + 1e-6) + phase * diff;
        // granulation: cellular — bright cell centers, dark lanes along the borders
        const cl0 = Math.cos(lat);
        const gx = lon * 44 * cl0, gy = lat * 44;
        const lanes = worleyLanes(gx, gy, seed0);
        const n1 = noise(gx * 0.31, gy * 0.31), n2 = noise(gx * 0.9 + 17.3, gy * 0.9 + 5.1);
        const lane = Math.min(1, lanes / 0.22);
        let I = 0.9 + 0.08 * lane + 0.04 * (n2 - 0.5);
        // spots and faculae
        let spotDim = 1, fac = 0;
        const cl = Math.cos(lat);
        for (const sp of spots) {
          const cosd = sl * sp.sl + cl * sp.cl * Math.cos(lon - sp.lon);
          const d = Math.acos(Math.max(-1, Math.min(1, cosd)));
          const rp = sp.ru * 2.2;                            // penumbra reaches ~2.2× the umbra
          // umbra ~20% of the photosphere's light, a sharp step to the ~70% penumbra, which
          // then fades smoothly into the surrounding surface
          if (d < sp.ru) spotDim = Math.min(spotDim, 0.2);
          else if (d < rp) { const t = (d - sp.ru) / (rp - sp.ru); spotDim = Math.min(spotDim, 0.68 + 0.32 * t * t); }
          if (d < rp * 3.2) fac = Math.max(fac, 1 - d / (rp * 3.2));
        }
        const m1 = 1 - mu;
        I *= spotDim;
        const facB = 0.22 * fac * Math.pow(m1, 1.4) * (0.6 + 0.4 * n1); // faculae brighten toward the limb
        const o = (yy * s0 + xx) * 4;
        for (let k = 0; k < 3; k++) {
          const lin = core[k] * (I * (1 - LA[k] * m1 - LB[k] * m1 * m1) + facB);
          const v = 255 * Math.min(1, (1 - Math.exp(-EXPO * lin)) * EXPO_N);
          data[o + k] = data[o + k] * (1 - edge) + v * edge;
        }
        data[o + 3] = Math.max(data[o + 3], 255 * edge);
      }
    }
    c.putImageData(img, px0, py0);
  }
  ORR._paintStarSurface = paintStarSurface;

  ORR.drawPortrait = function (sys, i, cv, phase, opts) {
    const b = sys.meta[i];
    if (!b || !cv) return;
    phase = phase || 0; // longitude offset — the body's honest rotation about its axis
    opts = opts || {};
    const face = !!opts.face; // face mode: the same shader painted onto a transparent square for the MAP
    const d2 = face ? 1 : (window.devicePixelRatio || 1); // face canvases are sized in device px by the caller
    const cw = face ? opts.size : (cv.clientWidth || 206), ch = face ? opts.size : 122;
    if (cv.width !== Math.round(cw * d2) || cv.height !== Math.round(ch * d2)) { cv.width = Math.round(cw * d2); cv.height = Math.round(ch * d2); }
    const c = cv.getContext('2d');
    c.setTransform(d2, 0, 0, d2, 0, 0);
    if (face) c.clearRect(0, 0, cw, ch);

    // seeded rng from the name — the same world always sits for the same portrait
    let seed = 7;
    for (const l of b.name) seed = (seed * 31 + l.charCodeAt(0)) % 2147483647;
    if (seed < 2) seed = 99991;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    // deep-sky backdrop (the profile only — the map face floats on the real sky)
    if (!face) {
      const bg = c.createLinearGradient(0, 0, 0, ch);
      bg.addColorStop(0, '#080b1a'); bg.addColorStop(1, '#04050c');
      c.fillStyle = bg; c.fillRect(0, 0, cw, ch);
      for (let k = 0; k < 42; k++) {
        c.globalAlpha = 0.1 + rnd() * 0.45;
        c.fillStyle = rnd() < 0.2 ? '#ffe9c9' : '#e8ecf5';
        c.beginPath(); c.arc(rnd() * cw, rnd() * ch, 0.3 + rnd() * 0.8, 0, 7); c.fill();
      }
      c.globalAlpha = 1;
    } else { for (let k = 0; k < 42; k++) { rnd(); rnd(); rnd(); rnd(); } } // keep the seed stream aligned so faces match portraits

    const T = sys.tempOf(i);
    const cx = cw * 0.5, cy = face ? ch * 0.5 : ch * 0.52;
    const base = b.color || '#8a7f66';

    // ---- the hole sits for its portrait: darkness, ringed by stolen light ----
    if (b.kind === 'black hole') {
      const R = 22;
      const hg = c.createRadialGradient(cx, cy, R, cx, cy, R * 3);
      hg.addColorStop(0, 'rgba(255, 214, 140, 0.14)');
      hg.addColorStop(1, 'rgba(255, 214, 140, 0)');
      c.fillStyle = hg;
      c.beginPath(); c.arc(cx, cy, R * 3, 0, 7); c.fill();
      c.save();
      c.translate(cx, cy); c.rotate(-0.3); c.scale(1, 0.24); // a thin accretion whisper
      const ag = c.createRadialGradient(0, 0, R * 1.1, 0, 0, R * 2.6);
      ag.addColorStop(0, 'rgba(255, 190, 110, 0.5)');
      ag.addColorStop(1, 'rgba(255, 120, 60, 0)');
      c.strokeStyle = 'rgba(255, 190, 110, 0.35)';
      c.lineWidth = R * 0.5;
      c.beginPath(); c.arc(0, 0, R * 1.7, 0, 7); c.stroke();
      c.restore();
      c.fillStyle = '#000';
      c.beginPath(); c.arc(cx, cy, R, 0, 7); c.fill();
      c.strokeStyle = 'rgba(255, 222, 160, 0.9)';
      c.lineWidth = 1.6;
      c.beginPath(); c.arc(cx, cy, R + 2, 0, 7); c.stroke();
      return;
    }

    // ---- stars sit for a different kind of portrait ----
    if (ORR.isStellar(b.kind)) {
      const compact = b.kind === 'white dwarf' || b.kind === 'neutron star';
      // living stars (not remnants, not brown dwarfs) get a real surface — see paintStarSurface
      const surface = !compact && b.kind !== 'brown dwarf';
      const R = face ? opts.R : compact ? (b.kind === 'neutron star' ? 6 : 12) : b.kind === 'brown dwarf' ? 26 : 34;
      const col = compact ? (b.kind === 'neutron star' ? '#cfe0ff' : '#dfe6f5') : base;
      let g;
      if (!face) { // the map draws its own glow around a face
        g = c.createRadialGradient(cx, cy, R * 0.4, cx, cy, R * 3.1);
        g.addColorStop(0, hexA(col, compact ? 0.7 : 0.5));
        g.addColorStop(0.4, hexA(col, 0.14));
        g.addColorStop(1, hexA(col, 0));
        c.fillStyle = g;
        c.beginPath(); c.arc(cx, cy, R * 3.1, 0, 7); c.fill();
      }
      if (b.kind === 'neutron star') { // lighthouse beams
        for (const s of [0, Math.PI]) {
          c.save(); c.translate(cx, cy); c.rotate(-0.6 + s);
          const bgd = c.createLinearGradient(0, 0, R * 14, 0);
          bgd.addColorStop(0, 'rgba(207,224,255,0.5)'); bgd.addColorStop(1, 'rgba(207,224,255,0)');
          c.fillStyle = bgd;
          c.beginPath(); c.moveTo(0, 0); c.lineTo(R * 14, -R * 2.2); c.lineTo(R * 14, R * 2.2); c.closePath(); c.fill();
          c.restore();
        }
      }
      if (surface) paintStarSurface(c, sys, i, b, cx, cy, R, d2, phase, seed);
      else {
      g = c.createRadialGradient(cx - R * 0.25, cy - R * 0.25, R * 0.1, cx, cy, R);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(compact ? 0.7 : 0.45, lighten(col, 0.35));
      g.addColorStop(1, col);
      c.fillStyle = g;
      c.beginPath(); c.arc(cx, cy, R, 0, 7); c.fill();
      }
      if (!compact && !surface) { // a brown dwarf: faint mottling and its bands
        c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.clip();
        for (let k = 0; k < 28; k++) {
          const a = rnd() * 6.28, rr = Math.sqrt(rnd()) * R * 0.92;
          c.globalAlpha = 0.04 + rnd() * 0.06;
          c.fillStyle = rnd() < 0.35 ? '#000' : '#fff';
          c.beginPath(); c.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 0.8 + rnd() * 2.6, 0, 7); c.fill();
        }
        // starspots: dark magnetic knots, their number set by the star's real activity (young
        // or low-mass = restless). They ride the rotation: placed by longitude in the spinning
        // frame, so as the portrait turns they wheel across the disc and around the limb —
        // and they cluster at low latitudes, like the Sun's. A quiet old star shows barely any.
        const act = sys.activityOf ? sys.activityOf(i) : 0;
        if (act > 0.06) {
          const nSp = Math.round(act * act * 22 + act * 4); // ~1–2 for the Sun, ~25 for a wild dwarf
          for (let k = 0; k < nSp; k++) {
            const lon = rnd() * 6.28 + phase;                    // longitude in the ROTATING frame
            const lat = (rnd() - 0.5) * 0.9 * (rnd() < 0.7 ? 0.7 : 1.4); // mostly within ±30°
            const xr = Math.cos(lat) * Math.sin(lon), zr = Math.cos(lat) * Math.cos(lon);
            if (zr < 0.05) continue;                             // on the far side
            const yr = Math.sin(lat);
            const px = cx + xr * R * 0.96, py = cy + yr * R * 0.96;
            const sz = (0.9 + rnd() * 1.6) * (0.7 + 0.6 * act) * Math.sqrt(zr); // foreshortened at the limb
            const ug = c.createRadialGradient(px, py, 0, px, py, sz * 2.1);
            ug.addColorStop(0, 'rgba(20,8,4,0.85)');            // umbra
            ug.addColorStop(0.45, 'rgba(90,40,10,0.45)');       // penumbra
            ug.addColorStop(1, 'rgba(90,40,10,0)');
            c.globalAlpha = 1; c.fillStyle = ug;
            c.beginPath(); c.arc(px, py, sz * 2.1, 0, 7); c.fill();
          }
        }
        if (b.kind === 'brown dwarf') { // banded, like a failed Jupiter
          for (let k = 0; k < 5; k++) {
            c.globalAlpha = 0.12;
            c.fillStyle = k % 2 ? '#3a2028' : '#000';
            c.fillRect(cx - R, cy - R + k * R * 0.4, R * 2, R * 0.2);
          }
        }
        c.restore(); c.globalAlpha = 1;
      }
      // a flare in progress: the whole disc brightens and a bright knot blooms at the limb
      const fb = sys.flareBoost ? sys.flareBoost(i) : 0;
      if (fb > 0.01) {
        c.globalAlpha = Math.min(0.55, fb * 0.9);
        c.fillStyle = '#ffffff';
        c.beginPath(); c.arc(cx, cy, R, 0, 7); c.fill();
        const fa = (b._flareAz ?? (b._flareAz = rnd() * 6.28));
        const fx = cx + Math.cos(fa) * R * 0.92, fy = cy + Math.sin(fa) * R * 0.92;
        const fg = c.createRadialGradient(fx, fy, 0, fx, fy, R * (0.35 + fb * 0.6));
        fg.addColorStop(0, `rgba(255,255,255,${Math.min(0.95, fb * 1.4).toFixed(2)})`);
        fg.addColorStop(0.5, `rgba(255,230,180,${Math.min(0.5, fb * 0.8).toFixed(2)})`);
        fg.addColorStop(1, 'rgba(255,220,160,0)');
        c.globalAlpha = 1; c.fillStyle = fg;
        c.beginPath(); c.arc(fx, fy, R * (0.35 + fb * 0.6), 0, 7); c.fill();
      }
      return;
    }

    // ---- worlds ----
    const giant = b.m >= 1e-5;
    let R = face ? opts.R : (giant ? 42 : 36);
    let ringOut = 0;
    if (!face && b.rings && b.rings.length) { R = giant ? 30 : 27; }

    // rings, back half first (they pass behind the globe)
    const squash = 0.32;
    const drawRing = (front) => {
      if (!b.rings) return;
      for (const rg of b.rings) {
        const rout = Math.min(R * rg.r1 / sys.R[i], cw * 0.46);
        const rin = Math.max(rout * (rg.r0 / rg.r1), R * 1.05);
        if (rout <= rin) continue;
        ringOut = Math.max(ringOut, rout);
        c.save();
        // the ring plane is the equator's plane: it leans exactly as the globe's bands do (the
        // shader turns the globe by −tilt on screen), so Uranus's rings stand nearly upright
        c.translate(cx, cy); c.rotate(-(b.tilt || 0) * Math.PI / 180); c.scale(1, squash);
        const rcol = rg.color && rg.color[0] === '#' ? rg.color : '#c9bfa8';
        for (const [f0, f1, dens] of ringBands(rg)) {
          const w = (f1 - f0) * (rout - rin);
          c.strokeStyle = hexA(rcol, Math.min(1, (rg.alpha || 0.35) * dens * 1.4 * (w < 0.8 ? Math.max(0.4, w / 0.8) : 1)));
          c.lineWidth = Math.max(w, 0.8);
          c.beginPath();
          c.arc(0, 0, rin + (f0 + f1) / 2 * (rout - rin), front ? 0 : Math.PI, front ? Math.PI : 2 * Math.PI);
          c.stroke();
        }
        c.restore();
      }
    };
    if (!face) drawRing(false); // the map draws rings itself

    // ---- the globe, shaded per pixel: a tiny planet renderer ----
    // fractal value noise gives coastlines, cloud fields and band turbulence;
    // real sphere normals give the lighting; the state gives everything else
    // reuse the surface noise across spin redraws — rebuild only when the body changes
    let noise;
    if (_pnSeed === seed && _pnNoise) noise = _pnNoise;
    else { noise = makePortraitNoise(seed); _pnNoise = noise; _pnSeed = seed; }
    const fbm = (x, y, oct) => {
      let f = 0, amp = 0.5, tot = 0;
      for (let o = 0; o < oct; o++) { f += amp * noise(x, y); tot += amp; x = x * 2.03 + 13.7; y = y * 1.97 + 7.3; amp *= 0.5; }
      return f / tot;
    };
    const RGB = hx => {
      if (hx.length === 4) hx = '#' + [...hx.slice(1)].map(q => q + q).join('');
      const n = parseInt(hx.slice(1), 16);
      return [n >> 16, (n >> 8) & 255, n & 255];
    };
    const mix = (a, b2, t) => [a[0] + (b2[0] - a[0]) * t, a[1] + (b2[1] - a[1]) * t, a[2] + (b2[2] - a[2]) * t];
    const scale3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
    const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;

    const baseRGB = RGB(base);
    const liteRGB = mix(baseRGB, [255, 255, 255], 0.35);
    const darkRGB = scale3(baseRGB, 0.55);
    const Ptot = (b.atmo || 0) + (b.co2 || 0);
    const molten = T >= 600;
    const airless = Ptot < 0.01;
    const hasOcean = !giant && b.water > 0.02 && b.waterState === 'liquid';
    const snowball = !giant && b.waterState === 'ice' && b.water > 0.25;
    const tint = b.atmoType === 'N2O2' ? [140, 190, 255] : b.atmoType === 'CH4' ? [235, 175, 90] : b.atmoType === 'H2He' ? [220, 225, 240] : [225, 205, 160];
    // full cloud deck for crushing skies (Venus) and steam worlds; partial for the rest
    const deck = Ptot > 10 || b.waterState === 'steam' ? 0.95 : 0;
    const cover = deck || (Ptot > 0.15 ? clamp01(0.18 + 0.1 * Math.log10(1 + Ptot) + b.water * 0.3) : 0);
    const landThresh = 0.5 + ((b.water || 0) - 0.5) * 0.68;
    const capEdge = 1 - (b.iceFrac || 0) * 1.15;
    const tiltRad = (b.tilt || 0) * Math.PI / 180;
    const ct = Math.cos(tiltRad), st = Math.sin(tiltRad);
    const Lx = -0.58, Ly = -0.32, Lz = 0.75; // the star is up and to the left
    const OCEAN_DEEP = [16, 52, 110], OCEAN_SHALLOW = [42, 106, 180], ICE = [235, 244, 255];
    const CLOUD = deck ? mix([255, 255, 255], baseRGB, 0.45) : [255, 255, 255];
    const DUST = [122, 108, 92];              // pulverized rock hanging in the air
    // aurora: derived from field × wind × air (physics.auroraOf). Colors are what an EYE would see,
    // not false-color survey images:
    //  · N2/O2: green-teal (atomic oxygen, 557.7 nm), red-magenta fringe up high (630 nm + N2)
    //  · CO2: green too — CO2 splits and the freed oxygen glows on the same 557.7 nm line
    //    (Perseverance saw exactly this, Mars's first visible aurora, 2024)
    //  · H2/He (giants): pink — hydrogen's Balmer H-alpha (656 nm) with a little H-beta blue, the
    //    glow of a hydrogen discharge tube. (Hubble's famous purple Jupiter aurorae are UV mapped
    //    to false color; most of that light is invisible to the eye.) Lavender fringe from H-beta.
    //  · CH4 (Titan-like: nitrogen air, no free oxygen): blue-violet, ionized N2 at 391/428 nm
    const aur = sys.auroraOf ? sys.auroraOf(i) : 0;
    const AUR = b.atmoType === 'H2He' ? [250, 118, 178] : b.atmoType === 'CO2' ? [118, 222, 150]
      : b.atmoType === 'CH4' ? [128, 140, 255] : [96, 235, 160];
    const AUR2 = b.atmoType === 'H2He' ? [196, 156, 255] : [225, 90, 150]; // the high-altitude fringe
    const dust = sys.dustNow ? sys.dustNow(b) : 0; // ejecta veil still aloft (0..1)

    const s0 = Math.ceil((R + 2) * d2) * 2;         // device-pixel square around the globe
    const px0 = Math.round(cx * d2 - s0 / 2), py0 = Math.round(cy * d2 - s0 / 2);
    const img = c.getImageData(px0, py0, s0, s0);
    const data = img.data;
    for (let yy = 0; yy < s0; yy++) {
      for (let xx = 0; xx < s0; xx++) {
        const nx = (xx + 0.5 - s0 / 2) / (R * d2);
        const ny = (yy + 0.5 - s0 / 2) / (R * d2);
        const r2 = nx * nx + ny * ny;
        if (r2 > 1.06) continue;
        const edge = clamp01((1 - Math.sqrt(r2)) * R * d2 * 0.9 + 0.5); // antialiased rim
        if (edge <= 0) continue;
        const zz = Math.sqrt(Math.max(0, 1 - Math.min(r2, 1)));
        // tilt the globe: latitude follows the leaning axis
        const xr = nx * ct - ny * st, yr = nx * st + ny * ct;
        const u = Math.atan2(xr, zz + 1e-6) + phase, v = Math.asin(Math.max(-1, Math.min(1, yr)));
        let col;
        if (giant) {
          const turb = fbm(u * 2.2, v * 3.1, 3);
          const tband = v * 5.5 + (turb - 0.5) * 2.4;
          const w = 0.5 + 0.5 * Math.sin(tband * 2.4);
          col = mix(darkRGB, liteRGB, 0.25 + 0.55 * w);
          const du = u - 0.5, dv = v + 0.25;   // one seeded storm oval
          const storm = Math.exp(-((du * du) / 0.06 + (dv * dv) / 0.012));
          col = mix(col, mix(liteRGB, [235, 160, 120], 0.4), storm * 0.75);
          col = mix(col, scale3(col, 0.8), clamp01(Math.abs(v) * 1.1 - 0.55)); // polar hoods
        } else if (molten) {
          const n1 = fbm(u * 3, v * 3, 5);
          const vein = Math.exp(-Math.abs(n1 - 0.5) * 16);
          col = mix([34, 16, 12], [255, 176, 84], clamp01(vein * 1.15));
        } else if (snowball) {
          const n1 = fbm(u * 3.4, v * 3.4, 5);
          const crack = Math.exp(-Math.abs(n1 - 0.5) * 22);
          col = mix(ICE, [150, 190, 235], 0.15 + crack * 0.4);
        } else {
          const n1 = fbm(u * 2.3, v * 2.3, 5);
          if (hasOcean && n1 < landThresh) {
            const depth = clamp01((landThresh - n1) * 6);
            col = mix(OCEAN_SHALLOW, OCEAN_DEEP, depth);
            // sun glint on the water
            const spec = Math.pow(Math.max(0, nx * -0.45 + ny * -0.25 + zz * 0.86), 60);
            col = mix(col, [255, 255, 240], spec * 0.6);
          } else {
            const relief = fbm(u * 5.5, v * 5.5, 4);
            const hgt = clamp01((n1 - landThresh) * 5);
            col = mix(mix(darkRGB, baseRGB, 0.4 + relief * 0.6), liteRGB, hasOcean ? hgt * 0.55 : relief * 0.5);
            if (airless) { // no air, no erosion: rough shadowed ground
              const rough = fbm(u * 9, v * 9, 3);
              col = scale3(col, 0.75 + rough * 0.5);
            }
          }
          // polar ice along the tilted axis, with ragged noisy shoreline
          if (hasOcean && b.iceFrac > 0.03) {
            const capN = fbm(u * 4, v * 4, 3);
            const lat = Math.abs(Math.sin(v));
            if (lat > capEdge + (capN - 0.5) * 0.18) col = mix(col, ICE, 0.92);
          }
        }
        // impact scars: rock remembers. Each stored (u,v,size) is a rimmed basin — dark floor,
        // a bright raised rim, and a faint ray-splash of thrown ejecta — the size set by the real
        // impact energy. Only on solid surfaces (giants and molten worlds heal instantly).
        if (!giant && !molten && b.scars && b.scars.length) {
          for (let sc = 0; sc < b.scars.length; sc++) {
            const S = b.scars[sc];
            // angular distance on the sphere from the scar center to this pixel
            let du = u - S.u; du = Math.atan2(Math.sin(du), Math.cos(du)); // wrap
            const dvv = v - S.v;
            const d = Math.hypot(du * Math.cos(v), dvv);
            const r0 = S.s;
            if (d < r0 * 1.9) {
              const rimBand = Math.abs(d - r0) / (r0 * 0.28);
              if (d < r0 * 0.92) col = scale3(col, 0.55 + 0.25 * (d / r0)); // sunken floor, darker at center
              else if (rimBand < 1) col = mix(col, liteRGB, (1 - rimBand) * 0.55); // raised bright rim
              else { // ejecta rays: faint radial streaks fading out to ~1.9 r0
                const ang = Math.atan2(dvv, du * Math.cos(v));
                const ray = clamp01(Math.pow(Math.abs(Math.sin(ang * 7 + S.u * 3)), 6));
                col = mix(col, liteRGB, ray * 0.28 * clamp01(1 - (d - r0) / (r0 * 0.9)));
              }
            }
          }
        }
        // clouds ride above everything, casting soft shadows on the ground
        if (!giant && !molten && cover > 0) {
          const cshadow = clamp01((fbm((u - 0.09) * (deck ? 1.6 : 3.0), (v - 0.05) * (deck ? 5 : 2.7), 4) - (0.7 - cover * 0.42)) * 4);
          col = scale3(col, 1 - cshadow * 0.25);
          const cl = clamp01((fbm(u * (deck ? 1.6 : 3.0), v * (deck ? 5 : 2.7), 4) - (0.7 - cover * 0.42)) * 4);
          col = mix(col, CLOUD, cl * (deck ? 0.9 : 0.75));
        }
        // an impact's ejecta veil: a turbid grey-brown pall over the whole face, thick and
        // uneven while it lasts, thinning as the dust settles — the impact winter, visible
        if (dust > 0.01) {
          const turb = 0.75 + 0.5 * fbm(u * 2.2 + 3.1, v * 2.2, 3);
          // the veil bites hard: even a moderate pall (0.4) mostly buries the surface, as a
          // real impact winter does — sqrt so thin remnants still show as a haze
          col = mix(col, DUST, clamp01(Math.sqrt(dust) * turb) * 0.92);
        }
        // lighting: wrapped lambert + soft terminator into a blue-black night
        let diff = nx * Lx + ny * Ly + zz * Lz;
        diff = clamp01((diff + 0.18) / 1.18);
        diff = 0.06 + 0.94 * diff * diff * (3 - 2 * diff);
        if (!molten) col = scale3(col, diff);
        else col = scale3(col, 0.35 + 0.65 * diff); // lava glows in the dark
        // the air, seen edge-on: fresnel rim tint
        if (!giant && Ptot > 0.05) {
          const fr = Math.pow(1 - zz, 2.3) * Math.min(1, Ptot) * 0.5;
          col = mix(col, tint, clamp01(fr) * diff);
        } else if (giant) {
          col = scale3(col, 0.55 + 0.45 * zz); // limb darkening
          const fr = Math.pow(1 - zz, 2.6) * 0.35;
          col = mix(col, [220, 225, 240], fr);
        }
        // aurora ovals: rings of light around each magnetic pole (we take the spin axis, as
        // most worlds nearly do), ~20° from the pole, ragged and curtain-like, brightest where
        // it's dark. Nothing here is painted on: no field or no air and aur is 0.
        if (aur > 0.02 && !molten) {
          const lat = Math.abs(v);                                    // 0 at equator, π/2 at pole
          const oval = Math.PI / 2 - 0.36;                             // ~20° from the pole
          const width = 0.16 + 0.10 * (1 - aur);
          const ring = Math.exp(-Math.pow((lat - oval) / width, 2));
          if (ring > 0.02) {
            const curtain = 0.55 + 0.45 * fbm(u * 3.5 + v * 2.0, v * 6.0 + 1.7, 3); // ragged along the oval
            const dark = 1 - diff;                                     // aurorae show in the dark
            const glow = clamp01(ring * curtain * (0.30 + 0.85 * dark) * aur * 1.35); // lifts in the dark, stays quiet by day
            col = mix(col, AUR, glow * 0.92);
            // the fringe: a thin higher/redder band on the poleward edge
            const fr2 = Math.exp(-Math.pow((lat - (oval + width * 0.7)) / (width * 0.45), 2));
            col = mix(col, AUR2, clamp01(fr2 * curtain * dark * aur) * 0.35);
          }
        }
        const o = (yy * s0 + xx) * 4;
        const ea = edge;
        data[o] = data[o] * (1 - ea) + col[0] * ea;
        data[o + 1] = data[o + 1] * (1 - ea) + col[1] * ea;
        data[o + 2] = data[o + 2] * (1 - ea) + col[2] * ea;
        data[o + 3] = Math.max(data[o + 3], 255 * ea);
      }
    }
    c.putImageData(img, px0, py0);

    // tidally kneaded worlds run volcanic — and HOW volcanic is graded on the real tidal
    // heat (∝ R·M²·e²/a⁶): Io (~80 K of kneading) is a swarm of glowing calderas; Europa
    // (~57 K) a few warm vents over its ice; a cold moon shows nothing. Circularize Io's
    // orbit and the vents go out — the heat is the eccentricity's, not painted on.
    if (!giant && !molten) {
      const tk = sys.tidalTK ? sys.tidalTK(i) : 0;
      const kn = clamp01((tk - 22) / 70);          // 0 below ~22 K, 1 by ~92 K
      if (kn > 0) {
        const nV = Math.round(3 + kn * 16);           // 3 vents at the threshold → ~19 on an Io
        for (let k = 0; k < nV; k++) {
          const a = rnd() * 6.28, rr = Math.sqrt(rnd()) * R * 0.88;
          const vx = cx + Math.cos(a) * rr, vy = cy + Math.sin(a) * rr;
          const sz = (1.6 + rnd() * 2.2) * (0.6 + 0.8 * kn);
          const hot = 0.45 + 0.55 * kn;
          const vg = c.createRadialGradient(vx, vy, 0, vx, vy, sz * 1.8);
          vg.addColorStop(0, `rgba(255,${Math.round(150 - 60 * kn)},60,${(0.9 * hot).toFixed(2)})`);
          vg.addColorStop(0.35, `rgba(220,90,40,${(0.45 * hot).toFixed(2)})`);
          vg.addColorStop(1, 'rgba(120,40,20,0)');
          c.fillStyle = vg;
          c.beginPath(); c.arc(vx, vy, sz * 1.8, 0, 7); c.fill();
        }
        // a few of the biggest run as active plumes: a soft upward smear of ejecta
        if (kn > 0.5) {
          for (let k = 0; k < 2; k++) {
            const a = rnd() * 6.28, rr = R * (0.7 + rnd() * 0.25);
            const vx = cx + Math.cos(a) * rr, vy = cy + Math.sin(a) * rr;
            const px = vx + Math.cos(a) * R * 0.28, py = vy + Math.sin(a) * R * 0.28;
            const pg = c.createLinearGradient(vx, vy, px, py);
            pg.addColorStop(0, 'rgba(255,200,120,0.55)'); pg.addColorStop(1, 'rgba(255,200,120,0)');
            c.strokeStyle = pg; c.lineWidth = 3.5 + kn * 2; c.lineCap = 'round';
            c.beginPath(); c.moveTo(vx, vy); c.lineTo(px, py); c.stroke();
          }
        }
      }
    }

    // the air, worn as an outer halo of light
    if (!giant) {
      if (Ptot > 0.05) {
        const th = Math.min(0.6, 0.2 + 0.2 * Math.log10(1 + Ptot));
        const hg = c.createRadialGradient(cx, cy, R * 0.96, cx, cy, R * 1.16);
        hg.addColorStop(0, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
        hg.addColorStop(0.5, `rgba(${tint[0]},${tint[1]},${tint[2]},${th})`);
        hg.addColorStop(1, `rgba(${tint[0]},${tint[1]},${tint[2]},0)`);
        c.fillStyle = hg;
        c.beginPath(); c.arc(cx, cy, R * 1.16, 0, 7); c.fill();
      }
    } else {
      const hg = c.createRadialGradient(cx, cy, R * 0.97, cx, cy, R * 1.1);
      hg.addColorStop(0, 'rgba(220,225,240,0)');
      hg.addColorStop(0.5, 'rgba(220,225,240,0.25)');
      hg.addColorStop(1, 'rgba(220,225,240,0)');
      c.fillStyle = hg;
      c.beginPath(); c.arc(cx, cy, R * 1.1, 0, 7); c.fill();
    }

    if (!face) drawRing(true);
  };

  // a body's temperature history — honest data, not chatty prose. Line colored by heat
  // (frozen blue → temperate teal → warm gold → scorched orange), the liquid-water band shaded.
  // ---- the science graphs: honest instruments, not prose. Three small charts share one
  // time axis (temperature · water & ice · atmosphere) so a world's whole biography reads
  // at a glance — an impact winter is a notch, a runaway greenhouse a cliff, a snowball a
  // rising ice line. One quantity per chart (never two y-axes); series named at the line's end.
  function graphFrame(cv, h) {
    const d2 = window.devicePixelRatio || 1, W = cv.clientWidth || 220, H = cv.clientHeight || 72;
    if (cv.width !== Math.round(W * d2) || cv.height !== Math.round(H * d2)) { cv.width = Math.round(W * d2); cv.height = Math.round(H * d2); }
    const c = cv.getContext('2d'); c.setTransform(d2, 0, 0, d2, 0, 0); c.clearRect(0, 0, W, H);
    if (!h || h.length < 2) {
      c.fillStyle = '#6c7899'; c.font = '10px ui-monospace, monospace'; c.textAlign = 'center';
      c.fillText('gathering history…', W / 2, H / 2 + 3); c.textAlign = 'left'; return null;
    }
    const L = 30, R = 46, T = 8, B = 14; // room on the right for a direct label at the line's end ("0.92 bar" fits)
    const t0 = h[0][0], t1 = h[h.length - 1][0];
    const X = t => L + (t1 === t0 ? 0 : (t - t0) / (t1 - t0)) * (W - L - R);
    c.fillStyle = '#6c7899'; c.font = '9px ui-monospace, monospace';
    c.textAlign = 'left'; c.fillText('Yr ' + Math.round(t0), L, H - 2);
    c.textAlign = 'right'; c.fillText('Yr ' + Math.round(t1), W - R, H - 2); c.textAlign = 'left';
    return { c, W, H, L, R, T, B, X, t0, t1 };
  }
  function polyline(c, h, X, Y, col, k, width) {
    c.lineWidth = width || 1.8; c.lineJoin = 'round'; c.lineCap = 'round'; c.strokeStyle = col;
    c.beginPath();
    for (let n = 0; n < h.length; n++) { const x = X(h[n][0]), y = Y(h[n][k]); n ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.stroke();
    const last = h[h.length - 1];
    c.fillStyle = col; c.beginPath(); c.arc(X(last[0]), Y(last[k]), 2.4, 0, 7); c.fill();
    return [X(last[0]), Y(last[k])];
  }
  function endLabel(c, x, y, text, col, W) {
    c.fillStyle = col; c.font = '9px ui-monospace, monospace'; c.textAlign = 'left';
    c.fillText(text, Math.min(x + 5, W - 44), y + 3);
  }

  ORR.drawClimateGraph = function (sys, i, cv) {
    const b = sys.meta[i]; if (!b || !cv) return;
    const h = b._hist; const f = graphFrame(cv, h); if (!f) return;
    const { c, W, H, L, R, T, B, X } = f;
    let lo = Infinity, hi = -Infinity; for (const s of h) { if (s[1] < lo) lo = s[1]; if (s[1] > hi) hi = s[1]; }
    lo = Math.min(lo, -15); hi = Math.max(hi, 55); const m = (hi - lo) * 0.12 || 10; lo -= m; hi += m;
    const Y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
    const heat = v => v <= 0 ? '#6081e8' : v < 45 ? '#7fd8c8' : v < 150 ? '#e8c572' : '#ff8a5c';
    // liquid-water band (0–100 °C) + freeze line
    c.fillStyle = 'rgba(127,216,200,0.10)'; c.fillRect(L, Y(100), W - L - R, Y(0) - Y(100));
    c.strokeStyle = 'rgba(127,216,200,0.28)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(L, Y(0)); c.lineTo(W - R, Y(0)); c.stroke();
    // the temperature line, colored per segment by how hot it was
    c.lineWidth = 2; c.lineJoin = 'round'; c.lineCap = 'round';
    for (let k = 1; k < h.length; k++) {
      c.beginPath(); c.strokeStyle = heat((h[k - 1][1] + h[k][1]) / 2);
      c.moveTo(X(h[k - 1][0]), Y(h[k - 1][1])); c.lineTo(X(h[k][0]), Y(h[k][1])); c.stroke();
    }
    const last = h[h.length - 1];
    c.fillStyle = heat(last[1]); c.beginPath(); c.arc(X(last[0]), Y(last[1]), 2.6, 0, 7); c.fill();
    endLabel(c, X(last[0]), Y(last[1]), Math.round(last[1]) + '°', heat(last[1]), W);
    c.fillStyle = '#6c7899'; c.font = '9px ui-monospace, monospace'; c.textAlign = 'left';
    c.fillText(Math.round(hi) + '°', 3, Y(hi) + 7);
    c.fillText(Math.round(lo) + '°', 3, Y(lo));
  };

  // water inventory (% of the world that is water) and ice cover (% frozen over) — both
  // fractions, so one honest 0–100% axis serves both. Two fixed colors, named at the line ends.
  ORR.drawWaterGraph = function (sys, i, cv) {
    const b = sys.meta[i]; if (!b || !cv) return;
    const h = b._hist; const f = graphFrame(cv, h); if (!f) return;
    const { c, W, H, L, R, T, B, X } = f;
    if (ORR.isStellar(b.kind) || b.m >= 1e-5) { // stars and giants keep no such books
      c.fillStyle = '#6c7899'; c.font = '10px ui-monospace, monospace'; c.textAlign = 'center';
      c.fillText(ORR.isStellar(b.kind) ? 'a star keeps no water' : 'no surface, no seas', W / 2, H / 2 + 3); c.textAlign = 'left'; return;
    }
    const Y = v => T + (1 - Math.min(1, Math.max(0, v))) * (H - T - B);
    // faint 50% grid
    c.strokeStyle = 'rgba(130,145,190,0.14)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(L, Y(0.5)); c.lineTo(W - R, Y(0.5)); c.stroke();
    const WATER = '#6fa8ff', ICE = '#dfe6f5';
    const pW = polyline(c, h, X, Y, WATER, 3);
    const pI = polyline(c, h, X, Y, ICE, 2, 1.4);
    // labels — nudge apart if the two line-ends collide
    let yW = pW[1], yI = pI[1]; if (Math.abs(yW - yI) < 9) { if (yW < yI) { yW -= 4; yI += 5; } else { yI -= 4; yW += 5; } }
    endLabel(c, pW[0], yW, 'water', WATER, W);
    endLabel(c, pI[0], yI, 'ice', ICE, W);
    c.fillStyle = '#6c7899'; c.font = '9px ui-monospace, monospace'; c.textAlign = 'left';
    c.fillText('100%', 3, Y(1) + 7); c.fillText('0%', 3, Y(0));
  };

  // surface pressure over time — log scale (a thin Mars sky and a crushing Venus one both fit)
  ORR.drawAtmoGraph = function (sys, i, cv) {
    const b = sys.meta[i]; if (!b || !cv) return;
    const h = b._hist; const f = graphFrame(cv, h); if (!f) return;
    const { c, W, H, L, R, T, B, X } = f;
    if (ORR.isStellar(b.kind)) {
      c.fillStyle = '#6c7899'; c.font = '10px ui-monospace, monospace'; c.textAlign = 'center';
      c.fillText('a star is all atmosphere', W / 2, H / 2 + 3); c.textAlign = 'left'; return;
    }
    const lg = v => Math.log10(Math.max(v, 1e-4)); // floor at 0.1 mbar — "airless"
    let lo = Infinity, hi = -Infinity; for (const s of h) { const v = lg(s[4]); if (v < lo) lo = v; if (v > hi) hi = v; }
    lo = Math.min(lo, -3); hi = Math.max(hi, 1); if (hi - lo < 1) hi = lo + 1;
    const Y = v => T + (1 - (lg(v) - lo) / (hi - lo)) * (H - T - B);
    // reference lines: 1 bar (Earth) and 0.006 bar (Mars) — recessive
    c.strokeStyle = 'rgba(130,145,190,0.14)'; c.lineWidth = 1;
    for (const ref of [1, 0.006]) if (lg(ref) > lo && lg(ref) < hi) { c.beginPath(); c.moveTo(L, Y(ref)); c.lineTo(W - R, Y(ref)); c.stroke(); }
    const AIR = '#c9a4ff';
    const p = polyline(c, h, X, Y, AIR, 4);
    const lastP = h[h.length - 1][4];
    const fmt = v => v < 1e-3 ? 'airless' : v < 0.1 ? (v * 1000).toFixed(0) + ' mbar' : v < 10 ? v.toFixed(2) + ' bar' : Math.round(v) + ' bar';
    endLabel(c, p[0], p[1], fmt(lastP), AIR, W);
    c.fillStyle = '#6c7899'; c.font = '9px ui-monospace, monospace'; c.textAlign = 'left';
    c.fillText(hi >= 2 ? Math.round(Math.pow(10, hi)) + ' bar' : Math.pow(10, hi).toFixed(hi < 0 ? 2 : 0) + ' bar', 3, T + 7);
    c.fillText(lo <= -3 ? '1 mbar' : Math.pow(10, lo).toFixed(2) + ' bar', 3, Y(Math.pow(10, lo)));
  };

  // the eclipsing binary's light curve — combined brightness of the pair as a distant edge-on
  // observer measures it. The deep dip is the small star crossing the big one; the shallow dip
  // is it hiding behind. This is the Kepler telescope's discovery signal, derived live.
  ORR.drawLightCurve = function (sys, cv) {
    if (!cv) return false;
    const h = sys._lcLive;
    const d2 = window.devicePixelRatio || 1, W = cv.clientWidth || 220, H = cv.clientHeight || 72;
    if (cv.width !== Math.round(W * d2) || cv.height !== Math.round(H * d2)) { cv.width = Math.round(W * d2); cv.height = Math.round(H * d2); }
    const c = cv.getContext('2d'); c.setTransform(d2, 0, 0, d2, 0, 0); c.clearRect(0, 0, W, H);
    if (!h || h.length < 3) {
      c.fillStyle = '#6c7899'; c.font = '10px ui-monospace, monospace'; c.textAlign = 'center';
      c.fillText('let time run — the pair will eclipse', W / 2, H / 2 + 3); c.textAlign = 'left'; return true;
    }
    const L = 30, R = 46, T = 8, B = 14;
    const t0 = h[0][0], t1 = h[h.length - 1][0];
    const X = t => L + (t1 === t0 ? 0 : (t - t0) / (t1 - t0)) * (W - L - R);
    let lo = 1; for (const s of h) if (s[1] < lo) lo = s[1];
    lo = Math.min(lo, 0.985); const pad = (1 - lo) * 0.25 + 0.002;
    const Y = v => T + (1 - (v - (lo - pad)) / (1 + pad * 0.5 - (lo - pad))) * (H - T - B);
    // the 100% line
    c.strokeStyle = 'rgba(130,145,190,0.18)'; c.lineWidth = 1;
    c.beginPath(); c.moveTo(L, Y(1)); c.lineTo(W - R, Y(1)); c.stroke();
    // the curve — gold, the light itself
    c.lineWidth = 1.8; c.lineJoin = 'round'; c.lineCap = 'round'; c.strokeStyle = '#ffd27d';
    c.beginPath();
    for (let n = 0; n < h.length; n++) { const x = X(h[n][0]), y = Y(h[n][1]); n ? c.lineTo(x, y) : c.moveTo(x, y); }
    c.stroke();
    const last = h[h.length - 1];
    c.fillStyle = '#ffd27d'; c.beginPath(); c.arc(X(last[0]), Y(last[1]), 2.4, 0, 7); c.fill();
    c.font = '9px ui-monospace, monospace'; c.textAlign = 'left';
    c.fillText((last[1] * 100).toFixed(1) + '%', Math.min(X(last[0]) + 5, W - 44), Y(last[1]) + 3);
    c.fillStyle = '#6c7899';
    c.fillText('100%', 3, Y(1) + 3);
    c.fillText((lo * 100).toFixed(1) + '%', 3, Y(lo) + 3);
    const days = (t1 - t0) * 365.25;
    c.textAlign = 'right'; c.fillText(days < 400 ? Math.round(days) + ' days' : (t1 - t0).toFixed(1) + ' yr', W - R, H - 2); c.textAlign = 'left';
    c.fillText('brightness', L, H - 2);
    return true;
  };

  // ---- faces on the map: once a world is drawn big enough to show detail, paint it with the
  // SAME per-pixel shader the profile portrait uses (continents, ice, clouds, night side, aurora,
  // scars, vents) — instead of a flat colored disc. Rendered into a small offscreen canvas and
  // cached per body; re-rendered only when the size bucket, spin phase bucket, or the body's
  // visible state changes, so it costs a shader pass now and then, not per frame.
  const FACE_MIN_PX = 26;   // below this the disc is too small for detail — flat disc stays
  const faceCache = new Map(); // body id -> { cv, key }
  function faceFor(sys, i, prPx, phase) {
    const b = sys.meta[i];
    // device px; ×1.24 leaves room for the halo (R·1.16). Capped so an extreme zoom doesn't ask for a
    // giant per-pixel shader pass — past the cap the face is rendered at cap size and SCALED UP on
    // blit (procedural detail scales gracefully). The rendered radius must shrink with the cap too,
    // or the sphere is drawn larger than its canvas and comes out cropped square.
    const wantSize = Math.ceil(prPx * 2 * 1.24 + 8);
    const size = Math.min(640, wantSize);
    const rDraw = prPx * (size / wantSize);                                // radius INSIDE the (possibly capped) canvas
    const phB = Math.round((phase || 0) / (2 * Math.PI) * 96);            // 96 spin buckets per turn
    const key = [size, phB, b.color, b.waterState, (b.iceFrac || 0).toFixed(2), (b.water || 0).toFixed(2),
      ((b.atmo || 0) + (b.co2 || 0)).toFixed(2), b.atmoType, Math.round(sys.tempOf(i) / 8), b.life || '',
      Math.round(b.tilt || 0), b.scars ? b.scars.length : 0, (sys.dustNow ? sys.dustNow(b) : 0).toFixed(2),
      (sys.auroraOf ? sys.auroraOf(i) : 0).toFixed(2), Math.round((sys.tidalTK ? sys.tidalTK(i) : 0) / 5),
      (sys.eclipseOf ? sys.eclipseOf(i) : 0).toFixed(2),
      // a star's face changes with its temperature, its activity and the spot pattern of the month
      ORR.isStellar(b.kind) ? Math.round(ORR.starTeff(sys, i) / 40) + '/' + (sys.activityOf ? sys.activityOf(i) : 0).toFixed(2) + '/' + ORR.spotEpoch(sys) : ''].join('|');
    let e = faceCache.get(b.id);
    if (!e) { e = { cv: document.createElement('canvas'), key: null }; faceCache.set(b.id, e); }
    if (e.key !== key) {
      ORR.drawPortrait(sys, i, e.cv, phase || 0, { face: true, size, R: rDraw });
      e.key = key;
    }
    return e.cv;
  }
  ORR._faceCache = faceCache;

  ORR.render = function (sys, selectedId, hoverId, showLabels, now) {
    // camera tween: ease pan + zoom (zoom in log space so it feels linear)
    if (cam.tw) {
      const dt = cam._lastNow ? Math.min((now - cam._lastNow) / 1000, 0.1) : 0;
      cam.tw.t += dt;
      if (cam.tw.followId != null) { const ti = sys.indexOf(cam.tw.followId); if (ti >= 0) { cam.tw.toX = sys.x[ti]; cam.tw.toY = sys.y[ti]; } }
      const k = Math.min(1, cam.tw.t / cam.tw.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // easeInOutQuad
      cam.cx = cam.tw.fromX + (cam.tw.toX - cam.tw.fromX) * e;
      cam.cy = cam.tw.fromY + (cam.tw.toY - cam.tw.fromY) * e;
      cam.scale = cam.tw.fromS * Math.pow(cam.tw.toS / cam.tw.fromS, e);
      if (k >= 1) { const fid = cam.tw.followId; cam.tw = null; if (fid != null) cam.followId = fid; }
    }
    cam._lastNow = now;
    // camera follow
    if (cam.followId != null) {
      const fi = sys.indexOf(cam.followId);
      if (fi >= 0) { cam.cx = sys.x[fi]; cam.cy = sys.y[fi]; }
      else cam.followId = null;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#04050c';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(starCanvas, 0, 0, W, H);
    for (const s of twinkles) { // the sky breathes, barely
      ctx.globalAlpha = 0.25 + 0.45 * (0.5 + 0.5 * Math.sin(now / 700 * s.sp + s.ph));
      ctx.fillStyle = '#e8ecf5';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;

    computeOrbits(sys, now, selectedId);

    // Lagrange points L4/L5 for the selected body: the two gravity parking spots
    // 60° ahead and behind it on its own orbit. Select Jupiter and the markers
    // land exactly on the Trojan swarms — which have lived there all along.
    if (selectedId != null) {
      const si = sys.indexOf(selectedId);
      const el = si >= 0 ? sys.orbitOf(si) : null;
      if (el && el.bound && sys.m[si] > 1e-7) {
        const j = el.attractor;
        const dx = sys.x[si] - sys.x[j], dy = sys.y[si] - sys.y[j];
        const dvx = sys.vx[si] - sys.vx[j], dvy = sys.vy[si] - sys.vy[j];
        const lead = (dx * dvy - dy * dvx) >= 0 ? 1 : -1; // which way it orbits
        for (const [name, s] of [['L4', lead], ['L5', -lead]]) {
          const a = s * Math.PI / 3;
          const lx = sys.x[j] + dx * Math.cos(a) - dy * Math.sin(a);
          const ly = sys.y[j] + dx * Math.sin(a) + dy * Math.cos(a);
          const px = sx(lx), py = sy(ly);
          if (px < -20 || px > W + 20 || py < -20 || py > H + 20) continue;
          ctx.strokeStyle = 'rgba(127, 216, 200, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, py - 4); ctx.lineTo(px + 4, py); ctx.lineTo(px, py + 4); ctx.lineTo(px - 4, py);
          ctx.closePath(); ctx.stroke();
          if (showLabels) {
            ctx.fillStyle = 'rgba(127, 216, 200, 0.5)';
            ctx.font = '9px ui-monospace, Menlo, monospace';
            ctx.fillText(name, px + 7, py + 3);
          }
        }
      }
    }

    // test particles: belt rocks (tan) and, in the hatchery, icy crumbs (pale blue)
    const P = sys.particles;
    if (P && P.n) {
      for (const icyPass of [0, 1]) {
        if (icyPass && !P.icy) break;
        ctx.fillStyle = icyPass ? 'rgba(185,215,245,0.6)' : 'rgba(205,195,175,0.55)';
        for (let p = 0; p < P.n; p++) {
          if (P.icy && (P.icy[p] ? 1 : 0) !== icyPass) continue;
          const px = (P.x[p] - cam.cx) * cam.scale + W / 2;
          const py = H / 2 - (P.y[p] - cam.cy) * cam.scale;
          if (px < -2 || px > W + 2 || py < -2 || py > H + 2) continue;
          ctx.fillRect(px, py, 1.3, 1.3);
        }
      }
    }

    // ghost futures. Two modes (Jackie's 3am design): one body nudged but
    // EVERYONE shown (what would Mars cause?), or the whole system nudged.
    // Echoes stay hidden beneath their real body until chaos visibly parts them.
    const ghosts = ORR.app && ORR.app.ghosts;
    if (ghosts && ghosts.length) {
      const tintsE = ['143,214,168', '232,160,200', '159,216,222'];
      const midx = {};
      for (let i = 0; i < sys.n; i++) midx[sys.meta[i].name] = i;
      ghosts.forEach((g, gi) => {
        const tint = tintsE[gi % 3];
        for (let k = 0; k < g.n; k++) {
          const name = g.meta[k].name;
          const isTarget = ORR.app.ghostTarget && name === ORR.app.ghostTarget;
          const px = sx(g.x[k]), py = sy(g.y[k]);
          if (px < -12 || px > W + 12 || py < -12 || py > H + 12) continue;
          const mi = midx[name];
          if (mi !== undefined && !isTarget) {
            const dd = Math.hypot(px - sx(sys.x[mi]), py - sy(sys.y[mi]));
            if (dd < 2.5) continue; // still hiding under the real one — nothing to say yet
          }
          ctx.fillStyle = `rgba(${tint},${isTarget ? 0.9 : 0.5})`;
          const pr = Math.max(g.R[k] * cam.scale * (isTarget ? 1 : 0.9), isTarget ? 2.6 : 1.8);
          ctx.beginPath(); ctx.arc(px, py, pr, 0, 7); ctx.fill();
        }
      });
    }
    if (ghosts && ghosts.length && ORR.app.ghostTarget) {
      // ribbons connect only samples close in time — big time-leaps (hyperwarp)
      // become honest sparse dots instead of scribble chords across the orbit
      const maxLink = (ORR.app.ghostTrailStep || 0.01) * 8;
      const drawTrail = (pts, style) => {
        if (!pts || pts.length < 2) return;
        ctx.strokeStyle = style;
        ctx.fillStyle = style;
        ctx.lineWidth = 1;
        ctx.beginPath();
        let pen = false;
        for (let k = 0; k < pts.length; k++) {
          const px = sx(pts[k][0]), py = sy(pts[k][1]);
          const gap = k > 0 && pts[k][2] != null && pts[k - 1][2] != null && (pts[k][2] - pts[k - 1][2]) > maxLink;
          if (!pen || gap) { ctx.moveTo(px, py); pen = true; ctx.fillRect(px - 0.7, py - 0.7, 1.4, 1.4); }
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      };
      drawTrail(ORR.app.ghostMainTrail, 'rgba(255,255,255,0.22)'); // the real one, for reference
      const tints = ['143,214,168', '232,160,200', '159,216,222'];
      ghosts.forEach((g, gi) => drawTrail(g._trail, `rgba(${tints[gi % 3]},0.5)`));
    }

    // orbit lines — faint guide rings (toggleable); the glowing trails do the real talking
    ctx.lineWidth = 1;
    if (ORR.ui.showOrbits !== false) for (const o of orbitCache) {
      const ai = sys.indexOf(o.attrId);
      if (ai < 0) continue;
      let ox = sys.x[ai], oy = sys.y[ai];
      // circumbinary: centre the ring on the two stars' barycenter (what the
      // planet actually orbits), so the planet sits exactly on its own line
      if (o.pairId != null) {
        const pi = sys.indexOf(o.pairId);
        if (pi >= 0) {
          const ma = sys.m[ai], mb = sys.m[pi], M = ma + mb;
          if (M > 0) { ox = (ma * sys.x[ai] + mb * sys.x[pi]) / M; oy = (ma * sys.y[ai] + mb * sys.y[pi]) / M; }
        }
      }
      ctx.beginPath();
      for (let k = 0; k < o.pts.length; k++) {
        const px = sx(ox + o.pts[k][0]), py = sy(oy + o.pts[k][1]);
        k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
      }
      ctx.strokeStyle = o.color;
      // once the selected body has traced its REAL path (the eaten tail), drop its
      // osculating guide entirely — the tail is the honest orbit; the guide only ever
      // muddied it (and scribbles outright for a fast-precessing orbit)
      if (o.id === selectedId && ORR.app.selTrail && ORR.app.selTrail.length > 8) continue;
      ctx.globalAlpha = 0.16;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // the selected body's TRUE traced path — where a perturbed orbit (a
    // circumbinary planet threading two suns) draws its real precessing
    // rosette instead of a twitchy instantaneous ellipse
    const st = ORR.app.selTrail;
    // only draw the tail once it's a real path (>8 pts) — matches the guide-hide threshold, so a
    // fast inner planet at high warp (too few samples per lap) shows its smooth guide ellipse
    // instead of a degenerate 2-point "arrow"
    if (st && st.length > 8 && ORR.app.selTrailId === selectedId) {
      const sb = sys.indexOf(selectedId);
      const col = sb >= 0 ? sys.meta[sb].color : '#ffd27d';
      const n = st.length;
      ctx.lineWidth = 1.4;
      for (let k = 1; k < n; k++) {
        ctx.strokeStyle = hexA(col, 0.12 + 0.62 * (k / n)); // tail fades, head bright
        ctx.beginPath();
        ctx.moveTo(sx(st[k - 1][0]), sy(st[k - 1][1]));
        ctx.lineTo(sx(st[k][0]), sy(st[k][1]));
        ctx.stroke();
      }
      ctx.lineWidth = 1;
    }

    // impact / debris effects (real-time animated, anchored to the surviving body)
    sys.fx = sys.fx.filter(f => now - f.born < 2600);
    for (const f of sys.fx) {
      const i = sys.indexOf(f.bodyId);
      if (i < 0) continue;
      const px = sx(sys.x[i]), py = sy(sys.y[i]);
      const t = Math.min(1, Math.max(0, (now - f.born) / 2600)); // clamp both ends: a stalled or clock-skewed frame must never yield a negative radius
      const bodyPx = drawRadius(sys.R[i], sys.meta[i], sys, i);
      ctx.globalAlpha = (1 - t) * 0.8;
      if (f.kind === 'impact') {
        ctx.strokeStyle = '#ffb066';
        ctx.lineWidth = 2 * (1 - t) + 0.5;
        ctx.beginPath(); ctx.arc(px, py, bodyPx + t * 46, 0, 7); ctx.stroke();
      } else { // debris ring
        ctx.strokeStyle = '#d9cdb8';
        ctx.setLineDash([2, 3]);
        ctx.lineWidth = 3 * (1 - t) + 0.5;
        ctx.beginPath(); ctx.arc(px, py, bodyPx + 6 + t * 18, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.globalAlpha = 1;

    // bodies
    for (let i = 0; i < sys.n; i++) {
      const b = sys.meta[i];
      // a pair-fold anchor is drawn at its TRUE spot, not the barycenter slot
      const po = b._pairOff;
      const px = sx(sys.x[i] + (po ? po.x : 0)), py = sy(sys.y[i] + (po ? po.y : 0));
      const pr = drawRadius(sys.R[i], b, sys, i);
      // a moon whose orbit is sub-pixel isn't resolvable — it fades out rather than piling onto
      // its parent's disc (the selected/hovered one stays, you asked for it)
      const mv = (b.id === selectedId || b.id === hoverId) ? 1 : moonVisibility(sys, i);
      if (mv <= 0) continue;
      const bodyAlpha0 = mv;
      // big enough to carry detail? then this world is drawn as its real FACE (see faceFor)
      // living stars carry a real surface too (paintStarSurface); remnants and brown dwarfs keep their disc
      const livingStar = ORR.isStar(b.kind) && b.kind !== 'white dwarf' && b.kind !== 'neutron star' && b.kind !== 'black hole';
      const useFace = (livingStar || !ORR.isStellar(b.kind)) && b.kind !== 'black hole' && pr >= FACE_MIN_PX;
      // cull by the full drawn extent (disc + glow), not just the center point —
      // otherwise a zoomed-in planet vanishes the moment its center leaves the screen
      const cullR = (ORR.isStellar(b.kind) ? pr * 9 : pr) + 80;
      if (px < -cullR || px > W + cullR || py < -cullR || py > H + cullR) continue;

      // rings, far half: drawn under the globe (the near half is drawn again over it, below)
      if (b.rings) drawMapRings(sys, i, b, px, py, pr, false, bodyAlpha0);

      // comet tail: blown straight away from the star by light and wind
      if (b.kind === 'comet' && b.water > 0.05) {
        const st = sys.brightestStarFor(i);
        if (st >= 0) {
          const so = sys.meta[st]._pairOff;
          const dx = sys.x[i] - sys.x[st] - (so ? so.x : 0), dy = sys.y[i] - sys.y[st] - (so ? so.y : 0);
          const d = Math.hypot(dx, dy) || 1;
          if (d < 3.5) {
            const lenAU = Math.min(0.6, 0.35 / d);
            const lenPx = Math.max(lenAU * cam.scale, 22);
            const tx = px + (dx / d) * lenPx, ty = py - (dy / d) * lenPx;
            const g = ctx.createLinearGradient(px, py, tx, ty);
            g.addColorStop(0, 'rgba(190,225,255,0.85)');
            g.addColorStop(1, 'rgba(190,225,255,0)');
            ctx.strokeStyle = g;
            ctx.lineWidth = 3;
            ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tx, ty); ctx.stroke();
            ctx.lineWidth = 1;
          }
        }
      }

      // black holes: no glow, no face — a dark disc, a photon ring, and
      // (when feeding) an accretion flare of the meal's last light
      if (b.kind === 'black hole') {
        if (b._flareT != null && sys.t - b._flareT < 120) {
          const fade = 1 - (sys.t - b._flareT) / 120;
          const fg = ctx.createRadialGradient(px, py, pr, px, py, pr * 10 + 14);
          fg.addColorStop(0, `rgba(255, 214, 140, ${0.55 * fade})`);
          fg.addColorStop(0.4, `rgba(255, 150, 80, ${0.18 * fade})`);
          fg.addColorStop(1, 'rgba(255, 150, 80, 0)');
          ctx.fillStyle = fg;
          ctx.beginPath(); ctx.arc(px, py, pr * 10 + 14, 0, 7); ctx.fill();
        }
        ctx.fillStyle = '#000';
        ctx.beginPath(); ctx.arc(px, py, pr, 0, 7); ctx.fill();
        ctx.strokeStyle = 'rgba(255, 218, 150, 0.85)';
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(px, py, pr + 1.6, 0, 7); ctx.stroke();
      } else {

      // glow
      if (ORR.isStellar(b.kind)) {
        // a flare in progress swells the glow — the whole neighborhood brightens for a few hours
        const fb = sys.flareBoost ? sys.flareBoost(i) : 0;
        const gr = (ORR.isStar(b.kind) ? pr * 9 : pr * 4) * (1 + fb * 0.6);
        const g = ctx.createRadialGradient(px, py, pr * 0.2, px, py, gr);
        let c = ORR.isStar(b.kind) ? b.color : '#c0392b';
        if (c.length === 4) c = '#' + [...c.slice(1)].map(ch => ch + ch).join(''); // #f66 -> #ff6666
        g.addColorStop(0, c + 'cc');
        g.addColorStop(0.25, c + '44');
        g.addColorStop(1, c + '00');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(px, py, gr, 0, 7); ctx.fill();
        if (fb > 0.02) { // a white-hot flash over the star itself
          ctx.globalAlpha = Math.min(0.7, fb * 1.2);
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(px, py, pr * 1.15, 0, 7); ctx.fill();
          ctx.globalAlpha = 1;
        }
      }

      // disc — or, once it's big enough to carry detail, the world's real FACE (the portrait
      // shader, honest spin and all). Stars keep their glow-disc; black holes their own look.
      if (bodyAlpha0 < 1) ctx.globalAlpha = bodyAlpha0; // a moon mid-fade
      if (useFace) {
        const spin = (ORR.spinPhaseFor ? ORR.spinPhaseFor(b.id) : 0);
        const fcv = faceFor(sys, i, pr * dpr, spin);
        // the face square is device px; blit at the TRUE on-screen extent (the canvas may be capped and
        // rendered smaller — drawImage scales it back up, so a huge zoom stays round, never cropped)
        const half = (pr * dpr * 1.24 + 4) / dpr; // CSS px: exactly wantSize/2 (= prPx·1.24 + 4 device px) ÷ dpr
        ctx.drawImage(fcv, px - half, py - half, half * 2, half * 2);
      } else {
        const g2 = ctx.createRadialGradient(px - pr * 0.3, py - pr * 0.3, pr * 0.1, px, py, pr);
        g2.addColorStop(0, lighten(b.color, 0.45));
        g2.addColorStop(1, b.color);
        ctx.fillStyle = g2;
        ctx.beginPath(); ctx.arc(px, py, pr, 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1;
      // eclipse: if something stands between this world and its light, the disc darkens
      // by exactly the share of light it loses — a partial dims a little, a total goes dark
      if (!ORR.isStellar(b.kind) && b.kind !== 'black hole' && !useFace) { // the face shades itself
        const ecl = sys.eclipseOf ? sys.eclipseOf(i) : 0;
        if (ecl > 0.02) {
          ctx.fillStyle = `rgba(4, 5, 12, ${(0.82 * ecl).toFixed(3)})`;
          ctx.beginPath(); ctx.arc(px, py, pr, 0, 7); ctx.fill();
        }
      }
      } // end: not a black hole

      // atmosphere halo: worlds visibly wear their air, tinted by what it's made of
      // (a face-rendered world already wears its own rim + halo from the shader)
      if (b.m < 1e-5 && !ORR.isStellar(b.kind) && pr > 3 && !useFace) {
        const Ptot = (b.atmo || 0) + (b.co2 || 0);
        if (Ptot > 0.05) {
          const tint = b.atmoType === 'N2O2' ? '140,190,255' : b.atmoType === 'CH4' ? '235,175,90' : b.atmoType === 'H2He' ? '220,225,240' : '225,205,160';
          const th = Math.min(0.55, 0.18 + 0.18 * Math.log10(1 + Ptot)); // thicker air, brighter rim
          const hg = ctx.createRadialGradient(px, py, pr * 0.92, px, py, pr * 1.22);
          hg.addColorStop(0, `rgba(${tint},0)`);
          hg.addColorStop(0.55, `rgba(${tint},${th})`);
          hg.addColorStop(1, `rgba(${tint},0)`);
          ctx.fillStyle = hg;
          ctx.beginPath(); ctx.arc(px, py, pr * 1.22, 0, 7); ctx.fill();
        }
      }

      // tidal ember: a strongly kneaded world (Io) smoulders — a warm orange breath around
      // the disc, scaled to the real tidal heat, so you can spot it burning beside Jupiter
      // (kept even on a face — it's a halo outside the disc, and the vents are on the face)
      if (b.m < 1e-5 && !ORR.isStellar(b.kind) && pr > 2.5 && sys.tidalTK) {
        const kn = Math.min(1, Math.max(0, (sys.tidalTK(i) - 22) / 70));
        if (kn > 0.1) {
          const eg = ctx.createRadialGradient(px, py, pr * 0.85, px, py, pr * 1.55);
          eg.addColorStop(0, `rgba(255,140,60,${(0.42 * kn).toFixed(2)})`);
          eg.addColorStop(0.5, `rgba(255,100,40,${(0.16 * kn).toFixed(2)})`);
          eg.addColorStop(1, 'rgba(255,90,40,0)');
          ctx.fillStyle = eg;
          ctx.beginPath(); ctx.arc(px, py, pr * 1.55, 0, 7); ctx.fill();
        }
      }

      // water tint: blue oceans, frosty ice, hazy steam (the face paints real oceans and caps instead)
      if (b.water > 0.02 && b.waterState && !useFace) {
        ctx.globalAlpha = Math.min(0.75, b.water * 0.8);
        ctx.fillStyle = b.waterState === 'liquid' ? '#3f7fd4' : b.waterState === 'ice' ? '#dcebff' : '#c9c4bd';
        ctx.beginPath(); ctx.arc(px, py, pr, 0, 7); ctx.fill();
        ctx.globalAlpha = 1;
      }

      // polar ice caps, drawn at the actual poles (the tilted axis ends)
      if (b.waterState === 'liquid' && b.iceFrac > 0.03 && b.water > 0.02 && pr > 3) {
        const e = (b.tilt || 0) * Math.PI / 180, azr = (b.axisAz || 0) * Math.PI / 180;
        const hx = Math.sin(e) * Math.cos(azr), hy = Math.sin(e) * Math.sin(azr);
        const cr = pr * (0.18 + 0.75 * b.iceFrac);
        ctx.save();
        ctx.beginPath(); ctx.arc(px, py, pr, 0, 7); ctx.clip();
        ctx.fillStyle = 'rgba(238,246,255,0.88)';
        for (const s of [1, -1]) {
          ctx.beginPath();
          ctx.arc(px + s * hx * pr * 0.9, py - s * hy * pr * 0.9, cr, 0, 7);
          ctx.fill();
        }
        ctx.restore();
      }

      // rings, near half: the part that passes in front of the globe, drawn over it
      if (b.rings) drawMapRings(sys, i, b, px, py, pr, true, bodyAlpha0);

      // spin axis: the ecliptic-plane lean of the pole (long stub = lying sideways)
      if (pr > 8 && b.tilt > 0.5 && !ORR.isStellar(b.kind)) {
        const e = b.tilt * Math.PI / 180, azr = b.axisAz * Math.PI / 180;
        const hx = Math.sin(e) * Math.cos(azr), hy = Math.sin(e) * Math.sin(azr);
        const len = pr + 9;
        ctx.strokeStyle = 'rgba(240,246,255,0.85)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(px - hx * len, py + hy * len);
        ctx.lineTo(px + hx * len, py - hy * len);
        ctx.stroke();
        ctx.fillStyle = '#fff'; // dot marks the north pole
        ctx.beginPath(); ctx.arc(px + hx * len, py - hy * len, 2, 0, 7); ctx.fill();
      }

      // selection ring breathes; hover ring whispers
      if (b.id === selectedId) {
        const pulse = 0.5 + 0.5 * Math.sin(now / 450);
        ctx.strokeStyle = '#ffd27d';
        ctx.globalAlpha = 0.55 + 0.35 * pulse;
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.arc(px, py, pr + 4 + 2.5 * pulse, 0, 7); ctx.stroke();
        ctx.globalAlpha = 1;
      } else if (b.id === hoverId) {
        ctx.strokeStyle = '#ffffff55';
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(px, py, pr + 5, 0, 7); ctx.stroke();
      }

      // label (a body mid-fade keeps a fading label — a hidden one has none)
      if (bodyAlpha0 < 1) ctx.globalAlpha = bodyAlpha0;
      if (showLabels && (b.id === selectedId || b.id === hoverId
          || ((b.kind !== 'moon' && b.kind !== 'asteroid' && b.kind !== 'comet') || sys.R[i] * cam.scale > 0.5 || cam.scale > 20000))) {
        ctx.fillStyle = 'rgba(223,230,245,0.75)';
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText(b.name, px + pr + 6, py + 4);
      }
      ctx.globalAlpha = 1;
    }

    // the binary barycenter: the fixed point the two suns actually orbit.
    // Makes the waltz legible — you see the pair pivoting around this balance mark.
    {
      const stars = [];
      for (let i = 0; i < sys.n; i++) if (ORR.isStellar(sys.meta[i].kind)) stars.push(i);
      if (stars.length === 2) {
        const [a, c] = stars;
        const pa = sys.meta[a]._pairOff, pc = sys.meta[c]._pairOff;
        const ax = sys.x[a] + (pa ? pa.x : 0), ay = sys.y[a] + (pa ? pa.y : 0);
        const cx2 = sys.x[c] + (pc ? pc.x : 0), cy2 = sys.y[c] + (pc ? pc.y : 0);
        if (Math.hypot(ax - cx2, ay - cy2) < 2) { // a tight stellar pair
          const ma = sys.meta[a].m, mc = sys.meta[c].m, M = ma + mc;
          const px = sx((ma * ax + mc * cx2) / M), py = sy((ma * ay + mc * cy2) / M);
          if (px > -20 && px < W + 20 && py > -20 && py < H + 20) {
            ctx.strokeStyle = 'rgba(255, 210, 125, 0.7)';
            ctx.lineWidth = 1.1;
            ctx.beginPath(); ctx.arc(px, py, 5, 0, 7); ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(px - 8, py); ctx.lineTo(px + 8, py);
            ctx.moveTo(px, py - 8); ctx.lineTo(px, py + 8);
            ctx.stroke();
            if (showLabels) {
              ctx.fillStyle = 'rgba(255, 210, 125, 0.6)';
              ctx.font = '9px ui-monospace, Menlo, monospace';
              ctx.fillText('barycenter', px - 25, py + 18); // below the mark, clear of star labels
            }
          }
        }
      }
    }

    drawPlacement(sys);
  };

  // add-body mode: crosshair, velocity arrow, live preview of the resulting orbit
  function drawPlacement(sys) {
    const P = ORR.placing;
    if (!P || !P.active) return;
    const ax = P.stage === 2 ? P.x : P.cx, ay = P.stage === 2 ? P.y : P.cy;
    const px = sx(ax), py = sy(ay);
    ctx.strokeStyle = '#7fd8c8'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.arc(px, py, 7, 0, 7); ctx.stroke();
    ctx.fillStyle = '#7fd8c8';
    ctx.beginPath(); ctx.arc(px, py, 2, 0, 7); ctx.fill();
    if (P.stage !== 2) return;

    const vx = (P.cx - P.x) * 2 * Math.PI, vy = (P.cy - P.y) * 2 * Math.PI;
    // strongest gravitational pull at the placement point decides the preview's anchor
    let aj = -1, best = 0;
    for (let j = 0; j < sys.n; j++) {
      if (sys.m[j] <= P.mass) continue;
      const dx = sys.x[j] - P.x, dy = sys.y[j] - P.y;
      const pull = sys.m[j] / (dx * dx + dy * dy + 1e-20);
      if (pull > best) { best = pull; aj = j; }
    }
    let info = '', infoColor = '#dfe6f5';
    if (aj >= 0) {
      const el = ORR.stateToElements(
        P.x - sys.x[aj], P.y - sys.y[aj], -sys.z[aj],
        vx - sys.vx[aj], vy - sys.vy[aj], -sys.vz[aj],
        ORR.G * (sys.m[aj] + P.mass));
      if (el && el.bound && el.e < 0.99) {
        ctx.setLineDash([5, 5]); ctx.strokeStyle = '#7fd8c8'; ctx.globalAlpha = 0.75;
        ctx.beginPath();
        for (let k = 0; k <= 90; k++) {
          const th = k / 90 * 2 * Math.PI;
          const r = el.a * (1 - el.e * el.e) / (1 + el.e * Math.cos(th));
          const ox = sys.x[aj] + r * (Math.cos(th) * el.px + Math.sin(th) * el.qx);
          const oy = sys.y[aj] + r * (Math.cos(th) * el.py + Math.sin(th) * el.qy);
          k ? ctx.lineTo(sx(ox), sy(oy)) : ctx.moveTo(sx(ox), sy(oy));
        }
        ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
        const Pd = el.period;
        const pTxt = Pd < 0.5 ? (Pd * 365.25).toFixed(1) + ' d' : Pd < 5000 ? Pd.toPrecision(3) + ' yr' : Math.round(Pd).toLocaleString('en-US') + ' yr';
        info = `orbits ${sys.meta[aj].name} · e ${el.e.toFixed(2)} · ${pTxt}`;
      } else {
        info = 'unbound — will escape';
        infoColor = '#ff8a5c';
      }
    }
    // velocity arrow
    const tx = sx(P.cx), ty = sy(P.cy);
    ctx.strokeStyle = '#ffd27d'; ctx.lineWidth = 1.4;
    ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(tx, ty); ctx.stroke();
    const spd = Math.hypot(vx, vy) * 4.740; // AU/yr -> km/s
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillStyle = '#ffd27d';
    ctx.fillText(spd.toFixed(1) + ' km/s', tx + 12, ty - 22);
    ctx.fillStyle = infoColor;
    ctx.fillText(info, tx + 12, ty - 8);
  }

  function lighten(hex, amt) {
    const v = parseInt(hex.slice(1), 16);
    let r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
    r = Math.min(255, r + 255 * amt) | 0; g = Math.min(255, g + 255 * amt) | 0; b = Math.min(255, b + 255 * amt) | 0;
    return `rgb(${r},${g},${b})`;
  }

  // hit test: nearest body within grab distance
  ORR.pickBody = function (sys, px, py) {
    let best = null, bestD = 14;
    for (let i = 0; i < sys.n; i++) {
      if (moonVisibility(sys, i) <= 0) continue; // an unresolvable (faded) moon can't steal the click meant for its planet
      const po = sys.meta[i]._pairOff;
      const bx = sx(sys.x[i] + (po ? po.x : 0)), by = sy(sys.y[i] + (po ? po.y : 0));
      const pr = drawRadius(sys.R[i], sys.meta[i], sys, i);
      const d = Math.hypot(px - bx, py - by) - pr;
      if (d < bestD) { bestD = d; best = sys.meta[i].id; }
    }
    return best;
  };
})();

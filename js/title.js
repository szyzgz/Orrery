// Orrery — the title screen: a dark sky, a wordmark, and dust that is shy
var ORR = globalThis.ORR = globalThis.ORR || {};
(function () {
  const overlay = document.getElementById('title');
  const cv = document.getElementById('titleCanvas');
  if (!overlay || !cv) return;
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, running = true;

  // a field of stars and a drift of dust motes that avoid the cursor —
  // no physics, pure fancy, exactly as commissioned
  const stars = [], motes = [];
  function resize() {
    dpr = window.devicePixelRatio || 1;
    W = window.innerWidth; H = window.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr;
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
  }
  resize();
  window.addEventListener('resize', resize);

  for (let i = 0; i < 220; i++) {
    stars.push({ x: Math.random() * W, y: Math.random() * H, r: 0.3 + Math.random() * 1.1, a: 0.15 + Math.random() * 0.6, tw: Math.random() * 6.28 });
  }
  for (let i = 0; i < 140; i++) {
    motes.push({
      x: Math.random() * W, y: Math.random() * H,
      vx: (Math.random() - 0.5) * 0.15, vy: (Math.random() - 0.5) * 0.15,
      r: 0.8 + Math.random() * 2.2,
      warm: Math.random() < 0.35,
    });
  }
  // ---- the living world: a planet behind the wordmark, painted per pixel,
  // its clouds genuinely drifting — the hero doesn't loop, it lives ----
  const pcv = document.createElement('canvas');
  let pLast = -1e9, pR = 0;
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PERM = (() => {
    const perm = new Uint8Array(512);
    let s = 777;
    const rr = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const p = [...Array(256).keys()];
    for (let i = 255; i > 0; i--) { const j = Math.floor(rr() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
    for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
    return perm;
  })();
  const pval = (xi, yi) => PERM[(PERM[xi & 255] + yi) & 255] / 255;
  const psm = t => t * t * (3 - 2 * t);
  function pnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const a = pval(xi, yi), b = pval(xi + 1, yi), c2 = pval(xi, yi + 1), d = pval(xi + 1, yi + 1);
    const u = psm(xf), v = psm(yf);
    return a + (b - a) * u + (c2 - a) * v + (a - b - c2 + d) * u * v;
  }
  function pfbm(x, y, oct) {
    let f = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < oct; o++) { f += amp * pnoise(x, y); tot += amp; x = x * 2.03 + 13.7; y = y * 1.97 + 7.3; amp *= 0.5; }
    return f / tot;
  }
  function paintPlanet(now) {
    pR = Math.round(Math.min(W, H) * 0.26);
    const M = Math.round(pR * 0.18);
    const s0 = pR * 2 + M * 2;
    if (pcv.width !== s0) { pcv.width = s0; pcv.height = s0; }
    const t = reduceMotion ? 0 : now * 0.0000075;
    const pc = pcv.getContext('2d');
    const img = pc.createImageData(s0, s0);
    const data = img.data;
    const mixv = (a, b, m) => a + (b - a) * m;
    for (let yy = 0; yy < s0; yy++) {
      for (let xx = 0; xx < s0; xx++) {
        const nx = (xx + 0.5 - s0 / 2) / pR, ny = (yy + 0.5 - s0 / 2) / pR;
        const r2 = nx * nx + ny * ny;
        if (r2 > 1.04) continue;
        const edge = Math.max(0, Math.min(1, (1 - Math.sqrt(r2)) * pR * 0.85 + 0.5));
        const zz = Math.sqrt(Math.max(0, 1 - Math.min(r2, 1)));
        const u = Math.atan2(nx, zz + 1e-6), v = Math.asin(Math.max(-1, Math.min(1, ny)));
        const n1 = pfbm(u * 2.2 + t, v * 2.2, 5);
        let r, g, b;
        if (n1 < 0.52) { // sea
          const dp = Math.min(1, (0.52 - n1) * 6);
          r = mixv(42, 12, dp); g = mixv(104, 40, dp); b = mixv(176, 90, dp);
          const spec = Math.pow(Math.max(0, nx * -0.42 + ny * -0.24 + zz * 0.88), 55);
          r = mixv(r, 255, spec * 0.55); g = mixv(g, 250, spec * 0.55); b = mixv(b, 235, spec * 0.55);
        } else { // shore, forest, mountain
          const h = Math.min(1, (n1 - 0.52) * 5);
          const rel = pfbm(u * 5.2 + t, v * 5.2, 4);
          r = mixv(84, 174, h * 0.55 + rel * 0.3);
          g = mixv(110, 170, h * 0.45 + rel * 0.32);
          b = mixv(68, 130, h * 0.45 + rel * 0.22);
        }
        const lat = Math.abs(Math.sin(v));
        if (lat > 0.86) { // polar ice
          const im = Math.min(1, (lat - 0.86) * 9);
          r = mixv(r, 236, im); g = mixv(g, 245, im); b = mixv(b, 255, im);
        }
        // clouds drift on their own clock
        const cl = Math.max(0, Math.min(1, (pfbm(u * 3.0 + t * 1.9, v * 2.6, 4) - 0.52) * 3.4));
        r = mixv(r, 255, cl * 0.8); g = mixv(g, 255, cl * 0.8); b = mixv(b, 255, cl * 0.8);
        let diff = nx * -0.55 + ny * -0.3 + zz * 0.78;
        diff = Math.max(0, Math.min(1, (diff + 0.16) / 1.16));
        diff = 0.05 + 0.95 * diff * diff * (3 - 2 * diff);
        r *= diff; g *= diff; b *= diff;
        const fr = Math.pow(1 - zz, 2.4) * 0.55;
        r = mixv(r, 140, Math.min(1, fr * diff * 2)); g = mixv(g, 190, Math.min(1, fr * diff * 2)); b = mixv(b, 255, Math.min(1, fr * diff * 2));
        const o = (yy * s0 + xx) * 4;
        data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255 * edge;
      }
    }
    pc.putImageData(img, 0, 0);
    // the air, seen from space
    const cx0 = s0 / 2;
    const hg = pc.createRadialGradient(cx0, cx0, pR * 0.97, cx0, cx0, pR * 1.14);
    hg.addColorStop(0, 'rgba(140,190,255,0)');
    hg.addColorStop(0.45, 'rgba(140,190,255,0.28)');
    hg.addColorStop(1, 'rgba(140,190,255,0)');
    pc.fillStyle = hg;
    pc.beginPath(); pc.arc(cx0, cx0, pR * 1.14, 0, 7); pc.fill();
  }

  let mx = -1e9, my = -1e9;
  overlay.addEventListener('pointermove', e => { mx = e.clientX; my = e.clientY; });
  overlay.addEventListener('pointerleave', () => { mx = -1e9; my = -1e9; });


  const meteors = [];
  let nextMeteor = 2000;
  function tick(now) {
    if (!running) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // sometimes, a shooting star
    if (now > nextMeteor) {
      nextMeteor = now + 4000 + Math.random() * 6000;
      const fromLeft = Math.random() < 0.5;
      meteors.push({
        x: fromLeft ? -20 : Math.random() * W, y: fromLeft ? Math.random() * H * 0.5 : -20,
        vx: 7 + Math.random() * 5, vy: 3 + Math.random() * 3, life: 1,
      });
    }
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.x += m.vx; m.y += m.vy; m.life -= 0.016;
      if (m.life <= 0 || m.x > W + 60 || m.y > H + 60) { meteors.splice(i, 1); continue; }
      const g = ctx.createLinearGradient(m.x, m.y, m.x - m.vx * 9, m.y - m.vy * 9);
      g.addColorStop(0, `rgba(232,236,245,${0.8 * m.life})`);
      g.addColorStop(1, 'rgba(232,236,245,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(m.x - m.vx * 9, m.y - m.vy * 9); ctx.stroke();
    }
    for (const s of stars) {
      ctx.globalAlpha = s.a * (0.75 + 0.25 * Math.sin(now / 900 + s.tw));
      ctx.fillStyle = '#e8ecf5';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 7); ctx.fill();
    }
    // the world turns (repainted ~4x/s; the parallax lean is per-frame)
    if (now - pLast > 240 && !(reduceMotion && pLast > 0)) { paintPlanet(now); pLast = now; }
    const plx = W * 0.5 - pcv.width / 2 + (mx > -1e8 ? (W / 2 - mx) * 0.014 : 0);
    const ply = H * 0.36 - pcv.height / 2 + (my > -1e8 ? (H / 2 - my) * 0.014 : 0);
    ctx.globalAlpha = 0.92;
    ctx.drawImage(pcv, plx, ply);
    ctx.globalAlpha = 1;

    for (const m of motes) {
      const dx = m.x - mx, dy = m.y - my;
      const d2 = dx * dx + dy * dy;
      if (d2 < 120 * 120 && d2 > 1) { // the shyness
        const d = Math.sqrt(d2);
        const f = ((120 - d) / 120) * 0.5;
        m.vx += (dx / d) * f;
        m.vy += (dy / d) * f;
      }
      m.vx = m.vx * 0.955 + (Math.random() - 0.5) * 0.012;
      m.vy = m.vy * 0.955 + (Math.random() - 0.5) * 0.012;
      m.x += m.vx; m.y += m.vy;
      if (m.x < -10) m.x = W + 10; if (m.x > W + 10) m.x = -10;
      if (m.y < -10) m.y = H + 10; if (m.y > H + 10) m.y = -10;
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = m.warm ? '#d9c9a8' : '#9fb2d8';
      ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  let dismissTimer = null;
  function dismiss() {
    overlay.classList.add('fade');
    clearTimeout(dismissTimer);
    dismissTimer = setTimeout(() => { running = false; overlay.style.display = 'none'; }, 750);
  }

  // the ORRERY wordmark in the corner is the way back to this screen
  ORR.showTitle = function () {
    clearTimeout(dismissTimer);                     // cancel any in-flight fade-out so we don't get re-hidden
    if (ORR.ui) { ORR.ui.paused = true; }          // the universe waits politely
    const pb = document.getElementById('pauseBtn');
    if (pb) pb.textContent = '▶';
    const wl = document.getElementById('warpLabel');
    if (wl) wl.textContent = 'paused';
    refreshContinue();
    document.getElementById('titlePresets').classList.add('hidden');
    document.getElementById('titleSaves').classList.add('hidden');
    document.getElementById('titleBtns').classList.remove('hidden');
    document.getElementById('lockChk').checked = false;
    overlay.style.display = '';
    requestAnimationFrame(() => overlay.classList.remove('fade'));
    if (!running) { running = true; requestAnimationFrame(tick); }
  };

  // returning players continue; first-timers begin
  const cont = document.getElementById('tContinue');
  function refreshContinue() {
    let d = null;
    try { const raw = localStorage.getItem('orrery.save.v1'); if (raw) d = JSON.parse(raw); } catch (e) { }
    const live = ORR.app && ORR.app.sys;
    cont.style.display = (d || live) ? '' : 'none';
    const info = document.getElementById('tContinueInfo');
    if (!info) return;
    let name = null, n = 0, year = 0;
    if (d) {
      name = d.sysName || 'your system';
      n = d.bodies ? d.bodies.length : 0;
      year = Math.round((d.epoch === 'zero' ? 0 : ORR.EPOCH_YEAR) + (d.t || 0));
    } else if (live) {
      name = ORR.app.sysName || 'your system';
      n = ORR.app.sys.meta.length;
      year = Math.round((ORR.app.sys.epoch === 'zero' ? 0 : ORR.EPOCH_YEAR) + ORR.app.sys.t);
    }
    info.textContent = name == null ? ''
      : name + ' · ' + n + ' bodies · year ' + (year >= 10000 ? year.toLocaleString('en-US') : year); // a year has no thousands comma until it's huge
  }
  refreshContinue();

  cont.addEventListener('click', dismiss);
  // "new system" opens the preset shelf; "back" closes it
  const btnStack = document.getElementById('titleBtns');
  const presets = document.getElementById('titlePresets');
  document.getElementById('tNew').addEventListener('click', () => {
    btnStack.classList.add('hidden');
    presets.classList.remove('hidden');
  });
  document.getElementById('tBack').addEventListener('click', () => {
    presets.classList.add('hidden');
    btnStack.classList.remove('hidden');
  });
  document.getElementById('tTrappist').addEventListener('click', () => {
    ORR.loadTrappist();
    lockIfVowed();
    dismiss();
  });
  document.getElementById('tKepler16').addEventListener('click', () => {
    ORR.loadKepler16();
    lockIfVowed();
    dismiss();
  });
  document.getElementById('tLone').addEventListener('click', () => {
    document.getElementById('newBtn').click(); // a lone star and an empty sky
    lockIfVowed();
    dismiss();
  });
  // the vow opens a BUILD phase — you place every world first, then seal it yourself
  // (a lone star locked on arrival would be a vow over an empty sky)
  const lockIfVowed = () => {
    if (document.getElementById('lockChk').checked) ORR.beginVow();
    else if (ORR.refreshSealPill) ORR.refreshSealPill();
  };
  document.getElementById('tSolar').addEventListener('click', () => {
    document.getElementById('resetBtn').click(); // a fresh solar system, always
    lockIfVowed();
    dismiss();
  });
  document.getElementById('tBinHatch').addEventListener('click', () => {
    ORR.loadBinaryHatch();
    lockIfVowed();
    dismiss();
  });
  document.getElementById('tHatch').addEventListener('click', () => {
    document.getElementById('sHatch').click();
    lockIfVowed();
    dismiss();
  });
  // "saved systems" opens a preset-style shelf of your saves — no jump-in, stay on the title
  const savesPane = document.getElementById('titleSaves');
  function renderTitleSaves() {
    const list = document.getElementById('titleSavesList');
    const saves = (ORR.readSaves && ORR.readSaves()) || {};
    const names = Object.keys(saves).sort((a, b) => saves[b].at - saves[a].at);
    if (!names.length) { list.innerHTML = '<div class="tsEmpty">no saved systems yet — save one from the “save” button while you play</div>'; return; }
    list.innerHTML = '';
    for (const name of names) {
      const s = saves[name];
      const row = document.createElement('div'); row.className = 'tsRow';
      const btn = document.createElement('button'); btn.className = 'tbtn preset';
      btn.innerHTML = `<b></b><span>${s.n} bodies · year ${s.year >= 10000 ? s.year.toLocaleString('en-US') : s.year} · ${new Date(s.at).toLocaleDateString()}${s.locked ? ' · locked' : ''}</span>`;
      btn.querySelector('b').textContent = name;
      btn.addEventListener('click', () => { ORR.loadSystem(name); dismiss(); });
      const del = document.createElement('button'); del.className = 'tsDel'; del.textContent = '×'; del.title = 'delete this save';
      del.addEventListener('click', e => {
        e.stopPropagation();
        if (del.classList.contains('armed')) { ORR.deleteSystem(name); renderTitleSaves(); return; }
        del.classList.add('armed'); del.title = 'click again to delete — this can’t be undone';
        clearTimeout(del._t); del._t = setTimeout(() => { del.classList.remove('armed'); del.title = 'delete this save'; }, 2500);
      });
      row.append(btn, del); list.append(row);
    }
  }
  document.getElementById('tLoad').addEventListener('click', () => {
    renderTitleSaves();
    btnStack.classList.add('hidden');
    savesPane.classList.remove('hidden');
  });
  document.getElementById('tsBack').addEventListener('click', () => {
    savesPane.classList.add('hidden');
    btnStack.classList.remove('hidden');
  });
  // export/import proxy the (now hidden) systems panel, which stays as the save/load backend
  document.getElementById('tsExport').addEventListener('click', () => document.getElementById('sExport').click());
  document.getElementById('tsImport').addEventListener('click', () => document.getElementById('sImport').click());
  document.getElementById('tHelp').addEventListener('click', () => {
    dismiss();
    document.getElementById('helpBtn').click();
  });
})();

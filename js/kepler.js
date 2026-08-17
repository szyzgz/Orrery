// Orrery — Keplerian orbital elements <-> state vectors
var ORR = globalThis.ORR = globalThis.ORR || {};
(function () {
  const DEG = Math.PI / 180;

  // Solve Kepler's equation M = E - e*sin(E) for eccentric anomaly E.
  function solveKepler(M, e) {
    let E = e < 0.8 ? M : Math.PI;
    for (let k = 0; k < 30; k++) {
      const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
      E -= d;
      if (Math.abs(d) < 1e-13) break;
    }
    return E;
  }

  // elements {a,e,i,L,peri,node} (degrees) + mu -> {x,y,z,vx,vy,vz}
  ORR.elementsToState = function (el, mu) {
    const a = el.a, e = el.e;
    const i = el.i * DEG, O = el.node * DEG, w = (el.peri - el.node) * DEG;
    let M = (el.L - el.peri) * DEG;
    M = ((M % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const E = solveKepler(M, e);

    const se = Math.sqrt(1 - e * e);
    const xp = a * (Math.cos(E) - e);          // perifocal position
    const yp = a * se * Math.sin(E);
    const n = Math.sqrt(mu / (a * a * a));
    const Ed = n / (1 - e * Math.cos(E));      // dE/dt
    const vxp = -a * Math.sin(E) * Ed;         // perifocal velocity
    const vyp = a * se * Math.cos(E) * Ed;

    const cO = Math.cos(O), sO = Math.sin(O);
    const ci = Math.cos(i), si = Math.sin(i);
    const cw = Math.cos(w), sw = Math.sin(w);
    // rotation perifocal -> ecliptic
    const r11 = cO * cw - sO * sw * ci, r12 = -cO * sw - sO * cw * ci;
    const r21 = sO * cw + cO * sw * ci, r22 = -sO * sw + cO * cw * ci;
    const r31 = sw * si, r32 = cw * si;

    return {
      x: r11 * xp + r12 * yp,
      y: r21 * xp + r22 * yp,
      z: r31 * xp + r32 * yp,
      vx: r11 * vxp + r12 * vyp,
      vy: r21 * vxp + r22 * vyp,
      vz: r31 * vxp + r32 * vyp,
    };
  };

  // State vector (relative to an attractor) -> osculating elements + drawable basis.
  // Returns null if degenerate. { a, e, period, bound, cx3 basis vectors }
  ORR.stateToElements = function (rx, ry, rz, vx, vy, vz, mu) {
    const r = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (r < 1e-12) return null;
    const v2 = vx * vx + vy * vy + vz * vz;
    const En = v2 / 2 - mu / r;
    // angular momentum h = r x v
    const hx = ry * vz - rz * vy, hy = rz * vx - rx * vz, hz = rx * vy - ry * vx;
    const h2 = hx * hx + hy * hy + hz * hz;
    // eccentricity vector
    const rv = rx * vx + ry * vy + rz * vz;
    const ex = ((v2 - mu / r) * rx - rv * vx) / mu;
    const ey = ((v2 - mu / r) * ry - rv * vy) / mu;
    const ez = ((v2 - mu / r) * rz - rv * vz) / mu;
    const e = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const bound = En < 0;
    const a = bound ? -mu / (2 * En) : Infinity;
    const period = bound ? 2 * Math.PI * Math.sqrt(a * a * a / mu) : Infinity;

    // basis in orbital plane: p̂ toward perihelion, q̂ 90° ahead
    let px, py, pz;
    if (e > 1e-8) { px = ex / e; py = ey / e; pz = ez / e; }
    else { px = rx / r; py = ry / r; pz = rz / r; }
    const hn = Math.sqrt(h2) || 1;
    const nhx = hx / hn, nhy = hy / hn, nhz = hz / hn;
    const qx = nhy * pz - nhz * py, qy = nhz * px - nhx * pz, qz = nhx * py - nhy * px;

    return { a, e, period, bound, px, py, pz, qx, qy, qz };
  };

  // Build an analytic two-body "rail" from a relative state: everything needed
  // to place the body exactly on its Kepler orbit at any future time.
  ORR.orbitBasis = function (rx, ry, rz, vx, vy, vz, mu) {
    const el = ORR.stateToElements(rx, ry, rz, vx, vy, vz, mu);
    if (!el || !el.bound || el.e >= 0.98) return null;
    const r = Math.sqrt(rx * rx + ry * ry + rz * rz);
    const rv = rx * vx + ry * vy + rz * vz;
    const E0 = Math.atan2(rv / Math.sqrt(mu * el.a), 1 - r / el.a);
    return {
      a: el.a, e: el.e,
      px: el.px, py: el.py, pz: el.pz, qx: el.qx, qy: el.qy, qz: el.qz,
      M0: E0 - el.e * Math.sin(E0), n: 2 * Math.PI / el.period,
    };
  };

  // Ride the rail: exact position + velocity after dt (relative to the parent)
  ORR.propagateOrbit = function (k, dt) {
    let M = (k.M0 + k.n * dt) % (2 * Math.PI);
    let E = k.e < 0.8 ? M : Math.PI;
    for (let i = 0; i < 25; i++) {
      const d = (E - k.e * Math.sin(E) - M) / (1 - k.e * Math.cos(E));
      E -= d;
      if (Math.abs(d) < 1e-12) break;
    }
    const se = Math.sqrt(1 - k.e * k.e);
    const cE = Math.cos(E), sE = Math.sin(E);
    const xp = k.a * (cE - k.e), yp = k.a * se * sE;
    const Ed = k.n / (1 - k.e * cE);
    const vxp = -k.a * sE * Ed, vyp = k.a * se * cE * Ed;
    return {
      x: k.px * xp + k.qx * yp, y: k.py * xp + k.qy * yp, z: k.pz * xp + k.qz * yp,
      vx: k.px * vxp + k.qx * vyp, vy: k.py * vxp + k.qy * vyp, vz: k.pz * vxp + k.qz * vyp,
    };
  };
})();

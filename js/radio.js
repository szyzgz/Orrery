// The radio sky — what a radio telescope (Effelsberg, say) would see of a star.
//
// In visible light we see the photosphere (~5,772 K) and its limb darkens. At radio wavelengths the
// view climbs: millimetre waves come from the low chromosphere, centimetre waves from the upper
// chromosphere, and metre waves from the million-degree corona, which is opaque to them. So the radio
// Sun is HOTTER and BIGGER the longer the wavelength — and its limb BRIGHTENS instead of darkening.
//
// Stage one, the quiet Sun, as a two-layer model (Zirin, Baumert & Hurford 1991, ApJ 370, 779):
//  ● an optically thin corona (T = 10⁶ K, base density 3.2×10⁸ cm⁻³, scale height 5×10⁹ cm, all three
//    fitted by Zirin et al.) in front of
//  ◐ an optically thick chromosphere whose temperature depends on frequency (higher frequencies look
//    deeper and cooler): ~11,000 K across 1.4–18 GHz (Zirin et al.), 7,300 K at 100 GHz and ~6,000 K at
//    230 GHz (ALMA, White et al. 2017; Alissandrakis et al. 2017). Interpolated in log ν between anchors.
//  ● free-free opacity with the coronal Gaunt factor (Dulk 1985, ARA&A 23, 169):
//    κ = 9.78×10⁻³ · n² / (ν² T^1.5) · (18.2 + ln T^1.5 − ln ν)  [cgs]
//  ● radiative transfer through the corona: T_b = T_cor·(1 − e^(−τ/μ)) + T_chr·e^(−τ/μ), with μ = cos θ
//    from disc centre — the slant path through the corona is what brightens the limb.
//  ◐ radio radius: where the corona's optical depth reaches 1 in an exponential atmosphere. One scale
//    height underestimates the real metre-wave Sun (~1.2–1.3 R☉ at 100 MHz; refraction, scattering and the
//    corona's slower-than-exponential falloff are not modelled), so sizes grow in the right direction,
//    not to the right amount.
// Every star wears the solar template, scaled by nothing — like the limb-darkening law in §2 of PHYSICS.md.
(function () {
  const T_COR = 1e6, N0 = 3.2e8, H = 5e9, R_SUN = 6.957e10; // K, cm⁻³, cm, cm
  // chromosphere anchors [GHz, K], log-interpolated; clamped outside the measured range
  const CHR = [[1.4, 11000], [18, 11000], [100, 7300], [230, 6000]];

  function chromT(ghz) {
    if (ghz <= CHR[0][0]) return CHR[0][1];
    for (let k = 1; k < CHR.length; k++) {
      const [f0, t0] = CHR[k - 1], [f1, t1] = CHR[k];
      if (ghz <= f1) return t0 + (t1 - t0) * Math.log(ghz / f0) / Math.log(f1 / f0);
    }
    return CHR[CHR.length - 1][1];
  }
  // vertical optical depth of the whole corona: n(h) = N0·e^(−h/H) ⇒ ∫n² dh = N0²·H/2
  function coronaTau(ghz) {
    const nu = ghz * 1e9;
    const gaunt = 18.2 + 1.5 * Math.log(T_COR) - Math.log(nu);
    return 9.78e-3 * N0 * N0 * (H / 2) / (nu * nu * Math.pow(T_COR, 1.5)) * Math.max(gaunt, 1);
  }
  // brightness temperature at a point on the disc, μ = cos(angle from disc centre); μ = 1 is the centre
  function tb(ghz, mu = 1) {
    const t = coronaTau(ghz) / Math.max(mu, 0.05); // the slant path, capped near the limb
    return T_COR * (1 - Math.exp(-t)) + chromT(ghz) * Math.exp(-t);
  }
  // apparent radius in units of the optical radius: τ(h) = τ0·e^(−2h/H) reaches 1 at h = (H/2)·ln τ0
  function radius(ghz) {
    const t0 = coronaTau(ghz);
    return 1 + (t0 > 1 ? (H / 2) * Math.log(t0) / R_SUN : 0);
  }

  ORR.radio = { tb, radius, chromT, coronaTau,
    // presets a radio astronomer would recognise: ALMA's band 3, Nobeyama's 17 GHz, the 10.7 cm
    // solar-activity index, the 21 cm hydrogen line, and the metre-wave corona
    bands: [
      { ghz: 100, label: '3 mm' }, { ghz: 17, label: '1.8 cm' }, { ghz: 2.8, label: '10.7 cm' },
      { ghz: 1.42, label: '21 cm' }, { ghz: 0.15, label: '2 m' },
    ] };
})();

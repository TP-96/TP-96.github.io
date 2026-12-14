// Physics & rules test suite for train-sim.html (runs inside the page with ?debug).
// Every check compares the simulator against an independent closed-form or hand-computed answer
// where one exists, and against physically sensible ranges where it does not.
(() => {
  const F = window.__ts, R = [], G = F.G, KMH = F.KMH, DT = F.STEP, ROUTE = F.ROUTE;
  const ok = (name, pass, detail) => R.push({ name, pass: !!pass, detail });
  const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);
  const mk = (id, o = {}) => F.createSim(id, Object.assign({ protection: false, mode: 'free' }, o));
  const run = (S, secs, fn, dt = DT) => { const n = Math.round(secs / dt); for (let i = 0; i < n; i++) { if (fn && fn(i) === false) return i; S.step(dt); if (S.st.crashed) return i; } return n; };
  function withRoute(over, body) {
    const keep = {}; for (const k in over) { keep[k] = ROUTE[k]; ROUTE[k] = over[k]; }
    try { return body(); } finally { Object.assign(ROUTE, keep); }
  }
  const FLAT = { grade: () => 0, curv: () => 0, cant: () => 0 };
  const BANK = { grade: () => 22, curv: () => 0, cant: () => 0 };
  const bare = S => { Object.assign(S.T, { A: 0, B: 0, C: 0, curveK: 0, aux: 0 }); return S; };
  const instantControls = S => { S.T.tauT = 1e-9; return S; };
  const releaseAll = S => { const st = S.st; st.effort = 0; st.dyn = 0; st.cyl.fill(0); st.hist = [[-1e9, 0]]; st.handle = 0; return S; };
  const place = (S, s, v = 0) => { S.st.s = s; S.st.v = v; return S; };
  const bisect = (f, a, b) => { for (let i = 0; i < 200; i++) { const m = (a + b) / 2; if (f(a) * f(m) <= 0) b = m; else a = m; } return (a + b) / 2; };

  // ───────────────────────── 1. the line ─────────────────────────
  {
    let worstG = 0, worstH = 0;
    for (let s = 5; s < ROUTE.L - 5; s += 37.3) {
      // Simpson on 0.25 m panels is exact for the piecewise-linear gradient (its knots fall on whole metres)
      const a = Math.floor(s) - 3, b = Math.floor(s) + 4; let I = 0;
      for (let x = a; x < b; x += 0.5) I += (ROUTE.grade(x) + 4 * ROUTE.grade(x + 0.25) + ROUTE.grade(x + 0.5)) * 0.5 / 6;
      worstG = Math.max(worstG, Math.abs((ROUTE.elev(b) - ROUTE.elev(a)) * 1000 - I));
      const [x0, z0] = ROUTE.pos(s - 0.5), [x1, z1] = ROUTE.pos(s + 0.5);
      worstH = Math.max(worstH, Math.abs(Math.atan2(z1 - z0, x1 - x0) - ROUTE.head(s)));
    }
    ok('line: elevation is the exact integral of the gradient', worstG < 1e-8, `worst |Δh − ∫grade ds| ${worstG.toExponential(2)} mm`);
    ok('line: plan position follows the heading', worstH < 1e-4, `worst heading error ${worstH.toExponential(2)} rad`);
  }
  for (const c of ROUTE.curves) {
    const m = (c.a + c.b) / 2, P = s => ROUTE.pos(s);
    const [ax, az] = P(m - 50), [bx, bz] = P(m), [cx, cz] = P(m + 50);
    const A = Math.hypot(bx - ax, bz - az), B = Math.hypot(cx - bx, cz - bz), C = Math.hypot(cx - ax, cz - az);
    const area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2, Rm = A * B * C / (4 * area);
    const turn = Math.sign((bx - ax) * (cz - bz) - (bz - az) * (cx - bx));
    ok(`line: ${c.R} m curve has radius ${c.R} m in the laid-out geometry, turning ${c.dir > 0 ? 'right' : 'left'}`, rel(Rm, c.R) < 0.002 && turn === c.dir, `circumradius ${Rm.toFixed(1)} m`);
  }
  {
    const want = { 900: 120, 600: 105, 1500: null, 450: 95, 700: 110, 500: 100, 1000: 120 };
    let bad = [];
    for (const c of ROUTE.curves) {
      const z = ROUTE.zones.find(z => z.a === c.a && z.b === c.b);
      const k = z ? z.kmh : null;
      if (k !== want[c.R]) bad.push(`${c.R}: ${k}`);
      const au = kmh => (kmh / KMH) ** 2 / c.R - G * c.cant / 1.5;
      const posted = k ?? ROUTE.lineMax.emu;
      if (au(posted) > 0.65 + 1e-9) bad.push(`${c.R}: a_u ${au(posted).toFixed(3)} at ${posted}`);
      if (k && au(k + 5) <= 0.65) bad.push(`${c.R}: could post ${k + 5}`);
    }
    ok('line: curve limits = ⌊√(R(gh/1.5 + 0.65))⌋₅, unbalanced lateral ≤ 0.65 m/s² at every posted speed', bad.length === 0, bad.join('; ') || 'R900→120, R600→105, R1500→line speed, R450→95, R700→110, R500→100, R1000→120');
  }
  {
    let bad = [];
    for (const st of ROUTE.stations) {
      let g = 0; for (let s = st.platA; s <= st.platB; s += 5) g = Math.max(g, Math.abs(ROUTE.grade(s)));
      if (g > 1.5) bad.push(`${st.name} ${g.toFixed(1)}‰`);
      if (st.platB - st.platA < 96 + 20) bad.push(`${st.name} short`);
    }
    ok('line: every platform is level (< 1.5 ‰) and longer than the EMU', bad.length === 0, bad.join(', ') || `${ROUTE.stations.length} platforms, 222 m each`);
  }

  // ───────────────────────── 2. rolling stock ─────────────────────────
  {
    const e = F.buildTrain(F.TRAINS.emu), f = F.buildTrain(F.TRAINS.freight);
    ok('stock: EMU is 216 t and 96 m, 116 t on powered axles', e.M === 216e3 && e.L === 96 && e.Madh === 116e3, `${e.M / 1e3} t, ${e.L} m, adhesive ${e.Madh / 1e3} t, M_eff ${(e.Meff / 1e3).toFixed(1)} t`);
    ok('stock: freight is 2,964 t and 494 m with 2 locomotives', f.M === 2964e3 && f.L === 494 && f.nLoco === 2, `${f.M / 1e3} t, ${f.L} m, M_eff ${(f.Meff / 1e3).toFixed(1)} t`);
    const A = 1.3 * 216e3 * G / 1000, B = 0.25 * 216, C = 3.2 + 3 * 0.8;
    ok('stock: EMU Davis coefficients sum vehicle by vehicle', rel(e.A, A) < 1e-12 && rel(e.B, B) < 1e-12 && rel(e.C, C) < 1e-12, `A ${(e.A / 1000).toFixed(3)} kN, B ${e.B.toFixed(1)} N/(m/s), C ${e.C.toFixed(1)} N/(m/s)²`);
    const v = 100 / KMH, Re = e.A + e.B * v + e.C * v * v, vf = 80 / KMH, Rf = f.A + f.B * vf + f.C * vf * vf;
    ok('stock: running resistance is realistic (EMU 100 km/h, freight 80 km/h)', Re > 6e3 && Re < 12e3 && Rf / (f.M * G / 1000) > 1.5 && Rf / (f.M * G / 1000) < 3.5,
      `EMU ${(Re / 1000).toFixed(1)} kN; freight ${(Rf / 1000).toFixed(1)} kN = ${(Rf / (f.M * G / 1000)).toFixed(2)} N/kN`);
  }

  // ───────────────────────── 3. integrator ─────────────────────────
  withRoute(FLAT, () => {
    // constant force from rest: s = ½at², v = at
    const S = instantControls(bare(releaseAll(place(mk('emu'), 1000))));
    S.st.handle = 5; const a = S.T.Fmax / S.T.Meff;
    run(S, 5);
    ok('integrator: constant tractive effort from rest gives v = at and s = ½at² exactly', rel(S.st.v, a * 5) < 1e-9 && rel(S.st.s - 1000, 0.5 * a * 25) < 1e-9,
      `v ${S.st.v.toFixed(6)} (exact ${(a * 5).toFixed(6)}), s ${(S.st.s - 1000).toFixed(6)} (exact ${(0.5 * a * 25).toFixed(6)}) m`);
  });
  withRoute(FLAT, () => {
    // coasting against aerodynamic drag only: v = v0 / (1 + C v0 t / M)
    const S = bare(releaseAll(place(mk('emu'), 1000, 30))); S.T.C = 5.6;
    const k = S.T.C / S.T.Meff; run(S, 60);
    const v = 30 / (1 + k * 30 * 60), s = Math.log(1 + k * 30 * 60) / k;
    ok('integrator: coasting against C·v² matches the closed form', rel(S.st.v, v) < 1e-8 && Math.abs(S.st.s - 1000 - s) < 1e-4,
      `v ${S.st.v.toFixed(7)} vs ${v.toFixed(7)} m/s; s error ${(S.st.s - 1000 - s).toExponential(2)} m`);
  });
  withRoute(FLAT, () => {
    // constant power: ½Mv² grows by P·t
    const S = instantControls(bare(releaseAll(place(mk('emu'), 1000, 15))));
    S.st.handle = 5; S.st.trac = 1; run(S, 20);
    const v = Math.sqrt(15 * 15 + 2 * S.T.P * 20 / S.T.Meff);
    ok('integrator: constant power gives ½M_eff v² = ½M_eff v₀² + Pt', rel(S.st.v, v) < 1e-6, `v ${S.st.v.toFixed(5)} vs ${v.toFixed(5)} m/s`);
  });
  {
    // order of accuracy on the real line with realistic controls
    const runAt = dt => {
      const S = mk('emu'); releaseAll(place(S, 1000, 10));
      const n = Math.round(60 / dt);
      for (let i = 0; i < n; i++) { const t = i * dt; S.st.handle = t < 20 ? 5 : t < 30 ? 0 : t < 45 ? -4 : 3; S.step(dt); }
      return S.st.s;
    };
    const ref = runAt(1 / 960), e30 = Math.abs(runAt(1 / 30) - ref), e60 = Math.abs(runAt(1 / 60) - ref), e120 = Math.abs(runAt(1 / 120) - ref);
    ok('integrator: second-order convergence on the real line (60 s with notch changes)', e60 / e120 > 3 && e30 / e60 > 3 && e120 < 0.01,
      `|Δs| vs dt=1/960: 1/30 ${e30.toExponential(2)}, 1/60 ${e60.toExponential(2)}, 1/120 ${e120.toExponential(2)} m (ratios ${(e30 / e60).toFixed(2)}, ${(e60 / e120).toFixed(2)})`);
  }
  {
    const go = () => { const S = mk('emu', { mode: 'timetable' }); let n = 0; while (!S.st.done && n++ < 200000) { F.autopilot(S); S.step(DT); } return S.st; };
    const a = go(), b = go();
    ok('integrator: deterministic — two identical runs agree bit for bit', a.s === b.s && a.t === b.t && a.Ein === b.Ein && a.Eregen === b.Eregen, `s ${a.s} / ${b.s}, t ${a.t.toFixed(4)} s`);
  }
  {
    // mechanical energy is conserved over hills with resistance, brakes and traction removed
    const S = bare(releaseAll(place(mk('freight'), 6000, 25)));
    const E = () => { let pe = 0; for (let i = 0; i < S.T.n; i++) pe += S.T.m[i] * G * ROUTE.elev(S.st.s - S.T.off[i]); return 0.5 * S.T.Meff * S.st.v * S.st.v + pe; };
    const E0 = E(), KE0 = 0.5 * S.T.Meff * 625; let worst = 0, sMax = 0, turned = false;
    run(S, 240, () => { worst = Math.max(worst, Math.abs(E() - E0)); sMax = Math.max(sMax, S.st.s); if (S.st.v < 0) turned = true; });
    ok('energy: kinetic + potential conserved over 240 s across grade changes (freight, no losses)', worst / KE0 < 1e-5,
      `worst drift ${(worst / 1000).toFixed(3)} kJ of ${(KE0 / 1e6).toFixed(1)} MJ (${(100 * worst / KE0).toExponential(2)} %); climbed to ${sMax.toFixed(0)} m${turned ? ', rolled back' : ''}`);
  }
  withRoute(FLAT, () => {
    // work–energy: traction work = ΔKE + resistance work
    const S2 = releaseAll(place(mk('emu'), 1000)); S2.T.aux = 0; S2.st.handle = 5;
    let Wr = 0;
    for (let i = 0; i < 120 * 60; i++) { const f0 = S2.forces(S2.st.s, S2.st.v), r0 = (f0.Fdavis) * Math.abs(S2.st.v), v0 = S2.st.v; S2.step(DT); const f1 = S2.forces(S2.st.s, S2.st.v), r1 = f1.Fdavis * Math.abs(S2.st.v); if (v0 > 0 || S2.st.v > 0) Wr += 0.5 * (r0 + r1) * DT; }
    const Wt = S2.st.Ein * S2.T.eta, KE = 0.5 * S2.T.Meff * S2.st.v * S2.st.v;
    ok('energy: traction work = ΔKE + work against resistance (60 s from rest)', rel(Wt, KE + Wr) < 0.005,
      `traction ${(Wt / 3.6e6).toFixed(3)} kWh, ΔKE ${(KE / 3.6e6).toFixed(3)} + resistance ${(Wr / 3.6e6).toFixed(3)} kWh`);
  });

  // ───────────────────────── 4. performance ─────────────────────────
  withRoute(FLAT, () => {
    const S = releaseAll(place(mk('emu'), 500)); S.st.handle = 5;
    let t100 = null; run(S, 120, i => { if (t100 === null && S.st.v >= 100 / KMH) t100 = S.st.t; });
    ok('performance: EMU 0–100 km/h on level dry rail takes 35–55 s', t100 > 35 && t100 < 55, `${t100?.toFixed(1)} s`);
    const S2 = releaseAll(place(mk('emu'), 500, 30)); S2.st.handle = 5; run(S2, 150);
    ok('performance: EMU settles at its 130–140 km/h traction cut-off on the level', S2.st.v * KMH > 130 && S2.st.v * KMH < 140 && Math.abs(S2.st.a) < 1e-3, `${(S2.st.v * KMH).toFixed(2)} km/h, a ${S2.st.a.toExponential(1)}`);
  });
  withRoute(BANK, () => {
    const S = releaseAll(place(mk('freight'), 6000, 5)); S.st.handle = 8; run(S, 600);
    const T = S.T, need = v => T.P / v - (T.M * G * 0.022 + T.A + T.B * v + T.C * v * v);
    const vs = bisect(need, 3, 30);
    ok('performance: freight balancing speed on 22 ‰ solves P/v = Mg·sinθ + A + Bv + Cv²', Math.abs(S.st.v - vs) < 2e-3,
      `${(S.st.v * KMH).toFixed(3)} km/h vs ${(vs * KMH).toFixed(3)} km/h`);
  });

  // ───────────────────────── 5. gradient & holding ─────────────────────────
  withRoute(BANK, () => {
    const S = releaseAll(place(mk('emu'), 6000)); S.step(DT);
    const a0 = (-S.T.M * G * 0.022 + S.T.A) / S.T.Meff;
    ok('gradient: released EMU on 22 ‰ starts rolling back at (−Mg·sinθ + A)/M_eff', rel(S.st.a, a0) < 1e-3 && S.st.v < 0, `a ${S.st.a.toFixed(5)} vs ${a0.toFixed(5)} m/s²`);
    const H = place(mk('emu'), 6000); H.st.handle = -3; run(H, 60);
    ok('gradient: EMU holds on 22 ‰ with B3 — not a millimetre of creep in 60 s', H.st.s === 6000 && H.st.v === 0, `moved ${(H.st.s - 6000).toExponential(1)} m`);
    const Fh = place(mk('freight'), 6000); Fh.st.handle = -7; Fh.st.cyl.fill(1); Fh.st.hist = [[-1e9, 1]]; run(Fh, 60);
    ok('gradient: freight holds on 22 ‰ with full-service air applied', Fh.st.s === 6000, `moved ${(Fh.st.s - 6000).toFixed(4)} m`);
    const Fd = releaseAll(place(mk('freight'), 6000)); Fd.st.handle = -1; run(Fd, 30);
    ok('gradient: dynamic brake alone (B1) cannot hold a stopped train on 22 ‰', Fd.st.s < 6000 - 1, `rolled back ${(6000 - Fd.st.s).toFixed(1)} m in 30 s`);
  });
  withRoute(FLAT, () => {
    const S = releaseAll(place(mk('emu'), 1500)); run(S, 60);
    ok('gradient: on the level with brakes off, starting resistance keeps it still', S.st.s === 1500 && S.st.v === 0, `s ${S.st.s}`);
  });

  // ───────────────────────── 6. adhesion ─────────────────────────
  {
    const a0 = F.adhesion(0, 'dry', false, 1), a100 = F.adhesion(100 / KMH, 'dry', false, 1);
    ok('adhesion: Curtius–Kniffler μ(0) = 0.3315, μ(100 km/h) = 0.2131', Math.abs(a0 - (0.161 + 7.5 / 44)) < 1e-12 && Math.abs(a100 - (0.161 + 7.5 / 144)) < 1e-12, `${a0.toFixed(4)}, ${a100.toFixed(4)}`);
    ok('adhesion: wet ×0.65, leaf fall ×0.35, sand ×1.35', rel(F.adhesion(0, 'wet', false, 1), a0 * 0.65) < 1e-12 && rel(F.adhesion(0, 'leaves', true, 1), a0 * 0.35 * 1.35) < 1e-12, '');
  }
  withRoute(FLAT, () => {
    const res = {};
    for (const [rail, sand] of [['dry', false], ['leaves', false], ['leaves', true]]) {
      const S = instantControls(releaseAll(place(mk('emu', { rail }), 1000))); S.st.sand = sand; S.st.handle = 5; S.step(DT);
      res[rail + (sand ? '+sand' : '')] = { Ft: S.st.Ft, slip: S.st.slip, cap: F.adhesion(S.st.v, rail, sand, 1) * S.T.Madh * G };
    }
    const d = res.dry, l = res.leaves, ls = res['leaves+sand'];
    ok('adhesion: full power on dry rail — no slip, full 220 kN', !d.slip && rel(d.Ft, 220e3) < 1e-9, `${(d.Ft / 1000).toFixed(1)} kN`);
    ok('adhesion: full power in leaf fall slips, effort capped at μ·m_adh·g', l.slip && rel(l.Ft, l.cap) < 1e-9, `${(l.Ft / 1000).toFixed(1)} kN (cap ${(l.cap / 1000).toFixed(1)})`);
    ok('adhesion: sanding lifts the cap by 35 %', rel(ls.Ft / l.Ft, 1.35) < 1e-3, `${(ls.Ft / 1000).toFixed(1)} kN`);
  });
  withRoute(BANK, () => {
    const out = {};
    for (const sand of [false, true]) {
      const S = releaseAll(place(mk('freight', { rail: 'wet' }), 6000, 20 / KMH)); S.st.handle = 8; S.st.trac = 1; S.st.sand = sand; run(S, 400);
      out[sand] = S.st.v * KMH;
    }
    ok('adhesion: on wet rail the freight stalls on 22 ‰ — sanding gets it over', out[false] <= 0 && out[true] > 12, `after 400 s: unsanded ${out[false].toFixed(1)} km/h, sanded ${out[true].toFixed(1)} km/h`);
  });

  // ───────────────────────── 7. brakes ─────────────────────────
  withRoute(FLAT, () => {
    // EMU B7 with the 0.7 s brake lag, no resistance: closed form v(t) = v0 − a(t − τ(1 − e^{−t/τ}))
    const v0 = 100 / KMH, a = 1.0, tau = 0.7;
    const S = bare(releaseAll(place(mk('emu'), 1000, v0))); S.st.handle = -7;
    run(S, 60, () => S.st.v > 0 || false); const d = S.st.s - 1000;
    const vt = t => v0 - a * (t - tau * (1 - Math.exp(-t / tau)));
    const ts = bisect(vt, 0, 60), dEx = v0 * ts - a * (ts * ts / 2 - tau * ts + tau * tau * (1 - Math.exp(-ts / tau)));
    ok('brakes: EMU B7 stop from 100 km/h matches the lagged closed form', Math.abs(d - dEx) < 0.05, `${d.toFixed(3)} m vs ${dEx.toFixed(3)} m`);
    const E = bare(releaseAll(place(mk('emu'), 1000, v0))); E.st.handle = -8; let tE = 0; run(E, 60, () => { if (E.st.v > 0) tE = E.st.t; return E.st.v > 0 || false; });
    ok('brakes: emergency (1.3 m/s²) stops shorter than full service', E.st.s - 1000 < d && rel(v0 / (tE - tau), 1.3) < 0.03, `EB ${(E.st.s - 1000).toFixed(1)} m vs B7 ${d.toFixed(1)} m`);
    // regenerative blending
    const B = place(mk('emu'), 1000, v0); B.st.handle = -7; B.st.effort = 1;
    const f = { ...B.forces(1000, v0) }, f6 = { ...B.forces(1000, 6 / KMH) };
    ok('brakes: B7 at 100 km/h blends regen (P/v = 86 kN) and friction to exactly 1.0 m/s²', rel(f.Fregen, 2.4e6 / v0) < 1e-9 && rel(f.Fregen + f.Fb, B.T.Meff) < 1e-9,
      `regen ${(f.Fregen / 1000).toFixed(1)} kN + friction ${(f.Fb / 1000).toFixed(1)} kN`);
    ok('brakes: regen fades out between 10 and 3 km/h', rel(f6.Fregen, 170e3 * (6 - 3) / 7) < 1e-9, `${(f6.Fregen / 1000).toFixed(1)} kN at 6 km/h`);
    B.st.handle = -8; const fe = { ...B.forces(1000, v0) };
    ok('brakes: emergency is friction only (no regen)', fe.Fregen === 0 && fe.Fb > 0, `friction ${(fe.Fb / 1000).toFixed(0)} kN`);
    const Rg = place(mk('emu'), 1000, v0); Rg.st.handle = -4; run(Rg, 120, () => Rg.st.v > 0 || false);
    const KE = 0.5 * Rg.T.Meff * v0 * v0;
    ok('brakes: regenerated energy is positive and below η·KE', Rg.st.Eregen > 0.3 * KE * Rg.T.eta && Rg.st.Eregen < KE * Rg.T.eta, `${(Rg.st.Eregen / 3.6e6).toFixed(2)} of ${(KE / 3.6e6).toFixed(2)} kWh kinetic`);
    // never reverses
    const N = place(mk('emu'), 1000, 80 / KMH); N.st.handle = -7; let vmin = Infinity; run(N, 40, () => { vmin = Math.min(vmin, N.st.v); });
    const s1 = N.st.s; run(N, 10);
    ok('brakes: a braked train stops exactly and never runs backwards', vmin >= 0 && N.st.v === 0 && N.st.s === s1, `min v ${vmin}`);
    // wheel slide in leaf fall
    const L = place(mk('emu', { rail: 'leaves' }), 1000, v0); L.st.handle = -7; L.st.effort = 1;
    const fl = L.forces(1000, v0), cap = F.adhesion(v0, 'leaves', false, 1) * L.T.M * G;
    ok('brakes: in leaf fall B7 slides — brake force capped at adhesion (WSP)', fl.slide && rel(fl.Fb + fl.Fregen, cap) < 1e-9, `${((fl.Fb + fl.Fregen) / 1000).toFixed(0)} kN of ${(L.T.Meff / 1000).toFixed(0)} kN demanded`);
  });
  withRoute(FLAT, () => {
    // freight air brake: the signal runs down the pipe at 250 m/s
    const S = releaseAll(place(mk('freight'), 3000)); S.st.handle = -7;
    const tail = S.T.n - 1, mid = 16, dTail = S.T.off[tail] / 250, dMid = S.T.off[mid] / 250;
    let tTail = null, tMid = null;
    run(S, 4, () => { if (tTail === null && S.st.cyl[tail] > 0) tTail = S.st.t; if (tMid === null && S.st.cyl[mid] > 0) tMid = S.st.t; });
    ok('brakes: freight air brake reaches each wagon after distance / 250 m/s', Math.abs(tTail - dTail) <= DT + 1e-9 && Math.abs(tMid - dMid) <= DT + 1e-9 && S.st.cyl[0] > 0.3,
      `mid wagon ${tMid.toFixed(3)} s (expect ${dMid.toFixed(3)}), tail ${tTail.toFixed(3)} s (expect ${dTail.toFixed(3)})`);
    run(S, 60); const t0 = S.st.t; S.st.handle = 0; let tRel = null; run(S, 120, () => { if (tRel === null && S.st.cyl[0] < 0.1) tRel = S.st.t - t0; });
    ok('brakes: freight air brake releases far slower than it applies', tRel > 35 && tRel < 50, `front cylinder to 10 % in ${tRel.toFixed(1)} s (apply to 90 % ≈ ${(5 * Math.log(10)).toFixed(1)} s)`);
    const D = releaseAll(place(mk('freight'), 3000, 60 / KMH)); D.st.handle = -7; run(D, 200, () => D.st.v > 0 || false);
    const dist = D.st.s - 3000;
    ok('brakes: loaded freight full-service stop from 60 km/h takes 250–900 m', dist > 250 && dist < 900, `${dist.toFixed(0)} m in ${D.st.t.toFixed(0)} s`);
  });
  {
    const k = F.curveRes(1 / 450);
    const S = place(mk('emu'), 7650); const f = S.forces(7650, 10);
    ok('curves: Röckl resistance 650/(R−55) N/kN applied to every vehicle in the curve', Math.abs(k - 650 / 395) < 1e-12 && rel(f.Fcurve, k * S.T.M * G / 1000) < 1e-6, `${k.toFixed(4)} N/kN → ${(f.Fcurve / 1000).toFixed(2)} kN on the EMU`);
  }
  withRoute(FLAT, () => {
    const S = releaseAll(place(mk('freight'), 3000, 10)); S.st.handle = 8; S.st.trac = 1; run(S, 10);
    const T = S.T, v = S.st.v; let mL = 0, rL = 0;
    for (let i = 0; i < T.nLoco; i++) { mL += T.m[i] * (1 + T.vehicles[i].lam); rL += T.vehicles[i].a * T.m[i] * G / 1000 + T.vehicles[i].b * T.m[i] / 1000 * v + T.vehicles[i].c * v * v; }
    const a = (S.st.Ft - (S.st.Fres)) / T.Meff, expect = S.st.Ft - rL - mL * a;
    ok('forces: drawbar force behind the locos = tractive effort − loco resistance − loco inertia', Math.abs(S.st.Fdrawbar - expect) < 500, `${(S.st.Fdrawbar / 1000).toFixed(1)} kN vs ${(expect / 1000).toFixed(1)} kN`);
  });

  // ───────────────────────── 8. limits & protection ─────────────────────────
  {
    const S = mk('emu');
    const l1 = S.trainLimit(8050), l2 = S.trainLimit(8100), nl = S.nextLimit(7000);
    ok('limits: a restriction holds until the tail clears it', l1 === 95 && l2 === 130 && S.limitAt(7500) === 95, `front 8,050 m → ${l1}; front 8,100 m → ${l2}`);
    ok('limits: next lower limit ahead is reported with its distance', nl && nl.kmh === 95 && nl.dist === 300, nl ? `${nl.kmh} in ${nl.dist} m` : 'none');
    const Fr = mk('freight');
    ok('limits: freight is capped at 80 km/h everywhere', Fr.trainLimit(1000) === 80 && Fr.trainLimit(7500) === 80, '');
  }
  {
    const S = place(mk('emu', { protection: true }), 7400, 110 / KMH); S.st.handle = 0; S.step(DT);
    const tripped = S.st.tpEB && S.st.handle === -8 && S.st.ovsEvents === 1;
    run(S, 60, () => S.st.v > 0 || false); const stopped = S.st.v === 0; run(S, 3.5);
    ok('protection: > 10 km/h over the limit trips the emergency brake at once, releases 3 s after a stand', tripped && stopped && !S.st.tpEB, `tripped ${tripped}, stopped ${stopped}`);
    const P = place(mk('emu', { protection: true }), 7400, 103 / KMH); P.st.handle = 0; P.st.effort = 0; let tTrip = null;
    withRoute(FLAT, () => run(P, 8, () => { if (tTrip === null && P.st.tpEB) tTrip = P.st.t; }));
    ok('protection: 3–10 km/h over trips after 4 s', tTrip !== null && Math.abs(tTrip - 4) < 0.05, `tripped at ${tTrip?.toFixed(2)} s`);
    const Q = place(mk('emu', { protection: false }), 7400, 110 / KMH); Q.st.handle = 0; Q.step(DT);
    ok('protection: switched off, overspeed is only counted', !Q.st.tpEB && Q.st.ovsEvents === 1, '');
    const Rb = releaseAll(place(mk('emu', { protection: true }), 8900)); run(Rb, 30);
    ok('protection: roll-back on the 22 ‰ bank is caught within ~5 m', Rb.st.tpEB || Rb.st.v === 0 ? 8900 - Rb.st.s < 8 && Rb.st.v === 0 : false, `rolled ${(8900 - Rb.st.s).toFixed(2)} m`);
  }
  {
    const D = place(mk('emu'), 7650, 160 / KMH); D.step(DT);
    const S = place(mk('emu'), 7650, 95 / KMH); S.step(DT);
    ok('curves: 160 km/h in the 450 m curve derails (a_u > 3 m/s²); the posted 95 km/h does not', D.st.crashed?.title === 'Derailed' && !S.st.crashed, D.st.crashed?.reason || '');
    const B = place(mk('emu'), ROUTE.L - 20, 25 / KMH); B.st.handle = 0; run(B, 10);
    const b = place(mk('emu'), ROUTE.L - 3, 5 / KMH); b.st.handle = 0; run(b, 5);
    ok('buffers: 25 km/h into the buffer stops is a collision, 5 km/h a bump', B.st.crashed?.title === 'Collision' && !b.st.crashed && b.st.bufferHit && b.st.s === ROUTE.L, B.st.crashed?.reason || '');
    const Y = place(mk('freight'), ROUTE.yard.signal - 50, 30 / KMH); Y.st.handle = 0; Y.st.cyl.fill(0); Y.st.hist = [[-1e9, 0]]; run(Y, 20);
    ok('signal: freight running past the yard signal is a SPAD', Y.st.crashed?.title === 'Signal passed at danger', Y.st.crashed?.reason || '');
  }

  // ───────────────────────── 9. stations, doors, scoring ─────────────────────────
  {
    const S = mk('emu', { mode: 'timetable', schedule: F.timetable('emu').times });
    let n = 0; while (S.st.doors !== 'open' && n++ < 120 * 400) { F.autopilot(S); S.step(DT); }
    const first = S.st.served[1];
    ok('stations: autopilot stops at Millbrook on the mark and the doors open for 20 s', first && first.name === 'Millbrook' && Math.abs(first.err) < 0.5 && S.st.doorT === 20, `${first?.err.toFixed(3)} m`);
    S.st.handle = 5; run(S, 10);
    ok('stations: traction is interlocked while the doors are open', S.st.v === 0 && S.st.Ft < 1, `v ${S.st.v}, Ft ${S.st.Ft}`);
    run(S, 12.5);
    ok('stations: doors close after the dwell, then traction is available', S.st.doors === 'closed' && S.st.Ft > 0, `doors ${S.st.doors}`);
  }
  withRoute({ grade: () => 0 }, () => {
    const st = ROUTE.stations[1];
    const S = place(mk('emu'), st.stop - 150); S.st.handle = -3; run(S, 5);
    ok('stations: stopped with the tail off the platform — doors stay shut', S.st.doors === 'closed' && S.st.nextStation === 1, '');
    const O = place(mk('emu'), st.stop - 300, 40 / KMH); O.st.handle = 0; run(O, 40);
    ok('stations: running through the platform scores the stop as missed', O.st.served[1]?.missed && O.st.nextStation === 2, O.st.events.map(e => e.text).join('; '));
  });
  {
    const tt = F.timetable('emu');
    const S = mk('emu', { mode: 'timetable', schedule: tt.times });
    let n = 0; while (!S.st.done && n++ < 120 * 3600) { F.autopilot(S); S.step(DT); }
    const sc = S.score();
    ok('timetable: the perfect driver scores ≥ 99 % and is never late', sc.pct >= 99 && sc.rows.every(r => r.late <= 0), `${sc.pct.toFixed(1)} %, stops ${sc.rows.map(r => r.err.toFixed(2) + ' m').join(', ')}`);
    ok('timetable: schedule = ideal run × 1.06 + 10 s rounded up to 15 s', tt.times.slice(1).every((t, i) => t % 15 === 0 && t >= tt.ideal[i] * 1.06 + 10 && t < tt.ideal[i] * 1.06 + 25),
      `ideal ${tt.ideal.map(t => t.toFixed(0)).join(', ')} s → due ${tt.times.slice(1).join(', ')} s`);
    // late running costs punctuality
    const L = mk('emu', { mode: 'timetable', schedule: tt.times }); n = 0;
    while (!L.st.done && n++ < 120 * 3600) { if (L.st.nextStation === 2 && L.st.doors === 'closed' && L.st.t < L.st.served[1].t + 222) L.st.handle = -3; else F.autopilot(L); L.step(DT); }
    const cv = L.score().rows[1];
    ok('timetable: 200 s late into Cedar Valley loses most of the punctuality points', cv.late > 150 && cv.score.pun < 15 && cv.score.acc > 39, `${cv.late.toFixed(0)} s late → ${cv.score.pun.toFixed(1)} / 40`);
  }
  {
    const tt = F.timetable('freight');
    const S = mk('freight', { mode: 'timetable', schedule: tt.times, protection: true });
    let n = 0; while (!S.st.done && !S.st.crashed && n++ < 120 * 3600) { F.autopilot(S); S.step(DT); }
    const r = S.st.served[1];
    ok('freight: the perfect driver climbs the bank and stops at the yard board without a SPAD', S.st.done && !S.st.crashed && Math.abs(r.err) < 10 && S.score().pct > 90, `${r?.err.toFixed(1)} m from the mark, ${S.score().pct.toFixed(0)} %, ${(S.st.t / 60).toFixed(1)} min`);
    const H = place(mk('freight', { protection: true }), 8700); H.st.handle = 8; run(H, 90);
    ok('freight: hill start on the 22 ‰ bank on dry rail', H.st.s > 8700 + 20 && H.st.v > 0, `${(H.st.s - 8700).toFixed(0)} m in 90 s, ${(H.st.v * KMH).toFixed(1)} km/h`);
  }
  for (const rail of ['wet', 'leaves']) {
    const S = mk('emu', { rail, protection: true, mode: 'timetable', schedule: F.timetable('emu').times });
    let n = 0; while (!S.st.done && !S.st.crashed && n++ < 120 * 3600) { F.autopilot(S); S.step(DT); }
    const rows = S.score().rows;
    ok(`conditions: EMU completes the line on ${rail} rail without an incident`, S.st.done && !S.st.crashed, `${rows.map(r => r.missed ? 'missed' : r.err.toFixed(1) + ' m').join(', ')}; slip ${S.st.slipTime.toFixed(0)} s`);
  }
  {
    const t0 = performance.now(); F.buildTimetable('freight'); const ms = performance.now() - t0;
    ok('speed: a whole freight run simulates in under 3 s', ms < 3000, `${ms.toFixed(0)} ms for ${(F.timetable('freight').ideal[0] / 60).toFixed(1)} simulated minutes`);
  }
  return R;
})()

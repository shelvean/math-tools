/* trefftz2d.js: a space-time Trefftz solver for waves in the plane, of
   high accuracy: a method of its own, drawn in frames, and a benchmark
   for other methods. Load after toolkit.js.

   K.trefftz.wave2d(problem, options)   u_tt = c^2 (u_xx + u_yy) + f(x, y, t)

   Space-time is cut into tents: over each node of a grid of triangles a tent
   whose base is the earlier time front and whose top is a later one, never
   steeper than the waves can travel. In each tent the solution is a single
   polynomial in x, y and t that solves the wave equation exactly (a Trefftz
   polynomial: sums of t^(2k+s)/(2k+s)! Delta^k (L_m(x) L_n(y))), and a
   source adds a particular solution of the same kind. Each tent takes its
   data through upwind fluxes from the tents below, so the tents are solved
   one by one, explicitly, and the method is stable for every tent. A
   curved edge cuts the triangles near it: their parts inside the shape and
   the edge itself are integrated by rules exact to rounding for the
   polynomials. Rigid, free and absorbing edges enter by their fluxes; free
   space is a box with absorbing walls far enough away that nothing they
   send back reaches the window before the end.

   problem: { sh: {kind: "rect" | "disk" | "polar" | "region", s(x, y) > 0
              inside, box: [x0, x1, y0, y1], a, b (rect: [0, a] x [0, b];
              disk: radius a), rf(theta) (polar)}, edge: "rigid" | "free" |
              "absorb" | "space", c, T, u0(x, y), v0(x, y) or null,
              f(x, y, t) or null, px, py: check points, times: check times }
   options: { corner (the edge turns inward somewhere), Q, h, tol (the error
              to aim for, default 1e-5: the coarsest grid whose estimate
              meets it, else the finest within the budget), budget (ms),
              keep: false (keep no tents for at()), keepBox (where to keep
              them: default the box of the shape), lower: true (solve
              again two degrees lower, for a check), frames }
   frames:  { d: the spacing wanted, NF: frames at the times T f / NF,
              box: where to draw them (default the grid), inside(x, y) > 0
              where the energy counts (default everywhere; with an edge the
              frames hold values only on or inside it), loss: true
              (spread the outflow at an absorbing edge over the frames),
              onStart(grid), onFrame(f, U, {Ek, Ep, P, L}) }

   Returns a job: { plan, advance(deadline) -> done, progress(), solved
   (the frames are all drawn), vals (at the check points and times, once
   solved), at(x, y, ts) (the solution at a point over times, once done,
   when kept), lowerVals, info }.
   Runs under Node for testing. See docs/TOOLKIT.md. */
(function (G) {
  "use strict";
  var K = G.K;
  if (!K) throw new Error("trefftz2d.js needs toolkit.js");
  var TZ = K.trefftz = K.trefftz || {};
  var now = typeof performance !== "undefined" ? function () { return performance.now(); } : function () { return Date.now(); };

  /* ===================================================================
     Quadrature, polynomials, dense algebra
     =================================================================== */
  var GL = {};
  function gauss(n) {
    if (GL[n]) return GL[n];
    var x = new Float64Array(n), w = new Float64Array(n);
    for (var i = 0; i < n; i++) {
      var z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), pp = 0;
      for (var it = 0; it < 100; it++) {
        var p1 = 1, p2 = 0;
        for (var j = 1; j <= n; j++) { var p3 = p2; p2 = p1; p1 = ((2 * j - 1) * z * p2 - (j - 1) * p3) / j; }
        pp = n * (z * p1 - p2) / (z * z - 1);
        var z1 = z; z = z1 - p1 / pp;
        if (Math.abs(z - z1) < 1e-16) break;
      }
      x[i] = -z; w[i] = 2 / ((1 - z * z) * pp * pp);
    }
    return (GL[n] = { x: x, w: w });
  }
  /* monomial coefficients of the Legendre polynomials L_0 .. L_n */
  function legMono(n) {
    var L = [], k, i;
    for (k = 0; k <= n; k++) L.push(new Float64Array(n + 1));
    L[0][0] = 1;
    if (n >= 1) L[1][1] = 1;
    for (k = 1; k < n; k++) for (i = 0; i <= n; i++) {
      var v = -k * L[k - 1][i];
      if (i > 0) v += (2 * k + 1) * L[k][i - 1];
      L[k + 1][i] = v / (k + 1);
    }
    return L;
  }
  /* L_m^(r)(x) for m <= Q, r <= R, into out[m (R + 1) + r] */
  function legDer(Q, R, x, out) {
    var W = R + 1, m, r;
    for (r = 0; r <= R; r++) { out[r] = r === 0 ? 1 : 0; if (Q >= 1) out[W + r] = r === 0 ? x : r === 1 ? 1 : 0; }
    for (m = 1; m < Q; m++) for (r = 0; r <= R; r++)
      out[(m + 1) * W + r] = ((2 * m + 1) * (x * out[m * W + r] + (r ? r * out[m * W + r - 1] : 0)) - m * out[(m - 1) * W + r]) / (m + 1);
    return out;
  }
  /* Duffy rule with n x n points on a triangle: [x, y, w, ...] */
  function triRule(P0, P1, P2, n) {
    var g = gauss(n), out = new Float64Array(3 * n * n), o = 0;
    var A2 = Math.abs((P1[0] - P0[0]) * (P2[1] - P1[1]) - (P1[1] - P0[1]) * (P2[0] - P1[0]));
    for (var a = 0; a < n; a++) for (var b = 0; b < n; b++) {
      var u = 0.5 * (g.x[a] + 1), v = 0.5 * (g.x[b] + 1);
      var ex = P1[0] - P0[0] + v * (P2[0] - P1[0]), ey = P1[1] - P0[1] + v * (P2[1] - P1[1]);
      out[o++] = P0[0] + u * ex; out[o++] = P0[1] + u * ey; out[o++] = 0.25 * g.w[a] * g.w[b] * u * A2;
    }
    return out;
  }
  /* the plane psi = a + b x + c y through three points (x, y, psi) */
  function plane(P0, P1, P2, s0, s1, s2) {
    var x1 = P1[0] - P0[0], y1 = P1[1] - P0[1], x2 = P2[0] - P0[0], y2 = P2[1] - P0[1], det = x1 * y2 - x2 * y1;
    var b = ((s1 - s0) * y2 - (s2 - s0) * y1) / det, c = (x1 * (s2 - s0) - x2 * (s1 - s0)) / det;
    return [s0 - b * P0[0] - c * P0[1], b, c];
  }
  function luFactor(A, n) {
    var piv = new Int32Array(n), i, j, k;
    for (k = 0; k < n; k++) {
      var p = k, big = Math.abs(A[k * n + k]);
      for (i = k + 1; i < n; i++) { var v = Math.abs(A[i * n + k]); if (v > big) { big = v; p = i; } }
      piv[k] = p;
      if (p !== k) for (j = 0; j < n; j++) { var t = A[k * n + j]; A[k * n + j] = A[p * n + j]; A[p * n + j] = t; }
      var d = A[k * n + k];
      if (!(d !== 0 && isFinite(d))) return null;
      for (i = k + 1; i < n; i++) {
        var f = (A[i * n + k] /= d);
        if (f !== 0) for (j = k + 1; j < n; j++) A[i * n + j] -= f * A[k * n + j];
      }
    }
    return piv;
  }
  function luSolve(LU, piv, n, b) {
    var i, j, s;
    for (i = 0; i < n; i++) { var p = piv[i]; if (p !== i) { var t = b[i]; b[i] = b[p]; b[p] = t; } }
    for (i = 1; i < n; i++) { s = b[i]; for (j = 0; j < i; j++) s -= LU[i * n + j] * b[j]; b[i] = s; }
    for (i = n - 1; i >= 0; i--) { s = b[i]; for (j = i + 1; j < n; j++) s -= LU[i * n + j] * b[j]; b[i] = s / LU[i * n + i]; }
    return b;
  }
  function cholFactor(N, n) {
    for (var j = 0; j < n; j++) {
      var s = N[j * n + j], k;
      for (k = 0; k < j; k++) s -= N[j * n + k] * N[j * n + k];
      var d = Math.sqrt(s > 0 ? s : 1e-300); N[j * n + j] = d;
      for (var i = j + 1; i < n; i++) {
        var t = N[i * n + j];
        for (k = 0; k < j; k++) t -= N[i * n + k] * N[j * n + k];
        N[i * n + j] = t / d;
      }
    }
  }
  function cholSolve(N, n, b) {
    var i, k, s;
    for (i = 0; i < n; i++) { s = b[i]; for (k = 0; k < i; k++) s -= N[i * n + k] * b[k]; b[i] = s / N[i * n + i]; }
    for (i = n - 1; i >= 0; i--) { s = b[i]; for (k = i + 1; k < n; k++) s -= N[k * n + i] * b[k]; b[i] = s / N[i * n + i]; }
    return b;
  }

  /* ===================================================================
     The Trefftz polynomials
     Scaled frame of a tent over node (xv, yv) at time tc: xi = (x - xv)/h,
     eta = (y - yv)/h, tau = c (t - tc)/h, so u_tautau = u_xixi + u_etaeta.
     Function (s, m, n): u(., 0) = L_m L_n, u_tau(., 0) = 0 (s = 0), or
     u(., 0) = 0, u_tau(., 0) = L_m L_n (s = 1); with D_k = Delta^k (L_m L_n),
     u = sum_k tau^(2k+s)/(2k+s)! D_k. Fields V = u_tau and S = -grad u.
     The constant is left out: the fields carry the solution, and u is their
     integral in time. With D given, the particular solutions instead, for
     the forcing tau^k/k! L_i L_j of total degree <= D (s = k + 2).
     =================================================================== */
  function basis(Q, D) {
    var list = [], d, n, k;
    if (D === undefined) {
      for (d = 1; d <= Q; d++) for (n = 0; n <= d; n++) list.push([0, d - n, n]);
      for (d = 0; d <= Q - 1; d++) for (n = 0; n <= d; n++) list.push([1, d - n, n]);
    } else {
      for (d = 0; d <= D; d++) for (k = 0; k <= d; k++) for (n = 0; n <= d - k; n++) list.push([k + 2, d - k - n, n]);
    }
    var nb = list.length, T = new Int8Array(nb), M = new Int8Array(nb), N = new Int8Array(nb), bin = [];
    for (var b = 0; b < nb; b++) { T[b] = list[b][0]; M[b] = list[b][1]; N[b] = list[b][2]; }
    for (k = 0; k <= Q; k++) { var r = new Float64Array(k + 1); r[0] = 1; for (var j = 1; j <= k; j++) r[j] = r[j - 1] * (k - j + 1) / j; bin.push(r); }
    var R = Q + 2;
    return { Q: Q, P: Q - 1, D: D, nb: nb, t: T, m: M, n: N, R: R, bin: bin,
      X: new Float64Array((Q + 1) * (R + 1)), Y: new Float64Array((Q + 1) * (R + 1)), f: new Float64Array(Q + 3), fa: new Float64Array(Q + 3), fb: new Float64Array(Q + 3),
      F2: new Float64Array(64 * (Q + 3)), Dk: new Float64Array(3 * (Q + 2)) };
  }
  /* every function at (x, y, t): u, V, S1, S2 (any may be null) */
  function evalAt(B, x, y, t, u, V, S1, S2) {
    var Q = B.Q, W = B.R + 1, X = legDer(Q, B.R, x, B.X), Y = legDer(Q, B.R, y, B.Y), f = B.f, nb = B.nb, bin = B.bin, p;
    f[0] = 1; for (p = 1; p < f.length; p++) f[p] = f[p - 1] * t / p;
    var needS = !!(S1 || S2);
    for (var b = 0; b < nb; b++) {
      var ty = B.t[b], m = B.m[b], n = B.n[b], xm = m * W, yn = n * W, K2 = (m + n) >> 1, su = 0, sv = 0, s1 = 0, s2 = 0;
      for (var k = 0; k <= K2; k++) {
        var bk = bin[k], D = 0, E = 0, Gg = 0, j, j1 = Math.min(k, m >> 1);
        for (j = Math.max(0, k - (n >> 1)); j <= j1; j++) D += bk[j] * X[xm + 2 * j] * Y[yn + 2 * k - 2 * j];
        if (needS) {
          for (j = Math.max(0, k - (n >> 1)); j <= k && 2 * j + 1 <= m; j++) E += bk[j] * X[xm + 2 * j + 1] * Y[yn + 2 * k - 2 * j];
          for (j = Math.max(0, k - ((n - 1) >> 1)); j <= j1; j++) if (2 * k - 2 * j + 1 <= n) Gg += bk[j] * X[xm + 2 * j] * Y[yn + 2 * k - 2 * j + 1];
        }
        var pu = 2 * k + ty;
        su += f[pu] * D;
        if (pu > 0) sv += f[pu - 1] * D;
        s1 -= f[pu] * E; s2 -= f[pu] * Gg;
      }
      if (u) u[b] = su;
      if (V) V[b] = sv;
      if (S1) S1[b] = s1;
      if (S2) S2[b] = s2;
    }
  }
  /* u(ta) - u(tb) of every function at (x, y), one pass in space */
  function uChange(B, x, y, ta, tb, out) {
    var Q = B.Q, W = B.R + 1, X = legDer(Q, B.R, x, B.X), Y = legDer(Q, B.R, y, B.Y), nb = B.nb, bin = B.bin, fa = B.fa, fb = B.fb, p;
    fa[0] = fb[0] = 1; for (p = 1; p < fa.length; p++) { fa[p] = fa[p - 1] * ta / p; fb[p] = fb[p - 1] * tb / p; }
    for (var b = 0; b < nb; b++) {
      var ty = B.t[b], m = B.m[b], n = B.n[b], xm = m * W, yn = n * W, K2 = (m + n) >> 1, s = 0;
      for (var k = 0; k <= K2; k++) {
        var bk = bin[k], D = 0, j1 = Math.min(k, m >> 1);
        for (var j = Math.max(0, k - (n >> 1)); j <= j1; j++) D += bk[j] * X[xm + 2 * j] * Y[yn + 2 * k - 2 * j];
        var pu = 2 * k + ty; s += (fa[pu] - fb[pu]) * D;
      }
      out[b] = s;
    }
    return out;
  }
  /* V, S1, S2 of every function at (x, y) and nt times: out[q nb + b] */
  function evalTimes(B, x, y, ts, nt, V, S1, S2) {
    var Q = B.Q, W = B.R + 1, X = legDer(Q, B.R, x, B.X), Y = legDer(Q, B.R, y, B.Y), nb = B.nb, bin = B.bin, K2 = Q + 3, k, j, q, p;
    var F = B.F2, Dk = B.Dk;
    for (q = 0; q < nt; q++) { var o = q * K2, t = ts[q]; F[o] = 1; for (p = 1; p < K2; p++) F[o + p] = F[o + p - 1] * t / p; }
    for (var b = 0; b < nb; b++) {
      var ty = B.t[b], m = B.m[b], n = B.n[b], xm = m * W, yn = n * W, KK = (m + n) >> 1;
      for (k = 0; k <= KK; k++) {
        var bk = bin[k], D = 0, E = 0, Gg = 0, j1 = Math.min(k, m >> 1);
        for (j = Math.max(0, k - (n >> 1)); j <= j1; j++) D += bk[j] * X[xm + 2 * j] * Y[yn + 2 * k - 2 * j];
        for (j = Math.max(0, k - (n >> 1)); j <= k && 2 * j + 1 <= m; j++) E += bk[j] * X[xm + 2 * j + 1] * Y[yn + 2 * k - 2 * j];
        for (j = Math.max(0, k - ((n - 1) >> 1)); j <= j1; j++) if (2 * k - 2 * j + 1 <= n) Gg += bk[j] * X[xm + 2 * j] * Y[yn + 2 * k - 2 * j + 1];
        Dk[3 * k] = D; Dk[3 * k + 1] = E; Dk[3 * k + 2] = Gg;
      }
      for (q = 0; q < nt; q++) {
        var fo = q * K2, sv = 0, s1 = 0, s2 = 0;
        for (k = 0; k <= KK; k++) { var pu = 2 * k + ty; if (pu > 0) sv += F[fo + pu - 1] * Dk[3 * k]; s1 -= F[fo + pu] * Dk[3 * k + 1]; s2 -= F[fo + pu] * Dk[3 * k + 2]; }
        V[q * nb + b] = sv; S1[q * nb + b] = s1; S2[q * nb + b] = s2;
      }
    }
  }

  /* ===================================================================
     The forms. A face of a tent is space-like, the plane psi(x, y) in time;
     on it b(U, W) = int (V W + S.T) - gx (S1 W + V T1) - gy (S2 W + V T2),
     with (gx, gy) the slope of the plane and (W, T) the fields of the test
     function. Test functions are from B in the tent's own frame; the trial
     from Bu (default B), in the frame shifted by off when given.
     =================================================================== */
  function faceRule(B, pl, pts, Mat, off, Bu, sign) {
    Bu = Bu || B;
    var nb = B.nb, nu = Bu.nb, gx = pl[1], gy = pl[2], same = !off && Bu === B, ox = off ? off[0] : 0, oy = off ? off[1] : 0, ot = off ? off[2] : 0;
    var W0 = new Float64Array(nb), W1 = new Float64Array(nb), W2 = new Float64Array(nb), U0 = new Float64Array(nu), U1 = new Float64Array(nu), U2 = new Float64Array(nu);
    var M0 = new Float64Array(nu), M1 = new Float64Array(nu), M2 = new Float64Array(nu), T = same ? new Float64Array(nb * nb) : Mat, i, j;
    for (var q = 0; q < pts.length; q += 3) {
      var x = pts[q], y = pts[q + 1], w = sign * pts[q + 2], t = pl[0] + gx * x + gy * y;
      if (w === 0) continue;
      evalAt(B, x, y, t, null, W0, W1, W2);
      if (!same) evalAt(Bu, x - ox, y - oy, t - ot, null, U0, U1, U2);
      var a0 = same ? W0 : U0, a1 = same ? W1 : U1, a2 = same ? W2 : U2;
      for (j = 0; j < nu; j++) { M0[j] = w * (a0[j] - gx * a1[j] - gy * a2[j]); M1[j] = w * (a1[j] - gx * a0[j]); M2[j] = w * (a2[j] - gy * a0[j]); }
      if (same) {
        /* symmetric: the upper triangle only */
        for (i = 0; i < nb; i++) { var e0 = W0[i], e1 = W1[i], e2 = W2[i], oo = i * nb; for (j = i; j < nb; j++) T[oo + j] += e0 * M0[j] + e1 * M1[j] + e2 * M2[j]; }
        continue;
      }
      for (i = 0; i + 1 < nb; i += 2) {
        var b0 = W0[i], b1 = W1[i], b2 = W2[i], d0 = W0[i + 1], d1 = W1[i + 1], d2 = W2[i + 1], o = i * nu, o2 = o + nu;
        for (j = 0; j < nu; j++) { var m0 = M0[j], m1 = M1[j], m2 = M2[j]; Mat[o + j] += b0 * m0 + b1 * m1 + b2 * m2; Mat[o2 + j] += d0 * m0 + d1 * m1 + d2 * m2; }
      }
      for (; i < nb; i++) { var c0 = W0[i], c1 = W1[i], c2 = W2[i], o3 = i * nu; for (j = 0; j < nu; j++) Mat[o3 + j] += c0 * M0[j] + c1 * M1[j] + c2 * M2[j]; }
    }
    if (same) for (i = 0; i < nb; i++) { Mat[i * nb + i] += T[i * nb + i]; for (j = i + 1; j < nb; j++) { var v = T[i * nb + j]; Mat[i * nb + j] += v; Mat[j * nb + i] += v; } }
  }
  /* a time-like face over a curve rule [x, y, ds, n1, n2, ...] between the
     planes po (below) and pw (above), outward normal n. Mode "bc": the flux
     of the edge condition, rigid (V + S_n) W, free (V + a S_n) T_n, absorbing
     (V + S_n)(W + T_n)/2. Mode "corr": the flux of the equation less that
     of the edge condition, for a particular solution.
     At a free edge the term a S_n T_n only damps: it takes energy wherever the
     polynomials miss S_n = 0, and where the edge turns inward they must (the
     gradient is singular there). A small weight a keeps the solve well posed
     and loses a third as much there; on a smooth edge it changes nothing. */
  var FREE_A = 0.01;
  function latRule(B, C, po, pw, bc, Mat, nq, Bu, mode) {
    Bu = Bu || B;
    var nb = B.nb, nu = Bu.nb, Gr = gauss(nq), corr = mode === "corr", i, j, b;
    var V = new Float64Array(nq * nb), S1 = new Float64Array(nq * nb), S2 = new Float64Array(nq * nb), Vu = new Float64Array(nq * nu), Su1 = new Float64Array(nq * nu), Su2 = new Float64Array(nq * nu);
    var GU = new Float64Array(nq * nu), GW = new Float64Array(nq * nb), ts = new Float64Array(nq);
    for (var a = 0; a < C.length; a += 5) {
      var x = C[a], y = C[a + 1], ws = C[a + 2], n1 = C[a + 3], n2 = C[a + 4];
      var t0 = po[0] + po[1] * x + po[2] * y, t1 = pw[0] + pw[1] * x + pw[2] * y, J = t1 - t0;
      if (!(J > 0)) continue;
      for (b = 0; b < nq; b++) ts[b] = t0 + 0.5 * (Gr.x[b] + 1) * J;
      evalTimes(B, x, y, ts, nq, V, S1, S2);
      if (Bu !== B) evalTimes(Bu, x, y, ts, nq, Vu, Su1, Su2);
      var vu = Bu !== B ? Vu : V, su1 = Bu !== B ? Su1 : S1, su2 = Bu !== B ? Su2 : S2;
      for (b = 0; b < nq; b++) {
        var w = ws * 0.5 * Gr.w[b] * J, ou = b * nu, ow = b * nb;
        if (!corr) {
          var an = bc === "free" ? FREE_A : 1;
          for (j = 0; j < nu; j++) GU[ou + j] = vu[ou + j] + an * (n1 * su1[ou + j] + n2 * su2[ou + j]);
          for (i = 0; i < nb; i++) { var Tn = n1 * S1[ow + i] + n2 * S2[ow + i]; GW[ow + i] = w * (bc === "rigid" ? V[ow + i] : bc === "free" ? Tn : 0.5 * (V[ow + i] + Tn)); }
        } else {
          for (j = 0; j < nu; j++) { var Sn = n1 * su1[ou + j] + n2 * su2[ou + j]; GU[ou + j] = bc === "rigid" ? vu[ou + j] : bc === "free" ? Sn : 0.5 * (vu[ou + j] - Sn); }
          for (i = 0; i < nb; i++) { var Tn2 = n1 * S1[ow + i] + n2 * S2[ow + i]; GW[ow + i] = w * (bc === "free" ? V[ow + i] - FREE_A * Tn2 : Tn2 - V[ow + i]); }
        }
      }
      for (i = 0; i + 1 < nb; i += 2) {
        var o = i * nu, o2 = o + nu;
        for (b = 0; b < nq; b++) {
          var g0 = GW[b * nb + i], g1 = GW[b * nb + i + 1], ub = b * nu;
          for (j = 0; j < nu; j++) { var gu = GU[ub + j]; Mat[o + j] += g0 * gu; Mat[o2 + j] += g1 * gu; }
        }
      }
      for (; i < nb; i++) for (b = 0; b < nq; b++) { var g2 = GW[b * nb + i], ub2 = b * nu, o3 = i * nu; for (j = 0; j < nu; j++) Mat[o3 + j] += g2 * GU[ub2 + j]; }
    }
  }
  /* the outflow at an absorbing face, point by point: the energy that leaves
     through it is the sum of (G y)^2 over its quadrature points (with a
     particular solution, of (G y + GF phi)^2). Each point stands for the
     times from lo to hi: the Gauss weights, laid end to end, part the time
     line of each point of the edge into cells that hold the nodes in turn */
  function latLoss(B, C, po, pw, nq, BF) {
    var nb = B.nb, nF = BF ? BF.nb : 0, Gr = gauss(nq), n = 0, a, b, i, cum = new Float64Array(nq + 1);
    for (a = 0; a < C.length; a += 5) if (pw[0] + pw[1] * C[a] + pw[2] * C[a + 1] > po[0] + po[1] * C[a] + po[2] * C[a + 1]) n += nq;
    cum[0] = -1; for (b = 0; b < nq; b++) cum[b + 1] = cum[b] + Gr.w[b];
    var lo = new Float64Array(n), hi = new Float64Array(n), G = new Float32Array(n * nb), GF = BF ? new Float32Array(n * nF) : null, q = 0, ts = new Float64Array(nq);
    var V = new Float64Array(nq * nb), S1 = new Float64Array(nq * nb), S2 = new Float64Array(nq * nb);
    var VF = BF ? new Float64Array(nq * nF) : null, F1 = BF ? new Float64Array(nq * nF) : null, F2 = BF ? new Float64Array(nq * nF) : null;
    for (a = 0; a < C.length; a += 5) {
      var x = C[a], y = C[a + 1], ws = C[a + 2], n1 = C[a + 3], n2 = C[a + 4];
      var t0 = po[0] + po[1] * x + po[2] * y, J = pw[0] + pw[1] * x + pw[2] * y - t0;
      if (!(J > 0)) continue;
      for (b = 0; b < nq; b++) ts[b] = t0 + 0.5 * (Gr.x[b] + 1) * J;
      evalTimes(B, x, y, ts, nq, V, S1, S2);
      if (BF) evalTimes(BF, x, y, ts, nq, VF, F1, F2);
      for (b = 0; b < nq; b++, q++) {
        var sw = Math.sqrt(0.125 * ws * Gr.w[b] * J), o = b * nb;
        lo[q] = t0 + 0.5 * (cum[b] + 1) * J; hi[q] = t0 + 0.5 * (cum[b + 1] + 1) * J;
        for (i = 0; i < nb; i++) G[q * nb + i] = sw * (V[o + i] + n1 * S1[o + i] + n2 * S2[o + i]);
        if (BF) for (i = 0; i < nF; i++) GF[q * nF + i] = sw * (VF[b * nF + i] + n1 * F1[b * nF + i] + n2 * F2[b * nF + i]);
      }
    }
    return { n: n, lo: lo, hi: hi, G: G, GF: GF };
  }
  /* a straight time-like face A-B as a curve rule */
  function segRule(L, nq) {
    var g = gauss(nq + 1), dx = L.B[0] - L.A[0], dy = L.B[1] - L.A[1], len = Math.sqrt(dx * dx + dy * dy), C = new Float64Array(5 * g.x.length);
    for (var a = 0; a < g.x.length; a++) {
      var s = 0.5 * (g.x[a] + 1);
      C[5 * a] = L.A[0] + s * dx; C[5 * a + 1] = L.A[1] + s * dy; C[5 * a + 2] = 0.5 * g.w[a] * len; C[5 * a + 3] = L.n[0]; C[5 * a + 4] = L.n[1];
    }
    return C;
  }
  /* The matrices of a tent shape. A: tops and edges; Bm[g]: bottoms over the
     tent below in group g. With a forcing basis BF, Gf[g]: the bottoms with
     the particular solution of the tent below as trial (none for the data),
     and Hf: corr(edges) - bottoms with the own particular solution. With
     pre, TC[g] = A^-1 Bm[g] and TF = A^-1 [Gf..., Hf] instead. On a sliver
     of the shape the functions are nearly dependent and A is very badly
     conditioned (pivots down to 1e-19 of the largest), yet LU with partial
     pivoting is backward stable and the nearly null functions all but
     vanish on the faces that carry the wave on, so the solve stays
     accurate. Damping them costs accuracy: least squares with a Tikhonov
     term of 1e-14 lost energy at the slivers and held the error near 1e-4
     however high the degree. Only a system singular to working precision
     falls back to it. With
     lossOn, lat: the outflow at its absorbing faces point by point. */
  function assemble(B, shape, cache, BF, pre, lossOn) {
    var nb = B.nb, nq = B.P + 1, A = new Float64Array(nb * nb), ng = shape.offs.length, Bm = [], k, i, j;
    var nF = BF ? BF.nb : 0, Gf = [], Hf = BF ? new Float64Array(nb * nF) : null;
    for (k = 0; k < ng; k++) { Bm.push(new Float64Array(nb * nb)); Gf.push(BF && shape.below[k] ? new Float64Array(nb * nF) : null); }
    function face(kind, fc, off, Bu) {
      var key = kind + fc.key + (off ? "@" + off.join(",") : "");
      var M = cache[key];
      if (!M) {
        M = new Float64Array(nb * (Bu || B).nb);
        faceRule(B, plane(fc.P[0], fc.P[1], fc.P[2], fc.psi[0], fc.psi[1], fc.psi[2]), triRule(fc.P[0], fc.P[1], fc.P[2], nq), M, off, Bu, 1);
        cache[key] = M;
      }
      return M;
    }
    function add(T, M, s) { for (var i = 0; i < M.length; i++) T[i] += s * M[i]; }
    /* a face that the edge cuts: the rule, or the whole triangle less it */
    function part(T, kind, fc, off, Bu, s) {
      if (!fc.rule) { add(T, face(kind, fc, off, Bu), s); return; }
      if (fc.sub) add(T, face(kind, fc, off, Bu), s);
      faceRule(B, plane(fc.P[0], fc.P[1], fc.P[2], fc.psi[0], fc.psi[1], fc.psi[2]), fc.rule, T, off, Bu, fc.sub ? -s : s);
    }
    shape.tops.forEach(function (fc) { part(A, "t", fc, null, null, 1); });
    /* y Et y / 2 is the energy on the tent's top */
    var Et = Float64Array.from(A);
    shape.bots.forEach(function (fc) {
      part(Bm[fc.g], "b", fc, shape.offs[fc.g], null, 1);
      if (BF) {
        if (Gf[fc.g]) part(Gf[fc.g], "g", fc, shape.offs[fc.g], BF, 1);
        part(Hf, "h", fc, null, BF, -1);
      }
    });
    /* at an absorbing edge y Lq y / 2 is the energy that leaves the tent */
    var Lq = null, lat = [];
    shape.lats.forEach(function (L) {
      var C = L.curve || segRule(L, nq), po = L.po || L.pl[0], pw = L.pw || L.pl[1];
      if (L.bc === "absorb") {
        latRule(B, C, po, pw, L.bc, Lq || (Lq = new Float64Array(nb * nb)), nq);
        if (lossOn) lat.push(latLoss(B, C, po, pw, nq, BF));
      } else latRule(B, C, po, pw, L.bc, A, nq);
      if (BF) latRule(B, C, po, pw, L.bc, Hf, nq, BF, "corr");
    });
    if (Lq) for (i = 0; i < nb * nb; i++) A[i] += Lq[i];
    var A0 = Float64Array.from(A), piv = luFactor(A, nb), umin = Infinity, umax = 0, out = { Bm: Bm, Gf: Gf, Hf: Hf, Lq: Lq, Et: Et, reg: false, lat: null }, tmp = new Float64Array(nb);
    if (lat.length) {
      /* one list for all the absorbing faces */
      var nL = 0, oL = 0, nF2 = BF ? BF.nb : 0;
      lat.forEach(function (r) { nL += r.n; });
      out.lat = { n: nL, lo: new Float64Array(nL), hi: new Float64Array(nL), G: new Float32Array(nL * nb), GF: BF ? new Float32Array(nL * nF2) : null };
      lat.forEach(function (r) {
        out.lat.lo.set(r.lo, oL); out.lat.hi.set(r.hi, oL); out.lat.G.set(r.G, oL * nb);
        if (BF) out.lat.GF.set(r.GF, oL * nF2);
        oL += r.n;
      });
    }
    if (piv) for (i = 0; i < nb; i++) { var ui = Math.abs(A[i * nb + i]); umin = Math.min(umin, ui); umax = Math.max(umax, ui); }
    if (!piv || !(umin > 1e-28 * umax)) {
      var N = new Float64Array(nb * nb), s2, mx = 0;
      for (i = 0; i < nb; i++) for (j = i; j < nb; j++) { s2 = 0; for (k = 0; k < nb; k++) s2 += A0[k * nb + i] * A0[k * nb + j]; N[i * nb + j] = N[j * nb + i] = s2; }
      for (i = 0; i < nb; i++) mx = Math.max(mx, N[i * nb + i]);
      for (i = 0; i < nb; i++) N[i * nb + i] += 1e-14 * mx;
      cholFactor(N, nb);
      out.reg = true;
      out.solve = function (b) {
        for (var i = 0; i < nb; i++) { var s = 0; for (var k = 0; k < nb; k++) s += A0[k * nb + i] * b[k]; tmp[i] = s; }
        cholSolve(N, nb, tmp); b.set(tmp); return b;
      };
    } else {
      A0 = null;
      out.solve = function (b) { return luSolve(A, piv, nb, b); };
    }
    if (pre) {
      /* TT: [A^-1 Bm[0] | A^-1 Bm[1] | ...] row by row, for one product a tent */
      var TT = new Float64Array(nb * ng * nb), col = new Float64Array(nb), w = ng * nb;
      for (k = 0; k < ng; k++) for (j = 0; j < nb; j++) {
        for (i = 0; i < nb; i++) col[i] = Bm[k][i * nb + j];
        out.solve(col);
        for (i = 0; i < nb; i++) TT[i * w + k * nb + j] = col[i];
      }
      out.TT = TT;
      if (BF) {
        var wf = nF * (ng + 1), TF = new Float64Array(nb * wf);
        for (k = 0; k <= ng; k++) {
          var S = k < ng ? Gf[k] : Hf;
          if (!S) continue;
          for (j = 0; j < nF; j++) {
            for (i = 0; i < nb; i++) col[i] = S[i * nF + j];
            out.solve(col);
            for (i = 0; i < nb; i++) TF[i * wf + k * nF + j] = col[i];
          }
        }
        out.TF = TF;
      }
      out.Bm = out.Gf = out.Hf = null; out.solve = null; A = A0 = null;
    }
    return out;
  }

  /* ===================================================================
     Cut cells: the part of each grid triangle inside {s(x, y) > 0}.
     Grid nodes (x0 + i h, y0 + j h); square (i, j) is cut by its diagonal
     into triangle 0: (i,j) (i+1,j) (i+1,j+1) and triangle 1: (i,j)
     (i+1,j+1) (i,j+1), counterclockwise; id = 2 (j nx + i) + type. Where
     the edge crosses a triangle once, between X1 on the side O -> V1 and X2
     on the side V2 -> O (O the one vertex on its own side), the curve is
     taken by its polar angle (r = rf(theta)) or by its offset from the
     chord, in pieces split where the rules disagree (corners). A triangle
     the edge crosses more than once is split in four, up to four times.
     Rules, in the plane: area [x, y, w, ...] for the part on O's side (sub:
     O is outside, so the inside is the whole triangle less it), and curve
     [x, y, ds, n1, n2, ...] with n the outward normal of the shape.
     =================================================================== */
  function cutGrid(shape, x0, y0, h, nx, ny, opt) {
    var s = shape.s, rf = shape.rf || (shape.kind === "disk" ? function () { return shape.a; } : null);
    var nArea = opt.nr, nCurve = opt.ns, gR = gauss(nArea), gS = gauss(nCurve), gS2 = gauss(nCurve + 6), gV = gauss(4);
    var nS = gS.x.length, bw = new Float64Array(nS), Dm = new Float64Array(nS * nS), i0, j0;
    for (i0 = 0; i0 < nS; i0++) { bw[i0] = 1; for (j0 = 0; j0 < nS; j0++) if (j0 !== i0) bw[i0] /= gS.x[i0] - gS.x[j0]; }
    for (i0 = 0; i0 < nS; i0++) { var dsum = 0; for (j0 = 0; j0 < nS; j0++) if (j0 !== i0) { Dm[i0 * nS + j0] = bw[j0] / bw[i0] / (gS.x[i0] - gS.x[j0]); dsum += Dm[i0 * nS + j0]; } Dm[i0 * nS + i0] = -dsum; }
    var ntri = 2 * nx * ny, state = new Int8Array(ntri), info = {}, problems = [];
    /* the crossing on P -> Q (Illinois false position) */
    function crossing(P, Q, sp, sq) {
      var a = 0, b = 1, fa = sp, fb = sq, x = 0.5, side = 0;
      for (var it = 0; it < 200; it++) {
        x = (a * fb - b * fa) / (fb - fa);
        if (!(x > a && x < b)) x = 0.5 * (a + b);
        var fx = s(P[0] + x * (Q[0] - P[0]), P[1] + x * (Q[1] - P[1]));
        if (fx === 0 || b - a < 1e-15) break;
        if ((fx >= 0) === (fa >= 0)) { a = x; fa = fx; if (side === -1) fb *= 0.5; side = -1; }
        else { b = x; fb = fx; if (side === 1) fa *= 0.5; side = 1; }
      }
      return [P[0] + x * (Q[0] - P[0]), P[1] + x * (Q[1] - P[1])];
    }
    /* the changes of side along P -> Q, by eighths */
    function changes(P, Q, sp, sq) {
      var prev = sp >= 0, fp = sp, out = [];
      for (var k = 1; k <= 8; k++) {
        var f = k < 8 ? s(P[0] + k / 8 * (Q[0] - P[0]), P[1] + k / 8 * (Q[1] - P[1])) : sq, cur = f >= 0;
        if (cur !== prev) out.push([(k - 1) / 8, k / 8, fp, f]);
        prev = cur; fp = f;
      }
      return out;
    }
    function along(P, Q, ch) {
      var A = [P[0] + ch[0] * (Q[0] - P[0]), P[1] + ch[0] * (Q[1] - P[1])], B = [P[0] + ch[1] * (Q[0] - P[0]), P[1] + ch[1] * (Q[1] - P[1])];
      return crossing(A, B, ch[2], ch[3]);
    }
    function polarPiece(X1, X2) {
      var t1 = Math.atan2(X1[1], X1[0]), t2 = Math.atan2(X2[1], X2[0]), dt = t2 - t1, e = 1e-3;
      while (dt > Math.PI) dt -= 2 * Math.PI;
      while (dt <= -Math.PI) dt += 2 * Math.PI;
      function R(t) { var u = t % (2 * Math.PI); if (u < 0) u += 2 * Math.PI; return rf(u); }
      return { u0: t1, u1: t1 + dt, at: function (t) {
        var r = R(t), dr = (R(t - 2 * e) - 8 * R(t - e) + 8 * R(t + e) - R(t + 2 * e)) / (12 * e), c = Math.cos(t), sn = Math.sin(t);
        return [r * c, r * sn, dr * c - r * sn, dr * sn + r * c];
      } };
    }
    function chordPiece(X1, X2) {
      var ex = X2[0] - X1[0], ey = X2[1] - X1[1], L = Math.sqrt(ex * ex + ey * ey), nx1 = L > 0 ? -ey / L : 0, ny1 = L > 0 ? ex / L : 0, last = 0;
      function point(u) {
        var bx = X1[0] + u * ex, by = X1[1] + u * ey;
        function f(dd) { return s(bx + dd * nx1, by + dd * ny1); }
        var a = last, fa = f(a), b = a, fb = fa, k;
        if (fa === 0) return [bx + a * nx1, by + a * ny1, a];
        var step = 0.02 * h + Math.abs(a) * 0.5;
        for (k = 0; k < 60; k++) {
          b = a + step; fb = f(b);
          if ((fb >= 0) !== (fa >= 0)) break;
          b = a - step; fb = f(b);
          if ((fb >= 0) !== (fa >= 0)) break;
          step *= 1.6;
        }
        if ((fb >= 0) === (fa >= 0)) return null;
        var side = 0, x = a;
        for (k = 0; k < 200; k++) {
          x = (a * fb - b * fa) / (fb - fa);
          if (!(x > Math.min(a, b) && x < Math.max(a, b))) x = 0.5 * (a + b);
          var fx = f(x);
          if (fx === 0 || Math.abs(b - a) < 1e-15 * h) break;
          if ((fx >= 0) === (fa >= 0)) { a = x; fa = fx; if (side === -1) fb *= 0.5; side = -1; }
          else { b = x; fb = fx; if (side === 1) fa *= 0.5; side = 1; }
        }
        last = x;
        return [bx + x * nx1, by + x * ny1, x];
      }
      return { u0: 0, u1: 1, chord: true, L: L, n: [nx1, ny1], e: [ex, ey], at: point };
    }
    /* split [u0, u1] where two Gauss rules for the fan from O disagree */
    function pieces(pc, O) {
      function fan(a, b, g) {
        var m = 0.5 * (a + b), r = 0.5 * (b - a), A = 0, Mx = 0, My = 0;
        for (var q = 0; q < g.x.length; q++) {
          var p = pc.at(m + r * g.x[q]);
          if (!p) return null;
          if (pc.chord) { var wq = r * g.w[q] * p[2] * pc.L; A += wq; Mx += wq * g.x[q] * r; continue; }
          var w = r * g.w[q] * ((p[0] - O[0]) * p[3] - (p[1] - O[1]) * p[2]);
          A += w; Mx += w * (p[0] - O[0]); My += w * (p[1] - O[1]);
        }
        return [A, Mx, My];
      }
      if (pc.chord && !(pc.L > 0)) return [];
      var out = [], stack = [[pc.u0, pc.u1, 0]], tol = 1e-13 * h * h, bad = false;
      while (stack.length) {
        var it = stack.pop(), f1 = fan(it[0], it[1], gS), f2 = fan(it[0], it[1], gS2);
        if (!f1 || !f2) { bad = true; break; }
        var err = Math.abs(f1[0] - f2[0]) + (Math.abs(f1[1] - f2[1]) + Math.abs(f1[2] - f2[2])) / h;
        if (err <= tol || it[2] >= 44) { out.push([it[0], it[1]]); if (it[2] >= 44) bad = true; }
        else { var mid = 0.5 * (it[0] + it[1]); stack.push([mid, it[1], it[2] + 1], [it[0], mid, it[2] + 1]); }
      }
      return bad ? null : out;
    }
    function verts(id) {
      var t = id & 1, q = id >> 1, ii = q % nx, jj = (q - ii) / nx;
      return t === 0 ? [[ii, jj], [ii + 1, jj], [ii + 1, jj + 1]] : [[ii, jj], [ii + 1, jj + 1], [ii, jj + 1]];
    }
    function push3(out, R) { for (var q = 0; q < R.length; q++) out.push(R[q]); }
    function cutTri(P, depth) {
      var S = [s(P[0][0], P[0][1]), s(P[1][0], P[1][1]), s(P[2][0], P[2][1])];
      var inn = [S[0] >= 0, S[1] >= 0, S[2] >= 0], nin = inn[0] + inn[1] + inn[2], k, ch = [], wig = 0;
      for (k = 0; k < 3; k++) { var k2 = (k + 1) % 3; ch.push(changes(P[k], P[k2], S[k], S[k2])); wig += ch[k].length; }
      if (wig === 0) return { kind: nin === 3 ? 1 : 0 };
      var O, X1, X2, sg, sub;
      if (wig === 2 && nin > 0 && nin < 3) {
        var o = nin === 1 ? inn.indexOf(true) : inn.indexOf(false), o1 = (o + 1) % 3, o2 = (o + 2) % 3;
        O = P[o]; X1 = along(P[o], P[o1], ch[o][0]); X2 = along(P[o2], P[o], ch[o2][0]);
        sub = !inn[o]; sg = inn[o] ? 1 : -1;
      } else if (wig === 2 && (nin === 0 || nin === 3)) {
        /* the edge dips in and out through one side */
        var e = ch[0].length ? 0 : ch[1].length ? 1 : 2, e1 = (e + 1) % 3;
        var Y1 = along(P[e], P[e1], ch[e][0]), Y2 = along(P[e], P[e1], ch[e][1]);
        O = [0.5 * (Y1[0] + Y2[0]), 0.5 * (Y1[1] + Y2[1])]; X1 = Y2; X2 = Y1;
        sub = nin === 3; sg = nin === 0 ? 1 : -1;
      } else return split(P, depth);
      var pc = rf ? polarPiece(X1, X2) : chordPiece(X1, X2), parts = pieces(pc, O);
      if (!parts) return split(P, depth);
      var area = [], curve = [], dir = pc.u1 >= pc.u0 ? 1 : -1, dv = new Float64Array(nS), dd = new Float64Array(nS);
      if (pc.chord) {
        /* the triangle O X1 X2, and the cap between the chord and the curve */
        var tr = triRule(O, X1, X2, nArea), sgn = (X1[0] - O[0]) * (X2[1] - O[1]) - (X1[1] - O[1]) * (X2[0] - O[0]) >= 0 ? 1 : -1;
        for (var q0 = 0; q0 < tr.length; q0 += 3) area.push(tr[q0], tr[q0 + 1], sgn * tr[q0 + 2]);
      }
      parts.forEach(function (ab) {
        var m = 0.5 * (ab[0] + ab[1]), r = 0.5 * (ab[1] - ab[0]), q, a, P3 = [];
        for (q = 0; q < nS; q++) { var p0 = pc.at(m + r * gS.x[q]); P3.push(p0); if (pc.chord) dv[q] = p0[2]; }
        if (pc.chord) for (q = 0; q < nS; q++) { var sd = 0; for (a = 0; a < nS; a++) sd += Dm[q * nS + a] * dv[a]; dd[q] = sd / r; }
        for (q = 0; q < nS; q++) {
          var p = P3[q], ws = r * gS.w[q], tx, ty;
          if (pc.chord) {
            for (a = 0; a < gV.x.length; a++) {
              var vv = 0.5 * (gV.x[a] + 1), bx = X1[0] + (m + r * gS.x[q]) * pc.e[0], by = X1[1] + (m + r * gS.x[q]) * pc.e[1];
              area.push(bx + vv * p[2] * pc.n[0], by + vv * p[2] * pc.n[1], -ws * 0.5 * gV.w[a] * p[2] * pc.L);
            }
            tx = pc.e[0] + dd[q] * pc.n[0]; ty = pc.e[1] + dd[q] * pc.n[1];
          } else {
            var J = (p[0] - O[0]) * p[3] - (p[1] - O[1]) * p[2];
            for (a = 0; a < gR.x.length; a++) {
              var rr = 0.5 * (gR.x[a] + 1);
              area.push(O[0] + rr * (p[0] - O[0]), O[1] + rr * (p[1] - O[1]), ws * 0.5 * gR.w[a] * rr * J);
            }
            tx = p[2]; ty = p[3];
          }
          /* the part on O's side lies left of the curve: its outward normal is the tangent turned clockwise */
          var tl = Math.sqrt(tx * tx + ty * ty);
          if (tl > 0) curve.push(p[0], p[1], Math.abs(ws) * tl, dir * sg * ty / tl, -dir * sg * tx / tl);
        }
      });
      return { kind: 2, area: area, sub: sub, curve: curve };
    }
    function split(P, depth) {
      if (depth >= 4) return null;
      var M01 = [0.5 * (P[0][0] + P[1][0]), 0.5 * (P[0][1] + P[1][1])], M12 = [0.5 * (P[1][0] + P[2][0]), 0.5 * (P[1][1] + P[2][1])], M20 = [0.5 * (P[2][0] + P[0][0]), 0.5 * (P[2][1] + P[0][1])];
      var kids = [[P[0], M01, M20], [M01, P[1], M12], [M20, M12, P[2]], [M12, M20, M01]], area = [], curve = [], any = false;
      for (var k = 0; k < 4; k++) {
        var r = cutTri(kids[k], depth + 1);
        if (!r) return null;
        if (r.kind === 0) continue;
        any = true;
        if (r.kind === 1 || r.sub) push3(area, triRule(kids[k][0], kids[k][1], kids[k][2], nArea));
        if (r.kind === 2) {
          for (var q = 0; q < r.area.length; q += 3) area.push(r.area[q], r.area[q + 1], r.sub ? -r.area[q + 2] : r.area[q + 2]);
          for (q = 0; q < r.curve.length; q++) curve.push(r.curve[q]);
        }
      }
      return any ? { kind: 2, area: area, sub: false, curve: curve } : { kind: 0 };
    }
    function one(id) {
      var V = verts(id), P = [[x0 + V[0][0] * h, y0 + V[0][1] * h], [x0 + V[1][0] * h, y0 + V[1][1] * h], [x0 + V[2][0] * h, y0 + V[2][1] * h]];
      var r = cutTri(P, 0);
      if (!r) { state[id] = 3; problems.push(P[0]); return; }
      state[id] = r.kind;
      if (r.kind === 2) info[id] = { area: Float64Array.from(r.area), sub: r.sub, curve: Float64Array.from(r.curve) };
    }
    /* the triangles, in slices with opt.lazy: step(deadline) is true once all are done */
    var next = 0;
    function step(deadline) {
      while (next < ntri) { one(next++); if ((next & 63) === 0 && now() > deadline) return next >= ntri; }
      return true;
    }
    if (!opt.lazy) step(Infinity);
    return { state: state, info: info, problems: problems, step: step };
  }

  /* ===================================================================
     The schedule. Nodes are colored (i + j) mod 3, so no two nodes of a
     triangle share a color, and one color is raised at a time: phase k
     raises color[k] from front old to front new (in units of d), its tent
     centered at center. Three phases start from the data at t = 0, then
     each color in turn goes up by 3.
     =================================================================== */
  var TRI = [[[1, 0], [1, 1]], [[1, 1], [0, 1]], [[0, 1], [-1, 0]], [[-1, 0], [-1, -1]], [[-1, -1], [0, -1]], [[0, -1], [1, 0]]];
  var SPOKES = [[1, 0], [1, 1], [0, 1], [-1, 0], [-1, -1], [0, -1]];
  function col3(i, j) { return (((i + j) % 3) + 3) % 3; }
  function phase(k) {
    if (k === 0) return [2, 0, 1, 0.5];
    if (k === 1) return [1, 0, 1, 0.5];
    if (k === 2) return [2, 1, 2, 0.5];
    var n = k - 3;
    return [n % 3, n, n + 3, n + 1.5];
  }
  /* each color after phase k: [front, center of its last tent, phase of its last raise] */
  function colorState(k) {
    var st = [[0, null, -1], [0, null, -1], [0, null, -1]];
    for (var q = 0; q <= k; q++) { var ph = phase(q); st[ph[0]] = [ph[2], ph[3], q]; }
    return st;
  }
  /* what a tent of phase k sees: its own front and those of the other colors (rel = color - own, mod 3) */
  function configOf(k) {
    var ph = phase(k), st = colorState(k - 1), c = ph[0];
    var rel = [st[c], st[(c + 1) % 3], st[(c + 2) % 3]], key = [ph[1] - ph[3], ph[2] - ph[3]];
    for (var r = 0; r < 3; r++) key.push(rel[r][0] - ph[3], rel[r][1] === null ? "n" : rel[r][1] - ph[3], rel[r][2] < 0 ? -1 : k - rel[r][2]);
    return { old: ph[1], neu: ph[2], center: ph[3], rel: rel, key: key.join(",") };
  }
  function fmtKey(P, psi) { return P[1][0] + "," + P[1][1] + "," + P[2][0] + "," + P[2][1] + "|" + psi.join(","); }
  /* a tent's faces. cl: {ins: [6] (0 out, 1 in, 2 cut), edges: [{k (spoke), n, bc}],
     rules: [6] for the cut triangles {area, sub, curve} in the scaled frame, bc} */
  function buildShape(cfg, delta, rx, ry, cl) {
    var ins = cl.ins, tops = [], bots = [], offs = [], below = [], gid = {}, lats = [], k;
    function nb(di, dj) { var r = col3(di, dj); return r === 0 ? null : cfg.rel[r]; }
    function psiN(di, dj) { return (nb(di, dj)[0] - cfg.center) * delta; }
    var pNew = (cfg.neu - cfg.center) * delta, pOld = (cfg.old - cfg.center) * delta;
    for (k = 0; k < 6; k++) {
      if (!ins[k]) continue;
      var a = TRI[k][0], b = TRI[k][1], P = [[0, 0], [a[0] * rx, a[1] * ry], [b[0] * rx, b[1] * ry]];
      var pa = psiN(a[0], a[1]), pb = psiN(b[0], b[1]), R = ins[k] === 2 ? cl.rules[k] : null;
      var top = { P: P, psi: [pNew, pa, pb], key: fmtKey(P, [pNew, pa, pb]) };
      if (R) { top.rule = R.area; top.sub = R.sub; }
      tops.push(top);
      /* below: the vertex of the triangle raised last, its own previous tent included */
      var cands = [[0, 0, cfg.rel[0]], [a[0], a[1], nb(a[0], a[1])], [b[0], b[1], nb(b[0], b[1])]], best = null;
      for (var q = 0; q < 3; q++) if (cands[q][2][2] >= 0 && (!best || cands[q][2][2] > best[2][2])) best = cands[q];
      var key, off;
      if (!best) { key = "data"; off = [0, 0, (0 - cfg.center) * delta]; }
      else { key = best[0] + "," + best[1]; off = [best[0] * rx, best[1] * ry, (best[2][1] - cfg.center) * delta]; }
      if (!(key in gid)) { gid[key] = offs.length; offs.push(off); below.push(key === "data" ? null : [best[0], best[1]]); }
      var bot = { P: P, psi: [pOld, pa, pb], g: gid[key], key: fmtKey(P, [pOld, pa, pb]) };
      if (R) { bot.rule = R.area; bot.sub = R.sub; }
      bots.push(bot);
      if (R && R.curve.length) lats.push({ curve: R.curve, po: plane(P[0], P[1], P[2], pOld, pa, pb), pw: plane(P[0], P[1], P[2], pNew, pa, pb), bc: cl.bc });
    }
    cl.edges.forEach(function (e) {
      var sp = SPOKES[e.k], B = [sp[0] * rx, sp[1] * ry], pb2 = psiN(sp[0], sp[1]);
      /* the planes through the segment's ends: constant across it */
      var po = [pOld, (pb2 - pOld) * B[0] / (B[0] * B[0] + B[1] * B[1]), (pb2 - pOld) * B[1] / (B[0] * B[0] + B[1] * B[1])];
      var pw = [pNew, (pb2 - pNew) * B[0] / (B[0] * B[0] + B[1] * B[1]), (pb2 - pNew) * B[1] / (B[0] * B[0] + B[1] * B[1])];
      lats.push({ A: [0, 0], B: B, n: e.n, bc: e.bc, pl: [po, pw] });
    });
    return { tops: tops, bots: bots, offs: offs, below: below, lats: lats };
  }
  /* the steepest front of any tent, for delta = 1 */
  function slopeMax(rx, ry) {
    var big = 0;
    for (var k = 0; k < 9; k++) {
      var cfg = configOf(k);
      for (var t = 0; t < 6; t++) {
        var a = TRI[t][0], b = TRI[t][1], P = [[0, 0], [a[0] * rx, a[1] * ry], [b[0] * rx, b[1] * ry]];
        var ra = cfg.rel[col3(a[0], a[1])][0], rb = cfg.rel[col3(b[0], b[1])][0];
        [cfg.old, cfg.neu].forEach(function (own) {
          var pl = plane(P[0], P[1], P[2], own, ra, rb);
          big = Math.max(big, Math.sqrt(pl[1] * pl[1] + pl[2] * pl[2]));
        });
      }
    }
    return big;
  }

  /* ===================================================================
     Fits of the data. u0 and w0 = (h/c) v0 on the square of half side hs
     around a node, by Gauss-Legendre: the coefficients of the Trefftz
     functions at tau = 0. The misfit (by Parseval) is kept: the run's
     error is about ten times its root mean square over the nodes.
     =================================================================== */
  function fitter(B, ng) {
    var Q = B.Q, g = gauss(ng), lv = new Float64Array(ng * (Q + 1)), Q1 = Q + 1, i;
    for (i = 0; i < ng; i++) lv.set(legDer(Q, 0, g.x[i], new Float64Array(Q1)), i * Q1);
    var U = new Float64Array(ng * ng), W = new Float64Array(ng * ng), tmp = new Float64Array(ng * Q1), ca = new Float64Array(Q1 * Q1), cb = new Float64Array(Q1 * Q1);
    var mis = [0, 0, 0, 0];
    function tr(F, out, slot) {
      var i, j, m, n, s, nrm = 0, pr = 0;
      for (i = 0; i < ng; i++) for (j = 0; j < ng; j++) nrm += g.w[i] * g.w[j] * F[i * ng + j] * F[i * ng + j];
      for (i = 0; i < ng; i++) for (n = 0; n <= Q; n++) { s = 0; for (j = 0; j < ng; j++) s += g.w[j] * F[i * ng + j] * lv[j * Q1 + n]; tmp[i * Q1 + n] = s; }
      for (m = 0; m <= Q; m++) for (n = 0; m + n <= Q; n++) {
        s = 0; for (i = 0; i < ng; i++) s += g.w[i] * tmp[i * Q1 + n] * lv[i * Q1 + m];
        var cn = (2 * m + 1) * (2 * n + 1) / 4;
        out[m * Q1 + n] = s * cn; pr += s * s * cn;
      }
      mis[slot] += Math.max(0, nrm - pr); mis[slot + 1] += nrm;
    }
    var fit = function (u0, w0, xw, yw, hs, out) {
      for (var i = 0; i < ng; i++) for (var j = 0; j < ng; j++) { var x = xw + hs * g.x[i], y = yw + hs * g.x[j]; U[i * ng + j] = u0(x, y); W[i * ng + j] = w0 ? w0(x, y) : 0; }
      tr(U, ca, 0); tr(W, cb, 2);
      for (var b = 0; b < B.nb; b++) out[b] = (B.t[b] ? cb : ca)[B.m[b] * Q1 + B.n[b]];
      return out;
    };
    fit.mis = mis;
    return fit;
  }
  /* Fit of a forcing F = (h/c)^2 f over [-1,1]^2 x [tlo, thi] of a tent:
     total degree <= D, as coefficients of the particular functions. A
     look at 27 points first: a forcing below thr there is taken as none. */
  function fitterF(BF, ng) {
    var D = BF.D, D1 = D + 1, g = gauss(ng), g3 = gauss(3), lv = new Float64Array(ng * D1), i, l, m, k;
    for (i = 0; i < ng; i++) lv.set(legDer(D, 0, g.x[i], new Float64Array(D1)), i * D1);
    var LM = legMono(D), fact = [1]; for (k = 1; k <= D; k++) fact.push(fact[k - 1] * k);
    var Fv = new Float64Array(ng * ng * ng), t1 = new Float64Array(ng * ng * D1), t2 = new Float64Array(ng * D1 * D1), a = new Float64Array(D1 * D1 * D1);
    var conv = new Float64Array(D1 * D1), lastC = NaN, lastH = NaN, mis = [0, 0];
    function convert(tc, th) {
      if (tc === lastC && th === lastH) return;
      lastC = tc; lastH = th;
      for (i = 0; i < conv.length; i++) conv[i] = 0;
      /* L_l((tau - tc)/th) = sum_k conv[l][k] tau^k/k! */
      for (l = 0; l <= D; l++) for (m = 0; m <= l; m++) {
        var am = LM[l][m]; if (!am) continue;
        var sc = am / Math.pow(th, m), bin = 1;
        for (k = m; k >= 0; k--) { conv[l * D1 + k] += sc * bin * Math.pow(-tc, m - k) * fact[k]; bin = bin * k / (m - k + 1); }
      }
    }
    var fit = function (fn, xv, yv, tv, hs, c, tlo, thi, thr, out) {
      var sc = hs / c, F2 = sc * sc, tc = 0.5 * (tlo + thi), th = 0.5 * (thi - tlo), big = 0, p, q, r, s;
      for (p = 0; p < 3 && !(big > thr); p++) for (q = 0; q < 3; q++) for (r = 0; r < 3; r++) {
        var v0 = Math.abs(F2 * fn(xv + hs * g3.x[p], yv + hs * g3.x[q], tv + sc * (tc + th * g3.x[r])));
        if (v0 > big) big = v0;
      }
      if (!(big > thr)) return 0;
      var nrm = 0, pr = 0;
      for (p = 0; p < ng; p++) for (q = 0; q < ng; q++) for (r = 0; r < ng; r++) {
        var v = F2 * fn(xv + hs * g.x[p], yv + hs * g.x[q], tv + sc * (tc + th * g.x[r]));
        Fv[(p * ng + q) * ng + r] = v; if (Math.abs(v) > big) big = Math.abs(v);
        nrm += g.w[p] * g.w[q] * g.w[r] * v * v;
      }
      if (!isFinite(big)) throw new Error("The source has no finite value in places.");
      convert(tc, th);
      /* transform in tau, then eta, then xi */
      for (p = 0; p < ng * ng; p++) for (l = 0; l <= D; l++) { s = 0; for (r = 0; r < ng; r++) s += g.w[r] * Fv[p * ng + r] * lv[r * D1 + l]; t1[p * D1 + l] = s * (2 * l + 1) / 2; }
      for (p = 0; p < ng; p++) for (var j = 0; j <= D; j++) for (l = 0; l + j <= D; l++) { s = 0; for (q = 0; q < ng; q++) s += g.w[q] * t1[(p * ng + q) * D1 + l] * lv[q * D1 + j]; t2[(p * D1 + j) * D1 + l] = s * (2 * j + 1) / 2; }
      for (i = 0; i <= D; i++) for (j = 0; i + j <= D; j++) for (l = 0; i + j + l <= D; l++) {
        s = 0; for (p = 0; p < ng; p++) s += g.w[p] * t2[(p * D1 + j) * D1 + l] * lv[p * D1 + i];
        var cf = s * (2 * i + 1) / 2;
        a[(i * D1 + j) * D1 + l] = cf; pr += cf * cf * 8 / ((2 * i + 1) * (2 * j + 1) * (2 * l + 1));
      }
      mis[0] += Math.max(0, nrm - pr) * th; mis[1] += nrm * th;
      for (var b = 0; b < BF.nb; b++) {
        var kk = BF.t[b] - 2, mi = BF.m[b], nj = BF.n[b], s4 = 0;
        for (l = kk; l + mi + nj <= D; l++) s4 += a[(mi * D1 + nj) * D1 + l] * conv[l * D1 + kk];
        out[b] = s4;
      }
      return big;
    };
    fit.mis = mis;
    return fit;
  }

  /* ===================================================================
     Domains: a grid with a classifier of the nodes' patches
     =================================================================== */
  /* the rectangle [x0, x0 + a] x [y0, y0 + b] on a grid fitted to it */
  function rectDomain(a, b, h, bc, x0, y0) {
    var nx = Math.max(2, Math.round(a / h)), ny = Math.max(2, Math.round(b / h)), hx = a / nx, hy = b / ny, hs = Math.max(hx, hy), rx = hx / hs, ry = hy / hs;
    function inDom(i, j) { return i >= 0 && i <= nx && j >= 0 && j <= ny; }
    return { nx: nx, ny: ny, hx: hx, hy: hy, x0: x0 || 0, y0: y0 || 0, problems: [], classify: function (i, j) {
      var ins = [], edges = [], k;
      for (k = 0; k < 6; k++) { var p = TRI[k][0], q = TRI[k][1]; ins.push(inDom(i + p[0], j + p[1]) && inDom(i + q[0], j + q[1]) ? 1 : 0); }
      for (k = 0; k < 6; k++) {
        var kl = (k + 5) % 6, s = SPOKES[k];
        if (ins[k] !== ins[kl]) { var sx = s[0] * rx, sy = s[1] * ry, ln = Math.sqrt(sx * sx + sy * sy); edges.push({ k: k, n: ins[k] ? [sy / ln, -sx / ln] : [-sy / ln, sx / ln], bc: bc }); }
      }
      if (!ins[0] && !ins[1] && !ins[2] && !ins[3] && !ins[4] && !ins[5]) return null;
      return { ins: ins, edges: edges };
    } };
  }
  /* free space around the window [bx0, bx1] x [by0, by1] up to time T: a box
     with absorbing walls far enough that what they send back cannot reach
     the window in time */
  function freeDomain(box, c, T, h) {
    var m = 0.5 * c * T + 2 * h;
    return rectDomain(box[1] - box[0] + 2 * m, box[3] - box[2] + 2 * m, h, "absorb", box[0] - m, box[2] - m);
  }
  /* a curved shape on a grid of side h: cut cells. The grid's offset is
     chosen among a few so that no node sits very close to the edge */
  function gridFor(shape, h) {
    var bx = shape.box, best = null;
    [[0.5, 0.5], [0.25, 0.75], [0.75, 0.25], [0.1, 0.6], [0.6, 0.1], [0.35, 0.15]].forEach(function (f) {
      var x0 = bx[0] - h * (1 + f[0]), y0 = bx[2] - h * (1 + f[1]), nx = Math.ceil((bx[1] - x0) / h) + 1, ny = Math.ceil((bx[3] - y0) / h) + 1, close = 0;
      for (var j = 0; j <= ny; j++) for (var i = 0; i <= nx; i++) { var v = Math.abs(shape.s(x0 + i * h, y0 + j * h)) / h; if (v < 0.08) close += 0.08 - v; }
      if (!best || close < best.close) best = { x0: x0, y0: y0, nx: nx, ny: ny, close: close };
    });
    return best;
  }
  function cutDomain(shape, h, bc, Q) {
    var gd = gridFor(shape, h), x0 = gd.x0, y0 = gd.y0, nx = gd.nx, ny = gd.ny;
    var G = cutGrid(shape, x0, y0, h, nx, ny, { nr: Q, ns: Q + 2, lazy: true });
    function triOf(i, j, k) {
      var sq = [[0, 0, 0], [0, 0, 1], [-1, 0, 0], [-1, -1, 1], [-1, -1, 0], [0, -1, 1]][k], si = i + sq[0], sj = j + sq[1];
      if (si < 0 || sj < 0 || si >= nx || sj >= ny) return -1;
      return 2 * (sj * nx + si) + sq[2];
    }
    return { nx: nx, ny: ny, hx: h, hy: h, x0: x0, y0: y0, problems: G.problems, step: G.step, classify: function (i, j) {
      var ins = [], rules = [], area = 0, anyCut = false, xv = x0 + i * h, yv = y0 + j * h;
      for (var k = 0; k < 6; k++) {
        var id = triOf(i, j, k), st = id < 0 ? 0 : G.state[id];
        if (st === 3) st = 0;
        ins.push(st); rules.push(null);
        if (st === 1) area += 0.5;
        if (st === 2) {
          anyCut = true;
          var I = G.info[id], a = new Float64Array(I.area.length), c = new Float64Array(I.curve.length), w = 0, q;
          for (q = 0; q < a.length; q += 3) { a[q] = (I.area[q] - xv) / h; a[q + 1] = (I.area[q + 1] - yv) / h; a[q + 2] = I.area[q + 2] / (h * h); w += a[q + 2]; }
          for (q = 0; q < c.length; q += 5) { c[q] = (I.curve[q] - xv) / h; c[q + 1] = (I.curve[q + 1] - yv) / h; c[q + 2] = I.curve[q + 2] / h; c[q + 3] = I.curve[q + 3]; c[q + 4] = I.curve[q + 4]; }
          area += I.sub ? 0.5 - w : w;
          rules[k] = { area: a, sub: I.sub, curve: c };
        }
      }
      if (!(area > 1e-12)) return null;
      return { ins: ins, edges: [], rules: rules, bc: bc, key: anyCut ? "cut:" + i + "," + j : null };
    } };
  }

  /* ===================================================================
     The solve, in slices
     dom: {nx, ny, hx, hy, x0, y0, classify}
     pb: {Q, c, T, u0, v0, f, px, py, times, keep: [x0, x1, y0, y1] or null}
     =================================================================== */
  function solver(dom, pb) {
    var t0 = now(), Q = pb.Q, B = basis(Q), nb = B.nb, c = pb.c, T = pb.T;
    var BF = pb.f ? basis(Q, Q - 2) : null, nF = BF ? BF.nb : 0;
    var nx = dom.nx, ny = dom.ny, hx = dom.hx, hy = dom.hy, X0 = dom.x0, Y0 = dom.y0, hs = Math.max(hx, hy), rx = hx / hs, ry = hy / hs;
    var delta = 0.9 / slopeMax(rx, ry), d = delta * hs / c;
    var NX = nx + 1, Nv = NX * (ny + 1), i, j, k, v, q, p;
    function vid(i, j) { return j * NX + i; }
    /* node classes */
    var cls = new Int32Array(Nv), classes = [], ckey = {};
    for (v = 0; v < Nv; v++) cls[v] = -1;
    for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++) {
      var cl = dom.classify(i, j);
      if (!cl) continue;
      var key = cl.key || cl.ins.join("") + "|" + cl.edges.map(function (e) { return e.k + ":" + e.bc; }).join(";");
      if (!(key in ckey)) { ckey[key] = classes.length; classes.push(cl); }
      cls[vid(i, j)] = ckey[key];
    }
    var lists = [[], [], []], count = classes.map(function () { return [0, 0, 0]; });
    for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++) { v = vid(i, j); if (cls[v] >= 0) { lists[col3(i, j)].push(v); count[cls[v]][col3(i, j)]++; } }
    var nph = 3; while (!(phase(nph)[1] * d > T + 1e-12 * T)) nph++;
    var total = 0; for (k = 0; k < nph; k++) total += lists[phase(k)[0]].length;
    /* shapes: by class and configuration, the same geometry giving the same matrices */
    var cache = {}, shapes = {}, nShapes = 0, nPre = 0, nReg = 0, byPhase = {}, tAsm = 0, live = [];
    function shapeFor(k, ci) {
      var cfg = configOf(k), pkey = ci + "|" + cfg.key;
      if (byPhase[pkey]) return byPhase[pkey];
      var cl = classes[ci], sh0 = buildShape(cfg, delta, rx, ry, cl);
      var key = cl.key ? pkey : JSON.stringify([sh0.tops.map(function (f) { return f.key; }), sh0.bots.map(function (f) { return f.key + "/" + f.g; }), sh0.offs, sh0.below, sh0.lats.map(function (L) { return [L.B, L.n, L.bc, L.pl]; })]);
      var sh = shapes[key];
      if (sh) { byPhase[pkey] = sh; return sh; }
      sh = sh0;
      var ng = sh.offs.length, uses = count[ci][phase(k)[0]] * (k >= 3 ? Math.ceil((nph - k) / 3) : 1);
      /* premultiply a shape used often: it costs ng nb^3 once and saves about nb^2 a use */
      sh.pre = uses > ng * nb; sh.M = null; sh.ng = ng; sh.seen = k;
      var lo = Infinity, hi = -Infinity;
      sh.bots.forEach(function (fc) { lo = Math.min(lo, fc.psi[0], fc.psi[1], fc.psi[2]); });
      sh.tops.forEach(function (fc) { hi = Math.max(hi, fc.psi[0], fc.psi[1], fc.psi[2]); });
      sh.tlo = lo; sh.thi = hi;
      sh.skey = key; shapes[key] = sh; byPhase[pkey] = sh; live.push(sh);
      return sh;
    }
    function matrices(sh) {
      var ta = now();
      sh.M = assemble(B, sh, cache, BF, sh.pre, !!(FR && FR.lossOn));
      nShapes++; if (sh.pre) nPre++; if (sh.M.reg) nReg++;
      tAsm += now() - ta;
    }
    /* a shape not used in a whole cycle of the steady phases is done with */
    function release(k) {
      live = live.filter(function (sh) { if (sh.seen < k - 3) { sh.M = null; sh.dead = true; delete shapes[sh.skey]; return false; } return true; });
      for (var kk in byPhase) if (byPhase[kk].dead) delete byPhase[kk];
      cache = {};
    }
    /* the size of the data, below which a tent's inflow counts as nothing */
    var scale = 0;
    for (v = 0; v < Nv; v++) if (cls[v] >= 0) {
      var xv0 = X0 + (v % NX) * hx, yv0 = Y0 + Math.floor(v / NX) * hy;
      scale = Math.max(scale, Math.abs(pb.u0(xv0, yv0)), pb.v0 ? hs / c * Math.abs(pb.v0(xv0, yv0)) : 0);
    }
    var cf = new Float64Array(Nv * nb), fit = fitter(B, Q + 6), cfit = new Float64Array(nb);
    var cF = BF ? new Float64Array(Nv * nF) : null, hasF = BF ? new Uint8Array(Nv) : null, fitF = BF ? fitterF(BF, BF.D + 1) : null, phiOwn = BF ? new Float64Array(nF) : null;
    var fthr = BF ? 1e-13 * (pb.fScale || 0) * (hs / c) * (hs / c) : 0;
    var w0 = pb.v0 ? function (x, y) { return hs / c * pb.v0(x, y); } : null;
    /* check points: in the triangle of the grid that holds each, the three nodes by color */
    var px = pb.px, py = pb.py, np = px.length, tc = pb.times, NC = tc.length;
    var out = []; for (k = 0; k < NC; k++) out.push(new Float64Array(np));
    var plam = new Float64Array(3 * np), pxi = new Float64Array(3 * np), peta = new Float64Array(3 * np);
    var phi = new Float64Array(np), acc = new Float64Array(np), nextk = new Int32Array(np), byV = {};
    function locate(x, y) {
      var gx = (x - X0) / hx, gy = (y - Y0) / hy, ii = Math.min(nx - 1, Math.max(0, Math.floor(gx))), jj = Math.min(ny - 1, Math.max(0, Math.floor(gy)));
      var fx = gx - ii, fy = gy - jj, V3, L3, res = [];
      if (fx >= fy) { V3 = [[ii, jj], [ii + 1, jj], [ii + 1, jj + 1]]; L3 = [1 - fx, fx - fy, fy]; }
      else { V3 = [[ii, jj], [ii + 1, jj + 1], [ii, jj + 1]]; L3 = [1 - fy, fx, fy - fx]; }
      for (var q = 0; q < 3; q++) res.push({ col: col3(V3[q][0], V3[q][1]), v: vid(V3[q][0], V3[q][1]), lam: L3[q], xi: (x - X0 - V3[q][0] * hx) / hs, eta: (y - Y0 - V3[q][1] * hy) / hs });
      return res;
    }
    for (p = 0; p < np; p++) {
      var loc = locate(px[p], py[p]);
      for (q = 0; q < 3; q++) {
        var cc = loc[q].col, id0 = 3 * p + cc;
        plam[id0] = loc[q].lam; pxi[id0] = loc[q].xi; peta[id0] = loc[q].eta;
        (byV[loc[q].v] || (byV[loc[q].v] = [])).push(id0);
      }
      acc[p] = pb.u0(px[p], py[p]);
    }
    for (var kv in byV) byV[kv] = Int32Array.from(byV[kv]);
    var ub = new Float64Array(nb), uf = BF ? new Float64Array(nF) : null;
    /* steady rows: the change of each function between the bottom and the top of a steady tent at each point */
    var steadyCfg = configOf(6), Dst = new Float64Array(3 * np * nb), DFst = BF ? new Float64Array(3 * np * nF) : null;
    function frontAt(id, cfg, own) {
      var p = (id - id % 3) / 3, cv = id % 3, s = 0;
      for (var q = 0; q < 3; q++) { var r = ((q - cv) % 3 + 3) % 3; s += plam[3 * p + q] * (r === 0 ? own : cfg.rel[r][0]); }
      return (s - cfg.center) * delta;
    }
    for (var id = 0; id < 3 * np; id++) {
      var ta1 = frontAt(id, steadyCfg, steadyCfg.neu), ta0 = frontAt(id, steadyCfg, steadyCfg.old);
      uChange(B, pxi[id], peta[id], ta1, ta0, ub); Dst.set(ub, id * nb);
      if (BF) { uChange(BF, pxi[id], peta[id], ta1, ta0, uf); DFst.set(uf, id * nF); }
    }
    /* the change of u at a point between two times of one tent */
    function change(xi, eta, ta, tb, y, phv) {
      var s = 0, r;
      uChange(B, xi, eta, ta, tb, ub);
      for (r = 0; r < nb; r++) s += ub[r] * y[r];
      if (phv) { uChange(BF, xi, eta, ta, tb, uf); for (r = 0; r < nF; r++) s += uf[r] * phv[r]; }
      return s;
    }
    /* the history of the tents, for the solution anywhere in the box keep */
    var kb = pb.keep, keepV = null, slots = null, fslots = null, pool = [], fpool = [], CH = 4096, nslot = 0, nfslot = 0, raise = new Int32Array(Nv);
    if (kb) {
      var nKeep = 0;
      for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++) { var xk0 = X0 + i * hx, yk0 = Y0 + j * hy; if (cls[vid(i, j)] >= 0 && xk0 > kb[0] - 1.01 * hx && xk0 < kb[1] + 1.01 * hx && yk0 > kb[2] - 1.01 * hy && yk0 < kb[3] + 1.01 * hy) nKeep++; }
      /* at most about 64 MB of history */
      if (nKeep * (nph / 3 + 1) * (nb + nF) * 4 > 64e6) kb = null;
    }
    if (kb) {
      keepV = new Uint8Array(Nv);
      var nRaise = [0, 0, 0]; for (k = 0; k < nph; k++) nRaise[phase(k)[0]]++;
      slots = {}; fslots = BF ? {} : null;
      for (j = 0; j <= ny; j++) for (i = 0; i <= nx; i++) {
        v = vid(i, j);
        var xk = X0 + i * hx, yk = Y0 + j * hy;
        if (cls[v] >= 0 && xk > kb[0] - 1.01 * hx && xk < kb[1] + 1.01 * hx && yk > kb[2] - 1.01 * hy && yk < kb[3] + 1.01 * hy) {
          keepV[v] = 1; slots[v] = new Int32Array(nRaise[col3(i, j)]);
          if (BF) fslots[v] = new Int32Array(nRaise[col3(i, j)]);
        }
      }
    }
    function store(y, n, isF) {
      var P = isF ? fpool : pool, ns = isF ? nfslot : nslot, blk = Math.floor(ns / CH), o = (ns % CH) * n;
      if (blk === P.length) P.push(new Float32Array(CH * n));
      var a = P[blk];
      for (var r = 0; r < n; r++) a[o + r] = y[r];
      if (isF) nfslot++; else nslot++;
      return ns;
    }
    function fetch(slot, n, isF, out) {
      var a = (isF ? fpool : pool)[Math.floor(slot / CH)], o = (slot % CH) * n;
      for (var r = 0; r < n; r++) out[r] = a[o + r];
      return out;
    }
    /* ---------------------------------------------------------------
       Frames: u at the times T f / NF on a lattice of fs x fs cells in
       each square of the grid, written as the fronts pass. A point lies in
       one triangle, and the tent over each of its three nodes always sees
       it at the same offset, one of (2 fs + 1)^2: the spatial parts of the
       functions are tabulated there once, so a tent costs a point one
       product with its coefficients. That gives u in the tent as a
       polynomial in tau, and from it the change of u and u and u_t at each
       frame inside. A frame is complete once every point has passed it
       and every node's front lies above it. Its energy: u_t from the
       polynomials and grad u by differences of fourth order on the
       lattice, each point weighted by the area of its cell inside.
       At an absorbing edge each tent's outflow is spread over the frames
       by the times of its quadrature points.
       --------------------------------------------------------------- */
    var FR = pb.frames ? framer(pb.frames) : null;
    function framer(FO) {
      var fs = Math.max(1, Math.ceil(hs / FO.d - 1e-9)), dx = hx / fs, dy = hy / fs, NF = FO.NF, bx = FO.box, ww = 2 * fs + 1, i2, j2, p, q, e, v2;
      var a0 = -2, a1 = nx * fs + 2, b0 = -2, b1 = ny * fs + 2;
      if (bx) {
        a0 = Math.max(a0, Math.floor((bx[0] - X0) / dx) - 2); a1 = Math.min(a1, Math.ceil((bx[1] - X0) / dx) + 2);
        b0 = Math.max(b0, Math.floor((bx[2] - Y0) / dy) - 2); b1 = Math.min(b1, Math.ceil((bx[3] - Y0) / dy) + 2);
      }
      /* the points: each in the triangle of the grid that holds it, if that has tents */
      var gw = a1 - a0 + 1, gh = b1 - b0 + 1, pid = new Int32Array(gw * gh).fill(-1), at = [], ent = [];
      var V3 = [[[0, 0], [1, 0], [1, 1]], [[0, 0], [1, 1], [0, 1]]], inside = FO.inside, cut = !!(inside && pb.bounded);
      for (j2 = b0; j2 <= b1; j2++) for (i2 = a0; i2 <= a1; i2++) {
        if (i2 < 0 || j2 < 0 || i2 > nx * fs || j2 > ny * fs) continue;
        var ci = Math.min(nx - 1, Math.floor(i2 / fs)), cj = Math.min(ny - 1, Math.floor(j2 / fs)), al = i2 - ci * fs, be = j2 - cj * fs, ty = al >= be ? 0 : 1, c0 = cls[vid(ci, cj)];
        if (c0 < 0 || !classes[c0].ins[ty]) continue;
        /* with an edge, only the points on it or inside: past it nothing holds
           a tent's polynomial, and on a sliver of the shape it can be huge there */
        if (cut && !(inside(X0 + i2 * dx, Y0 + j2 * dy) > -1e-12)) continue;
        var fx = al / fs, fy = be / fs, L3 = ty === 0 ? [1 - fx, fx - fy, fy] : [1 - fy, fx, fy - fx];
        pid[(j2 - b0) * gw + i2 - a0] = at.length; at.push((j2 - b0) * gw + i2 - a0);
        for (q = 0; q < 3; q++) { var dv = V3[ty][q]; ent.push(ci + dv[0], cj + dv[1], L3[q], (al - fs * dv[0] + fs) * ww + be - fs * dv[1] + fs); }
      }
      var np2 = at.length, fl = new Float64Array(3 * np2), fo = new Int32Array(3 * np2), ptr = new Int32Array(Nv + 1);
      var xs = new Float64Array(np2), ys = new Float64Array(np2), wt = new Float64Array(np2), acc2 = new Float64Array(np2), phi2 = new Float64Array(np2), fnext = new Int32Array(np2).fill(1);
      for (p = 0; p < np2; p++) for (q = 0; q < 3; q++) {
        e = 4 * (3 * p + q);
        var cc = col3(ent[e], ent[e + 1]);
        fl[3 * p + cc] = ent[e + 2]; fo[3 * p + cc] = ent[e + 3];
        if (ent[e + 2] > 1e-14) ptr[vid(ent[e], ent[e + 1]) + 1]++;
      }
      for (v2 = 0; v2 < Nv; v2++) ptr[v2 + 1] += ptr[v2];
      var lst = new Int32Array(ptr[Nv]), fill = ptr.slice(0, Nv);
      for (p = 0; p < np2; p++) for (q = 0; q < 3; q++) {
        e = 4 * (3 * p + q);
        if (ent[e + 2] > 1e-14) lst[fill[vid(ent[e], ent[e + 1])]++] = 3 * p + col3(ent[e], ent[e + 1]);
      }
      ent = null; fill = null;
      var ox = X0 + a0 * dx, oy = Y0 + b0 * dy;
      /* the share of the cell dx by dy around a point that is inside: 8 by 8
         samples where its corners and its center do not agree */
      function share(x, y) {
        var n = 0, k, a, b;
        var c5 = [inside(x - dx / 2, y - dy / 2), inside(x + dx / 2, y - dy / 2), inside(x - dx / 2, y + dy / 2), inside(x + dx / 2, y + dy / 2), inside(x, y)];
        for (k = 0; k < 5; k++) if (c5[k] > 0) n++;
        if (n === 5 || n === 0) return n / 5;
        for (n = 0, a = 0; a < 8; a++) for (b = 0; b < 8; b++) if (inside(x + ((a + 0.5) / 8 - 0.5) * dx, y + ((b + 0.5) / 8 - 0.5) * dy) > 0) n++;
        return n / 64;
      }
      for (p = 0; p < np2; p++) {
        var g = at[p], x = ox + (g % gw) * dx, y2 = oy + Math.floor(g / gw) * dy;
        xs[p] = x; ys[p] = y2; acc2[p] = pb.u0(x, y2);
        wt[p] = (inside ? share(x, y2) : 1) * dx * dy;
      }
      /* the part of the shape in the cell of a point outside it goes to the
         neighbor inside that lies deepest, one of the four nearest if it can */
      if (cut) {
        var seen = new Uint8Array(gw * gh), N4 = [1, 0, -1, 0, 0, 1, 0, -1], N8 = [1, 1, -1, 1, 1, -1, -1, -1];
        for (p = 0; p < np2; p++) for (q = 0; q < 8; q++) {
          var gq = at[p], iq = gq % gw + (q < 4 ? N4 : N8)[2 * (q & 3)], jq = Math.floor(gq / gw) + (q < 4 ? N4 : N8)[2 * (q & 3) + 1], g1 = jq * gw + iq;
          if (iq < 0 || jq < 0 || iq >= gw || jq >= gh || pid[g1] >= 0 || seen[g1]) continue;
          seen[g1] = 1;
          var xq = ox + iq * dx, yq = oy + jq * dy, sq = share(xq, yq);
          if (!(sq > 0)) continue;
          var to2 = -1, deep = -Infinity;
          for (var pass = 0; pass < 2 && to2 < 0; pass++) for (var r2 = 0; r2 < 4; r2++) {
            var Nb = pass ? N8 : N4, i3 = iq + Nb[2 * r2], j3 = jq + Nb[2 * r2 + 1];
            if (i3 < 0 || j3 < 0 || i3 >= gw || j3 >= gh || pid[j3 * gw + i3] < 0) continue;
            var dp = inside(ox + i3 * dx, oy + j3 * dy);
            if (dp > deep) { deep = dp; to2 = pid[j3 * gw + i3]; }
          }
          if (to2 >= 0) wt[to2] += sq * dx * dy;
        }
      }
      /* the tables: entries sorted by the power of tau they multiply */
      function entries(Bs) {
        var P = Bs.Q + 2, pst = new Int32Array(P + 2), eb = [], ek = [];
        for (var r = 0; r <= P; r++) {
          pst[r] = eb.length;
          for (var b = 0; b < Bs.nb; b++) { var s = r - Bs.t[b]; if (s < 0 || (s & 1) || (s >> 1) > ((Bs.m[b] + Bs.n[b]) >> 1)) continue; eb.push(b); ek.push(s >> 1); }
        }
        pst[P + 1] = eb.length;
        return { P: P, pst: pst, eb: Int32Array.from(eb), ek: Int32Array.from(ek), n: eb.length };
      }
      var E = entries(B), EF = BF ? entries(BF) : null, tabs = [], tabsF = [];
      function table(Bs, En, off) {
        var xi = (Math.floor(off / ww) - fs) / fs * rx, eta = (off % ww - fs) / fs * ry, W = Bs.R + 1;
        var X = legDer(Bs.Q, Bs.R, xi, Bs.X), Y = legDer(Bs.Q, Bs.R, eta, Bs.Y), out = new Float64Array(En.n);
        for (var r = 0; r < En.n; r++) {
          var b = En.eb[r], k2 = En.ek[r], m = Bs.m[b], n = Bs.n[b], bk = Bs.bin[k2], s = 0, j1 = Math.min(k2, m >> 1);
          for (var jj = Math.max(0, k2 - (n >> 1)); jj <= j1; jj++) s += bk[jj] * X[m * W + 2 * jj] * Y[n * W + 2 * k2 - 2 * jj];
          out[r] = s;
        }
        return out;
      }
      /* the frames not yet complete, in a ring: u and u_t at each point, and the outflow */
      var R = Math.floor(3 * d * NF / T) + 4, RU = [], RV = [], cnt = new Int32Array(R), RL = new Float64Array(R), fLo = 1, Lsum = 0;
      for (q = 0; q < R; q++) { RU.push(new Float64Array(np2)); RV.push(new Float64Array(np2)); }
      var outG = new Float64Array(gw * gh), PP = E.P, aP = new Float64Array(PP + 1), inv = new Float64Array(PP + 2), sc = c / hs, f2 = pb.f;
      var ye = new Float64Array(E.n), yf = new Float64Array(EF ? EF.n : 0);
      for (q = 1; q <= PP + 1; q++) inv[q] = 1 / q;
      /* u by Horner's rule: the sum of aP[r] t^r / r!, and its derivative */
      function base(t) { var s = aP[PP]; for (var r = PP - 1; r >= 0; r--) s = aP[r] + t * s * inv[r + 1]; return s; }
      function slope(t) { var s = aP[PP]; for (var r = PP - 1; r >= 1; r--) s = aP[r] + t * s * inv[r]; return s; }
      /* grad u at lattice index g by differences, of fourth order where the points allow */
      function diff(U, g, st, h, col, lim) {
        var m1 = col >= 1 && pid[g - st] >= 0, m2 = col >= 2 && pid[g - 2 * st] >= 0, p1 = col + 1 < lim && pid[g + st] >= 0, p2 = col + 2 < lim && pid[g + 2 * st] >= 0, u0 = U[g];
        if (m1 && m2 && p1 && p2) return (8 * (U[g + st] - U[g - st]) - (U[g + 2 * st] - U[g - 2 * st])) / (12 * h);
        if (m1 && p1) return (U[g + st] - U[g - st]) / (2 * h);
        if (p1 && p2) return (-3 * u0 + 4 * U[g + st] - U[g + 2 * st]) / (2 * h);
        if (m1 && m2) return (3 * u0 - 4 * U[g - st] + U[g - 2 * st]) / (2 * h);
        if (p1) return (U[g + st] - u0) / h;
        if (m1) return (u0 - U[g - st]) / h;
        return 0;
      }
      /* the energy of frame f from u and u_t at the points, and the power of the source */
      function emit(f, U, V) {
        var r, tf = T * f / NF, Ek = 0, Ep = 0, Pw = 0;
        outG.fill(0);
        for (r = 0; r < np2; r++) outG[at[r]] = U[r];
        for (r = 0; r < np2; r++) {
          var w = wt[r];
          if (!(w > 0)) continue;
          var g2 = at[r], gx2 = diff(outG, g2, 1, dx, g2 % gw, gw), gy2 = diff(outG, g2, gw, dy, Math.floor(g2 / gw), gh);
          Ek += w * V[r] * V[r]; Ep += w * (gx2 * gx2 + gy2 * gy2);
          if (f2) Pw += w * f2(xs[r], ys[r], tf) * V[r];
        }
        FO.onFrame(f, outG, { Ek: 0.5 * Ek, Ep: 0.5 * c * c * Ep, P: Pw, L: c * c * Lsum });
      }
      var self = {
        fs: fs, n: np2, lossOn: !!FO.loss, R: R, terms: [E.n, EF ? EF.n : 0],
        /* frame 0: the data */
        start: function () {
          var V0 = new Float64Array(np2);
          if (pb.v0) for (var r = 0; r < np2; r++) V0[r] = pb.v0(xs[r], ys[r]);
          if (FO.onStart) FO.onStart({ nx: gw, ny: gh, dx: dx, dy: dy, ox: ox, oy: oy, known: Uint8Array.from(pid, function (k3) { return k3 >= 0 ? 1 : 0; }), fs: fs, n: np2 });
          emit(0, acc2, V0);
        },
        /* the points of the tent over v: y its coefficients, phv its own particular solution, or rest */
        tent: function (v, y, phv, dt, tcen, rest) {
          var n0 = ptr[v], n1 = ptr[v + 1], r, s, k3, f, slot, tf;
          if (!rest) {
            /* the coefficients in the order of the tables, gathered once for every point */
            var eb = E.eb, pst = E.pst;
            for (k3 = 0; k3 < E.n; k3++) ye[k3] = y[eb[k3]];
            if (phv) { var ef = EF.eb, pf = EF.pst; for (k3 = 0; k3 < EF.n; k3++) yf[k3] = phv[ef[k3]]; }
          }
          for (var e2 = n0; e2 < n1; e2++) {
            var id = lst[e2], pp = (id - id % 3) / 3, to = phi2[pp], tn = to + dt * fl[id];
            f = fnext[pp];
            if (rest) {
              /* nothing moves: each frame the tent passes holds u as it is */
              for (; f <= NF && (tf = T * f / NF) <= tn; f++) {
                if (f >= fLo + R) throw new Error("The frames ran ahead of the fronts.");
                slot = f % R; RU[slot][pp] = acc2[pp]; RV[slot][pp] = 0; cnt[slot]++;
              }
              fnext[pp] = f; phi2[pp] = tn;
              continue;
            }
            var off = fo[id], Tb = tabs[off] || (tabs[off] = table(B, E, off));
            for (r = 0; r <= PP; r++) { s = 0; for (k3 = pst[r]; k3 < pst[r + 1]; k3++) s += ye[k3] * Tb[k3]; aP[r] = s; }
            if (phv) {
              var TF2 = tabsF[off] || (tabsF[off] = table(BF, EF, off));
              for (r = 0; r <= PP; r++) { s = 0; for (k3 = pf[r]; k3 < pf[r + 1]; k3++) s += yf[k3] * TF2[k3]; aP[r] += s; }
            }
            var a0 = acc2[pp] - base(sc * (to - tcen));
            for (; f <= NF && (tf = T * f / NF) <= tn; f++) {
              if (f >= fLo + R) throw new Error("The frames ran ahead of the fronts.");
              var tau = sc * (tf - tcen);
              slot = f % R; RU[slot][pp] = a0 + base(tau); RV[slot][pp] = sc * slope(tau); cnt[slot]++;
            }
            fnext[pp] = f;
            acc2[pp] = a0 + base(sc * (tn - tcen));
            phi2[pp] = tn;
          }
        },
        /* the outflow of a tent at an absorbing edge, shared among the frames
           by how much of each point's time cell falls before each */
        loss: function (Lt, y, phv, tcen) {
          var n = Lt.n, G = Lt.G, GF = phv ? Lt.GF : null, r, k3 = NF / T;
          for (var q2 = 0; q2 < n; q2++) {
            var s = 0, o = q2 * nb;
            for (r = 0; r < nb; r++) s += G[o + r] * y[r];
            if (GF) { var o2 = q2 * nF; for (r = 0; r < nF; r++) s += GF[o2 + r] * phv[r]; }
            var ta = (tcen + Lt.lo[q2] / sc) * k3, tb = (tcen + Lt.hi[q2] / sc) * k3, m = s * s, f = Math.max(fLo, Math.ceil(ta - 1e-9));
            /* in frame units: frame f takes what falls in (f - 1, f] */
            for (; f <= NF; f++) {
              if (f >= fLo + R) throw new Error("The frames ran ahead of the fronts.");
              var part = tb - ta > 1e-12 ? (Math.min(tb, f) - Math.max(ta, f - 1)) / (tb - ta) : 1;
              if (part > 0) RL[f % R] += m * part;
              if (f >= tb) break;
            }
          }
        },
        /* the frames that every point has passed, below the lowest front mf */
        flush: function (mf, last) {
          while (fLo <= NF) {
            var slot = fLo % R;
            if (!last && (cnt[slot] < np2 || T * fLo / NF > mf)) break;
            Lsum += RL[slot];
            emit(fLo, RU[slot], RV[slot]);
            cnt[slot] = 0; RL[slot] = 0; fLo++;
          }
        },
        done: function () { return fLo > NF; }
      };
      return self;
    }
    var fronts = [0, 0, 0], frInfo = FR ? { fs: FR.fs, n: FR.n, ring: FR.R, terms: FR.terms } : null;
    if (FR) FR.start();
    var tPre = now() - t0;
    var X3 = new Float64Array(3 * nb), y = new Float64Array(nb), rhs = new Float64Array(nb), PF = BF ? new Float64Array(4 * nF) : null;
    var ntent = 0, nev = 0, nForced = 0, nSkip = 0, done = 0, kph = 0, li = 0, cur = null, run0 = now(), tIn = 0, tOut = 0, eOut = 0, eTop = 0, lastPh = false, en = null, tFr = 0;
    function quad(Mq, z) { var sq = 0; for (var r = 0; r < nb; r++) { var t = 0, ro = r * nb; for (var q = 0; q < nb; q++) t += Mq[ro + q] * z[q]; sq += z[r] * t; } return sq; }
    function tent(ph, v, sh, steady, tcen) {
      var vi = v % NX, vj = (v - vi) / NX, ng = sh.ng, m3 = ng * nb, r, q, g, M;
      for (g = 0; g < ng; g++) {
        var bw = sh.below[g];
        if (bw === null) { fit(pb.u0, w0, X0 + vi * hx, Y0 + vj * hy, hs, cfit); X3.set(cfit, g * nb); }
        else { var w = vid(vi + bw[0], vj + bw[1]); X3.set(cf.subarray(w * nb, w * nb + nb), g * nb); }
      }
      /* the forcing: its own fit, and the particular parts of the tents below */
      var forced = false, own = false;
      if (BF) {
        own = fitF(pb.f, X0 + vi * hx, Y0 + vj * hy, tcen, hs, c, sh.tlo, sh.thi, fthr, phiOwn) > fthr;
        for (q = 0; q < (ng + 1) * nF; q++) PF[q] = 0;
        for (g = 0; g < ng; g++) {
          var bw2 = sh.below[g];
          if (bw2 === null) continue;
          var w2 = vid(vi + bw2[0], vj + bw2[1]);
          if (hasF[w2]) { PF.set(cF.subarray(w2 * nF, w2 * nF + nF), g * nF); forced = true; }
        }
        if (own) { PF.set(phiOwn, ng * nF); forced = true; }
      }
      /* nothing comes in and nothing drives it: the tent stays at rest */
      var inBig = 0;
      for (q = 0; q < m3; q++) { var aq = Math.abs(X3[q]); if (aq > inBig) inBig = aq; }
      var lst = byV[v], dt = (ph[2] - ph[1]) * d, e, id2, p2, tn, to;
      if (!forced && !(inBig > 1e-11 * scale)) {
        for (r = 0; r < nb; r++) cf[v * nb + r] = 0;
        if (BF) hasF[v] = 0;
        if (keepV && keepV[v]) { slots[v][raise[v]] = -1; if (BF) fslots[v][raise[v]] = -1; }
        raise[v]++; nSkip++;
        if (lst) for (e = 0; e < lst.length; e++) {
          id2 = lst[e]; p2 = (id2 - id2 % 3) / 3; tn = phi[p2] + dt * plam[id2];
          while (nextk[p2] < NC && tc[nextk[p2]] <= tn) { out[nextk[p2]][p2] = acc[p2]; nextk[p2]++; }
          phi[p2] = tn;
        }
        if (FR) { var tr = now(); FR.tent(v, null, null, dt, tcen, true); tFr += now() - tr; }
        return;
      }
      /* a shape is assembled only if it should fit in the slice, or the slice
         has just begun; else the tent waits for the next (nothing has changed) */
      if (!sh.M) { var tq = now(); if (tq - tIn > 2 && tOut - tq < (nShapes ? tAsm / nShapes : 10)) return false; matrices(sh); }
      M = sh.M;
      if (sh.pre) {
        var TT = M.TT;
        for (r = 0; r < nb; r++) { var s4 = 0, ro = r * m3; for (q = 0; q < m3; q++) s4 += TT[ro + q] * X3[q]; y[r] = s4; }
        if (forced) {
          var TF = M.TF, wf = (ng + 1) * nF;
          for (r = 0; r < nb; r++) { var s5 = 0, rf = r * wf; for (q = 0; q < wf; q++) s5 += TF[rf + q] * PF[q]; y[r] += s5; }
        }
      } else {
        for (r = 0; r < nb; r++) rhs[r] = 0;
        for (g = 0; g < ng; g++) {
          var Bg = M.Bm[g], xo = g * nb;
          for (r = 0; r < nb; r++) { var s6 = 0, rb = r * nb; for (q = 0; q < nb; q++) s6 += Bg[rb + q] * X3[xo + q]; rhs[r] += s6; }
          if (forced && M.Gf[g]) { var Gg = M.Gf[g], fo = g * nF; for (r = 0; r < nb; r++) { var s7 = 0, rg = r * nF; for (q = 0; q < nF; q++) s7 += Gg[rg + q] * PF[fo + q]; rhs[r] += s7; } }
        }
        if (forced) { var Hf = M.Hf, ho = ng * nF; for (r = 0; r < nb; r++) { var s8 = 0, rh = r * nF; for (q = 0; q < nF; q++) s8 += Hf[rh + q] * PF[ho + q]; rhs[r] += s8; } }
        M.solve(rhs);
        y.set(rhs);
      }
      for (r = 0; r < nb; r++) if (!isFinite(y[r])) throw new Error("The Trefftz solve broke down.");
      if (M.Lq) eOut += 0.5 * quad(M.Lq, y);
      if (lastPh) eTop += 0.5 * quad(M.Et, y);
      if (BF) { hasF[v] = own ? 1 : 0; if (own) cF.set(phiOwn, v * nF); }
      if (forced) nForced++;
      cf.set(y, v * nb); ntent++;
      for (r = 0; r < nb; r++) { var ay = Math.abs(y[r]); if (ay > scale) scale = ay; }
      if (keepV && keepV[v]) {
        slots[v][raise[v]] = store(y, nb, false);
        if (BF) fslots[v][raise[v]] = own ? store(phiOwn, nF, true) : -1;
      }
      raise[v]++;
      var phv = BF && own ? phiOwn : null;
      if (FR) { var tf2 = now(); FR.tent(v, y, phv, dt, tcen, false); if (M.lat) FR.loss(M.lat, y, phv, tcen); tFr += now() - tf2; }
      if (lst) for (e = 0; e < lst.length; e++) {
        id2 = lst[e]; p2 = (id2 - id2 % 3) / 3; to = phi[p2]; tn = to + dt * plam[id2];
        var xi = pxi[id2], eta = peta[id2], s3 = 0;
        while (nextk[p2] < NC && tc[nextk[p2]] <= tn) {
          out[nextk[p2]][p2] = acc[p2] + change(xi, eta, c * (tc[nextk[p2]] - tcen) / hs, c * (to - tcen) / hs, y, phv); nextk[p2]++; nev++;
        }
        if (steady) {
          var od = id2 * nb; for (r = 0; r < nb; r++) s3 += Dst[od + r] * y[r];
          if (phv) { var of = id2 * nF; for (r = 0; r < nF; r++) s3 += DFst[of + r] * phv[r]; }
        } else s3 = change(xi, eta, c * (tn - tcen) / hs, c * (to - tcen) / hs, y, phv);
        acc[p2] += s3; phi[p2] = tn;
      }
    }
    var S = {
      d: d, delta: delta, nph: nph, total: total,
      progress: function () { return total ? done / total : 1; },
      advance: function (deadline) {
        tIn = now(); tOut = deadline;
        while (kph < nph) {
          var ph = phase(kph), L = lists[ph[0]], steady = kph >= 6, tcen = ph[3] * d;
          lastPh = kph === nph - 1;
          if (li === 0) { cur = new Array(classes.length); if (kph >= 6) release(kph); }
          while (li < L.length) {
            var v = L[li], sh = cur[cls[v]], n0 = nShapes;
            if (!sh) { sh = cur[cls[v]] = shapeFor(kph, cls[v]); sh.seen = kph; }
            if (tent(ph, v, sh, steady, tcen) === false) return false;
            li++; done++;
            /* a new shape takes milliseconds to assemble: look at the clock after each */
            if (((li & 31) === 0 || nShapes !== n0) && now() > deadline) return false;
          }
          li = 0; kph++;
          /* the frames below the lowest front are complete */
          if (FR) { var tl = now(); fronts[ph[0]] = ph[2]; FR.flush(Math.min(fronts[0], fronts[1], fronts[2]) * d, kph >= nph); tFr += now() - tl; }
          if (now() > deadline) return kph >= nph;
        }
        return true;
      },
      framesDone: function () { return !FR || FR.done(); },
      frameInfo: function () { return frInfo; },
      /* the energy of the data, in slices; true once done. Without a source
         the exact solution keeps the energy on every later front, less what
         leaves through an absorbing edge, so lost() is what the scheme has
         damped: the measure of its error where the polynomials fit the
         solution worst, at a corner where the edge turns inward. The last
         phase raises one color and each triangle has one node of it, so the
         tops of its tents make the whole last front (eTop). */
      energy: function (deadline) {
        var cl0 = phase(nph - 1)[0], ep = 1e-5 * hs;
        if (!en) en = { v: 0, E0: 0 };
        while (en.v < Nv) {
          var v = en.v++, vi = v % NX, vj = (v - vi) / NX;
          if (cls[v] < 0 || col3(vi, vj) !== cl0) continue;
          var cl = classes[cls[v]], xv = X0 + vi * hx, yv = Y0 + vj * hy;
          for (var kk = 0; kk < 6; kk++) {
            if (!cl.ins[kk]) continue;
            var a = TRI[kk][0], b = TRI[kk][1], R = cl.ins[kk] === 2 ? cl.rules[kk] : null;
            for (var part = 0; part < 2; part++) {
              var rule = part === 0 ? (!R || R.sub ? triRule([0, 0], [a[0] * rx, a[1] * ry], [b[0] * rx, b[1] * ry], Q) : null) : R ? R.area : null;
              if (!rule) continue;
              var sg = part === 1 && R.sub ? -1 : 1;
              for (var q = 0; q < rule.length; q += 3) {
                var X = xv + hs * rule[q], Y = yv + hs * rule[q + 1];
                var gx = (pb.u0(X + ep, Y) - pb.u0(X - ep, Y)) / 2e-5, gy = (pb.u0(X, Y + ep) - pb.u0(X, Y - ep)) / 2e-5, wv = pb.v0 ? hs / c * pb.v0(X, Y) : 0;
                en.E0 += sg * rule[q + 2] * 0.5 * (wv * wv + gx * gx + gy * gy);
              }
            }
          }
          if (now() > deadline) return en.v >= Nv;
        }
        return true;
      },
      lost: function () { return en && en.E0 > 0 ? (en.E0 - eTop - eOut) / en.E0 : NaN; },
      /* once the run and the energy are done, at() needs only the history:
         the shapes' matrices and the fronts go (they are most of the memory) */
      free: function () {
        live.forEach(function (sh) { sh.M = null; });
        live = []; shapes = {}; byPhase = {}; cache = {}; cur = null; lists = null; classes = null; cls = null; count = null; dom = null;
        cf = cF = hasF = Dst = DFst = X3 = PF = null; plam = pxi = peta = phi = acc = nextk = byV = null; FR = null;
      },
      energyDone: function () { return en ? en.v / Nv : 0; },
      result: function () {
        var mU = fit.mis, mF = fitF ? fitF.mis : [0, 0];
        return { vals: out, info: { Q: Q, h: hs, nx: nx, ny: ny, delta: delta, d: d, nb: nb, nF: nF, classes: classes.length, shapes: nShapes, pre: nPre, reg: nReg,
          tents: ntent, skipped: nSkip, forced: nForced, events: nev, misU: mU[1] > 0 ? Math.sqrt(mU[0] / mU[1]) : 0, misV: mU[3] > 0 ? Math.sqrt(mU[2] / mU[3]) : 0,
          misF: mF[1] > 0 ? Math.sqrt(mF[0] / mF[1]) : 0, msPre: tPre, msAsm: tAsm, msRun: now() - run0, stored: (nslot * nb + nfslot * nF) * 4, phases: nph, eOut: eOut,
          fs: frInfo ? frInfo.fs : 0, points: frInfo ? frInfo.n : 0, terms: frInfo ? frInfo.terms : 0, msFrames: tFr } };
      },
      /* u at (x, y) at the times ts (ascending), from the stored tents */
      at: function (x, y, ts) {
        if (!keepV) return null;
        var loc = locate(x, y), outv = new Float64Array(ts.length), q, a;
        for (q = 0; q < 3; q++) if (!keepV[loc[q].v]) return null;
        var byC = [null, null, null], yv = new Float64Array(nb), fv = BF ? new Float64Array(nF) : null, rc = [0, 0, 0], ph0 = 0, ac = pb.u0(x, y), kq = 0;
        for (q = 0; q < 3; q++) byC[loc[q].col] = loc[q];
        while (kq < ts.length && !(ts[kq] > 0)) outv[kq++] = ac;
        for (var kk = 0; kk < nph && kq < ts.length; kk++) {
          var ph = phase(kk), L3 = byC[ph[0]], tcen = ph[3] * d, tn = ph0 + (ph[2] - ph[1]) * d * L3.lam, r0 = rc[ph[0]]++;
          var sl = slots[L3.v][r0];
          if (sl < 0) { while (kq < ts.length && ts[kq] <= tn) outv[kq++] = ac; ph0 = tn; continue; }
          fetch(sl, nb, false, yv);
          var fsl = BF ? fslots[L3.v][r0] : -1, phv = fsl >= 0 ? fetch(fsl, nF, true, fv) : null;
          while (kq < ts.length && ts[kq] <= tn) { outv[kq] = ac + change(L3.xi, L3.eta, c * (ts[kq] - tcen) / hs, c * (ph0 - tcen) / hs, yv, phv); kq++; }
          ac += change(L3.xi, L3.eta, c * (tn - tcen) / hs, c * (ph0 - tcen) / hs, yv, phv);
          ph0 = tn;
        }
        for (a = kq; a < ts.length; a++) outv[a] = ac;
        return outv;
      }
    };
    return S;
  }

  /* ===================================================================
     The plan: the degree and the grid from how well the data are resolved,
     and the cost
     =================================================================== */
  /* the root mean square misfit of g on node patches of half side h over
     the box, relative to the size of g there, a row of patches at a time:
     acc = {jj, sE, sU} carries the sums between calls; true once done */
  function misfitRows(gfun, Q, h, box, inside, stride, acc, deadline) {
    var ng = Q + 6, gq = gauss(ng), L = [], i, j, m, n, Q1 = Q + 1;
    for (i = 0; i < ng; i++) L.push(legDer(Q, 0, gq.x[i], new Float64Array(Q1)));
    var V = new Float64Array(ng * ng), tmp = new Float64Array(ng * Q1);
    var x0 = box[0] - h, y0 = box[2] - h, nx = Math.ceil((box[1] - box[0]) / h) + 2, ny = Math.ceil((box[3] - box[2]) / h) + 2;
    while (acc.jj <= ny) {
      var jj = acc.jj;
      for (var ii = (jj / stride) % 2 ? 0 : stride >> 1; ii <= nx; ii += stride) {
        var xv = x0 + ii * h, yv = y0 + jj * h, nu = 0, pr = 0;
        if (inside && !inside(xv, yv)) continue;
        for (i = 0; i < ng; i++) for (j = 0; j < ng; j++) { var val = gfun(xv + h * gq.x[i], yv + h * gq.x[j]); V[i * ng + j] = val; nu += gq.w[i] * gq.w[j] * val * val; }
        if (!isFinite(nu)) { acc.bad = true; return true; }
        if (!(nu > 0)) continue;
        for (i = 0; i < ng; i++) for (n = 0; n <= Q; n++) { var s = 0; for (j = 0; j < ng; j++) s += gq.w[j] * V[i * ng + j] * L[j][n]; tmp[i * Q1 + n] = s; }
        for (m = 0; m <= Q; m++) for (n = 0; m + n <= Q; n++) { var s2 = 0; for (i = 0; i < ng; i++) s2 += gq.w[i] * tmp[i * Q1 + n] * L[i][m]; pr += s2 * s2 * (2 * m + 1) * (2 * n + 1) / 4; }
        acc.sE += Math.max(0, nu - pr); acc.sU += nu;
      }
      acc.jj += stride;
      if (now() > deadline) return acc.jj > ny;
    }
    return true;
  }
  function misfitOf(acc) { return acc.bad ? Infinity : acc.sU > 0 ? Math.sqrt(acc.sE / acc.sU) : 0; }
  function misfitOn(gfun, Q, h, box, inside, stride) {
    var acc = { jj: 0, sE: 0, sU: 0 };
    misfitRows(gfun, Q, h, box, inside, stride || 1, acc, Infinity);
    return misfitOf(acc);
  }
  /* time per tent, per shape and per check point, in ms, from runs in a browser engine;
     the frames take about 1.6 ns per term of their tables, per point and phase */
  var COST = { 7: { tent: 0.032, shape: 7.5, point: 0.06, terms: 187, termsF: 112 }, 9: { tent: 0.048, shape: 22, point: 0.14, terms: 359, termsF: 300 } };
  /* the plan, in slices: step(deadline) is true once result() is ready */
  function planner(pb, opt) {
    var sh = pb.sh, edge = pb.edge, c = pb.c, T = pb.T, bx = sh.box, space = edge === "space";
    var aligned = space || sh.kind === "rect", Q = opt.Q || (aligned ? 9 : 7), D = Math.max(bx[1] - bx[0], bx[3] - bx[2]);
    var Aa = space ? (bx[1] - bx[0] + c * T) * (bx[3] - bx[2] + c * T) : sh.A || (bx[1] - bx[0]) * (bx[3] - bx[2]), Pm = space ? 0 : sh.P || 2 * (bx[1] - bx[0] + bx[3] - bx[2]);
    var hh = 0, inside = space ? null : function (x, y) { return sh.s(x, y) > -1.5 * hh; };
    var budget = opt.budget || 12000, delta = 0.9 / Math.sqrt(5), tol = opt.tol || 1e-5, best = null;
    /* where the edge turns inward the corner holds the error near 1e-3 or more
       (see below), and a finer grid only costs time */
    if (opt.corner) tol = Math.max(tol, 1e-4);
    var w0 = pb.v0 ? function (x, y) { return hh / c * pb.v0(x, y); } : null;
    var fts = [], k;
    if (pb.f) for (k = 0; k < 5; k++) fts.push(T * (k + 0.5) / 5);
    var cands = opt.h ? [opt.h] : [];
    /* steps of 9% in the spacing, about 30% in the work */
    if (!opt.h) for (var n = 10; n <= 160; n = Math.ceil(n * 1.09)) cands.push(D / n);
    var ci = 0, cand = null, tasks = null, ti = 0, acc = null, out = null;
    function fAt(t) { return function (x, y) { return pb.f(x, y, t); }; }
    /* the next candidate: its cost, and the fits to make; false to stop */
    function begin() {
      if (ci >= cands.length) return false;
      hh = cands[ci];
      var d = delta * hh / c, raises = T / (3 * d) + 1.5;
      var nodes = space ? (bx[1] - bx[0] + c * T + 4 * hh) * (bx[3] - bx[2] + c * T + 4 * hh) / (hh * hh) : Aa / (hh * hh) + 1.5 * Pm / hh;
      var tents = nodes * raises, shapes = aligned ? 12 : 2.6 * Pm / hh;
      var C = COST[Q === 9 ? 9 : 7], ms = tents * C.tent + shapes * C.shape + pb.px.length * C.point, FO = opt.frames;
      if (opt.corner && pb.f) ms *= 1.35;
      if (FO) {
        /* the frames: points of the sub-lattice, each met once a phase; a source acts in only some tents */
        var fsz = Math.max(1, Math.ceil(hh / FO.d - 1e-9)), dxf = hh / fsz, fb = FO.box;
        var pts = (fb ? (fb[1] - fb[0]) * (fb[3] - fb[2]) : Aa + Pm * dxf) / (dxf * dxf);
        ms += pts * ((T / d + 4.5) * (5e-5 + 1.6e-6 * (C.terms + (pb.f ? 0.5 * C.termsF : 0))) + 1.5e-5 * FO.NF);
      }
      if (ms > budget && best) return false;
      cand = { Q: Q, h: hh, est: 0, ms: ms, tents: tents, misU: 0, misV: 0, misF: 0 };
      /* the misfit of the data, and of the source at a few times, on node patches */
      tasks = [[pb.u0, Q, 1, 0]];
      if (w0) tasks.push([w0, Q, 1, 1]);
      for (var q = 0; q < fts.length; q++) tasks.push([fAt(fts[q]), Q - 2, 2, 2]);
      ti = 0; acc = null;
      return true;
    }
    function finish() {
      if (!best) return { off: "There is nothing to solve." };
      if (!isFinite(best.est)) return { off: "The data have no finite value in places." };
      if (best.ms > 2.5 * budget) return { off: "Trefftz would need about " + Math.round(best.ms / 1000) + " s here, too long to wait for.", ms: best.ms };
      if (best.est > 0.03) return { off: "The data change too fast for Trefftz in the time it is given: on the finest grid it can afford, " + (best.est < 1 ? "its error would be about " + Math.round(100 * best.est) + "%." : "its polynomials could not follow them."), est: best.est };
      if (best.ms > budget) best.slow = true;
      return best;
    }
    return {
      step: function (deadline) {
        while (!out) {
          if (!tasks && !begin()) { out = finish(); break; }
          while (ti < tasks.length) {
            var tk = tasks[ti];
            if (!acc) acc = { jj: 0, sE: 0, sU: 0 };
            if (!misfitRows(tk[0], tk[1], hh, bx, inside, tk[2], acc, deadline)) return false;
            var mv = misfitOf(acc);
            if (tk[3] === 0) cand.misU = mv; else if (tk[3] === 1) cand.misV = mv; else cand.misF = Math.max(cand.misF, mv);
            acc = null; ti++;
          }
          cand.est = 10 * Math.sqrt(cand.misU * cand.misU + cand.misV * cand.misV) + (pb.f ? 0.3 * cand.misF : 0);
          tasks = null; ci++;
          if (cand.ms > budget) { if (!best) best = cand; out = finish(); break; }
          best = cand;
          if (cand.est <= tol || !isFinite(cand.est)) { out = finish(); break; }
          if (now() > deadline) return false;
        }
        return true;
      },
      result: function () { return out; }
    };
  }
  function plan(pb, opt) { var p = planner(pb, opt); p.step(Infinity); return p.result(); }

  /* ===================================================================
     The job
     =================================================================== */
  TZ.wave2d = function (pb, opt) {
    opt = opt || {};
    var sh = pb.sh, edge = pb.edge, space = edge === "space", c = pb.c, T = pb.T, t0 = now();
    function offJob(why) { return { plan: { off: why }, done: true, vals: null, info: null, at: null, advance: function () { return true; }, progress: function () { return 1; } }; }
    if (!(c > 0) || !(T > 0)) return offJob("Needs a positive wave speed and run time.");
    /* the size of the source, for the test of where it acts */
    var fScale = 0;
    if (pb.f) {
      var bx = sh.box;
      for (var k = 0; k <= 8; k++) for (var j = 0; j <= 24; j++) for (var i = 0; i <= 24; i++) {
        var fv = Math.abs(pb.f(bx[0] + (bx[1] - bx[0]) * i / 24, bx[2] + (bx[3] - bx[2]) * j / 24, T * k / 8));
        if (fv > fScale) fScale = fv;
      }
      if (!isFinite(fScale)) return offJob("The source has no finite value in places.");
    }
    var job = { plan: null, done: false, solved: false, vals: null, info: null, at: null, lowerVals: null }, S = null, S2 = null, stage = -1, dom = null, P = null, R1 = null, PL = null, ms = [0, 0, 0];
    /* where the edge turns inward at a corner the solution is singular and the
       misfit of the data says nothing of the error. Without a source the
       energy the scheme lost measures it; with one, a second solve two
       degrees lower, which opt.lower asks for in any case */
    var corner = !!opt.corner && !space && !!pb.f, wantS2 = corner || !!opt.lower;
    job.progress = function () {
      if (job.done) return 1;
      if (!S) return 0;
      return 0.05 + (wantS2 ? 0.65 : pb.f ? 0.95 : 0.88) * S.progress() + (!pb.f && stage >= 3 ? 0.07 * S.energyDone() : 0) + (S2 ? 0.23 * S2.progress() : 0);
    };
    function relDiff(A, Bv) {
      var big = 0, worst = 0, i, p;
      for (i = 0; i < Bv.length; i++) { var s = 0, e = 0; for (p = 0; p < Bv[i].length; p++) { s += Bv[i][p] * Bv[i][p]; e += (A[i][p] - Bv[i][p]) * (A[i][p] - Bv[i][p]); } big = Math.max(big, Math.sqrt(s)); worst = Math.max(worst, Math.sqrt(e)); }
      return big > 0 ? worst / big : 0;
    }
    /* advance(deadline): work until then; true once done or off (plan.off says why) */
    job.advance = function (deadline) {
      if (job.done) return true;
      var tIn = now();
      /* the grid and the setup each take a slice of their own */
      function used() { return now() - tIn > 4; }
      if (stage === -1) {
        if (!PL) PL = planner(pb, opt);
        if (!PL.step(deadline)) return false;
        P = job.plan = PL.result(); ms[0] = now() - t0;
        if (P.off) { job.done = true; return true; }
        stage = 0;
        if (now() > deadline) return false;
      }
      if (stage === 0) {
        var ta = now();
        if (!dom) {
          if (used()) return false;
          if (sh.kind === "rect" && !space) dom = rectDomain(sh.a, sh.b, P.h, edge, 0, 0);
          else if (space) dom = freeDomain(sh.box, c, T, P.h);
          else dom = cutDomain(sh, P.h, edge, P.Q);
        }
        /* a curved edge cuts the triangles near it, in slices */
        var fin = !dom.step || dom.step(deadline);
        ms[1] += now() - ta;
        if (!fin) return false;
        if (dom.problems.length) {
          var pr = dom.problems[0];
          throw new Error("the edge turns too tightly for the grid near (" + K.fmt(pr[0], 2) + ", " + K.fmt(pr[1], 2) + ")");
        }
        stage = 1;
        if (now() > deadline) return false;
      }
      if (stage === 1) {
        if (used()) return false;
        var tb = now();
        S = solver(dom, { Q: P.Q, c: c, T: T, u0: pb.u0, v0: pb.v0, f: pb.f, fScale: fScale, px: pb.px, py: pb.py, times: pb.times,
          keep: opt.keep === false ? null : (opt.keepBox || sh.box), frames: opt.frames || null, bounded: !space });
        ms[2] = now() - tb; stage = 2;
        /* the size of the run, known before it starts */
        job.tents = S.total; job.phases = S.nph; job.step = S.d;
        if (now() > deadline) return false;
      }
      if (stage === 2) {
        if (!S.advance(deadline)) return false;
        R1 = S.result(); stage = 3;
        /* the frames are all drawn: the values at the check points are final */
        job.vals = R1.vals; job.info = R1.info; job.solved = true;
        if (now() > deadline) return false;
      }
      if (stage === 3) {
        if (!pb.f && !S.energy(deadline)) return false;
        stage = 4;
        if (!pb.f) job.info.lost = S.lost();
        if (now() > deadline) return false;
      }
      if (wantS2 && !S2) {
        if (used()) return false;
        S2 = solver(dom, { Q: P.Q - 2, c: c, T: T, u0: pb.u0, v0: pb.v0, f: pb.f, fScale: fScale, px: pb.px, py: pb.py, times: pb.times, keep: null });
        if (now() > deadline) return false;
      }
      if (S2 && !S2.advance(deadline)) return false;
      job.info.ms = now() - t0;
      job.info.msPlan = ms[0]; job.info.msDomain = ms[1]; job.info.msSetup = ms[2];
      /* the error: from how well the polynomials fit the data and the source,
         or from the energy lost (an error of a damps about a fraction 2a/1.7
         of the energy, from runs against finite differences on N = 320) */
      var lost = pb.f ? NaN : S.lost(), I = job.info, eFit = 10 * Math.sqrt(I.misU * I.misU + I.misV * I.misV) + 0.06 * I.misF, eLost = isFinite(lost) ? 1.7 * Math.abs(lost) : 0;
      I.lost = lost; I.est = Math.max(eFit, eLost); I.by = eLost > eFit ? (opt.corner ? "corner" : "energy") : "data";
      /* the two degrees differ by about a sixth of the error at a free or
         absorbing edge, and by about all of it at a rigid one (runs against
         finite differences on N = 320) */
      if (S2) {
        job.lowerVals = S2.result().vals;
        I.lower = relDiff(job.lowerVals, R1.vals); I.lowerQ = P.Q - 2;
        var eCorner = (edge === "rigid" ? 1 : 6) * I.lower;
        if (corner && eCorner > I.est) { I.est = eCorner; I.by = "corner"; }
      }
      S.free(); S2 = null; dom = null; PL = null;
      job.at = S.at; job.done = true;
      return true;
    };
    return job;
  };
  TZ.wave2d.internals = { basis: basis, evalAt: evalAt, cutGrid: cutGrid, rectDomain: rectDomain, freeDomain: freeDomain, cutDomain: cutDomain, solver: solver, plan: plan, planner: planner, misfitOn: misfitOn };

})(typeof window !== "undefined" ? window : globalThis);

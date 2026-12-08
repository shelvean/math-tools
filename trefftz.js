/* trefftz.js: space-time Trefftz solvers, used as optional benchmarks of
   high accuracy. Load after toolkit.js.

   K.trefftz.heat(problem, options)   u_t = kappa u_xx + q(x, t) on 0 < x < L
   K.trefftz.wave(problem, options)   u_tt = c^2 u_xx + f(x, t) on 0 < x < L

   In a Trefftz method every local basis function solves the equation
   exactly. For heat these are caloric polynomials on space-time elements,
   joined by upwind fluxes in time and symmetric interior penalties in
   space: stable for every time step, with an error that falls quickly as
   the degree p grows; the singular parts of rough data are taken out in
   closed form. For waves the Trefftz functions are exactly F(x - ct) +
   G(x + ct): they are carried along the characteristics without error, and
   the force enters on slabs that follow the characteristics. A source
   enters through particular solutions built element by element.

   Both return an object with
     at(x, t)            the solution at one point
     row(xs, t, out)     the solution at the points xs at time t
     info                the mesh, the degree and the cost
   Runs under Node for testing. See docs/TOOLKIT.md. */
(function (G) {
  "use strict";
  var K = G.K;
  if (!K || !K.num) throw new Error("trefftz.js needs toolkit.js");
  var num = K.num;
  var TZ = K.trefftz = {};
  var now = typeof performance !== "undefined" ? function () { return performance.now(); } : function () { return Date.now(); };

  /* ===================================================================
     Small dense linear algebra
     =================================================================== */
  /* LU with partial pivoting of an n by n row-major matrix, in place */
  function luFactor(A, n) {
    var piv = new Int32Array(n), i, j, k;
    for (k = 0; k < n; k++) {
      var p = k, big = Math.abs(A[k * n + k]);
      for (i = k + 1; i < n; i++) { var v = Math.abs(A[i * n + k]); if (v > big) { big = v; p = i; } }
      piv[k] = p;
      if (p !== k) for (j = 0; j < n; j++) { var t = A[k * n + j]; A[k * n + j] = A[p * n + j]; A[p * n + j] = t; }
      var d = A[k * n + k];
      if (!(d !== 0 && isFinite(d))) throw new Error("trefftz: singular block");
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
  /* a block tridiagonal matrix (blocks m by m, nb block rows) factored once:
     D[e] on the diagonal, Lo[e] in row e and column e - 1, Up[e] in row e
     and column e + 1. solve(b) overwrites the list of block vectors b. */
  function blockTri(D, Lo, Up, nb, m) {
    var LU = [], piv = [], Gm = [], e, i, j, k, col = new Float64Array(m);
    for (e = 0; e < nb; e++) {
      var De = Float64Array.from(D[e]);
      if (e > 0) {
        var Le = Lo[e], Gp = Gm[e - 1];
        for (i = 0; i < m; i++) for (j = 0; j < m; j++) {
          var s = 0;
          for (k = 0; k < m; k++) s += Le[i * m + k] * Gp[k * m + j];
          De[i * m + j] -= s;
        }
      }
      piv[e] = luFactor(De, m); LU[e] = De;
      if (e < nb - 1) {
        var Ge = new Float64Array(m * m);
        for (j = 0; j < m; j++) {
          for (i = 0; i < m; i++) col[i] = Up[e][i * m + j];
          luSolve(De, piv[e], m, col);
          for (i = 0; i < m; i++) Ge[i * m + j] = col[i];
        }
        Gm[e] = Ge;
      }
    }
    return {
      solve: function (b) {
        var e, i, k, t = new Float64Array(m);
        for (e = 0; e < nb; e++) {
          var z = b[e];
          if (e > 0) {
            var Le = Lo[e], zp = b[e - 1];
            for (i = 0; i < m; i++) { var s = 0; for (k = 0; k < m; k++) s += Le[i * m + k] * zp[k]; z[i] -= s; }
          }
          luSolve(LU[e], piv[e], m, z);
        }
        for (e = nb - 2; e >= 0; e--) {
          var x = b[e], xn = b[e + 1], Ge = Gm[e];
          for (i = 0; i < m; i++) { var s2 = 0; for (k = 0; k < m; k++) s2 += Ge[i * m + k] * xn[k]; t[i] = s2; }
          for (i = 0; i < m; i++) x[i] -= t[i];
        }
        return b;
      }
    };
  }
  /* orthonormal columns spanning the given columns (Householder QR) */
  function orthonormalize(cols, n) {
    var c = cols.length, A = cols.map(function (v) { return Float64Array.from(v); }), vs = [], i, j, k;
    for (k = 0; k < c; k++) {
      var a = A[k], nrm = 0;
      for (i = k; i < n; i++) nrm += a[i] * a[i];
      nrm = Math.sqrt(nrm);
      var v = new Float64Array(n), alpha = a[k] > 0 ? -nrm : nrm;
      for (i = k; i < n; i++) v[i] = a[i];
      v[k] -= alpha;
      var vn = 0;
      for (i = k; i < n; i++) vn += v[i] * v[i];
      vs.push({ v: v, vn: vn });
      if (vn === 0) continue;
      for (j = k; j < c; j++) {
        var d = 0, aj = A[j];
        for (i = k; i < n; i++) d += v[i] * aj[i];
        var f = 2 * d / vn;
        for (i = k; i < n; i++) aj[i] -= f * v[i];
      }
    }
    var Q = [];
    for (j = 0; j < c; j++) {
      var q = new Float64Array(n);
      q[j] = 1;
      for (k = c - 1; k >= 0; k--) {
        var hv = vs[k];
        if (hv.vn === 0) continue;
        var dd = 0;
        for (i = k; i < n; i++) dd += hv.v[i] * q[i];
        var ff = 2 * dd / hv.vn;
        for (i = k; i < n; i++) q[i] -= ff * hv.v[i];
      }
      Q.push(q);
    }
    return Q;
  }

  /* ===================================================================
     Legendre polynomials
     =================================================================== */
  /* P_0..P_n at x (unnormalized), and their derivatives */
  function legP(n, x, P) {
    P[0] = 1;
    if (n > 0) P[1] = x;
    for (var l = 1; l < n; l++) P[l + 1] = ((2 * l + 1) * x * P[l] - l * P[l - 1]) / (l + 1);
    return P;
  }
  function legD(n, P, D) {
    D[0] = 0;
    if (n > 0) D[1] = 1;
    for (var l = 1; l < n; l++) D[l + 1] = D[l - 1] + (2 * l + 1) * P[l];
    return D;
  }
  /* sqrt(l + 1/2): P^_l = sqrt(l + 1/2) P_l is orthonormal on [-1, 1] */
  function normLeg(n) { var a = new Float64Array(n + 1); for (var l = 0; l <= n; l++) a[l] = Math.sqrt(l + 0.5); return a; }
  /* derivative matrix: P_k' = sum_l D[k][l] P_l, (n+1) by (n+1) row-major */
  function legDiff(n) {
    var m = n + 1, D = new Float64Array(m * m);
    for (var k = 0; k < m; k++) for (var l = k - 1; l >= 0; l -= 2) D[k * m + l] = 2 * l + 1;
    return D;
  }
  function matMul(A, B, m) {
    var C = new Float64Array(m * m);
    for (var i = 0; i < m; i++) for (var k = 0; k < m; k++) {
      var a = A[i * m + k];
      if (a !== 0) for (var j = 0; j < m; j++) C[i * m + j] += a * B[k * m + j];
    }
    return C;
  }
  /* even powers D^0, D^2, D^4, ... of the derivative matrix */
  function evenPowers(n) {
    var m = n + 1, D = legDiff(n), D2 = matMul(D, D, m), out = [], I = new Float64Array(m * m);
    for (var i = 0; i < m; i++) I[i * m + i] = 1;
    out.push(I);
    for (var k = 1; 2 * k <= n; k++) out.push(matMul(out[k - 1], D2, m));
    return out;
  }
  /* P_j(2 s - 1) = sum_r SL[j][r] s^r (shifted Legendre in monomials) */
  function shiftedLegendre(n) {
    var SL = [];
    for (var j = 0; j <= n; j++) {
      var row = new Float64Array(j + 1);
      for (var r = 0; r <= j; r++) row[r] = ((j + r) % 2 ? -1 : 1) * binom(j, r) * binom(j + r, r);
      SL.push(row);
    }
    return SL;
  }
  function binom(n, k) { var b = 1; for (var i = 1; i <= k; i++) b = b * (n - k + i) / i; return Math.round(b); }
  var FACT = [1];
  for (var fi = 1; fi < 60; fi++) FACT[fi] = FACT[fi - 1] * fi;
  /* erfc and its repeated integrals i^n erfc to full relative precision.
     Below 1: the series of erf and the recurrence
         2n i^n erfc(z) = i^(n-2) erfc(z) - 2z i^(n-1) erfc(z).
     From 1 up: the continued fraction
         sqrt(pi) exp(z^2) erfc(z) = 1/c_0,  c_j = z + ((j+1)/2)/c_(j+1),
     whose tails also give the ratios i^n erfc / i^(n-1) erfc = 1/(2 c_n),
     so that nothing cancels. erfcx(x) = exp(x^2) erfc(x) and its slope
     g = -erfcx' = 2/sqrt(pi) - 2x erfcx(x) = 1/(sqrt(pi) c_0 c_1) come
     from the same tails. */
  var SQPI = Math.sqrt(Math.PI), TAIL = new Float64Array(4);
  function erfSeries(x) {
    var x2 = x * x, sum = x, term = x;
    for (var k = 1; k < 200; k++) { term *= 2 * x2 / (2 * k + 1); sum += term; if (term < 1e-17 * sum) break; }
    return 2 / SQPI * Math.exp(-x2) * sum;
  }
  function tails(x) {
    var c = x;
    for (var j = x >= 3 ? 40 : x >= 2 ? 70 : x >= 1.5 ? 130 : 220; j >= 1; j--) { c = x + (j / 2) / c; if (j <= 4) TAIL[j - 1] = c; }
    return TAIL;
  }
  function erfcxg(x, out) {
    if (x < 1) { var ex = Math.exp(x * x) * (1 - erfSeries(x)); out[0] = ex; out[1] = 2 / SQPI - 2 * x * ex; return out; }
    var c = tails(x);
    out[0] = 1 / (SQPI * c[0]); out[1] = 1 / (SQPI * c[0] * c[1]);
    return out;
  }
  var XG = new Float64Array(2);
  function erfc(x) {
    if (x < 0) return 2 - erfc(-x);
    if (x < 1) return 1 - erfSeries(x);
    return x > 27.3 ? 0 : Math.exp(-x * x) * erfcxg(x, XG)[0];
  }
  /* i^k erfc(z) for k = 0..n (n <= 3), z >= 0, into out */
  function ierfcs(n, z, out) {
    var k;
    if (z > 27.3) { for (k = 0; k <= n; k++) out[k] = 0; return out; }
    if (z < 1) {
      var im1 = 2 / SQPI * Math.exp(-z * z);
      out[0] = 1 - erfSeries(z);
      if (n >= 1) out[1] = (im1 - 2 * z * out[0]) / 2;
      for (k = 2; k <= n; k++) out[k] = (out[k - 2] - 2 * z * out[k - 1]) / (2 * k);
      return out;
    }
    var c = tails(z);
    out[0] = Math.exp(-z * z) / (SQPI * c[0]);
    for (k = 1; k <= n; k++) out[k] = out[k - 1] / (2 * c[k]);
    return out;
  }
  var IV = new Float64Array(4);
  /* the integral of erfc from z to infinity, for any z */
  function ierfc(z) { return z < 0 ? -2 * z + ierfcs(1, -z, IV)[1] : ierfcs(1, z, IV)[1]; }
  /* the mean of g over [z, z + s]: (erfcx(z) - erfcx(z + s)) / s */
  var G16 = null, XG2 = new Float64Array(2);
  function gmean(z, s) {
    if (s <= 0) return erfcxg(z, XG)[1];
    if (s > 1) return (erfcxg(z, XG)[0] - erfcxg(z + s, XG2)[0]) / s;
    if (!G16) G16 = num.gauss(16);
    var sum = 0;
    for (var i = 0; i < 16; i++) sum += G16.w[i] * erfcxg(z + 0.5 * s * (1 + G16.x[i]), XG)[1];
    return 0.5 * sum;
  }
  TZ.erfc = erfc; TZ.ierfc = ierfc; TZ.erfcx = function (x) { return erfcxg(x, new Float64Array(2))[0]; }; TZ.gmean = gmean; TZ.ierfcs = function (n, z) { return Array.from(ierfcs(n, z, new Float64Array(4))).slice(0, n + 1); };

  /* ===================================================================
     The heat equation
     =================================================================== */
  /* problem: { L, kappa, T, u0(x), q(x, t) or null, qDyn (false if q does
                not change in time),
                ends: [{ a, b, gamma(t), dyn }, { a, b, gamma(t), dyn }],
                jumpsU0, breaksX, breaksT: optional lists of the places where
                u0 and q jump and the times where q jumps; all are found
                when not given }
     Each end obeys a u + b du/dn = gamma(t), with the derivative out of the
     bar; dyn: false says that gamma is constant.
     options: { p: degree, 2 to 14 (default 12); elements: 12 to start with;
       S: 1, the slab length in units of h^2/kappa, h the half width of an
       element; grade: 16, rho: 0.5, the geometric slabs after a singular
       time; tol: the accuracy asked of the end data and source in time;
       maxSlabs: 6000; sourceDegree: 8; adapt, refine, kinks: false to turn
       off the slabs that follow the data, the elements that follow the
       start, or the kink functions }

     The rough parts of the data are taken out with exact singular
     solutions (below), and the rest is smooth enough for the polynomial
     method. The base mesh meets every jump and kink of u0 and every jump of
     q, and is refined where the start or the source need it. Slabs meet at
     every jump in time, shrink geometrically toward a singular time while
     the elements shrink toward the singular place (sizes near
     sqrt(kappa t)), and are halved where the end data or the source move
     faster than the slab's polynomials can follow. With p = 12 the result
     agrees with exact solutions to about 1e-12 of its size on smooth data
     and about 1e-10 on rough data; info.singular lists what was taken out. */
  TZ.heat = function (pb, o) {
    o = o || {};
    var t0 = now();
    var p = Math.max(2, Math.min(14, o.p || 12)), m = p + 1, nsT = (p >> 1) + 1;
    var L = pb.L, kap = pb.kappa, T = pb.T, q = pb.q || null, ends = pb.ends;
    var Pq = Math.min(p, o.sourceDegree || 8), Jq = (p >> 1) + 1, Rmax = Jq + (Pq >> 1) + 1, Rn = Rmax + 1;
    var nqx = p + 4, nqs = Math.max(Jq + 2, Math.ceil((Rmax + (p >> 1) + 1) / 2) + 1);
    var GX = num.gauss(nqx), GS = num.gauss(nqs), gx = GX.x, wx = GX.w, gs = GS.x, ws = GS.w;
    var nmax = p + 1, NL = normLeg(nmax + 1), A2 = evenPowers(p), mA = p + 1;
    var SL = shiftedLegendre(Jq), tol = 1e-12 * L;
    function uniq(list, lo, hi, eps) {
      var out = [];
      list.slice().sort(function (a, b) { return a - b; }).forEach(function (v) {
        if (v > lo + eps && v < hi - eps && (!out.length || v - out[out.length - 1] > eps)) out.push(v);
      });
      return out;
    }

    /* ---------- singular places and times ---------- */
    var ju = pb.jumpsU0 || num.jumps(pb.u0, 0, L);
    var jg = [0, 1].map(function (i) { return pb.ends[i].dyn === false ? [] : num.jumps(ends[i].gamma, 0, T, { n: 1500 }); });
    var jqx = q ? uniq(pb.breaksX || num.jumps(function (x) { return q(x, 0); }, 0, L), 0, L, tol) : [], jqt = [];
    if (q && pb.qDyn !== false) for (var pr = 0; pr < 8; pr++) {
      var xpr = L * (pr + 0.5) / 8;
      jqt = jqt.concat(num.jumps(function (t) { return q(xpr, t); }, 0, T, { n: 1500 }));
    }
    jqt = uniq(jqt.concat(pb.breaksT || []), 0, T, 1e-12 * T);

    /* ---------- singular caloric functions, taken out before the solve ----------
       Where the data are rough, the solution is singular at a point of the
       bottom or of a side. Each roughness below is taken out by the exact
       free-space solution of its singular part, a Trefftz function too, with
       its size read from the data; the polynomial Trefftz method then solves
       for the smooth rest, whose start, source and end data are corrected.
       With t' = t - t0, d = 2 sqrt(kappa t'), y = (x - x0)/d, r the distance
       to an end and z = r/d:
         0  a jump J of u0 at x0:               J/2 erfc(-y)
         4  a kink, u0' jumps by J at x0:       J d/2 ierfc(-y)
         3  q jumps by Q across x0 from t0:     Q t' [H(y) - 2 sgn(y) i2erfc|y|]
         1  a fixed end off by D:               D erfc(z)
         5  ... whose rate is off by D':        4 D' t' i2erfc(z)
         2  an end a u + b du/dn = gamma off by M = b F, with H = a/b:
              F sqrt(kappa t') exp(-z^2) (erfcx(z) - erfcx(z + s))/s,
              s = H sqrt(kappa t'): the cooling-end corner of Carslaw and
              Jaeger, (M/a)[erfc(z) - exp(H r + H^2 kappa t') erfc(z + s)],
              rewritten so that nothing overflows or cancels; at H = 0 it is
              F d ierfc(z)
         6  ... whose rate is off by M' = b F': (F'/kappa)(4 kappa t')^(3/2) i3erfc(z)
       Kinds 1 and 2 also start at each jump of the end data in time, and
       kind 3 at each jump of q in time. Kinds 0 to 2 remove the jumps that
       would cost the most; kinds 3 to 6 remove the corners of the next
       order, which the graded slabs would otherwise resolve only to about
       1e-7. Kind 6 is exact for a flux end and leaves a milder corner at a
       cooling end. */
    var sing = [], hx = 1e-6 * L, ht0 = 1e-6 * T, scale = 0, hd = 1e-5 * L, i;
    for (var sc = 0; sc <= 32; sc++) scale = Math.max(scale, Math.abs(pb.u0(L * sc / 32)));
    /* the size of the solution, roughly: the start, the end data by their
       effect on u, and the source by the heat it adds before it settles */
    function wEnd(en, tau) { if (en.b === 0) return 1 / en.a; var r = Math.sqrt(kap * tau); return r / (en.a * r + en.b); }
    var Tm = Math.min(T, L * L / kap), uScale = scale, st, sx;
    for (st = 0; st <= 16; st++) {
      for (sx = 0; sx < 2; sx++) uScale = Math.max(uScale, Math.abs(ends[sx].gamma(T * st / 16)) * wEnd(ends[sx], T));
      if (q) for (var sq = 0; sq <= 8; sq++) uScale = Math.max(uScale, Math.abs(q(L * sq / 8, T * st / 16)) * Tm);
    }
    if (!(uScale > 0)) uScale = 1;
    /* a singular function is folded into the polynomial solution once it is
       smooth on the elements: at t0 + 8 h^2/kappa, h the element width */
    var E0 = Math.max(2, o.elements || 12), tRel = 8 * (L / E0) * (L / E0) / kap;
    function release(f) { f.tr = f.t0 + tRel < T * (1 - 1e-9) ? f.t0 + tRel : Infinity; return f; }
    /* the limit of f at x from the side dir, from three points (error h^3) */
    function lim(f, x, dir, h) { return 3 * f(x + dir * h) - 3 * f(x + 2 * dir * h) + f(x + 3 * dir * h); }
    /* one-sided derivatives of order 1 to 3 at x, from the side dir */
    function d1(f, x, dir, h) { var f0 = lim(f, x, dir, hx); return dir * (-3 * f0 + 4 * f(x + dir * h) - f(x + 2 * dir * h)) / (2 * h); }
    function d2(f, x, dir, h) {
      var f0 = lim(f, x, dir, hx);
      return (35 * f0 - 104 * f(x + dir * h) + 114 * f(x + 2 * dir * h) - 56 * f(x + 3 * dir * h) + 11 * f(x + 4 * dir * h)) / (12 * h * h);
    }
    function d3(f, x, dir, h) {
      var f0 = lim(f, x, dir, hx);
      return dir * (-5 * f0 + 18 * f(x + dir * h) - 24 * f(x + 2 * dir * h) + 14 * f(x + 3 * dir * h) - 3 * f(x + 4 * dir * h)) / (2 * h * h * h);
    }
    uniq(ju, 0, L, tol).forEach(function (x) {
      var J = lim(pb.u0, x, 1, hx) - lim(pb.u0, x, -1, hx);
      if (Math.abs(J) > 1e-12 * uScale) sing.push(release({ kind: 0, x0: x, t0: 0, c: J }));
    });
    function v0(x) {
      var s = pb.u0(x);
      for (var i = 0; i < sing.length; i++) {
        var f = sing[i];
        if (x > f.x0) { if (f.kind === 0) s -= f.c; else if (f.kind === 4) s -= f.c * (x - f.x0); }
      }
      return s;
    }
    var kinks = [];
    if (o.kinks !== false) {
      var hk = 1e-7 * L;
      num.jumps(function (x) { return (v0(x + hk) - v0(x - hk)) / (2 * hk); }, 0, L).forEach(function (x) {
        if (x < 1e-5 * L || x > L - 1e-5 * L || ju.some(function (j) { return Math.abs(j - x) < 1e-5 * L; })) return;
        var J1 = d1(v0, x, 1, hd) - d1(v0, x, -1, hd);
        if (Math.abs(J1) * L > 1e-8 * uScale) { sing.push(release({ kind: 4, x0: x, t0: 0, c: J1 })); kinks.push(x); }
      });
    }
    /* q as a function of x just after (dir 1) or before (-1) time t */
    function qSide(t, dir) { return function (x) { return lim(function (s) { return q(x, s); }, t, dir, ht0); }; }
    jqx.forEach(function (x0) {
      [0].concat(jqt).forEach(function (tj) {
        var after = qSide(tj, 1), Q = lim(after, x0, 1, hx) - lim(after, x0, -1, hx);
        if (tj > 0) { var before = qSide(tj, -1); Q -= lim(before, x0, 1, hx) - lim(before, x0, -1, hx); }
        if (Math.abs(Q) * Tm > 1e-10 * uScale) sing.push(release({ kind: 3, x0: x0, t0: tj, c: Q }));
      });
    });
    var qv = q;
    if (sing.some(function (f) { return f.kind === 3; })) qv = function (x, t) {
      var s = q(x, t);
      for (var i = 0; i < sing.length; i++) { var f = sing[i]; if (f.kind === 3 && x > f.x0 && t > f.t0 && t <= f.tr) s -= f.c; }
      return s;
    };
    [0, 1].forEach(function (side) {
      var en = ends[side], xe = side ? L : 0, dir = side ? -1 : 1;
      var ue = lim(v0, xe, dir, hx), Hc = en.b !== 0 ? Math.max(0, en.a / en.b) : 0;
      var g0 = lim(en.gamma, 0, 1, ht0), gd = en.dyn === false ? 0 : d1(en.gamma, 0, 1, 1e-5 * T);
      var q0 = q ? lim(function (s) { return qv(xe, s); }, 0, 1, ht0) : 0;
      var ut = kap * d2(v0, xe, dir, 2e-4 * L) + q0;             /* u_t at the corner, from inside */
      if (en.b === 0) {
        var D = g0 / en.a - ue;
        if (Math.abs(D) > 1e-10 * uScale) sing.push(release({ kind: 1, side: side, t0: 0, c: D }));
        var D1 = gd / en.a - ut;
        if (Math.abs(D1) * Tm > 1e-6 * uScale) sing.push(release({ kind: 5, side: side, t0: 0, c: D1 }));
      } else {
        var u1 = d1(v0, xe, dir, hd), dn = side ? u1 : -u1, wb = wEnd(en, Tm);
        var M = g0 - en.a * ue - en.b * dn;
        if (Math.abs(M) * wb > 1e-9 * uScale) sing.push(release({ kind: 2, side: side, t0: 0, c: M / en.b, H: Hc }));
        var qx = q ? d1(function (x) { return lim(function (s) { return qv(x, s); }, 0, 1, ht0); }, xe, dir, hd) : 0;
        var u3 = kap * d3(v0, xe, dir, 1e-3 * L) + qx, dnt = side ? u3 : -u3;
        var M1 = gd - en.a * ut - en.b * dnt;
        if (Math.abs(M1) * wb * Tm > 1e-6 * uScale) sing.push(release({ kind: 6, side: side, t0: 0, c: M1 / en.b }));
      }
      /* where q jumps in time, u_t at the corner jumps with it */
      if (q) jqt.forEach(function (tj) {
        var dq = function (x) { return qSide(tj, 1)(x) - qSide(tj, -1)(x); }, dq0 = lim(dq, xe, dir, hx);
        if (en.b === 0) { if (Math.abs(dq0) * Tm > 1e-6 * uScale) sing.push(release({ kind: 5, side: side, t0: tj, c: -dq0 })); }
        else {
          var dqn = (side ? 1 : -1) * d1(dq, xe, dir, hd), Mj = -en.a * dq0 - en.b * dqn;
          if (Math.abs(Mj) * wEnd(en, Tm) * Tm > 1e-6 * uScale) sing.push(release({ kind: 6, side: side, t0: tj, c: Mj / en.b }));
        }
      });
      uniq(jg[side], 0, T, 1e-12 * T).forEach(function (tj) {
        var dg = lim(en.gamma, tj, 1, ht0) - lim(en.gamma, tj, -1, ht0);
        if (dg !== 0) sing.push(release(en.b === 0 ? { kind: 1, side: side, t0: tj, c: dg / en.a } : { kind: 2, side: side, t0: tj, c: dg / en.b, H: Hc }));
      });
    });
    /* value and x-derivative of one singular function */
    var IW = new Float64Array(4);
    function singAt(f, x, t, out) {
      var tau = t - f.t0;
      if (!(tau > 0)) {
        out[0] = 0; out[1] = 0;
        if (x > f.x0) { if (f.kind === 0) out[0] = f.c; else if (f.kind === 4) { out[0] = f.c * (x - f.x0); out[1] = f.c; } }
        else if (x === f.x0 && f.kind === 0) out[0] = 0.5 * f.c;
        return out;
      }
      var d = 2 * Math.sqrt(kap * tau), y, z, ay;
      if (f.kind === 0 || f.kind === 3 || f.kind === 4) {
        y = (x - f.x0) / d;
        if (f.kind === 0) { out[0] = 0.5 * f.c * erfc(-y); out[1] = f.c * Math.exp(-y * y) / (SQPI * d); return out; }
        if (f.kind === 4) { out[0] = 0.5 * f.c * d * ierfc(-y); out[1] = 0.5 * f.c * erfc(-y); return out; }
        ay = Math.abs(y); ierfcs(2, ay, IW);
        out[0] = f.c * tau * (y >= 0 ? 1 - 2 * IW[2] : 2 * IW[2]);
        out[1] = f.c * Math.sqrt(tau / kap) * IW[1];
        return out;
      }
      var dist = f.side ? L - x : x, sgn = f.side ? -1 : 1;
      z = dist / d;
      if (z > 27.3) { out[0] = 0; out[1] = 0; return out; }
      if (f.kind === 1) { out[0] = f.c * erfc(z); out[1] = sgn * (-2 * f.c / (SQPI * d)) * Math.exp(-z * z); return out; }
      if (f.kind === 5) { ierfcs(2, z, IW); out[0] = 4 * f.c * tau * IW[2]; out[1] = sgn * (-2 * f.c * Math.sqrt(tau / kap) * IW[1]); return out; }
      if (f.kind === 6) { ierfcs(3, z, IW); out[0] = f.c / kap * Math.pow(4 * kap * tau, 1.5) * IW[3]; out[1] = sgn * (-4 * f.c * tau * IW[2]); return out; }
      var ez = Math.exp(-z * z), sq = 0.5 * d, s = f.H * sq;
      out[0] = f.c * sq * ez * gmean(z, s);
      out[1] = sgn * (-f.c * ez * erfcxg(z + s, XG)[0]);
      return out;
    }
    var sv2 = new Float64Array(2);
    function active(f, t) { return t > f.t0 && t <= f.tr; }
    function singSum(x, t) { var s = 0; for (var i = 0; i < sing.length; i++) if (active(sing[i], t)) s += singAt(sing[i], x, t, sv2)[0]; return s; }
    /* the end data that the rest must meet */
    var gv = [0, 1].map(function (side) {
      var en = ends[side], xe = side ? L : 0;
      if (!sing.length) return en.gamma;
      return function (t) {
        var g = en.gamma(t);
        for (var i = 0; i < sing.length; i++) {
          if (!active(sing[i], t)) continue;
          singAt(sing[i], xe, t, sv2);
          g -= en.a * sv2[0] + en.b * (side ? sv2[1] : -sv2[1]);
        }
        return g;
      };
    });
    var bx = uniq(ju.concat(jqx, kinks), 0, L, tol);
    var bt = uniq(jg[0].concat(jg[1], jqt), 0, T, 1e-12 * T);
    var rt = uniq(sing.map(function (f) { return f.tr; }).filter(isFinite), 0, T, 1e-12 * T);
    var events = [{ x: 0, t: 0 }, { x: L, t: 0 }];
    bx.forEach(function (x) { events.push({ x: x, t: 0 }); });
    jqx.forEach(function (x) { jqt.forEach(function (t) { events.push({ x: x, t: t }); }); });
    [0, 1].forEach(function (i) { uniq(jg[i], 0, T, 1e-12 * T).forEach(function (t) { events.push({ x: i ? L : 0, t: t }); }); });

    /* ---------- meshes in space ---------- */
    var cuts = [0].concat(bx, [L]), base = [0];
    for (var c = 0; c < cuts.length - 1; c++) {
      var a0 = cuts[c], b0 = cuts[c + 1], ne = Math.max(1, Math.round((b0 - a0) * E0 / L));
      for (var i = 1; i <= ne; i++) base.push(i === ne ? b0 : a0 + (b0 - a0) * i / ne);
    }
    /* the mesh follows the start and the source: an element is halved while
       the last two Legendre coefficients of v0 on it, or of q at a few
       times (at the source's degree, weighed by the time it acts), are
       above 1e-13 of the size of the solution */
    if (o.refine !== false) {
      var GT = num.gauss(p + 6), PT = new Float64Array(p + 2), tolX = 1e-13 * uScale;
      var tailOf = function (f, a, b, deg) {
        var cm = 0.5 * (a + b), hm = 0.5 * (b - a), c1 = 0, c2 = 0;
        for (var k = 0; k < GT.x.length; k++) {
          legP(deg, GT.x[k], PT);
          var fv = f(cm + hm * GT.x[k]) * GT.w[k];
          c1 += fv * PT[deg]; c2 += fv * PT[deg - 1];
        }
        return Math.max(Math.abs(c1) * (deg + 0.5), Math.abs(c2) * (deg - 0.5));
      };
      /* the source's tail counts far less: the weak form uses q itself, and
         only the particular solution is cut at degree Pq. Measured on
         smooth sources, the error is below 1e-6 of the tail times the time
         the source acts. */
      var qTimes = q ? (pb.qDyn === false ? [0] : [0, 0.5 * T, T]) : [];
      var rough = function (a, b) {
        if (tailOf(v0, a, b, p) > tolX) return true;
        for (var k = 0; k < qTimes.length; k++) {
          var tq = qTimes[k];
          if (tailOf(function (x) { return qv(x, tq > 0 ? tq * (1 - 1e-9) : 1e-9 * T); }, a, b, Pq) * Tm * 1e-6 > tolX) return true;
        }
        return false;
      };
      var fineX = [0], minW = L / (64 * E0), capE = 8 * E0;
      var splitX = function (a, b) {
        if (b - a > 2 * minW && fineX.length < capE && rough(a, b)) { var mid = 0.5 * (a + b); splitX(a, mid); splitX(mid, b); }
        else fineX.push(b);
      };
      for (c = 0; c < base.length - 1; c++) splitX(base[c], base[c + 1]);
      base = fineX;
    }
    var href = L / (2 * E0), meshes = {};
    function makeMesh(nodes) {
      var key = nodes.map(function (v) { return v.toPrecision(13); }).join(",");
      if (meshes[key]) return meshes[key];
      var E = nodes.length - 1, xc = new Float64Array(E), hh = new Float64Array(E);
      for (var e = 0; e < E; e++) { xc[e] = 0.5 * (nodes[e] + nodes[e + 1]); hh[e] = 0.5 * (nodes[e + 1] - nodes[e]); }
      return (meshes[key] = { key: key, nodes: Float64Array.from(nodes), E: E, xc: xc, hh: hh, id: Object.keys(meshes).length });
    }
    var baseMesh = makeMesh(base);
    function nodeIndex(x) { for (var i = 0; i < base.length; i++) if (Math.abs(base[i] - x) <= 1e-9 * L) return i; return -1; }
    events.forEach(function (ev) { ev.i = nodeIndex(ev.x); });
    function meshFor(ta, tb) {
      var extra = [];
      events.forEach(function (ev) {
        if (ev.t > ta + 1e-13 * T || ev.i < 0) return;
        var ell = Math.sqrt(kap * (tb - ev.t)), i = ev.i, d;
        if (i < base.length - 1) for (d = ell; d <= 0.5 * (base[i + 1] - base[i]) * (1 + 1e-9); d *= 2) extra.push(base[i] + d);
        if (i > 0) for (d = ell; d <= 0.5 * (base[i] - base[i - 1]) * (1 + 1e-9); d *= 2) extra.push(base[i] - d);
      });
      if (!extra.length) return baseMesh;
      var all = base.concat(extra).sort(function (a, b) { return a - b; }), out = [0];
      for (var k = 1; k < all.length; k++) if (all[k] - out[out.length - 1] > 1e-10 * L) out.push(all[k]);
      out[out.length - 1] = L;
      return makeMesh(out);
    }

    /* ---------- slabs in time ---------- */
    var Sx = o.S || 1, grade = o.grade == null ? 16 : o.grade, rho = o.rho || 0.5, maxSlabs = o.maxSlabs || 6000;
    var tauMain = Sx * href * href / kap, tb = uniq(bt.concat(rt), 0, T, 1e-12 * T), est = 0;
    function near(list, t) { return list.some(function (u) { return Math.abs(u - t) <= 1e-12 * T; }); }
    function levels(t) { return t === 0 || near(jg[0], t) || near(jg[1], t) ? grade : near(jqt, t) ? Math.ceil(grade / 2) : 0; }
    tb = [0].concat(tb, [T]);
    for (c = 0; c < tb.length - 1; c++) est += Math.ceil((tb[c + 1] - tb[c]) / tauMain) + levels(tb[c]);
    if (est > maxSlabs) tauMain *= est / maxSlabs;
    var times = [0];
    for (c = 0; c < tb.length - 1; c++) {
      var ta0 = tb[c], tz = tb[c + 1], top = Math.min(tauMain, tz - ta0), gr = levels(ta0);
      for (var g = gr; g >= 1; g--) { var tg = ta0 + top * Math.pow(rho, g); if (tg > times[times.length - 1] + 1e-14 * T) times.push(tg); }
      if (gr >= 1 && top < tz - ta0 - 1e-12 * T) times.push(ta0 + top);
      var start = gr >= 1 ? Math.min(tz, ta0 + top) : ta0, rest = tz - start, nsl = rest > 1e-12 * T ? Math.max(1, Math.ceil(rest / tauMain - 1e-9)) : 0;
      for (i = 1; i <= nsl; i++) times.push(i === nsl ? tz : start + rest * i / nsl);
    }
    /* ---------- slabs that follow the data ----------
       On a slab the end values of the Trefftz functions are polynomials in t
       of degree p/2, and the source is projected on degree p/2 + 1. A slab
       is halved until the end data (less the singular functions) and the
       source are matched by such polynomials to about 1e-13 of the size of
       the solution: an end's misfit counts by its effect on u, 1/a at a fixed
       end and sqrt(kappa tau)/(a sqrt(kappa tau) + b) at the others, and the
       source's by tau. A match is tested by interpolating at Chebyshev
       points inside the slab and comparing between them. */
    var tolU = (o.tol || Math.max(1e-14, Math.pow(10, -(p + 3)))) * uScale, CX = new Float64Array(24), CW = new Float64Array(24), CF = new Float64Array(24);
    /* how far f is from its interpolant on [ta, tb], less what rounding
       makes of values of its size */
    function misfit(f, ta, tb, n) {
      var c = 0.5 * (ta + tb), r = 0.5 * (tb - ta), worst = 0, big = 0, k, j;
      for (k = 0; k <= n; k++) {
        var th = Math.PI * (2 * k + 1) / (2 * n + 2);
        CX[k] = Math.cos(th); CW[k] = (k & 1 ? -1 : 1) * Math.sin(th); CF[k] = f(c + r * CX[k]);
        big = Math.max(big, Math.abs(CF[k]));
      }
      for (k = 1; k <= n; k++) {
        var y = Math.cos(Math.PI * k / (n + 1)), nu = 0, de = 0;
        for (j = 0; j <= n; j++) { var cw = CW[j] / (y - CX[j]); nu += cw * CF[j]; de += cw; }
        worst = Math.max(worst, Math.abs(f(c + r * y) - nu / de));
      }
      return Math.max(0, worst - 64 * 2.2e-16 * big);
    }
    var endMoves = [0, 1].map(function (i) { return sing.length > 0 || ends[i].dyn !== false; });
    var qMoves = !!q && pb.qDyn !== false, qxs = [];
    if (qMoves) for (i = 0; i < baseMesh.E; i += Math.max(1, Math.floor(baseMesh.E / 24))) qxs.push(baseMesh.xc[i]);
    function settled(ta, tb) {
      var tau = tb - ta;
      for (var side = 0; side < 2; side++)
        if (endMoves[side] && misfit(gv[side], ta, tb, nsT - 1) * wEnd(ends[side], tau) > tolU) return false;
      for (var i = 0; i < qxs.length; i++) {
        var xq = qxs[i];
        if (misfit(function (t) { return qv(xq, t); }, ta, tb, Jq) * tau > tolU) return false;
      }
      return true;
    }
    var fine = [0], split = 0;
    function refine(ta, tb, depth) {
      if (depth < 30 && fine.length + times.length < maxSlabs && !settled(ta, tb)) {
        var tm = 0.5 * (ta + tb); split++;
        refine(ta, tm, depth + 1); refine(tm, tb, depth + 1);
      } else fine.push(tb);
    }
    if (o.adapt !== false) { for (i = 0; i < times.length - 1; i++) refine(times[i], times[i + 1], 0); times = fine; }
    var NS = times.length - 1;

    /* ---------- reference tables ---------- */
    var Px = [], Pxd = [], tmpP = new Float64Array(nmax + 2), tmpD = new Float64Array(nmax + 2), a, b;
    for (a = 0; a < nqx; a++) { legP(nmax, gx[a], tmpP); legD(nmax, tmpP, tmpD); Px.push(Float64Array.from(tmpP)); Pxd.push(Float64Array.from(tmpD)); }
    var Ps = [], Psd = [], SP = [], SPd = [];
    for (b = 0; b < nqs; b++) {
      legP(nmax, gs[b], tmpP); legD(nmax, tmpP, tmpD); Ps.push(Float64Array.from(tmpP)); Psd.push(Float64Array.from(tmpD));
      var sg = 0.5 * (1 + gs[b]), pw = new Float64Array(Rn), pd = new Float64Array(Rn);
      for (var R = 0; R < Rn; R++) { pw[R] = Math.pow(sg, R); pd[R] = R ? R * Math.pow(sg, R - 1) : 0; }
      SP.push(pw); SPd.push(pd);
    }
    var Pm1 = Float64Array.from(legP(nmax, -1, tmpP)), Dm1 = Float64Array.from(legD(nmax, Pm1, tmpD));
    var Pp1 = Float64Array.from(legP(nmax, 1, tmpP)), Dp1 = Float64Array.from(legD(nmax, Pp1, tmpD));

    /* ---------- an orthonormal Trefftz basis for each element shape ----------
       On K = [-1, 1] x [0, S] in xi = (x - xc)/h and s = kappa (t - t_n)/h^2
       the heat equation is u_s = u_xixi. The heat flows of the Legendre
       polynomials, phi_k = sum_m s^m/m! P_k^(2m)(xi), span the caloric
       polynomials of degree p; they are written in the tensor Legendre basis
       of K and orthonormalized, since for S near 1 they differ in size by
       many orders. A function on K is an array c[l * nsT + r] of coefficients
       of P^_l(xi) P^_r(st), with st = 2 s/S - 1 in [-1, 1]. */
    var classes = {};
    function heatClass(S) {
      var key = S.toPrecision(14);
      if (classes[key]) return classes[key];
      var n = m * nsT, cols = [], k, l, r, mm, j;
      var gq = num.gauss(nsT + 1), B = [];
      for (mm = 0; mm < nsT; mm++) {
        var row = new Float64Array(nsT);
        for (r = 0; r < nsT; r++) {
          var s = 0;
          for (var qn = 0; qn < gq.x.length; qn++) { legP(r, gq.x[qn], tmpP); s += gq.w[qn] * Math.pow(S * (1 + gq.x[qn]) / 2, mm) * NL[r] * tmpP[r]; }
          row[r] = s;
        }
        B.push(row);
      }
      for (k = 0; k <= p; k++) {
        var col = new Float64Array(n);
        for (mm = 0; 2 * mm <= k; mm++) {
          var Am = A2[mm];
          for (l = 0; l <= p; l++) {
            var av = Am[k * mA + l];
            if (av === 0) continue;
            av /= FACT[mm] * NL[l];
            for (r = 0; r < nsT; r++) col[l * nsT + r] += av * B[mm][r];
          }
        }
        cols.push(col);
      }
      var Q = orthonormalize(cols, n);
      var cl = { S: S, coef: Q, vol: [], volx: [], vols: [], bot: [], top: [], lf: [], lfx: [], rt: [], rtx: [], botc: [], topc: [] };
      for (j = 0; j < m; j++) {
        var cf = Q[j], vol = new Float64Array(nqx * nqs), volx = new Float64Array(nqx * nqs), vols = new Float64Array(nqx * nqs);
        var bot = new Float64Array(nqx), tp = new Float64Array(nqx), lf = new Float64Array(nqs), lfx = new Float64Array(nqs), rt = new Float64Array(nqs), rtx = new Float64Array(nqs);
        var botc = new Float64Array(p + 1), topc = new Float64Array(p + 1);
        for (l = 0; l <= p; l++) {
          var nl = NL[l];
          for (b = 0; b < nqs; b++) {
            var tv = 0, td = 0;
            for (r = 0; r < nsT; r++) { var cc = cf[l * nsT + r] * NL[r]; tv += cc * Ps[b][r]; td += cc * Psd[b][r]; }
            for (a = 0; a < nqx; a++) {
              vol[a * nqs + b] += nl * Px[a][l] * tv;
              volx[a * nqs + b] += nl * Pxd[a][l] * tv;
              vols[a * nqs + b] += nl * Px[a][l] * td;
            }
            lf[b] += nl * Pm1[l] * tv; lfx[b] += nl * Dm1[l] * tv;
            rt[b] += nl * Pp1[l] * tv; rtx[b] += nl * Dp1[l] * tv;
          }
          var vb = 0, vt = 0;
          for (r = 0; r < nsT; r++) { vb += cf[l * nsT + r] * NL[r] * Pm1[r]; vt += cf[l * nsT + r] * NL[r] * Pp1[r]; }
          botc[l] = nl * vb; topc[l] = nl * vt;
          for (a = 0; a < nqx; a++) { bot[a] += nl * Px[a][l] * vb; tp[a] += nl * Px[a][l] * vt; }
        }
        cl.vol.push(vol); cl.volx.push(volx); cl.vols.push(vols); cl.bot.push(bot); cl.top.push(tp);
        cl.lf.push(lf); cl.lfx.push(lfx); cl.rt.push(rt); cl.rtx.push(rtx); cl.botc.push(botc); cl.topc.push(topc);
      }
      /* the element's volume and bottom matrices, up to the factors h and
         kappa tau/(2h): int w u_s, int w_xi u_xi, and int w u at the bottom */
      var Vt = new Float64Array(m * m), Vx = new Float64Array(m * m), Bm = new Float64Array(m * m);
      for (var k2 = 0; k2 < m; k2++) for (var j2 = 0; j2 < m; j2++) {
        var s1 = 0, s2 = 0, s3 = 0, vk = cl.vol[k2], vxk = cl.volx[k2], vj = cl.vols[j2], vxj = cl.volx[j2], bj = cl.bot[j2], bk = cl.bot[k2];
        for (a = 0; a < nqx; a++) {
          var wa = wx[a], base2 = a * nqs;
          for (b = 0; b < nqs; b++) { var id = base2 + b, w2 = wa * ws[b]; s1 += w2 * vj[id] * vk[id]; s2 += w2 * vxj[id] * vxk[id]; }
          s3 += wa * bj[a] * bk[a];
        }
        Vt[k2 * m + j2] = s1; Vx[k2 * m + j2] = s2; Bm[k2 * m + j2] = s3;
      }
      cl.Vt = Vt; cl.Vx = Vx; cl.Bm = Bm;
      return (classes[key] = cl);
    }

    /* ---------- the matrix of one slab, for each mesh and slab length ---------- */
    var sig0 = 2 * m * m;
    function penalty(M, i) { return sig0 / (2 * Math.min(M.hh[i - 1], M.hh[i])); }
    function penaltyEnd(M, e) { return 2 * sig0 / (2 * M.hh[e]); }
    var assemblies = {};
    function assembly(M, tau) {
      var key = M.id + "|" + tau.toPrecision(13);
      if (assemblies[key]) return assemblies[key];
      var E = M.E, hh = M.hh, mm2 = m * m, D = [], Lo = [], Up = [], cls = [], e, j, k;
      for (e = 0; e < E; e++) {
        cls.push(heatClass(kap * tau / (hh[e] * hh[e])));
        D.push(new Float64Array(mm2)); Lo.push(new Float64Array(mm2)); Up.push(new Float64Array(mm2));
      }
      for (e = 0; e < E; e++) {
        var C = cls[e], h = hh[e], De = D[e], cx = kap * tau / (2 * h);
        for (k = 0; k < mm2; k++) De[k] += h * (C.Vt[k] + C.Bm[k]) + cx * C.Vx[k];
      }
      var ht = 0.5 * tau;
      /* nodes between elements: -int {kappa u_x}[w] + {kappa w_x}[u] - sigma kappa [u][w] */
      for (var nd = 1; nd < E; nd++) {
        var lE = nd - 1, rE = nd, sig = penalty(M, nd);
        var sides = [{ e: lE, v: cls[lE].rt, vx: cls[lE].rtx, h: hh[lE], js: 1 }, { e: rE, v: cls[rE].lf, vx: cls[rE].lfx, h: hh[rE], js: -1 }];
        for (var X = 0; X < 2; X++) for (var Y = 0; Y < 2; Y++) {
          var sx = sides[X], sy = sides[Y], blk = X === Y ? D[sy.e] : (X === 1 ? Up[sy.e] : Lo[sy.e]);
          for (k = 0; k < m; k++) for (j = 0; j < m; j++) {
            var acc = 0, uj = sx.v[j], uxj = sx.vx[j], wk = sy.v[k], wxk = sy.vx[k];
            for (b = 0; b < nqs; b++) {
              var ux = uxj[b] / sx.h, wxv = wxk[b] / sy.h;
              acc += ws[b] * (0.5 * kap * ux * sy.js * wk[b] + 0.5 * kap * wxv * sx.js * uj[b] - sig * kap * sx.js * uj[b] * sy.js * wk[b]);
            }
            blk[k * m + j] -= ht * acc;
          }
        }
      }
      /* the ends: Robin terms, or Nitsche's method for a fixed end */
      [0, 1].forEach(function (side) {
        var e = side ? E - 1 : 0, C = cls[e], h = hh[e], v = side ? C.rt : C.lf, vx = side ? C.rtx : C.lfx, sgn = side ? 1 : -1, De = D[e];
        var en = ends[side], sigb = penaltyEnd(M, e);
        for (var k = 0; k < m; k++) for (var j = 0; j < m; j++) {
          var acc = 0;
          for (var b = 0; b < nqs; b++) {
            if (en.b !== 0) acc += ws[b] * kap * en.a / en.b * v[j][b] * v[k][b];
            else {
              var dnj = sgn * vx[j][b] / h, dnk = sgn * vx[k][b] / h;
              acc += ws[b] * kap * (-dnj * v[k][b] - dnk * v[j][b] + sigb * v[j][b] * v[k][b]);
            }
          }
          De[k * m + j] += ht * acc;
        }
      });
      return (assemblies[key] = { M: M, tau: tau, cls: cls, solver: blockTri(D, Lo, Up, E, m) });
    }

    /* ---------- particular solutions of the source ----------
       On an element the source is projected on P^_i(xi) P^_j(st), i <= Pq,
       j <= Jq; then u_p solves u_s - u_xixi = (h^2/kappa) q_proj exactly with
       u_p = 0 at the bottom (Duhamel's formula for polynomials):
         u_p = sum_{i,r,m} G_ir S^(m+1) r!/(m+r+1)! sigma^(m+r+1) P_i^(2m)(xi),
       sigma = (t - t_n)/tau in [0, 1]. Kept as U[l * Rn + R], coefficients of
       P_l(xi) sigma^R; Q holds the samples of q at the quadrature points. */
    var J1 = Jq + 1, T1 = new Float64Array((Pq + 1) * nqs), Gc = new Float64Array((Pq + 1) * J1), Gm = new Float64Array((Pq + 1) * J1);
    function particular(M, e, ta, tau) {
      var h = M.hh[e], x0 = M.xc[e], S = kap * tau / (h * h), i, j, r;
      var Qv = new Float64Array(nqx * nqs);
      for (a = 0; a < nqx; a++) { var x = x0 + h * gx[a]; for (b = 0; b < nqs; b++) Qv[a * nqs + b] = qv(x, ta + 0.5 * tau * (1 + gs[b])); }
      T1.fill(0); Gc.fill(0); Gm.fill(0);
      for (i = 0; i <= Pq; i++) for (a = 0; a < nqx; a++) { var pa = wx[a] * Px[a][i]; for (b = 0; b < nqs; b++) T1[i * nqs + b] += pa * Qv[a * nqs + b]; }
      for (i = 0; i <= Pq; i++) for (j = 0; j <= Jq; j++) {
        var s = 0;
        for (b = 0; b < nqs; b++) s += ws[b] * Ps[b][j] * T1[i * nqs + b];
        Gc[i * J1 + j] = s * (i + 0.5) * (j + 0.5);
      }
      var sc = h * h / kap;
      for (i = 0; i <= Pq; i++) for (j = 0; j <= Jq; j++) {
        var cij = Gc[i * J1 + j];
        if (cij !== 0) for (r = 0; r <= j; r++) Gm[i * J1 + r] += sc * cij * SL[j][r];
      }
      var U = new Float64Array((Pq + 1) * Rn);
      for (i = 0; i <= Pq; i++) for (r = 0; r <= Jq; r++) {
        var gv = Gm[i * J1 + r];
        if (gv === 0) continue;
        for (var mm = 0; 2 * mm <= i; mm++) {
          var fac = gv * Math.pow(S, mm + 1) * FACT[r] / FACT[mm + r + 1], Am = A2[mm], RR = mm + r + 1;
          for (var l = i - 2 * mm; l >= 0; l -= 2) { var av = Am[i * mA + l]; if (av !== 0) U[l * Rn + RR] += fac * av; }
        }
      }
      return { U: U, Q: Qv };
    }

    /* ---------- marching through the slabs ---------- */
    var coefs = new Array(NS), slabAs = new Array(NS), topC = null, qEvals = 0;
    var UB = new Float64Array((Pq + 1) * nqs), UBd = new Float64Array((Pq + 1) * nqs);
    var Pl = new Float64Array(nmax + 2), Pl2 = new Float64Array(nmax + 2);
    function series(cf, n, P) { var v = 0; for (var l = 0; l < n; l++) v += cf[l] * P[l]; return v; }
    for (var n = 0; n < NS; n++) {
      var ta = times[n], tau = times[n + 1] - ta, Mn = meshFor(ta, times[n + 1]), as = assembly(Mn, tau), cls = as.cls;
      var E = Mn.E, hh = Mn.hh, xc = Mn.xc, ht = 0.5 * tau, rhs = [], e, k;
      for (e = 0; e < E; e++) rhs.push(new Float64Array(m));
      /* the bottom: the start, or the top of the slab below on its own mesh */
      if (n === 0) {
        var G0 = num.gauss(2 * m + 4);
        for (e = 0; e < E; e++) for (a = 0; a < G0.x.length; a++) {
          legP(p, G0.x[a], Pl);
          var w0 = hh[e] * G0.w[a] * v0(xc[e] + hh[e] * G0.x[a]);
          for (k = 0; k < m; k++) rhs[e][k] += w0 * series(cls[e].botc[k], p + 1, Pl);
        }
      } else {
        var Mp = slabAs[n - 1].M;
        if (Mp === Mn) {
          for (e = 0; e < E; e++) {
            var tc = topC[e], C0 = cls[e];
            for (a = 0; a < nqx; a++) {
              var uv = hh[e] * wx[a] * series(tc, nmax + 1, Px[a]);
              for (k = 0; k < m; k++) rhs[e][k] += uv * C0.bot[k][a];
            }
          }
        } else {
          /* different meshes: integrate over the common refinement */
          var all = Array.prototype.slice.call(Mp.nodes).concat(Array.prototype.slice.call(Mn.nodes)).sort(function (u, v) { return u - v; });
          var ip = 0, ic = 0;
          for (var z = 0; z < all.length - 1; z++) {
            var xa = all[z], xb = all[z + 1];
            if (xb - xa <= 1e-13 * L) continue;
            var xm = 0.5 * (xa + xb);
            while (ip < Mp.E - 1 && Mp.nodes[ip + 1] <= xm) ip++;
            while (ic < E - 1 && Mn.nodes[ic + 1] <= xm) ic++;
            for (a = 0; a < nqx; a++) {
              var xq = xm + 0.5 * (xb - xa) * gx[a];
              legP(nmax, (xq - Mp.xc[ip]) / Mp.hh[ip], Pl);
              legP(p, (xq - xc[ic]) / hh[ic], Pl2);
              var uq = 0.5 * (xb - xa) * wx[a] * series(topC[ip], nmax + 1, Pl);
              for (k = 0; k < m; k++) rhs[ic][k] += uq * series(cls[ic].botc[k], p + 1, Pl2);
            }
          }
        }
      }
      /* singular functions released here join the polynomial solution */
      var rel = n > 0 ? sing.filter(function (f) { return Math.abs(f.tr - ta) <= 1e-12 * T; }) : [];
      if (rel.length) {
        var GR = num.gauss(2 * m + 4);
        for (e = 0; e < E; e++) for (a = 0; a < GR.x.length; a++) {
          legP(p, GR.x[a], Pl);
          var xr = xc[e] + hh[e] * GR.x[a], sr = 0;
          for (var ri = 0; ri < rel.length; ri++) sr += singAt(rel[ri], xr, ta, sv2)[0];
          var wr = hh[e] * GR.w[a] * sr;
          for (k = 0; k < m; k++) rhs[e][k] += wr * series(cls[e].botc[k], p + 1, Pl);
        }
      }
      /* data at the ends */
      for (var side = 0; side < 2; side++) {
        var ee = side ? E - 1 : 0, Ce = cls[ee], he = hh[ee], v = side ? Ce.rt : Ce.lf, vx = side ? Ce.rtx : Ce.lfx, sgn = side ? 1 : -1;
        var en = ends[side], sigb = penaltyEnd(Mn, ee), rve = rhs[ee];
        for (b = 0; b < nqs; b++) {
          var gam = gv[side](ta + ht * (1 + gs[b]));
          if (gam === 0) continue;
          for (k = 0; k < m; k++) {
            if (en.b !== 0) rve[k] += ht * ws[b] * kap * gam / en.b * v[k][b];
            else { var gD = gam / en.a, dnk = sgn * vx[k][b] / he; rve[k] += ht * ws[b] * kap * (-dnk * gD + sigb * gD * v[k][b]); }
          }
        }
      }
      /* the source, through element particular solutions moved to the right */
      var parts = null, faceL = null, faceR = null;
      if (q) {
        parts = []; faceL = []; faceR = [];
        for (e = 0; e < E; e++) {
          var pt = particular(Mn, e, ta, tau), U = pt.U, Qv = pt.Q, C3 = cls[e], h3 = hh[e], rv3 = rhs[e], l2, R2;
          qEvals += nqx * nqs;
          parts.push(pt);
          for (l2 = 0; l2 <= Pq; l2++) for (b = 0; b < nqs; b++) {
            var sv = 0, sd = 0;
            for (R2 = 0; R2 < Rn; R2++) { var uu = U[l2 * Rn + R2]; if (uu !== 0) { sv += uu * SP[b][R2]; sd += uu * SPd[b][R2]; } }
            UB[l2 * nqs + b] = sv; UBd[l2 * nqs + b] = sd;
          }
          var cxv = kap * tau / (2 * h3);
          for (a = 0; a < nqx; a++) for (b = 0; b < nqs; b++) {
            var upx = 0, ups = 0;
            for (l2 = 0; l2 <= Pq; l2++) { upx += Pxd[a][l2] * UB[l2 * nqs + b]; ups += Px[a][l2] * UBd[l2 * nqs + b]; }
            var id = a * nqs + b, W = wx[a] * ws[b];
            /* int q w - u_p,t w - kappa u_p,x w_x, with u_p,t = (1/tau) d/dsigma */
            var f1 = W * h3 * (ht * Qv[id] - 0.5 * ups), f2 = W * cxv * upx;
            for (k = 0; k < m; k++) rv3[k] += f1 * C3.vol[k][id] - f2 * C3.volx[k][id];
          }
          var fl = { u: new Float64Array(nqs), ux: new Float64Array(nqs) }, fr = { u: new Float64Array(nqs), ux: new Float64Array(nqs) };
          for (b = 0; b < nqs; b++) {
            var a1 = 0, a2 = 0, a3 = 0, a4 = 0;
            for (l2 = 0; l2 <= Pq; l2++) { var ub = UB[l2 * nqs + b]; a1 += Pm1[l2] * ub; a2 += Dm1[l2] * ub; a3 += Pp1[l2] * ub; a4 += Dp1[l2] * ub; }
            fl.u[b] = a1; fl.ux[b] = a2 / h3; fr.u[b] = a3; fr.ux[b] = a4 / h3;
          }
          faceL.push(fl); faceR.push(fr);
        }
        for (var nd = 1; nd < E; nd++) {
          var lE = nd - 1, rE = nd, sig = penalty(Mn, nd), FL = faceR[lE], FR = faceL[rE];
          var testSides = [{ e: lE, v: cls[lE].rt, vx: cls[lE].rtx, h: hh[lE], js: 1 }, { e: rE, v: cls[rE].lf, vx: cls[rE].lfx, h: hh[rE], js: -1 }];
          for (var Y = 0; Y < 2; Y++) {
            var sy = testSides[Y], rvY = rhs[sy.e];
            for (k = 0; k < m; k++) {
              var acc = 0, wk = sy.v[k], wxk = sy.vx[k];
              for (b = 0; b < nqs; b++) {
                var jump = FL.u[b] - FR.u[b], avg = 0.5 * kap * (FL.ux[b] + FR.ux[b]);
                acc += ws[b] * (avg * sy.js * wk[b] + 0.5 * kap * (wxk[b] / sy.h) * jump - sig * kap * jump * sy.js * wk[b]);
              }
              rvY[k] += ht * acc;
            }
          }
        }
        for (side = 0; side < 2; side++) {
          var e4 = side ? E - 1 : 0, C4 = cls[e4], h4 = hh[e4], v4 = side ? C4.rt : C4.lf, vx4 = side ? C4.rtx : C4.lfx, sg4 = side ? 1 : -1;
          var F4 = side ? faceR[e4] : faceL[e4], en4 = ends[side], sigb4 = penaltyEnd(Mn, e4), rv4 = rhs[e4];
          for (k = 0; k < m; k++) {
            var acc4 = 0;
            for (b = 0; b < nqs; b++) {
              if (en4.b !== 0) acc4 += ws[b] * kap * en4.a / en4.b * F4.u[b] * v4[k][b];
              else {
                var dnu = sg4 * F4.ux[b], dnw = sg4 * vx4[k][b] / h4;
                acc4 += ws[b] * kap * (-dnu * v4[k][b] - dnw * F4.u[b] + sigb4 * F4.u[b] * v4[k][b]);
              }
            }
            rv4[k] -= ht * acc4;
          }
        }
      }
      as.solver.solve(rhs);
      var cn = new Float64Array(E * m), nextTop = [];
      for (e = 0; e < E; e++) {
        cn.set(rhs[e], e * m);
        /* the top of this slab, as Legendre coefficients in the element's xi */
        var tcf = new Float64Array(nmax + 1), C5 = cls[e];
        for (k = 0; k < m; k++) { var ak = rhs[e][k], tk = C5.topc[k]; for (var l5 = 0; l5 <= p; l5++) tcf[l5] += ak * tk[l5]; }
        if (parts) { var U5 = parts[e].U; for (l5 = 0; l5 <= Pq; l5++) { var s5 = 0; for (var R5 = 0; R5 < Rn; R5++) s5 += U5[l5 * Rn + R5]; tcf[l5] += s5; } }
        nextTop.push(tcf);
      }
      topC = nextTop;
      coefs[n] = cn; slabAs[n] = as;
    }

    /* ---------- the solution anywhere ---------- */
    var upCache = new Map();
    function slabOf(t) {
      var lo = 0, hi = NS - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (times[mid + 1] < t) lo = mid + 1; else hi = mid; }
      return lo;
    }
    function elemOf(M, x) {
      var lo = 0, hi = M.E - 1;
      while (lo < hi) { var mid = (lo + hi) >> 1; if (M.nodes[mid + 1] < x) lo = mid + 1; else hi = mid; }
      return lo;
    }
    /* Legendre coefficients in xi (unnormalized P_l) of the solution on
       element e of slab n at time t */
    function lineCoef(n, e, t) {
      var as = slabAs[n], C = as.cls[e], tau = as.tau, st = 2 * (t - times[n]) / tau - 1, sg = (t - times[n]) / tau;
      var Pst = legP(nsT, st, new Float64Array(nsT + 2)), d = new Float64Array(nmax + 1), cn = coefs[n], l, r, k;
      for (k = 0; k < m; k++) {
        var ak = cn[e * m + k], cf = C.coef[k];
        if (ak === 0) continue;
        for (l = 0; l <= p; l++) { var s = 0; for (r = 0; r < nsT; r++) s += cf[l * nsT + r] * NL[r] * Pst[r]; d[l] += ak * s * NL[l]; }
      }
      if (q) {
        var key = n + ":" + e, pt = upCache.get(key);
        if (!pt) { pt = particular(as.M, e, times[n], tau); pt.Q = null; if (upCache.size > 6000) upCache.clear(); upCache.set(key, pt); }
        for (l = 0; l <= Pq; l++) { var sv = 0, pw = 1; for (var R = 0; R < Rn; R++) { sv += pt.U[l * Rn + R] * pw; pw *= sg; } d[l] += sv; }
      }
      return d;
    }
    var Pe = new Float64Array(nmax + 2);
    function evalLine(d, xi) { legP(nmax, xi, Pe); return series(d, nmax + 1, Pe); }
    function dirichletAt(x, t) {
      if (x <= tol && ends[0].b === 0) return ends[0].gamma(t) / ends[0].a;
      if (x >= L - tol && ends[1].b === 0) return ends[1].gamma(t) / ends[1].a;
      return null;
    }
    function row(xs, t, out) {
      out = out || new Float64Array(xs.length);
      if (!(t > 0)) { for (var i = 0; i < xs.length; i++) out[i] = pb.u0(xs[i]); return out; }
      t = Math.min(t, T);
      var n = slabOf(t), M = slabAs[n].M, lines = {};
      function line(e) { return lines[e] || (lines[e] = lineCoef(n, e, t)); }
      for (var j = 0; j < xs.length; j++) {
        var x = Math.min(L, Math.max(0, xs[j])), dv = dirichletAt(x, t);
        if (dv !== null) { out[j] = dv; continue; }
        var e = elemOf(M, x), xi = (x - M.xc[e]) / M.hh[e], v = evalLine(line(e), Math.max(-1, Math.min(1, xi)));
        /* at a node between two elements take the mean of the two sides */
        if (xi > 1 - 1e-12 && e < M.E - 1) v = 0.5 * (v + evalLine(line(e + 1), -1));
        else if (xi < -1 + 1e-12 && e > 0) v = 0.5 * (v + evalLine(line(e - 1), 1));
        out[j] = sing.length ? v + singSum(x, t) : v;
      }
      return out;
    }
    var dofs = 0;
    for (var s1 = 0; s1 < NS; s1++) dofs += slabAs[s1].M.E * m;
    return {
      at: function (x, t) { return row([x], t)[0]; },
      row: row,
      info: { p: p, elements: baseMesh.E, slabs: NS, times: times, dofs: dofs, meshes: Object.keys(meshes).length,
        shapes: Object.keys(classes).length, matrices: Object.keys(assemblies).length, events: events.length,
        splits: split, singular: sing.map(function (f) { return { kind: ['jump', 'fixed end', f.H > 0 ? 'cooling end' : 'flux end', 'source jump', 'kink', 'fixed end rate', 'end flux rate'][f.kind], x: f.x0 != null ? f.x0 : (f.side ? L : 0), t: f.t0, until: f.tr, size: f.c }; }),
        sourceEvaluations: qEvals, ms: now() - t0 }
    };
  };

  /* The part of the wave solution that the force drives, w, with zero
     starting data and zero end data, on space-time slabs that follow the
     characteristics. The string is cut into M cells of width h = L/M and time
     into slabs of height h/c, so a wave crosses exactly one cell per slab. At
     each level t_n, w and W (the integral of w_t from 0) are held as
     Chebyshev-Lobatto interpolants on panels: within a slab
       w(x, t) = F_n(x - c tau) + G_n(x + c tau) + Tri(x, t),
     with F_n = w/2 - W/2c and G_n = w/2 + W/2c (Trefftz functions extended
     past each end by its condition), and Tri the force over the triangle
     under (x, t) down to t_n (by images: sign -1 past a fixed end, +1 past a
     free end, 0 past an absorbing end). The next level takes w at the nodes,
     and W from the exact shifts of F_n and G_n plus the integral in x of
     Tri_t, a line integral along the two characteristics. Because each slab
     shifts F and G by exactly one cell, values pass from node to node; the
     panels are cut wherever a characteristic from a corner, from a jump of f
     or from a jump in time can cross, so every interpolant is smooth. M is
     the smallest of 8, 16, 32 at which f itself is resolved to 1e-13 on
     cells and slabs by degree 24. */
  function waveForce(f, L, c, T, side, fxj, ftj) {
    var t0 = now(), d = 20, D = 24, NG = 12, GQ = num.gauss(NG), evals = 0, i, j, k, n, q;
    function lobatto(m) {
      var x = new Float64Array(m + 1), w = new Float64Array(m + 1);
      for (var r = 0; r <= m; r++) { x[r] = -Math.cos(Math.PI * r / m); w[r] = (r % 2 ? -1 : 1) * (r === 0 || r === m ? 0.5 : 1); }
      x[0] = -1; x[m] = 1; if (m % 2 === 0) x[m / 2] = 0;
      return { x: x, w: w };
    }
    var LB = lobatto(d), xi = LB.x, bw = LB.w, vals = new Float64Array(D + 1), CP = new Float64Array(D + 1);
    /* the test of resolution samples at Chebyshev points of the first kind,
       inside the interval, so that a jump at an end is never sampled */
    for (i = 0; i <= D; i++) CP[i] = -Math.cos(Math.PI * (i + 0.5) / (D + 1));
    function tail(v) {
      var worst = 0;
      for (var m = D - 1; m <= D; m++) {
        var s = 0;
        for (var r = 0; r <= D; r++) s += v[r] * Math.cos(Math.PI * m * (r + 0.5) / (D + 1));
        worst = Math.max(worst, Math.abs(2 * s / (D + 1)));
      }
      return worst;
    }
    /* the scale of f, and the cell count M at which f is resolved */
    var scale = 0;
    for (i = 0; i <= 40; i++) for (j = 0; j <= 40; j++) {
      var fv = Math.abs(f(L * i / 40, T * j / 40));
      if (isFinite(fv)) scale = Math.max(scale, fv);
    }
    evals += 1681;
    var tolF = 1e-13 * (scale || 1);
    function resolvedOn(fn, a, b, breaks) {
      var pts = [a];
      breaks.forEach(function (v) { if (v > a + 1e-12 * (b - a) && v < b - 1e-12 * (b - a)) pts.push(v); });
      pts.push(b);
      for (var p = 0; p < pts.length - 1; p++) {
        for (var r = 0; r <= D; r++) vals[r] = fn(pts[p] + (CP[r] + 1) * 0.5 * (pts[p + 1] - pts[p]));
        evals += D + 1;
        if (!(tail(vals) <= tolF)) return false;
      }
      return true;
    }
    var M, h, dt, resolved = false;
    for (M = 8; M <= 32 && !resolved; M *= 2) {
      h = L / M; dt = h / c; resolved = true;
      for (var pt = 0; pt < 5 && resolved; pt++) {
        var sp = T * pt / 4;
        for (i = 0; i < M && resolved; i++) resolved = resolvedOn(function (y) { return f(y, sp); }, i * h, (i + 1) * h, fxj);
      }
      var nsl = Math.ceil(T / dt - 1e-9), stride = Math.max(1, Math.ceil(nsl / 48));
      for (var px = 0; px < 5 && resolved; px++) {
        var xp = L * (px + 0.5) / 5;
        for (n = 0; n < nsl && resolved; n += stride) resolved = resolvedOn(function (s) { return f(xp, s); }, n * dt, Math.min(T, (n + 1) * dt), ftj);
      }
    }
    M = resolved ? M / 2 : 32; h = L / M; dt = h / c;
    /* panels: cut at every place a singular characteristic can be at a level */
    var offs = [];
    function addOff(v) { var r = ((v % h) + h) % h; offs.push(r, (h - r) % h); }
    addOff(0);
    fxj.forEach(function (xj) { addOff(xj); });
    ftj.forEach(function (tj) { addOff(c * tj); fxj.forEach(function (xj) { addOff(xj + c * tj); addOff(xj - c * tj); }); });
    offs = offs.map(function (v) { return v > h * (1 - 1e-9) ? 0 : v; }).sort(function (a, b) { return a - b; });
    var B = [];
    offs.forEach(function (v) { if (!B.length || v - B[B.length - 1] > 1e-9 * h) B.push(v); });
    var z = [];
    for (i = 0; i < M; i++) for (q = 0; q < B.length; q++) z.push(i * h + B[q]);
    z.push(L);
    var P = z.length - 1, NP = d + 1, NN = P * NP, X = new Float64Array(NN);
    for (j = 0; j < P; j++) for (k = 0; k <= d; k++) X[j * NP + k] = k === 0 ? z[j] : k === d ? z[j + 1] : z[j] + (xi[k] + 1) * 0.5 * (z[j + 1] - z[j]);
    /* S[k][m]: the integral from -1 to xi_k of the m-th Lagrange polynomial */
    var S = new Float64Array(NP * NP), GS = num.gauss(d), lv = new Float64Array(NP);
    for (k = 1; k <= d; k++) {
      var mm = 0.5 * (xi[k] - 1), rr = 0.5 * (xi[k] + 1);
      for (var g = 0; g < GS.x.length; g++) {
        var y = mm + rr * GS.x[g], den = 0;
        for (j = 0; j <= d; j++) { lv[j] = bw[j] / (y - xi[j]); den += lv[j]; }
        for (j = 0; j <= d; j++) S[k * NP + j] += rr * GS.w[g] * lv[j] / den;
      }
    }
    function ev(arr, s) {
      if (s <= 0) return arr[0];
      if (s >= L) return arr[NN - 1];
      var lo = 0, hi = P - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (z[mid] <= s) lo = mid; else hi = mid - 1; }
      var a = z[lo], yy = 2 * (s - a) / (z[lo + 1] - a) - 1, off = lo * NP, nu = 0, de = 0;
      for (var r = 0; r <= d; r++) {
        var dy = yy - xi[r];
        if (dy === 0) return arr[off + r];
        var wq = bw[r] / dy; nu += wq * arr[off + r]; de += wq;
      }
      return nu / de;
    }
    /* F and G past the ends, for homogeneous end conditions */
    function Fe(lvl, s) {
      if (s >= 0) return ev(lvl.F, s);
      var tp = side[0].type;
      return tp === "fixed" ? -ev(lvl.G, -s) : tp === "free" ? ev(lvl.G, -s) : lvl.F[0];
    }
    function Ge(lvl, s) {
      if (s <= L) return ev(lvl.G, s);
      var tp = side[1].type;
      return tp === "fixed" ? -ev(lvl.F, 2 * L - s) : tp === "free" ? ev(lvl.F, 2 * L - s) + lvl.G[NN - 1] - lvl.F[NN - 1] : lvl.G[NN - 1];
    }
    /* the force unfolded one copy past each end */
    var sL = side[0].sign, sR = side[1].sign;
    function ft(y, s) {
      evals++;
      if (y < 0) return sL ? sL * f(-y, s) : 0;
      if (y > L) return sR ? sR * f(2 * L - y, s) : 0;
      return f(y, s);
    }
    var yb = [0, L];
    fxj.forEach(function (xj) { yb.push(xj, -xj, 2 * L - xj); });
    yb.sort(function (a, b) { return a - b; });
    function yint(s, y0, y1) {
      var acc = 0, a = y0, r = 0;
      while (r < yb.length && yb[r] <= y0) r++;
      while (a < y1) {
        var b = r < yb.length && yb[r] < y1 ? yb[r++] : y1;
        var np = Math.max(1, Math.ceil((b - a) / h - 1e-9)), wd = (b - a) / np;
        for (var p = 0; p < np; p++) {
          var m = a + (p + 0.5) * wd, hw = 0.5 * wd, sum = 0;
          for (var gq = 0; gq < NG; gq++) sum += GQ.w[gq] * ft(m + hw * GQ.x[gq], s);
          acc += sum * hw;
        }
        a = b;
      }
      return acc;
    }
    function sBreaks(x, ta, t) {
      var out = [ta, t], span = c * (t - ta);
      for (var r = 0; r < ftj.length; r++) if (ftj[r] > ta && ftj[r] < t) out.push(ftj[r]);
      for (r = 0; r < yb.length; r++) { var dd = Math.abs(yb[r] - x); if (dd > 1e-14 * L && dd < span) out.push(t - dd / c); }
      return out.sort(function (a, b) { return a - b; });
    }
    /* the force over the triangle under (x, t) down to ta, and its t-derivative */
    function tri(x, ta, t) {
      if (!(t > ta)) return 0;
      var sb = sBreaks(x, ta, t), acc = 0;
      for (var r = 0; r < sb.length - 1; r++) {
        var a = sb[r], b = sb[r + 1];
        if (!(b > a)) continue;
        var m = 0.5 * (a + b), hw = 0.5 * (b - a);
        for (var gq = 0; gq < NG; gq++) {
          var s = m + hw * GQ.x[gq], half = c * (t - s);
          acc += GQ.w[gq] * hw * yint(s, x - half, x + half);
        }
      }
      return acc / (2 * c);
    }
    function line(x, ta, t) {
      var sb = sBreaks(x, ta, t), acc = 0;
      for (var r = 0; r < sb.length - 1; r++) {
        var a = sb[r], b = sb[r + 1];
        if (!(b > a)) continue;
        var m = 0.5 * (a + b), hw = 0.5 * (b - a);
        for (var gq = 0; gq < NG; gq++) {
          var s = m + hw * GQ.x[gq], half = c * (t - s);
          acc += GQ.w[gq] * hw * (ft(x + half, s) + ft(x - half, s));
        }
      }
      return 0.5 * acc;
    }
    /* march the levels */
    var N = Math.max(0, Math.floor(T / dt + 1e-9)), levels = [{ F: new Float64Array(NN), G: new Float64Array(NN) }];
    var wN = new Float64Array(NN), pv = new Float64Array(NN), fm = new Float64Array(NN), gp = new Float64Array(NN);
    for (n = 0; n < N; n++) {
      var cur = levels[n], ta = n * dt, tb = (n + 1) * dt, Fn = new Float64Array(NN), Gn = new Float64Array(NN);
      for (var ix = 0; ix < NN; ix++) {
        var xx = X[ix];
        fm[ix] = Fe(cur, xx - h); gp[ix] = Ge(cur, xx + h);
        wN[ix] = fm[ix] + gp[ix] + tri(xx, ta, tb);
        pv[ix] = line(xx, ta, tb);
      }
      var C = Ge(cur, h) - Fe(cur, -h), base = 0;
      for (j = 0; j < P; j++) {
        var off = j * NP, half = 0.5 * (z[j + 1] - z[j]), Pk = base;
        for (k = 0; k <= d; k++) {
          var sum = 0;
          for (var m2 = 0; m2 <= d; m2++) sum += S[k * NP + m2] * pv[off + m2];
          Pk = base + half * sum;
          var W = c * (gp[off + k] - fm[off + k] - C) + Pk;
          Fn[off + k] = 0.5 * wN[off + k] - W / (2 * c);
          Gn[off + k] = 0.5 * wN[off + k] + W / (2 * c);
        }
        base = Pk;
      }
      levels.push({ F: Fn, G: Gn });
    }
    function at(x, t) {
      if (!(t > 0)) return 0;
      var nl = Math.min(N, Math.floor(t / dt)), ta = nl * dt, tau = Math.max(0, t - ta), lvl = levels[nl];
      return Fe(lvl, x - c * tau) + Ge(lvl, x + c * tau) + tri(x, ta, t);
    }
    return { at: at, info: { cells: M, panels: P, levels: N + 1, slab: dt, resolved: resolved,
      evaluations: function () { return evals; }, ms: now() - t0 } };
  }

  /* ===================================================================
     The wave equation
     =================================================================== */
  /* problem: { L, c, T, u0(x), v0(x) or null (the starting velocity),
                f(x, t) or null (the force per unit mass),
                ends: [{ type: "fixed" | "free" | "absorbing", g(t) or null }, x2],
                breaksX, breaksT: optional places and times where v0, f or
                the end data jump; all are found when not given }
     A fixed end has u = g, a free end du/dn = g (the derivative out of the
     string), and an absorbing end u_t + c du/dn = g: with g = 0 every wave
     leaves through it, and a nonzero g sends a wave in.

     In one dimension the Trefftz functions of the wave equation are exactly
     F(x - ct) + G(x + ct), so the solution splits into a part that the data
     drive, carried exactly, and a part that the force drives, built on
     space-time Trefftz slabs (see waveForce above):
       u = F(x - ct) + G(x + ct) + w(x, t).
     On [0, L], F = u0/2 - V/(2c) and G = u0/2 + V/(2c) with V the integral
     of v0. Past the ends, each condition extends F and G:
       fixed     F(s) = g0(-s/c) - G(-s)
       free      F(s) = G(-s) + c H0(-s/c),         H0 the integral of g0
       absorbing F(s) = F(0) + (1/2) H0(-s/c)
     on the left, and in the mirror image on the right, applied as often as
     the waves reflect. The integrals of v0 and of the end data are Gauss
     rules on panels split at their jumps, so this part is exact up to
     rounding, and a jump in the data travels as a jump. The force part w
     needs f resolved by polynomials of degree 24 on cells of L/32 or wider
     and slabs of L/(32c) or longer, away from its jumps; its jumps must lie
     on lines x = const or t = const (found automatically, or given in
     breaksX and breaksT). Measured against independent quadrature of the
     domain of dependence: 1e-15 to 1e-13 relative, including forces that
     switch on and off, moving loads and fast drives. Setup takes 1-10 ms
     without a force and 20-800 ms with one; a row of 200 points then takes
     about 1 ms.
     options: none at present (the second argument is reserved).
     Returns { at(x, t), row(xs, t, out), info } with info = { method,
     reflections (cT/L), jumpsV0, forceJumpsX, forceJumpsT, force: null or
     { cells, panels, levels, slab, resolved, evaluations(), ms }, ms }. */
  TZ.wave = function (pb, o) {
    o = o || {};
    var t0 = now(), L = pb.L, c = pb.c, T = pb.T, u0 = pb.u0, v0 = pb.v0 || null, f = pb.f || null, ends = pb.ends;
    var NG = 12, GQ = num.gauss(NG), np = 16;
    var tolX = 1e-12 * L, tolT = 1e-12 * T;
    function uniq(list, lo, hi, eps) {
      var out = [];
      list.slice().sort(function (a, b) { return a - b; }).forEach(function (v) {
        if (v > lo + eps && v < hi - eps && (!out.length || v - out[out.length - 1] > eps)) out.push(v);
      });
      return out;
    }
    function gaussInt(fn, a, b) {
      if (!(b > a)) return 0;
      var m = 0.5 * (a + b), h = 0.5 * (b - a), s = 0;
      for (var i = 0; i < NG; i++) s += GQ.w[i] * fn(m + h * GQ.x[i]);
      return s * h;
    }
    /* the integral of fn from a to x, x in [a, b], on panels split at breaks */
    function primitive(fn, a, b, breaks, panels) {
      var nodes = [a], cum = [0], i;
      var pts = uniq(breaks.concat(Array.from({ length: panels - 1 }, function (_, k) { return a + (b - a) * (k + 1) / panels; })), a, b, 1e-12 * (b - a));
      nodes = nodes.concat(pts, [b]);
      for (i = 0; i < nodes.length - 1; i++) cum.push(cum[i] + gaussInt(fn, nodes[i], nodes[i + 1]));
      return function (x) {
        if (!(x > a)) return 0;
        if (x >= b) return cum[cum.length - 1];
        var lo = 0, hi = nodes.length - 2;
        while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (nodes[mid] <= x) lo = mid; else hi = mid - 1; }
        return cum[lo] + gaussInt(fn, nodes[lo], x);
      };
    }

    /* ---------- the parts that travel: F and G ---------- */
    var jv = v0 ? uniq((pb.breaksX || []).concat(num.jumps(v0, 0, L)), 0, L, tolX) : [];
    var V = v0 ? primitive(v0, 0, L, jv, 4 * np) : function () { return 0; };
    function Fb(x) { return 0.5 * u0(x) - V(x) / (2 * c); }
    function Gb(x) { return 0.5 * u0(x) + V(x) / (2 * c); }
    var side = ends.map(function (e) {
      var g = e.g || null, type = e.type, out = { type: type, g: g, sign: type === "fixed" ? -1 : type === "free" ? 1 : 0 };
      out.jumps = g ? uniq(num.jumps(g, 0, T, { n: 1500 }).concat(pb.breaksT || []), 0, T, tolT) : [];
      if (g && type !== "fixed") out.H = primitive(g, 0, T * (1 + 1e-9), out.jumps, 64);
      return out;
    });
    var F0 = Fb(0), GL0 = Gb(L), FL0 = Fb(L);
    function Fat(sv) {
      if (sv >= 0) return Fb(Math.min(sv, L));
      var tau = -sv / c, e = side[0];
      if (e.type === "absorbing") return F0 + (e.H ? 0.5 * e.H(tau) : 0);
      if (e.type === "fixed") return (e.g ? e.g(tau) : 0) - Gat(-sv);
      return Gat(-sv) + (e.H ? c * e.H(tau) : 0);
    }
    function Gat(sv) {
      if (sv <= L) return Gb(Math.max(sv, 0));
      var tau = (sv - L) / c, e = side[1];
      if (e.type === "absorbing") return GL0 + (e.H ? 0.5 * e.H(tau) : 0);
      if (e.type === "fixed") return (e.g ? e.g(tau) : 0) - Fat(2 * L - sv);
      return Fat(2 * L - sv) + (GL0 - FL0) + (e.H ? c * e.H(tau) : 0);
    }

    /* ---------- the force: slabs that follow the characteristics ---------- */
    var fxj = [], ftj = [];
    if (f) {
      [0, 1 / 3, 2 / 3, 1].forEach(function (r) {
        fxj = fxj.concat(num.jumps(function (x) { return f(x, r * T); }, 0, L));
      });
      fxj = uniq(fxj.concat(pb.breaksX || []), 0, L, tolX);
      for (var pr = 0; pr < 6; pr++) {
        var xpr = L * (pr + 0.5) / 6;
        ftj = ftj.concat(num.jumps(function (t) { return f(xpr, t); }, 0, T, { n: 1500 }));
      }
      ftj = uniq(ftj.concat(pb.breaksT || []), 0, T, tolT);
    }
    var force = f ? waveForce(f, L, c, T, side, fxj, ftj) : null;

    function at(x, t) {
      if (!(t > 0)) return u0(Math.min(L, Math.max(0, x)));
      t = Math.min(t, T);
      x = Math.min(L, Math.max(0, x));
      if (x === 0 && side[0].type === "fixed") return side[0].g ? side[0].g(t) : 0;
      if (x === L && side[1].type === "fixed") return side[1].g ? side[1].g(t) : 0;
      return Fat(x - c * t) + Gat(x + c * t) + (force ? force.at(x, t) : 0);
    }
    function row(xs, t, out) {
      out = out || new Float64Array(xs.length);
      for (var j = 0; j < xs.length; j++) out[j] = at(xs[j], t);
      return out;
    }
    return {
      at: at, row: row,
      info: { method: "characteristics", reflections: c * T / L, jumpsV0: jv, forceJumpsX: fxj, forceJumpsT: ftj,
        force: force ? force.info : null, ms: now() - t0 }
    };
  };

})(typeof window !== "undefined" ? window : globalThis);

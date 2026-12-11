/* toolkit.js: shared machinery for the interactive tools that use the site design.

   K.Plot     figures on <canvas>: axes, curves, heat maps, contours, color bars
   K.cmap     color maps built in the OKLab color space, matched to the theme
   K.expr     a compiler for functions the reader types, with a typeset preview
   K.num      numerical routines: tridiagonal and banded solvers, Runge-Kutta,
              roots, quadrature, FFT, Bessel functions, symmetric eigenvalues
   K.ui       wiring for sliders, function fields, segmented controls, chips
   K.loop     an animation loop that pauses when the page is hidden

   No dependencies. MathJax typesets the previews when the page loads it.
   The numerical part also runs under Node for testing. See docs/TOOLKIT.md. */
(function (G) {
  "use strict";
  var K = G.K = G.K || {};
  var hasDOM = typeof document !== "undefined";
  var PI = Math.PI;

  /* =====================================================================
     Small helpers
     ===================================================================== */
  K.$ = function (s, root) { return typeof s === "string" ? (root || document).querySelector(s) : s; };
  K.$$ = function (s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); };
  K.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  K.debounce = function (fn, ms) {
    var id = 0;
    return function () { var a = arguments, self = this; clearTimeout(id); id = setTimeout(function () { fn.apply(self, a); }, ms); };
  };
  /* run fn once on the next animation frame, however often it is asked for */
  K.raf = function (fn) {
    var pending = false;
    return function () {
      if (pending) return; pending = true;
      requestAnimationFrame(function () { pending = false; fn(); });
    };
  };

  var SUP = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "-": "⁻", "\u2212": "⁻", "+": "⁺" };
  K.sup = function (n) { return String(n).split("").map(function (c) { return SUP[c] || c; }).join(""); };
  function minus(s) { return String(s).replace(/^-/, "−").replace(/e-/, "e−"); }
  K.minus = minus;
  /* a number for reading: 3 significant figures, a true minus sign, x10^n for very large or small */
  K.fmt = function (v, sig, o) {
    if (v === null || v === undefined || isNaN(v)) return "—";
    if (!isFinite(v)) return v > 0 ? "∞" : "−∞";
    sig = sig || 3;
    if (v === 0) return "0";
    var a = Math.abs(v), e = Math.floor(Math.log10(a));
    var lo = o && o.sciBelow != null ? o.sciBelow : -4, hi = o && o.sciAbove != null ? o.sciAbove : 6;
    if (e >= hi || e <= lo) {
      var m = v / Math.pow(10, e), ms = m.toFixed(Math.max(0, sig - 1));
      if (Math.abs(+ms) >= 10) { e += 1; ms = (v / Math.pow(10, e)).toFixed(Math.max(0, sig - 1)); }
      ms = ms.replace(/\.?0+$/, "");
      return minus(ms) + "×10" + K.sup(e);
    }
    var d = Math.max(0, sig - 1 - e), s = v.toFixed(Math.min(d, 12));
    if (o && o.trim && s.indexOf(".") >= 0) s = s.replace(/\.?0+$/, "");
    return minus(s);
  };
  K.fixed = function (v, d) { return isFinite(v) ? minus(v.toFixed(d)) : K.fmt(v); };
  /* a percentage with d decimals (default 1); a nonzero value too small for d
     decimals keeps one significant digit, so it never reads as zero */
  K.pct = function (v, d) {
    if (!isFinite(v)) return "—";
    var p = 100 * v, a = Math.abs(p), s;
    d = d == null ? 1 : d;
    if (a > 0 && a < 0.5 * Math.pow(10, -d)) {
      if (a < 1e-6) return K.fmt(p, 1) + "%";
      s = p.toFixed(Math.floor(-Math.log10(a)) + 1).replace(/(\.\d*?[1-9])0+$/, "$1");
      return minus(s) + "%";
    }
    return minus(p.toFixed(d)) + "%";
  };

  /* =====================================================================
     Theme and palette
     ===================================================================== */
  var FALLBACK = {
    ink: "#1d1e28", muted: "#474852", faint: "#5b5c66", rule: "#e7e1d8", bg: "#faf9f7", wash: "#f3eee6",
    plate: "#fffdf9", grid: "rgba(29,30,40,.075)", axis: "#9a958c", accent: "#b7860b", link: "#5c0a14",
    good: "#3f7a4a", warn: "#a87a0a", bad: "#b5452f", focus: "#2f6fd6", sans: "Nunito Sans, system-ui, sans-serif"
  };
  var SERIES = ["#1d1e28", "#b5452f", "#2a6f97", "#b7860b", "#5b7a3a", "#7a3e78"];
  function cssVar(name) {
    if (!hasDOM) return "";
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  K.css = cssVar;
  K.isDark = function () {
    if (!hasDOM) return false;
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t === "dark";
    return !!(G.matchMedia && G.matchMedia("(prefers-color-scheme: dark)").matches);
  };
  var palCache = null;
  K.pal = function () {
    if (palCache) return palCache;
    var p = {};
    Object.keys(FALLBACK).forEach(function (n) { p[n] = cssVar("--" + n) || FALLBACK[n]; });
    p.series = [1, 2, 3, 4, 5, 6].map(function (i) { return cssVar("--s" + i) || SERIES[i - 1]; });
    p.dark = K.isDark();
    p.font = p.sans.replace(/"/g, "'");
    return (palCache = p);
  };
  /* "#rrggbb" or "rgb(...)" with a given opacity */
  K.alpha = function (c, a) {
    var rgb = parseColor(c);
    return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + a + ")";
  };
  function parseColor(c) {
    c = String(c).trim();
    if (c[0] === "#") {
      var h = c.slice(1);
      if (h.length === 3) h = h.replace(/./g, "$&$&");
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    var m = c.match(/[\d.]+/g);
    return m ? [+m[0], +m[1], +m[2]] : [0, 0, 0];
  }
  K.parseColor = parseColor;
  /* mix two colors in OKLab, t in [0, 1] */
  K.mix = function (c1, c2, t) {
    var a = rgbToOklab(parseColor(c1)), b = rgbToOklab(parseColor(c2));
    var r = oklabToRgb([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    return "rgb(" + r[0] + "," + r[1] + "," + r[2] + ")";
  };

  var themeSubs = [], lastDark = null;
  K.onTheme = function (fn) { themeSubs.push(fn); };
  function themeChanged(force) {
    var d = K.isDark();
    if (!force && d === lastDark) return;
    lastDark = d; palCache = null; lutCache = {};
    K._plots.forEach(function (p) { p.render(); });
    themeSubs.forEach(function (fn) { try { fn(d); } catch (e) { console.error(e); } });
  }
  K._plots = [];
  K.redraw = function () { themeChanged(true); };
  if (hasDOM) {
    lastDark = K.isDark();
    new MutationObserver(function () { themeChanged(false); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class"] });
    if (G.matchMedia) {
      var mq = G.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", function () { themeChanged(false); });
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { themeChanged(true); });
  }

  /* =====================================================================
     Color maps, interpolated in OKLab so that steps look even
     ===================================================================== */
  function s2l(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function l2s(c) { var v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(v * 255))); }
  function rgbToOklab(rgb) {
    var r = s2l(rgb[0]), g = s2l(rgb[1]), b = s2l(rgb[2]);
    var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  function oklabToRgb(lab) {
    var l = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
    var m = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
    var s = lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2];
    l = l * l * l; m = m * m * m; s = s * s * s;
    return [l2s(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      l2s(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      l2s(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)];
  }
  var MAPS = {
    /* sequential, low values sink into the page: paper to deep wine, or night to cream */
    heat: {
      light: [[0, "#f8f3ea"], [0.2, "#f1dba9"], [0.42, "#e5a65f"], [0.63, "#c95c3b"], [0.82, "#8e2f3d"], [1, "#3c1634"]],
      dark: [[0, "#1d1c22"], [0.2, "#3c2034"], [0.42, "#7e2d3b"], [0.62, "#c2553a"], [0.8, "#e99c52"], [1, "#f9e5b4"]]
    },
    /* sequential, the same in both themes: deep indigo through wine and amber to cream */
    ember: {
      light: [[0, "#14142b"], [0.18, "#2f2454"], [0.38, "#6e2c5e"], [0.56, "#a83f4a"], [0.72, "#d96b3a"], [0.86, "#efa94f"], [1, "#fbeac0"]]
    },
    /* diverging, zero sits on the page color: steel blue below, terracotta above */
    tide: {
      light: [[0, "#143a5e"], [0.17, "#2e6a98"], [0.35, "#90b7d5"], [0.5, "#f7f3ec"], [0.65, "#e4a689"], [0.83, "#b8503a"], [1, "#661d19"]],
      dark: [[0, "#d2e6f6"], [0.17, "#86b6de"], [0.36, "#2f5f88"], [0.5, "#1d1c22"], [0.64, "#8b3b2d"], [0.83, "#da7550"], [1, "#f9ccb5"]]
    },
    /* one hue: the page color to ink */
    ink: {
      light: [[0, "#f8f5ef"], [0.5, "#9a958c"], [1, "#1d1e28"]],
      dark: [[0, "#1d1c22"], [0.5, "#7d7870"], [1, "#f2eee7"]]
    },
    /* sequential cool: paper to deep blue-green, for densities and concentrations */
    sea: {
      light: [[0, "#f6f3ec"], [0.25, "#c9dfd8"], [0.5, "#7fb0b0"], [0.75, "#2f7287"], [1, "#16334f"]],
      dark: [[0, "#1d1c22"], [0.25, "#1f3a45"], [0.5, "#2f6f80"], [0.75, "#76b2b5"], [1, "#d9efe6"]]
    }
  };
  var lutCache = {};
  function buildLUT(stops) {
    var lab = stops.map(function (s) { return [s[0]].concat(rgbToOklab(parseColor(s[1]))); });
    var lut = new Uint8ClampedArray(256 * 3);
    for (var i = 0; i < 256; i++) {
      var t = i / 255, k = 0;
      while (k < lab.length - 2 && t > lab[k + 1][0]) k++;
      var a = lab[k], b = lab[k + 1], u = (t - a[0]) / (b[0] - a[0] || 1);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      var rgb = oklabToRgb([a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, a[3] + (b[3] - a[3]) * u]);
      lut[3 * i] = rgb[0]; lut[3 * i + 1] = rgb[1]; lut[3 * i + 2] = rgb[2];
    }
    return lut;
  }
  /* K.cmap(name) -> {lut, rgb(t), css(t, alpha)}; t in [0, 1] */
  K.cmap = function (name) {
    var dark = K.isDark(), key = name + (dark ? ":d" : ":l");
    if (lutCache[key]) return lutCache[key];
    var def = MAPS[name] || MAPS.heat, stops = (dark && def.dark) || def.light;
    var lut = buildLUT(stops);
    var cm = {
      name: name, lut: lut,
      rgb: function (t) { var i = 3 * Math.round(K.clamp(t, 0, 1) * 255); return [lut[i], lut[i + 1], lut[i + 2]]; },
      css: function (t, a) { var c = this.rgb(t); return a == null ? "rgb(" + c.join(",") + ")" : "rgba(" + c.join(",") + "," + a + ")"; }
    };
    return (lutCache[key] = cm);
  };
  K.cmap.names = Object.keys(MAPS);
  K.cmap.define = function (name, light, dark) { MAPS[name] = { light: light, dark: dark }; lutCache = {}; };

  /* =====================================================================
     Expressions the reader types: sin(pi*x), x(1-x)^2, |x-1|, H(x-0.5)
     compile once to a JavaScript function; also produce TeX for a preview
     ===================================================================== */
  var GREEK = ["alpha", "beta", "gamma", "delta", "epsilon", "eps", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu", "nu",
    "xi", "rho", "sigma", "tau", "upsilon", "phi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Sigma", "Phi", "Psi", "Omega"];
  var UNI = { "π": "pi", "−": "-", "×": "*", "·": "*", "⋅": "*", "÷": "/", "²": "^2", "³": "^3",
    "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "ε": "eps", "θ": "theta", "λ": "lambda",
    "μ": "mu", "ν": "nu", "ξ": "xi", "ρ": "rho", "σ": "sigma", "τ": "tau", "φ": "phi", "ω": "omega",
    "≤": "<=", "≥": ">=", "≠": "!=" };
  /* name: [js, number of arguments (-1 any), tex] */
  var FN = {
    sin: ["Math.sin", 1, "\\sin"], cos: ["Math.cos", 1, "\\cos"], tan: ["Math.tan", 1, "\\tan"],
    sec: ["_.sec", 1, "\\sec"], csc: ["_.csc", 1, "\\csc"], cot: ["_.cot", 1, "\\cot"],
    asin: ["Math.asin", 1, "\\arcsin"], acos: ["Math.acos", 1, "\\arccos"], atan: ["Math.atan", 1, "\\arctan"],
    arcsin: ["Math.asin", 1, "\\arcsin"], arccos: ["Math.acos", 1, "\\arccos"], arctan: ["Math.atan", 1, "\\arctan"],
    atan2: ["Math.atan2", 2, "\\operatorname{atan2}"],
    sinh: ["Math.sinh", 1, "\\sinh"], cosh: ["Math.cosh", 1, "\\cosh"], tanh: ["Math.tanh", 1, "\\tanh"],
    asinh: ["Math.asinh", 1, "\\operatorname{arsinh}"], acosh: ["Math.acosh", 1, "\\operatorname{arcosh}"], atanh: ["Math.atanh", 1, "\\operatorname{artanh}"],
    sech: ["_.sech", 1, "\\operatorname{sech}"],
    exp: ["Math.exp", 1, "exp"], log: ["Math.log", 1, "\\ln"], ln: ["Math.log", 1, "\\ln"],
    log10: ["Math.log10", 1, "\\log_{10}"], log2: ["Math.log2", 1, "\\log_{2}"],
    sqrt: ["Math.sqrt", 1, "sqrt"], cbrt: ["Math.cbrt", 1, "cbrt"], abs: ["Math.abs", 1, "abs"],
    sign: ["Math.sign", 1, "\\operatorname{sgn}"], sgn: ["Math.sign", 1, "\\operatorname{sgn}"],
    floor: ["Math.floor", 1, "floor"], ceil: ["Math.ceil", 1, "ceil"], round: ["Math.round", 1, "\\operatorname{round}"],
    min: ["Math.min", -1, "\\min"], max: ["Math.max", -1, "\\max"], hypot: ["Math.hypot", -1, "\\operatorname{hypot}"],
    pow: ["Math.pow", 2, "pow"], mod: ["_.mod", 2, "mod"],
    H: ["_.H", 1, "H"], heaviside: ["_.H", 1, "H"], step: ["_.H", 1, "H"],
    "if": [null, 3, "if"],
    J: ["_.J", 2, "J"], besselj: ["_.J", 2, "J"], J0: ["_.J0", 1, "J_0"], J1: ["_.J1", 1, "J_1"],
    erf: ["_.erf", 1, "\\operatorname{erf}"], sinc: ["_.sinc", 1, "\\operatorname{sinc}"]
  };
  var HELP = {
    sec: function (x) { return 1 / Math.cos(x); }, csc: function (x) { return 1 / Math.sin(x); }, cot: function (x) { return 1 / Math.tan(x); },
    sech: function (x) { return 1 / Math.cosh(x); },
    mod: function (a, b) { var r = a % b; return r < 0 ? r + Math.abs(b) : r; },
    H: function (x) { return x > 0 ? 1 : x < 0 ? 0 : 0.5; },
    J: function (n, x) { return besselJ(Math.round(n), x); }, J0: function (x) { return besselJ(0, x); }, J1: function (x) { return besselJ(1, x); },
    erf: function (x) { return erf(x); }, sinc: function (x) { return x === 0 ? 1 : Math.sin(x) / x; }
  };

  function ExprError(msg, pos) { this.message = msg; this.pos = pos; }

  function tokenize(src) {
    var s = src, out = [], i = 0, k;
    for (k in UNI) s = s.split(k).join(UNI[k]);
    s = s.replace(/\*\*/g, "^");
    while (i < s.length) {
      var c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      var m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (m) { out.push({ t: "num", v: parseFloat(m[0]), s: m[0], p: i }); i += m[0].length; continue; }
      m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(s.slice(i));
      if (m) { out.push({ t: "id", v: m[0], p: i }); i += m[0].length; continue; }
      m = /^(<=|>=|==|!=|&&|\|\||[-+*\/^(),<>!|?:=\[\]])/.exec(s.slice(i));
      if (m) {
        var v = m[0] === "=" ? "==" : m[0];
        /* "||" after an operator opens two absolute values, as in ||x|-1| */
        var prev = out[out.length - 1];
        if (v === "||" && !(prev && (prev.t === "num" || prev.t === "id" || (prev.t === "op" && prev.v === ")")))) { v = "|"; m = ["|"]; }
        if (v === "[") v = "("; else if (v === "]") v = ")";
        out.push({ t: "op", v: v, p: i }); i += m[0].length; continue;
      }
      throw new ExprError("I don’t understand the character “" + c + "”", i);
    }
    out.push({ t: "end", p: s.length });
    return out;
  }

  /* split an unknown run of letters into known names: "pix" -> pi x, "xt" -> x t */
  function splitName(name, known, isCall) {
    var n = name.length, best = new Array(n + 1);
    best[0] = [];
    for (var i = 0; i < n; i++) {
      if (!best[i]) continue;
      for (var j = n; j > i; j--) {
        var part = name.slice(i, j), last = j === n;
        var ok = known(part) || (last && isCall && FN.hasOwnProperty(part));
        if (ok && (!best[j] || best[j].length > best[i].length + 1)) best[j] = best[i].concat([part]);
      }
    }
    return best[n];
  }

  function parse(src, scope) {
    var toks = tokenize(src), p = 0, absDepth = 0;
    function peek() { return toks[p]; }
    function next() { return toks[p++]; }
    function isOp(v) { var t = toks[p]; return t.t === "op" && t.v === v; }
    function expect(v) {
      if (!isOp(v)) {
        var t = toks[p];
        throw new ExprError(t.t === "end" ? "Missing “" + v + "” at the end" : "Expected “" + v + "”", t.p);
      }
      p++;
    }
    function known(name) { return scope.vars.indexOf(name) >= 0 || scope.params.hasOwnProperty(name) || name === "pi" || name === "e"; }

    function ternary() {
      var c = or();
      if (isOp("?")) { next(); var a = ternary(); expect(":"); var b = ternary(); return { k: "if", c: c, a: a, b: b }; }
      return c;
    }
    function or() { var a = and(); while (isOp("||")) { next(); a = { k: "or", a: a, b: and() }; } return a; }
    function and() { var a = cmp(); while (isOp("&&")) { next(); a = { k: "and", a: a, b: cmp() }; } return a; }
    function cmp() {
      var a = add(), t = peek();
      if (t.t === "op" && /^(<|>|<=|>=|==|!=)$/.test(t.v)) { next(); return { k: "cmp", op: t.v, a: a, b: add() }; }
      return a;
    }
    function add() {
      var a = mul();
      for (;;) {
        var t = peek();
        if (t.t === "op" && (t.v === "+" || t.v === "-")) { next(); a = { k: "bin", op: t.v, a: a, b: mul() }; }
        else return a;
      }
    }
    function startsPrimary(t) {
      if (t.t === "num" || t.t === "id") return true;
      if (t.t === "op" && t.v === "(") return true;
      if (t.t === "op" && t.v === "|" && absDepth === 0) return true;
      return false;
    }
    function mul() {
      var a = unary();
      for (;;) {
        var t = peek();
        if (t.t === "op" && (t.v === "*" || t.v === "/")) { next(); a = { k: "bin", op: t.v, a: a, b: unary() }; }
        else if (startsPrimary(t)) { a = { k: "bin", op: "*", a: a, b: power(), implicit: true }; }
        else return a;
      }
    }
    function unary() {
      var t = peek();
      if (t.t === "op" && t.v === "-") { next(); return { k: "neg", a: unary() }; }
      if (t.t === "op" && t.v === "+") { next(); return unary(); }
      if (t.t === "op" && t.v === "!") { next(); return { k: "not", a: unary() }; }
      return power();
    }
    function power() {
      var b = primary();
      if (isOp("^")) { next(); return { k: "pow", a: b, b: unary() }; }
      return b;
    }
    function args() {
      expect("(");
      var list = [];
      if (isOp(")")) { next(); return list; }
      list.push(ternary());
      while (isOp(",")) { next(); list.push(ternary()); }
      expect(")");
      return list;
    }
    function call(name, t) {
      var spec = FN[name], list = args();
      if (spec[1] >= 0 && list.length !== spec[1])
        throw new ExprError(name + " takes " + spec[1] + (spec[1] === 1 ? " argument" : " arguments"), t.p);
      if (spec[1] < 0 && list.length < 1) throw new ExprError(name + " needs at least one argument", t.p);
      if (name === "if") return { k: "if", c: list[0], a: list[1], b: list[2] };
      return { k: "call", f: name, args: list };
    }
    function nameNode(name) {
      if (scope.vars.indexOf(name) >= 0) return { k: "var", name: name };
      if (scope.params.hasOwnProperty(name)) return { k: "par", name: name };
      if (name === "pi") return { k: "const", name: "pi" };
      if (name === "e") return { k: "const", name: "e" };
      return null;
    }
    function primary() {
      var t = next();
      if (t.t === "num") return { k: "num", v: t.v, s: t.s };
      if (t.t === "op" && t.v === "(") { var e = ternary(); expect(")"); return e; }
      if (t.t === "op" && t.v === "|") {
        absDepth++; var inner = ternary(); absDepth--;
        expect("|");
        return { k: "call", f: "abs", args: [inner] };
      }
      if (t.t === "id") {
        var name = t.v, isCall = isOp("(");
        if (isCall && FN.hasOwnProperty(name) && !nameNode(name)) return call(name, t);
        var node = nameNode(name);
        if (node) return node;
        if (FN.hasOwnProperty(name)) throw new ExprError("Write " + name + "(…) with brackets", t.p);
        var parts = splitName(name, known, isCall);
        if (parts && parts.length > 1) {
          var nodes = parts.map(function (q, i) {
            if (i === parts.length - 1 && isCall && FN.hasOwnProperty(q) && !nameNode(q)) return call(q, t);
            return nameNode(q);
          });
          return nodes.reduce(function (acc, b) { return { k: "bin", op: "*", a: acc, b: b, implicit: true }; });
        }
        var allowed = scope.vars.concat(Object.keys(scope.params)).map(function (v) { return v; });
        throw new ExprError("Unknown name “" + name + "”" + (allowed.length ? ". You can use " + allowed.join(", ") + ", pi and e" : ""), t.p);
      }
      if (t.t === "end") throw new ExprError(p <= 1 ? "Type a formula" : "The formula ends too early", t.p);
      throw new ExprError("Unexpected “" + t.v + "”", t.p);
    }

    var tree = ternary();
    var t = peek();
    if (t.t !== "end") {
      if (t.t === "op" && t.v === ")") throw new ExprError("There is a “)” without its “(”", t.p);
      if (t.t === "op" && t.v === "|") throw new ExprError("Unmatched “|”", t.p);
      throw new ExprError("Unexpected “" + (t.v || "") + "”", t.p);
    }
    return tree;
  }

  function toJS(n) {
    switch (n.k) {
      case "num": return "(" + n.v + ")";
      case "var": return n.name;
      case "par": return "P[" + JSON.stringify(n.name) + "]";
      case "const": return n.name === "pi" ? "Math.PI" : "Math.E";
      case "neg": return "(-" + toJS(n.a) + ")";
      case "not": return "((" + toJS(n.a) + ")===0?1:0)";
      case "bin": return "(" + toJS(n.a) + n.op + toJS(n.b) + ")";
      case "pow":
        if (n.b.k === "num" && n.b.v === 2) return "(function(q){return q*q;})(" + toJS(n.a) + ")";
        return "Math.pow(" + toJS(n.a) + "," + toJS(n.b) + ")";
      case "cmp": return "((" + toJS(n.a) + ({ "==": "===", "!=": "!==" }[n.op] || n.op) + toJS(n.b) + ")?1:0)";
      case "and": return "(((" + toJS(n.a) + ")!==0&&(" + toJS(n.b) + ")!==0)?1:0)";
      case "or": return "(((" + toJS(n.a) + ")!==0||(" + toJS(n.b) + ")!==0)?1:0)";
      case "if": return "((" + toJS(n.c) + ")!==0?(" + toJS(n.a) + "):(" + toJS(n.b) + "))";
      case "call": return FN[n.f][0] + "(" + n.args.map(toJS).join(",") + ")";
    }
    throw new Error("toJS: " + n.k);
  }

  /* ---------- TeX for the preview ---------- */
  var PREC = { "if": 1, or: 2, and: 3, cmp: 4, add: 5, mul: 6, neg: 7, pow: 8, atom: 9 };
  function prec(n) {
    if (n.k === "bin") return n.op === "+" || n.op === "-" ? PREC.add : PREC.mul;
    if (n.k === "neg" || n.k === "not") return PREC.neg;
    if (n.k === "pow") return PREC.pow;
    if (n.k === "num" && /e/i.test(n.s || "")) return PREC.mul;
    return PREC[n.k] || PREC.atom;
  }
  function texName(name) {
    var m = /^([A-Za-z]+?)_?(\d+)$/.exec(name);
    if (m && m[1].length) return texName(m[1]) + "_{" + m[2] + "}";
    if (name === "eps" || name === "epsilon") return "\\varepsilon";
    if (name === "phi") return "\\varphi";
    if (GREEK.indexOf(name) >= 0) return "\\" + name;
    if (name.length === 1) return name;
    return "\\mathit{" + name + "}";
  }
  function texNum(n) {
    var s = n.s || String(n.v), m = /^([\d.]+)[eE]([+-]?\d+)$/.exec(s);
    if (m) return (m[1] === "1" ? "" : m[1] + "\\times ") + "10^{" + (+m[2]) + "}";
    return s;
  }
  function wrap(s, need) { return need ? "\\left(" + s + "\\right)" : s; }
  function startsWithDigit(s) { return /^[\d.]/.test(s); }
  function texOf(n) {
    switch (n.k) {
      case "num": return texNum(n);
      case "var": case "par": return texName(n.name);
      case "const": return n.name === "pi" ? "\\pi" : "e";
      case "neg": return "-" + wrap(texOf(n.a), prec(n.a) <= PREC.add);
      case "not": return "\\lnot " + wrap(texOf(n.a), prec(n.a) < PREC.atom);
      case "bin": {
        if (n.op === "/") return "\\frac{" + texOf(n.a) + "}{" + texOf(n.b) + "}";
        if (n.op === "+") return texOf(n.a) + " + " + texOf(n.b);
        if (n.op === "-") return texOf(n.a) + " - " + wrap(texOf(n.b), prec(n.b) <= PREC.add);
        var L = wrap(texOf(n.a), prec(n.a) < PREC.mul), R = wrap(texOf(n.b), prec(n.b) <= PREC.mul && n.b.k !== "bin" || prec(n.b) < PREC.mul);
        if (n.b.k === "bin" && n.b.op === "/") R = texOf(n.b);
        var dot = startsWithDigit(R) || (n.b.k === "neg") || (n.a.k === "bin" && n.a.op === "/" && n.b.k === "bin" && n.b.op === "/");
        return L + (dot ? " \\cdot " : " ") + R;
      }
      case "pow": {
        var base = n.a, e = texOf(n.b);
        if (base.k === "call" && /^\\(sin|cos|tan|sinh|cosh|tanh|sec|csc|cot)$/.test(FN[base.f][2]) && n.b.k === "num")
          return FN[base.f][2] + "^{" + e + "}" + "\\left(" + texOf(base.args[0]) + "\\right)";
        var bt = texOf(base);
        var needs = prec(base) < PREC.atom || base.k === "call" && base.f !== "abs" && base.f !== "sqrt";
        if (base.k === "call" && base.f === "exp") needs = true;
        return wrap(bt, needs) + "^{" + e + "}";
      }
      case "cmp": return texOf(n.a) + " " + { "<": "<", ">": ">", "<=": "\\le", ">=": "\\ge", "==": "=", "!=": "\\ne" }[n.op] + " " + texOf(n.b);
      case "and": return texOf(n.a) + " \\;\\text{and}\\; " + texOf(n.b);
      case "or": return texOf(n.a) + " \\;\\text{or}\\; " + texOf(n.b);
      case "if": return "\\begin{cases}" + texOf(n.a) + " & " + texOf(n.c) + " \\\\ " + texOf(n.b) + " & \\text{otherwise}\\end{cases}";
      case "call": return texCall(n);
    }
    return "";
  }
  function texCall(n) {
    var a = n.args.map(texOf), f = n.f, spec = FN[f][2];
    switch (spec) {
      case "exp": return "e^{" + a[0] + "}";
      case "sqrt": return "\\sqrt{" + a[0] + "}";
      case "cbrt": return "\\sqrt[3]{" + a[0] + "}";
      case "abs": return "\\left|" + a[0] + "\\right|";
      case "floor": return "\\left\\lfloor " + a[0] + "\\right\\rfloor";
      case "ceil": return "\\left\\lceil " + a[0] + "\\right\\rceil";
      case "pow": return wrap(a[0], prec(n.args[0]) < PREC.atom) + "^{" + a[1] + "}";
      case "mod": return a[0] + " \\bmod " + wrap(a[1], prec(n.args[1]) < PREC.atom);
      case "J": return "J_{" + a[0] + "}\\left(" + a[1] + "\\right)";
      case "if": return "";
    }
    var arg = a.join(", "), big = /\\frac|\\left/.test(arg);
    if (/^\\(sin|cos|tan|sinh|cosh|tanh|ln)$/.test(spec) && n.args.length === 1 && prec(n.args[0]) >= PREC.atom && !/\\frac/.test(arg) && n.args[0].k !== "call")
      return spec + " " + arg;
    return spec + (big ? "\\left(" + arg + "\\right)" : "(" + arg + ")");
  }

  /* K.expr.compile("sin(pi*x)", {vars:["x"], params:{L:1}}) -> {ok, f, tex, error, pos}
     f takes the variables in order; parameters are read live from the params object */
  K.expr = {
    compile: function (src, o) {
      o = o || {};
      var scope = { vars: o.vars || ["x"], params: o.params || {} };
      src = String(src == null ? "" : src);
      if (!src.trim()) return { ok: false, error: "Type a formula", pos: 0, src: src };
      try {
        var tree = parse(src, scope);
        var js = toJS(tree);
        /* eslint-disable-next-line no-new-func */
        var f = new Function("_", "P", "return function(" + scope.vars.join(",") + "){return " + js + ";};")(HELP, scope.params);
        var tex = "";
        try { tex = texOf(tree); } catch (e) { tex = ""; }
        return { ok: true, f: f, tex: tex, src: src, tree: tree };
      } catch (e) {
        if (e instanceof ExprError) return { ok: false, error: e.message, pos: e.pos, src: src };
        return { ok: false, error: "That formula did not compile", pos: 0, src: src };
      }
    },
    /* the value of a constant expression such as "1.25e-5" or "2*pi" */
    value: function (src, params) {
      var r = K.expr.compile(src, { vars: [], params: params || {} });
      if (!r.ok) return NaN;
      var v = r.f();
      return typeof v === "number" ? v : NaN;
    },
    tex: function (src, o) { var r = K.expr.compile(src, o); return r.ok ? r.tex : ""; },
    /* does a compiled formula (or its tree) use the variable or parameter name?
       K.expr.uses(r, "t") tells a source q(x, t) that is steady in time */
    uses: function (r, name) {
      var tree = r && r.tree ? r.tree : r;
      if (!tree) return false;
      return (function walk(n) {
        if (!n || typeof n !== "object") return false;
        if ((n.k === "var" || n.k === "par") && n.name === name) return true;
        return walk(n.a) || walk(n.b) || walk(n.c) || (n.args ? n.args.some(walk) : false);
      })(tree);
    },
    /* is the formula the constant zero, such as "0" or "0*x"? */
    isZero: function (r) {
      var tree = r && r.tree ? r.tree : r;
      if (!tree) return false;
      if (tree.k === "num") return tree.v === 0;
      if (tree.k === "neg") return K.expr.isZero(tree.a);
      if (tree.k === "bin" && tree.op === "*") return K.expr.isZero(tree.a) || K.expr.isZero(tree.b);
      return false;
    },
    functions: Object.keys(FN)
  };

  /* =====================================================================
     Numerical routines
     ===================================================================== */
  var num = K.num = {};

  num.linspace = function (a, b, n) {
    var x = new Float64Array(n);
    if (n === 1) { x[0] = a; return x; }
    for (var i = 0; i < n; i++) x[i] = a + (b - a) * i / (n - 1);
    x[n - 1] = b;
    return x;
  };
  num.maxAbs = function (v) { var m = 0; for (var i = 0; i < v.length; i++) { var a = Math.abs(v[i]); if (a > m || a !== a) m = a; } return m; };
  num.minmax = function (v) {
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i < v.length; i++) { var a = v[i]; if (a < lo) lo = a; if (a > hi) hi = a; }
    return [lo, hi];
  };
  /* trapezoid rule on equally spaced samples */
  num.trapz = function (y, dx) {
    var n = y.length, s = 0.5 * (y[0] + y[n - 1]);
    for (var i = 1; i < n - 1; i++) s += y[i];
    return s * dx;
  };
  num.trapzXY = function (x, y) {
    var s = 0;
    for (var i = 1; i < x.length; i++) s += 0.5 * (x[i] - x[i - 1]) * (y[i] + y[i - 1]);
    return s;
  };
  /* Simpson's rule on equally spaced samples; an even number of intervals is
     best, otherwise the last interval is closed with a 3/8 rule */
  num.simpson = function (y, dx) {
    var n = y.length - 1;
    if (n < 2) return n === 1 ? 0.5 * dx * (y[0] + y[1]) : 0;
    var m = n % 2 === 0 ? n : n - 3, s = y[0] + y[m], i;
    for (i = 1; i < m; i++) s += (i % 2 ? 4 : 2) * y[i];
    s *= dx / 3;
    if (m !== n) s += 3 * dx / 8 * (y[m] + 3 * y[m + 1] + 3 * y[m + 2] + y[m + 3]);
    return s;
  };
  /* Gauss-Legendre nodes and weights on [-1, 1] */
  var gaussCache = {};
  num.gauss = function (n) {
    if (gaussCache[n]) return gaussCache[n];
    var x = new Float64Array(n), w = new Float64Array(n);
    /* P_n(z) and P_n'(z) by the three-term recurrence */
    var p1, pp;
    function legendre(z) {
      var q1 = 1, q2 = 0;
      for (var j = 1; j <= n; j++) { var q3 = q2; q2 = q1; q1 = ((2 * j - 1) * z * q2 - (j - 1) * q3) / j; }
      p1 = q1; pp = n * (z * q1 - q2) / (z * z - 1);
    }
    for (var i = 0; i < Math.ceil(n / 2); i++) {
      var z = Math.cos(PI * (i + 0.75) / (n + 0.5));
      for (var it = 0; it < 100; it++) {
        legendre(z);
        var z1 = z; z = z1 - p1 / pp;
        if (Math.abs(z - z1) < 1e-15) break;
      }
      /* the weight needs P_n' at the node itself, not at the last iterate */
      legendre(z);
      x[i] = -z; x[n - 1 - i] = z;
      w[i] = w[n - 1 - i] = 2 / ((1 - z) * (1 + z) * pp * pp);
    }
    if (n % 2) x[(n - 1) / 2] = 0;
    return (gaussCache[n] = { x: x, w: w });
  };
  /* composite Gauss-Legendre: int_a^b f */
  num.quad = function (f, a, b, o) {
    o = o || {};
    var panels = o.panels || 32, g = num.gauss(o.order || 8), h = (b - a) / panels, s = 0;
    for (var p = 0; p < panels; p++) {
      var c = a + (p + 0.5) * h, r = 0.5 * h;
      for (var i = 0; i < g.x.length; i++) s += g.w[i] * f(c + r * g.x[i]);
    }
    return s * 0.5 * h;
  };
  /* composite Gauss-Legendre nodes and weights on [a, b], with panel edges
     at the given breakpoints (jumps of the integrand), so that a step
     function is integrated to full precision.
     o: panels (total, shared by length), order, breaks: [x, ...] */
  num.nodes = function (a, b, o) {
    o = o || {};
    var g = num.gauss(o.order || 8), total = o.panels || 64, pts = [a];
    (o.breaks || []).slice().sort(function (p, q) { return p - q; }).forEach(function (x) {
      if (x > pts[pts.length - 1] + 1e-12 * (b - a) && x < b - 1e-12 * (b - a)) pts.push(x);
    });
    pts.push(b);
    var xs = [], ws = [];
    for (var s = 0; s < pts.length - 1; s++) {
      var lo = pts[s], hi = pts[s + 1], np = Math.max(2, Math.round(total * (hi - lo) / (b - a))), h = (hi - lo) / np;
      for (var p = 0; p < np; p++) {
        var c = lo + (p + 0.5) * h;
        for (var i = 0; i < g.x.length; i++) { xs.push(c + 0.5 * h * g.x[i]); ws.push(0.5 * h * g.w[i]); }
      }
    }
    return { x: Float64Array.from(xs), w: Float64Array.from(ws) };
  };
  /* places in (a, b) where f jumps: sampled on n points, then each jump
     is narrowed by bisection to full precision. Returns the sorted list. */
  num.jumps = function (f, a, b, o) {
    o = o || {};
    var n = o.n || 2000, xs = new Float64Array(n + 1), ys = new Float64Array(n + 1), d = new Float64Array(n), i;
    for (i = 0; i <= n; i++) { xs[i] = a + (b - a) * i / n; var v = f(xs[i]); ys[i] = typeof v === "number" ? v : NaN; }
    var big = 0;
    for (i = 0; i < n; i++) { d[i] = Math.abs(ys[i + 1] - ys[i]); if (isFinite(d[i])) big = Math.max(big, Math.abs(ys[i])); }
    var sorted = Array.prototype.slice.call(d).filter(isFinite).sort(function (p, q) { return p - q; });
    var med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0, out = [];
    var floor = Math.max(1e-9 * (big || 1), 25 * med);
    for (i = 0; i < n; i++) {
      if (!(d[i] > floor)) continue;
      /* a jump is a big step that does not shrink when the interval is halved */
      var lo = xs[i], hi = xs[i + 1], flo = ys[i], fhi = ys[i + 1], jump = true;
      for (var it = 0; it < 60 && hi - lo > 1e-14 * Math.max(1, Math.abs(lo)); it++) {
        var m = 0.5 * (lo + hi), fm = f(m);
        if (!isFinite(fm)) break;
        if (Math.abs(fm - flo) >= Math.abs(fhi - fm)) { hi = m; fhi = fm; } else { lo = m; flo = fm; }
        if (it === 20 && Math.abs(fhi - flo) < 0.5 * d[i]) { jump = false; break; }
      }
      if (jump && Math.abs(fhi - flo) > 0.5 * d[i]) {
        var xj = 0.5 * (lo + hi);
        /* a jump that sits on a sample shows in the intervals on both sides */
        if (out.length && xj - out[out.length - 1] < 2.5 * (b - a) / n) out[out.length - 1] = 0.5 * (out[out.length - 1] + xj);
        else out.push(xj);
      }
    }
    return out;
  };
  /* a tridiagonal matrix factored once for many solves (no pivoting):
     a below the diagonal (a[0] unused), b on it, c above it.
     T.solve(d, out) writes the solution into out (may be d itself). */
  num.tri = function (a, b, c) {
    var n = b.length, cp = new Float64Array(n), m = new Float64Array(n);
    m[0] = b[0]; cp[0] = n > 1 ? c[0] / m[0] : 0;
    for (var i = 1; i < n; i++) { m[i] = b[i] - a[i] * cp[i - 1]; cp[i] = i < n - 1 ? c[i] / m[i] : 0; }
    return {
      n: n,
      solve: function (d, out) {
        out = out || new Float64Array(n);
        out[0] = d[0] / m[0];
        for (var i = 1; i < n; i++) out[i] = (d[i] - a[i] * out[i - 1]) / m[i];
        for (i = n - 2; i >= 0; i--) out[i] -= cp[i] * out[i + 1];
        return out;
      }
    };
  };
  /* least-squares line y = slope x + intercept (for log-log slopes) */
  num.fitLine = function (x, y) {
    var n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
    for (var i = 0; i < x.length; i++) {
      if (!isFinite(x[i]) || !isFinite(y[i])) continue;
      n++; sx += x[i]; sy += y[i]; sxx += x[i] * x[i]; sxy += x[i] * y[i]; syy += y[i] * y[i];
    }
    var d = n * sxx - sx * sx;
    if (n < 2 || d === 0) return { slope: NaN, intercept: NaN, r2: NaN };
    var slope = (n * sxy - sx * sy) / d, intercept = (sy - slope * sx) / n;
    var st = syy - sy * sy / n, sr = 0;
    for (i = 0; i < x.length; i++) if (isFinite(x[i]) && isFinite(y[i])) { var q = y[i] - slope * x[i] - intercept; sr += q * q; }
    return { slope: slope, intercept: intercept, r2: st > 0 ? 1 - sr / st : 1 };
  };

  /* tridiagonal solve: a below the diagonal (a[0] unused), b on it,
     c above it (c[n-1] unused), d the right side. Inputs are not changed. */
  num.thomas = function (a, b, c, d) {
    var n = b.length, cp = new Float64Array(n), dp = new Float64Array(n), x = new Float64Array(n);
    var m = b[0];
    cp[0] = n > 1 ? c[0] / m : 0; dp[0] = d[0] / m;
    for (var i = 1; i < n; i++) {
      m = b[i] - a[i] * cp[i - 1];
      cp[i] = i < n - 1 ? c[i] / m : 0;
      dp[i] = (d[i] - a[i] * dp[i - 1]) / m;
    }
    x[n - 1] = dp[n - 1];
    for (i = n - 2; i >= 0; i--) x[i] = dp[i] - cp[i] * x[i + 1];
    return x;
  };
  /* periodic tridiagonal solve (Sherman-Morrison): the corners couple 0 and n-1 */
  num.thomasPeriodic = function (a, b, c, d) {
    var n = b.length, gamma = -b[0];
    var bb = Float64Array.from(b);
    bb[0] = b[0] - gamma; bb[n - 1] = b[n - 1] - a[0] * c[n - 1] / gamma;
    var x = num.thomas(a, bb, c, d);
    var u = new Float64Array(n); u[0] = gamma; u[n - 1] = c[n - 1];
    var z = num.thomas(a, bb, c, u);
    var fact = (x[0] + a[0] * x[n - 1] / gamma) / (1 + z[0] + a[0] * z[n - 1] / gamma);
    for (var i = 0; i < n; i++) x[i] -= fact * z[i];
    return x;
  };

  /* banded matrix with kl diagonals below and ku above; LU without pivoting,
     which is safe for symmetric positive definite and diagonally dominant
     matrices: the discretized elliptic problems in these tools */
  function Band(n, kl, ku) {
    this.n = n; this.kl = kl; this.ku = ku; this.w = kl + ku + 1;
    this.a = new Float64Array(n * this.w); this.factored = false;
  }
  Band.prototype.idx = function (i, j) { return i * this.w + (j - i + this.kl); };
  Band.prototype.inBand = function (i, j) { return j - i <= this.ku && i - j <= this.kl && i >= 0 && j >= 0 && i < this.n && j < this.n; };
  Band.prototype.set = function (i, j, v) { if (!this.inBand(i, j)) throw new Error("Band.set outside the band"); this.a[this.idx(i, j)] = v; return this; };
  Band.prototype.add = function (i, j, v) { if (!this.inBand(i, j)) throw new Error("Band.add outside the band"); this.a[this.idx(i, j)] += v; return this; };
  Band.prototype.get = function (i, j) { return this.inBand(i, j) ? this.a[this.idx(i, j)] : 0; };
  Band.prototype.mul = function (x) {
    var n = this.n, y = new Float64Array(n);
    for (var i = 0; i < n; i++) {
      var s = 0, j0 = Math.max(0, i - this.kl), j1 = Math.min(n - 1, i + this.ku);
      for (var j = j0; j <= j1; j++) s += this.a[this.idx(i, j)] * x[j];
      y[i] = s;
    }
    return y;
  };
  Band.prototype.clone = function () { var B = new Band(this.n, this.kl, this.ku); B.a.set(this.a); B.factored = this.factored; return B; };
  Band.prototype.factor = function () {
    var n = this.n, kl = this.kl, ku = this.ku, a = this.a, w = this.w;
    for (var k = 0; k < n; k++) {
      var piv = a[k * w + kl];
      if (piv === 0) throw new Error("Band.factor: zero pivot at row " + k);
      var i1 = Math.min(n - 1, k + kl), j1 = Math.min(n - 1, k + ku);
      for (var i = k + 1; i <= i1; i++) {
        var ik = i * w + (k - i + kl), l = a[ik] / piv;
        if (l === 0) continue;
        a[ik] = l;
        var row = i * w - i + kl, krow = k * w - k + kl;
        for (var j = k + 1; j <= j1; j++) a[row + j] -= l * a[krow + j];
      }
    }
    this.factored = true;
    return this;
  };
  Band.prototype.solve = function (rhs) {
    if (!this.factored) this.factor();
    var n = this.n, kl = this.kl, ku = this.ku, a = this.a, w = this.w, x = Float64Array.from(rhs);
    for (var i = 0; i < n; i++) {
      var s = x[i], j0 = Math.max(0, i - kl), row = i * w - i + kl;
      for (var j = j0; j < i; j++) s -= a[row + j] * x[j];
      x[i] = s;
    }
    for (i = n - 1; i >= 0; i--) {
      var t = x[i], j1 = Math.min(n - 1, i + ku), r = i * w - i + kl;
      for (j = i + 1; j <= j1; j++) t -= a[r + j] * x[j];
      x[i] = t / a[r + i];
    }
    return x;
  };
  num.Band = Band;
  num.band = function (n, kl, ku) { return new Band(n, kl, ku); };

  /* conjugate gradients for a symmetric positive definite operator A(x) */
  num.cg = function (A, b, o) {
    o = o || {};
    var n = b.length, x = o.x0 ? Float64Array.from(o.x0) : new Float64Array(n), r = Float64Array.from(b), Ax = A(x);
    for (var i = 0; i < n; i++) r[i] -= Ax[i];
    var pv = Float64Array.from(r), rr = dot(r, r), bn = Math.sqrt(dot(b, b)) || 1, tol = o.tol || 1e-10, it = 0, max = o.maxIter || 10 * n;
    while (Math.sqrt(rr) > tol * bn && it < max) {
      var Ap = A(pv), alpha = rr / dot(pv, Ap);
      for (i = 0; i < n; i++) { x[i] += alpha * pv[i]; r[i] -= alpha * Ap[i]; }
      var rr2 = dot(r, r), beta = rr2 / rr; rr = rr2;
      for (i = 0; i < n; i++) pv[i] = r[i] + beta * pv[i];
      it++;
    }
    return { x: x, iterations: it, residual: Math.sqrt(rr) / bn };
  };
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }
  num.dot = dot;

  /* one classical Runge-Kutta step for y' = f(t, y) */
  num.rk4step = function (f, t, y, h) {
    var n = y.length, k1 = f(t, y), tmp = new Float64Array(n), i;
    for (i = 0; i < n; i++) tmp[i] = y[i] + 0.5 * h * k1[i];
    var k2 = f(t + 0.5 * h, tmp);
    for (i = 0; i < n; i++) tmp[i] = y[i] + 0.5 * h * k2[i];
    var k3 = f(t + 0.5 * h, tmp);
    for (i = 0; i < n; i++) tmp[i] = y[i] + h * k3[i];
    var k4 = f(t + h, tmp), out = new Float64Array(n);
    for (i = 0; i < n; i++) out[i] = y[i] + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    return out;
  };
  /* adaptive Dormand-Prince 5(4) from t0 to t1.
     o: rtol, atol, hmax, h0, maxSteps, onStep(t, y, dy) returning false to stop.
     Returns {t:[...], y:[[...]], dy:[[...]], ok, message}; dy holds y' at each
     point, so num.hermite can interpolate between steps. */
  var DP = {
    c: [0, 1 / 5, 3 / 10, 4 / 5, 8 / 9, 1, 1],
    a: [[], [1 / 5], [3 / 40, 9 / 40], [44 / 45, -56 / 15, 32 / 9], [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729],
      [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656], [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84]],
    e: [71 / 57600, 0, -71 / 16695, 71 / 1920, -17253 / 339200, 22 / 525, -1 / 40]
  };
  num.rk45 = function (f, t0, y0, t1, o) {
    o = o || {};
    var rtol = o.rtol || 1e-8, atol = o.atol || 1e-10, n = y0.length, dir = t1 >= t0 ? 1 : -1;
    var span = Math.abs(t1 - t0), hmax = o.hmax || span, maxSteps = o.maxSteps || 100000;
    var t = t0, y = Float64Array.from(y0), k = [], i, s, j;
    k[0] = Float64Array.from(f(t, y));
    var h = o.h0 || Math.min(hmax, span / 100 || 1e-3);
    var ts = [t], ys = [Array.from(y)], dys = [Array.from(k[0])], tmp = new Float64Array(n), y5 = new Float64Array(n);
    if (o.onStep && o.onStep(t, y, k[0]) === false) return { t: ts, y: ys, dy: dys, ok: true, stopped: true };
    var steps = 0;
    while (dir * (t1 - t) > 1e-14 * Math.max(1, Math.abs(t1))) {
      if (++steps > maxSteps) return { t: ts, y: ys, dy: dys, ok: false, message: "too many steps" };
      if (h > Math.abs(t1 - t)) h = Math.abs(t1 - t);
      var hh = dir * h;
      for (s = 1; s < 7; s++) {
        for (i = 0; i < n; i++) {
          var acc = y[i];
          for (j = 0; j < s; j++) acc += hh * DP.a[s][j] * k[j][i];
          tmp[i] = acc;
        }
        if (s === 6) y5.set(tmp);
        k[s] = Float64Array.from(f(t + DP.c[s] * hh, tmp));
      }
      var err = 0;
      for (i = 0; i < n; i++) {
        var ei = 0;
        for (s = 0; s < 7; s++) ei += DP.e[s] * k[s][i];
        ei *= hh;
        var sc = atol + rtol * Math.max(Math.abs(y[i]), Math.abs(y5[i]));
        err += (ei / sc) * (ei / sc);
      }
      err = Math.sqrt(err / n);
      if (!(err === err)) { h *= 0.25; if (h < 1e-14 * Math.max(1, Math.abs(t))) return { t: ts, y: ys, dy: dys, ok: false, message: "the solution is not finite" }; continue; }
      if (err <= 1) {
        t += hh; y.set(y5); k[0] = k[6];
        ts.push(t); ys.push(Array.from(y)); dys.push(Array.from(k[0]));
        if (o.onStep && o.onStep(t, y, k[0]) === false) return { t: ts, y: ys, dy: dys, ok: true, stopped: true };
      }
      var fac = err === 0 ? 5 : 0.9 * Math.pow(err, -0.2);
      h = Math.min(hmax, h * Math.min(5, Math.max(0.2, fac)));
      if (h < 1e-14 * Math.max(1, Math.abs(t))) return { t: ts, y: ys, dy: dys, ok: false, message: "step size underflow" };
    }
    return { t: ts, y: ys, dy: dys, ok: true };
  };
  /* cubic Hermite interpolation between (t0, y0, dy0) and (t1, y1, dy1) */
  num.hermite = function (t0, y0, d0, t1, y1, d1, t) {
    var h = t1 - t0, s = (t - t0) / h, out = new Array(y0.length);
    var h00 = (1 + 2 * s) * (1 - s) * (1 - s), h10 = s * (1 - s) * (1 - s), h01 = s * s * (3 - 2 * s), h11 = s * s * (s - 1);
    for (var i = 0; i < y0.length; i++) out[i] = h00 * y0[i] + h10 * h * d0[i] + h01 * y1[i] + h11 * h * d1[i];
    return out;
  };
  /* sample an rk45 result at the times in ts, sorted in the direction of the
     integration (forward or backward); a run of one point gives that point */
  num.sample = function (sol, ts) {
    var out = [], j = 0, n = sol.t.length, dir = sol.t[n - 1] >= sol.t[0] ? 1 : -1;
    for (var q = 0; q < ts.length; q++) {
      var t = ts[q];
      if (n < 2) { out.push(sol.y[0].slice()); continue; }
      while (j < n - 2 && dir * (sol.t[j + 1] - t) < 0) j++;
      out.push(num.hermite(sol.t[j], sol.y[j], sol.dy[j], sol.t[j + 1], sol.y[j + 1], sol.dy[j + 1], t));
    }
    return out;
  };

  /* Brent's method for a root of f in [a, b]; f(a), f(b) of opposite sign */
  num.brent = function (f, a, b, tol, fa, fb) {
    tol = tol || 1e-13;
    if (fa === undefined) fa = f(a);
    if (fb === undefined) fb = f(b);
    if (fa === 0) return a;
    if (fb === 0) return b;
    if (fa * fb > 0 || fa !== fa || fb !== fb) return NaN;
    var c = a, fc = fa, d = b - a, e = d;
    for (var it = 0; it < 200; it++) {
      if (fb * fc > 0) { c = a; fc = fa; d = b - a; e = d; }
      if (Math.abs(fc) < Math.abs(fb)) { a = b; b = c; c = a; fa = fb; fb = fc; fc = fa; }
      var tol1 = 2 * 2.2e-16 * Math.abs(b) + 0.5 * tol, xm = 0.5 * (c - b);
      if (Math.abs(xm) <= tol1 || fb === 0) return b;
      if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
        var s = fb / fa, p, q, r;
        if (a === c) { p = 2 * xm * s; q = 1 - s; }
        else { q = fa / fc; r = fb / fc; p = s * (2 * xm * q * (q - r) - (b - a) * (r - 1)); q = (q - 1) * (r - 1) * (s - 1); }
        if (p > 0) q = -q;
        p = Math.abs(p);
        if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) { e = d; d = p / q; }
        else { d = xm; e = d; }
      } else { d = xm; e = d; }
      a = b; fa = fb;
      b += Math.abs(d) > tol1 ? d : (xm > 0 ? tol1 : -tol1);
      fb = f(b);
    }
    return b;
  };
  /* all roots of f in [a, b]: scan n intervals for sign changes, refine each
     with Brent, and drop sign changes that are poles rather than zeros */
  num.roots = function (f, a, b, o) {
    o = o || {};
    var n = o.n || 400, tol = o.tol || 1e-13, out = [], x0 = a, f0 = f(a);
    if (f0 === 0) out.push(a);
    for (var i = 1; i <= n; i++) {
      var x1 = a + (b - a) * i / n, f1 = f(x1);
      if (isFinite(f0) && isFinite(f1) && f0 * f1 < 0) {
        var r = num.brent(f, x0, x1, tol, f0, f1), fr = f(r);
        if (isFinite(r) && Math.abs(fr) <= 1e-6 * (Math.abs(f0) + Math.abs(f1)) + 1e-12) out.push(r);
      } else if (f1 === 0) out.push(x1);
      x0 = x1; f0 = f1;
      if (o.max && out.length >= o.max) break;
    }
    return out;
  };

  /* FFT in place, radix 2. Forward: X_k = sum_j x_j e^{-2 pi i j k / n};
     inverse divides by n. n must be a power of two. */
  var twiddle = {};
  num.fft = function (re, im, inverse) {
    var n = re.length;
    if (n & (n - 1)) throw new Error("fft: the length must be a power of two");
    for (var i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var tr = re[i]; re[i] = re[j]; re[j] = tr; var ti = im[i]; im[i] = im[j]; im[j] = ti; }
    }
    var tw = twiddle[n];
    if (!tw) {
      tw = twiddle[n] = { c: new Float64Array(n >> 1), s: new Float64Array(n >> 1) };
      for (i = 0; i < n >> 1; i++) { tw.c[i] = Math.cos(2 * PI * i / n); tw.s[i] = -Math.sin(2 * PI * i / n); }
    }
    var sg = inverse ? -1 : 1;
    for (var len = 2; len <= n; len <<= 1) {
      var half = len >> 1, stride = n / len;
      for (i = 0; i < n; i += len) {
        for (j = 0; j < half; j++) {
          var wr = tw.c[j * stride], wi = sg * tw.s[j * stride];
          var p = i + j, q = p + half;
          var xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr;
          re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
        }
      }
    }
    if (inverse) for (i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  };
  /* direct DFT, any length, same conventions; returns new arrays */
  num.dft = function (re, im, inverse) {
    var n = re.length, R = new Float64Array(n), I = new Float64Array(n), sg = inverse ? 1 : -1;
    for (var k = 0; k < n; k++) {
      var sr = 0, si = 0;
      for (var j = 0; j < n; j++) {
        var ang = sg * 2 * PI * ((j * k) % n) / n, c = Math.cos(ang), s = Math.sin(ang);
        sr += re[j] * c - (im ? im[j] : 0) * s; si += re[j] * s + (im ? im[j] : 0) * c;
      }
      R[k] = inverse ? sr / n : sr; I[k] = inverse ? si / n : si;
    }
    return { re: R, im: I };
  };

  /* Bessel J_n(x), integer n, from J_n(x) = (1/2pi) int cos(n t - x sin t) dt:
     the trapezoid rule over a full period converges faster than any power,
     so a few dozen points past |x| + |n| give full precision. */
  function besselJ(n, x) {
    if (n < 0) return (n % 2 ? -1 : 1) * besselJ(-n, x);
    var ax = Math.abs(x);
    if (ax <= 2 || ax * ax <= 4 * (n + 1)) {
      /* power series: no cancellation here, full relative precision for small x */
      var h = x / 2, term = 1, k;
      for (k = 1; k <= n; k++) term *= h / k;
      var sum = term, h2 = -h * h;
      for (k = 1; k < 300; k++) { term *= h2 / (k * (k + n)); sum += term; if (Math.abs(term) <= 1e-17 * Math.abs(sum)) break; }
      return sum;
    }
    var N = Math.ceil(Math.abs(x) + Math.abs(n) + 25 + 10 * Math.cbrt(Math.abs(x)));
    var s = 0;
    for (var k = 0; k < N; k++) { var t = 2 * PI * k / N; s += Math.cos(n * t - x * Math.sin(t)); }
    return s / N;
  }
  num.besselJ = besselJ;
  num.besselJp = function (n, x) { return 0.5 * (besselJ(n - 1, x) - besselJ(n + 1, x)); };
  /* the first count positive zeros of J_n */
  num.besselZeros = function (n, count) {
    n = Math.abs(Math.round(n));
    var out = [], step = 0.25, x0 = n === 0 ? 1e-3 : n + 1e-3, f0 = besselJ(n, x0);
    var f = function (x) { return besselJ(n, x); };
    while (out.length < count) {
      var x1 = x0 + step, f1 = besselJ(n, x1);
      if (f0 * f1 < 0) out.push(num.brent(f, x0, x1, 1e-14, f0, f1));
      else if (f1 === 0) out.push(x1);
      x0 = x1; f0 = f1;
      if (x0 > 1e5) break;
    }
    return out;
  };

  function erf(x) {
    if (x < 0) return -erf(-x);
    var x2 = x * x;
    if (x < 2.5) {
      var sum = x, term = x;
      for (var k = 1; k < 300; k++) { term *= 2 * x2 / (2 * k + 1); sum += term; if (term < 1e-17 * sum) break; }
      return 2 / Math.sqrt(PI) * Math.exp(-x2) * sum;
    }
    var cf = x;
    for (var m = 80; m >= 1; m--) cf = x + (m / 2) / cf;
    return 1 - Math.exp(-x2) / (Math.sqrt(PI) * cf);
  }
  num.erf = erf;

  /* eigenvalues of a symmetric tridiagonal matrix: diagonal d (n), off-diagonal
     e (n-1). Implicit QL with Wilkinson shifts; returns them in increasing order. */
  num.eigSymTridiag = function (d0, e0) {
    var n = d0.length, d = Float64Array.from(d0), e = new Float64Array(n), i, m, l;
    for (i = 0; i < n - 1; i++) e[i] = e0[i];
    for (l = 0; l < n; l++) {
      var iter = 0;
      do {
        for (m = l; m < n - 1; m++) { var dd = Math.abs(d[m]) + Math.abs(d[m + 1]); if (Math.abs(e[m]) <= 2.2e-16 * dd) break; }
        if (m !== l) {
          if (iter++ === 100) throw new Error("eigSymTridiag: no convergence");
          var g = (d[l + 1] - d[l]) / (2 * e[l]), r = Math.hypot(g, 1);
          g = d[m] - d[l] + e[l] / (g + (g >= 0 ? r : -r));
          var s = 1, c = 1, p = 0;
          for (i = m - 1; i >= l; i--) {
            var f = s * e[i], b = c * e[i];
            e[i + 1] = (r = Math.hypot(f, g));
            if (r === 0) { d[i + 1] -= p; e[m] = 0; break; }
            s = f / r; c = g / r; g = d[i + 1] - p; r = (d[i] - g) * s + 2 * c * b;
            d[i + 1] = g + (p = s * r); g = c * r - b;
          }
          if (r === 0 && i >= l) continue;
          d[l] -= p; e[l] = g; e[m] = 0;
        }
      } while (m !== l);
    }
    return Array.prototype.slice.call(d).sort(function (a, b) { return a - b; });
  };
  /* the eigenvector for an eigenvalue lam of the same matrix, by inverse
     iteration; normalized to unit length, largest entry positive. The shifted
     matrix is factored with partial pivoting (as LAPACK's dgttrf), which keeps
     the solve accurate when it is nearly singular, as it is meant to be. For a
     cluster of close eigenvalues pass the vectors already found as against:
     each iterate is made orthogonal to them. */
  num.tridiagEigvec = function (d, e, lam, against) {
    var n = d.length, i, scale = 0;
    if (n === 1) return Float64Array.of(1);
    for (i = 0; i < n; i++) scale = Math.max(scale, Math.abs(d[i]) + (i ? Math.abs(e[i - 1]) : 0) + (i < n - 1 ? Math.abs(e[i]) : 0));
    scale = scale || 1;
    var dl = new Float64Array(n - 1), dd = new Float64Array(n), du = new Float64Array(n - 1), du2 = new Float64Array(n), piv = new Uint8Array(n - 1);
    for (i = 0; i < n; i++) dd[i] = d[i] - lam;
    for (i = 0; i < n - 1; i++) { dl[i] = e[i]; du[i] = e[i]; }
    for (i = 0; i < n - 1; i++) {
      var f, t;
      if (Math.abs(dd[i]) >= Math.abs(dl[i])) {
        if (dd[i] !== 0) { f = dl[i] / dd[i]; dl[i] = f; dd[i + 1] -= f * du[i]; }
      } else {
        f = dd[i] / dl[i]; dd[i] = dl[i]; dl[i] = f;
        t = du[i]; du[i] = dd[i + 1]; dd[i + 1] = t - f * dd[i + 1];
        if (i < n - 2) { du2[i] = du[i + 1]; du[i + 1] = -f * du[i + 1]; }
        piv[i] = 1;
      }
    }
    /* a pivot that vanishes is replaced by a tiny one, so the solve returns a
       huge multiple of the eigenvector instead of dividing by zero */
    var tiny = 2.2e-16 * scale;
    for (i = 0; i < n; i++) if (Math.abs(dd[i]) < tiny) dd[i] = dd[i] < 0 ? -tiny : tiny;
    function solve(x) {
      for (i = 0; i < n - 1; i++) {
        if (piv[i]) { var tt = x[i] - dl[i] * x[i + 1]; x[i] = x[i + 1]; x[i + 1] = tt; }
        else x[i + 1] -= dl[i] * x[i];
      }
      x[n - 1] /= dd[n - 1];
      x[n - 2] = (x[n - 2] - du[n - 2] * x[n - 1]) / dd[n - 2];
      for (i = n - 3; i >= 0; i--) x[i] = (x[i] - du[i] * x[i + 1] - du2[i] * x[i + 2]) / dd[i];
    }
    function orth(x) {
      if (!against) return;
      for (var pass = 0; pass < 2; pass++) against.forEach(function (v) {
        var s = dot(x, v), vv = dot(v, v);
        if (vv > 0) for (var j = 0; j < n; j++) x[j] -= s / vv * v[j];
      });
    }
    var x = new Float64Array(n);
    for (i = 0; i < n; i++) x[i] = 1 + 0.37 * Math.sin(1.7 * i + 0.3);
    for (var it = 0; it < 3; it++) {
      orth(x);
      solve(x);
      orth(x);
      var nr = Math.sqrt(dot(x, x));
      if (!isFinite(nr) || nr === 0) break;
      for (i = 0; i < n; i++) x[i] /= nr;
    }
    var big = 0;
    for (i = 0; i < n; i++) if (Math.abs(x[i]) > Math.abs(big)) big = x[i];
    if (big < 0) for (i = 0; i < n; i++) x[i] = -x[i];
    return x;
  };

  /* =====================================================================
     Plots on canvas
     ===================================================================== */
  function niceStep(span, target) {
    var raw = span / Math.max(1, target), p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }
  function linTicks(a, b, target) {
    if (!(b > a) || !isFinite(a) || !isFinite(b)) return { v: isFinite(a) ? [a] : [], step: 1 };
    var s = niceStep(b - a, target), v = [], t0 = Math.ceil(a / s - 1e-9);
    if (!(s > 0) || !isFinite(s) || (b - a) / s > 1000) return { v: [a, b], step: b - a };
    for (var k = t0; k * s <= b + s * 1e-9; k++) v.push(Math.abs(k * s) < s * 1e-9 ? 0 : parseFloat((k * s).toPrecision(12)));
    return { v: v, step: s };
  }
  function logTicks(a, b, target) {
    /* a log axis needs 0 < a < b; anything else gets no ticks rather than a hang */
    if (!(a > 0) || !(b > a) || !isFinite(b)) return { v: [], step: 0 };
    var e0 = Math.ceil(Math.log10(a) - 1e-9), e1 = Math.floor(Math.log10(b) + 1e-9), v = [];
    var every = Math.max(1, Math.ceil((e1 - e0 + 1) / Math.max(2, target)));
    for (var e = e0; e <= e1; e++) if ((e - e0) % every === 0) v.push(Math.pow(10, e));
    if (v.length < 2) {
      var lin = linTicks(a, b, target);
      return { v: lin.v.filter(function (t) { return t > 0; }), step: lin.step, linear: true };
    }
    return { v: v, step: 0, every: every };
  }
  /* nice tick values between a and b, about target of them */
  K.ticks = function (a, b, target) { return linTicks(Math.min(a, b), Math.max(a, b), target || 5).v; };
  K.tickText = function (v, step, log) { return tickText(v, step, log); };
  function tickText(v, step, log) {
    if (v === 0) return "0";
    if (log && !step) {
      var e = Math.round(Math.log10(v));
      if (e === 0) return "1";
      if (e === 1) return "10";
      return "10" + K.sup(e);
    }
    var a = Math.abs(v);
    if (a >= 1e5 || a < 1e-3) {
      var ex = Math.floor(Math.log10(a)), m = v / Math.pow(10, ex), ms = (+m.toFixed(2)).toString();
      return (ms === "1" ? "" : ms === "-1" ? "−" : minus(ms) + "×") + "10" + K.sup(ex);
    }
    var d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    return minus(v.toFixed(d));
  }

  /* text with simple maths: $u_0(x)$ is set in italic serif, _a or _{ab}
     lowers, ^a or ^{ab} raises; the rest is set in the sans */
  function richRuns(str) {
    var out = [], parts = String(str).split("$");
    parts.forEach(function (seg, i) {
      if (!seg) return;
      if (i % 2 === 0) { out.push({ s: seg, m: false, sh: 0 }); return; }
      var re = /([_^])(\{[^}]*\}|.)/g, last = 0, mm;
      while ((mm = re.exec(seg))) {
        if (mm.index > last) out.push({ s: seg.slice(last, mm.index), m: true, sh: 0 });
        var txt = mm[2][0] === "{" ? mm[2].slice(1, -1) : mm[2];
        out.push({ s: txt, m: true, sh: mm[1] === "_" ? 1 : -1 });
        last = re.lastIndex;
      }
      if (last < seg.length) out.push({ s: seg.slice(last), m: true, sh: 0 });
    });
    return out;
  }
  function richFont(run, size, pal) {
    var sz = run.sh ? Math.round(size * 0.74) : size;
    if (!run.m) return "500 " + sz + "px " + pal.font;
    var upright = /^[\d\s().,+−=\- |·×\/]+$/.test(run.s);
    return (upright ? "" : "italic ") + Math.round(sz * 1.12) + "px Georgia, 'Times New Roman', serif";
  }
  K.textWidth = function (ctx, str, size) {
    var pal = K.pal(), w = 0, font = ctx.font; /* measuring leaves the context's font as it found it */
    richRuns(str).forEach(function (r) { ctx.font = richFont(r, size, pal); w += ctx.measureText(r.s).width + (r.m && !r.sh ? 0.5 : 0); });
    ctx.font = font;
    return w;
  };
  /* draw rich text; align: "left" | "center" | "right"; baseline: "middle" | "alphabetic" | "top" | "bottom" */
  K.text = function (ctx, str, x, y, o) {
    o = o || {};
    var pal = K.pal(), size = o.size || 12, runs = richRuns(str), w = K.textWidth(ctx, str, size);
    var x0 = o.align === "center" ? x - w / 2 : o.align === "right" ? x - w : x;
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = o.baseline || "middle";
    ctx.fillStyle = o.color || pal.muted;
    runs.forEach(function (r) {
      ctx.font = richFont(r, size, pal);
      var dy = r.sh === 1 ? size * 0.32 : r.sh === -1 ? -size * 0.42 : 0;
      if (o.halo) {
        ctx.lineWidth = o.halo === true ? 3.5 : o.halo; ctx.lineJoin = "round";
        ctx.strokeStyle = o.haloColor || pal.plate; ctx.strokeText(r.s, x0, y + dy);
      }
      ctx.fillText(r.s, x0, y + dy);
      x0 += ctx.measureText(r.s).width + (r.m && !r.sh ? 0.5 : 0);
    });
    ctx.restore();
    return w;
  };

  function axis(a) {
    a = a || {};
    return { min: a.min != null ? a.min : 0, max: a.max != null ? a.max : 1, log: !!a.log, label: a.label || "",
      ticks: a.ticks, fmt: a.fmt, hidden: !!a.hidden, grid: a.grid !== false, target: a.target };
  }

  /* new K.Plot(canvas, {x:{min,max,label,log}, y:{...}, height | aspect,
       minHeight, maxHeight, pad:{l,t,r,b}, frame:"grid"|"axes"|"none",
       cbar:true (room on the right for a color bar), draw:function(P, ctx){...},
       onPointer:function(ev, P){...}, drag:true}) */
  function Plot(canvas, o) {
    if (typeof canvas === "string") canvas = document.querySelector(canvas);
    this.cv = canvas; this.ctx = canvas.getContext("2d");
    this.o = o = o || {};
    this.x = axis(o.x); this.y = axis(o.y);
    this.W = 0; this.H = 0; this.dpr = 1;
    this.r = { x0: 0, y0: 0, x1: 1, y1: 1 };
    var self = this;
    this.invalidate = K.raf(function () { self.render(); });
    if (typeof ResizeObserver !== "undefined") {
      var lastW = -1;
      this._ro = new ResizeObserver(function () {
        var w = canvas.clientWidth;
        if (Math.abs(w - lastW) > 0.5) { lastW = w; self.invalidate(); }
      });
      this._ro.observe(canvas);
    }
    if (o.onPointer) this._pointer();
    K._plots.push(this);
  }
  K.Plot = Plot;
  Plot.prototype.setX = function (min, max) { this.x.min = min; this.x.max = max; return this; };
  Plot.prototype.setY = function (min, max) { this.y.min = min; this.y.max = max; return this; };
  Plot.prototype.size = function () {
    var cv = this.cv, o = this.o, w = cv.clientWidth || (cv.parentNode && cv.parentNode.clientWidth) || 600;
    var h = typeof o.height === "function" ? o.height(w) : o.height || Math.round(w / (o.aspect || 2));
    if (o.minHeight) h = Math.max(h, o.minHeight);
    if (o.maxHeight) h = Math.min(h, o.maxHeight);
    h = Math.round(h);
    var dpr = Math.min(3, G.devicePixelRatio || 1), W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    if (cv.style.height !== h + "px") cv.style.height = h + "px";
    this.W = w; this.H = h; this.dpr = dpr;
  };
  Plot.prototype.ticksFor = function (ax, len, isX) {
    if (Array.isArray(ax.ticks)) return { v: ax.ticks, step: ax.ticks.length > 1 ? Math.abs(ax.ticks[1] - ax.ticks[0]) : 1 };
    var target = ax.target || Math.max(2, Math.round(len / (isX ? 92 : 44)));
    var lo = Math.min(ax.min, ax.max), hi = Math.max(ax.min, ax.max);
    return ax.log ? logTicks(lo, hi, target) : linTicks(lo, hi, target);
  };
  Plot.prototype.layout = function () {
    var o = this.o, pad = o.pad || {}, ctx = this.ctx, pal = this.pal, size = 11.5;
    var yt = this.ticksFor(this.y, this.H * 0.75, false), maxw = 0, self = this;
    this._yt = yt;
    if (!this.y.hidden) {
      ctx.font = "500 " + size + "px " + pal.font;
      yt.v.forEach(function (v) { maxw = Math.max(maxw, ctx.measureText(self.fmtY(v)).width); });
    }
    var l = pad.l != null ? pad.l : this.y.hidden ? 6 : Math.ceil(maxw) + 10;
    var t = pad.t != null ? pad.t : this.y.label && !this.y.hidden ? 24 : 10;
    var r = pad.r != null ? pad.r : o.cbar ? 66 : 12;
    var b = pad.b != null ? pad.b : this.x.hidden ? 6 : this.x.label ? 42 : 24;
    this.r = { x0: l, y0: t, x1: Math.max(l + 10, this.W - r), y1: Math.max(t + 10, this.H - b) };
    this._xt = this.ticksFor(this.x, this.r.x1 - this.r.x0, true);
  };
  Plot.prototype.fmtX = function (v) { return this.x.fmt ? this.x.fmt(v) : tickText(v, this._xt ? this._xt.step : 1, this.x.log); };
  Plot.prototype.fmtY = function (v) { return this.y.fmt ? this.y.fmt(v) : tickText(v, this._yt ? this._yt.step : 1, this.y.log); };
  Plot.prototype.begin = function () {
    this.size();
    this.pal = K.pal();
    var ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    this.layout();
    return ctx;
  };
  Plot.prototype.render = function () {
    if (!this.o.draw || !this.cv.isConnected) return;
    this.begin();
    this.o.draw.call(this, this, this.ctx);
  };
  /* data -> canvas pixels (CSS px) */
  Plot.prototype.X = function (v) {
    var a = this.x, r = this.r;
    if (a.log) return r.x0 + (Math.log10(v) - Math.log10(a.min)) / (Math.log10(a.max) - Math.log10(a.min)) * (r.x1 - r.x0);
    return r.x0 + (v - a.min) / (a.max - a.min) * (r.x1 - r.x0);
  };
  Plot.prototype.Y = function (v) {
    var a = this.y, r = this.r;
    if (a.log) return r.y1 - (Math.log10(v) - Math.log10(a.min)) / (Math.log10(a.max) - Math.log10(a.min)) * (r.y1 - r.y0);
    return r.y1 - (v - a.min) / (a.max - a.min) * (r.y1 - r.y0);
  };
  Plot.prototype.invX = function (px) {
    var a = this.x, r = this.r, s = (px - r.x0) / (r.x1 - r.x0);
    return a.log ? Math.pow(10, Math.log10(a.min) + s * (Math.log10(a.max) - Math.log10(a.min))) : a.min + s * (a.max - a.min);
  };
  Plot.prototype.invY = function (py) {
    var a = this.y, r = this.r, s = (r.y1 - py) / (r.y1 - r.y0);
    return a.log ? Math.pow(10, Math.log10(a.min) + s * (Math.log10(a.max) - Math.log10(a.min))) : a.min + s * (a.max - a.min);
  };
  Plot.prototype.inside = function (px, py) { var r = this.r; return px >= r.x0 && px <= r.x1 && py >= r.y0 && py <= r.y1; };
  Plot.prototype.clip = function () {
    var r = this.r, c = this.ctx;
    c.save(); c.beginPath(); c.rect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0); c.clip();
    return this;
  };
  Plot.prototype.unclip = function () { this.ctx.restore(); return this; };

  /* faint grid lines at the ticks; a slightly firmer line at zero */
  Plot.prototype.grid = function (o) {
    o = o || {};
    var c = this.ctx, r = this.r, pal = this.pal, self = this;
    c.save(); c.lineWidth = 1; c.strokeStyle = o.color || pal.grid;
    c.beginPath();
    if (this.x.grid && !o.noX) this._xt.v.forEach(function (v) { var X = Math.round(self.X(v)) + 0.5; c.moveTo(X, r.y0); c.lineTo(X, r.y1); });
    if (this.y.grid && !o.noY) this._yt.v.forEach(function (v) { var Y = Math.round(self.Y(v)) + 0.5; c.moveTo(r.x0, Y); c.lineTo(r.x1, Y); });
    c.stroke();
    if (o.zero !== false && !this.y.log && this.y.min < 0 && this.y.max > 0) {
      c.strokeStyle = K.alpha(pal.axis, 0.7); c.beginPath();
      var Z = Math.round(this.Y(0)) + 0.5; c.moveTo(r.x0, Z); c.lineTo(r.x1, Z); c.stroke();
    }
    c.restore();
    return this;
  };
  /* tick labels, axis labels, and axis lines when frame is "axes" */
  Plot.prototype.axes = function (o) {
    o = o || {};
    var c = this.ctx, r = this.r, pal = this.pal, self = this, size = 11.5, frame = o.frame || this.o.frame || "grid";
    c.save();
    c.fillStyle = pal.faint; c.font = "500 " + size + "px " + pal.font;
    if (!this.y.hidden) {
      c.textAlign = "right"; c.textBaseline = "middle";
      this._yt.v.forEach(function (v) { var Y = self.Y(v); if (Y >= r.y0 - 1 && Y <= r.y1 + 1) c.fillText(self.fmtY(v), r.x0 - 8, Y); });
      if (this.y.label) K.text(c, this.y.label, 1, r.y0 - 14, { size: 12.5, color: pal.muted, baseline: "middle" });
    }
    if (!this.x.hidden) {
      c.textAlign = "center"; c.textBaseline = "top";
      var xs = this._xt.v, lastRight = -Infinity;
      xs.forEach(function (v) {
        var X = self.X(v); if (X < r.x0 - 1 || X > r.x1 + 1) return;
        var s = self.fmtX(v), w = c.measureText(s).width;
        if (X - w / 2 < lastRight + 6) return;
        c.fillText(s, Math.min(Math.max(X, r.x0 + w / 2 - 4), self.W - w / 2 - 1), r.y1 + 7);
        lastRight = X + w / 2;
      });
      if (this.x.label) K.text(c, this.x.label, r.x1, r.y1 + 30, { size: 12.5, color: pal.muted, align: "right", baseline: "middle" });
    }
    if (frame === "axes" || frame === "box") {
      c.strokeStyle = pal.axis; c.lineWidth = 1; c.beginPath();
      c.moveTo(r.x0 + 0.5, r.y0); c.lineTo(r.x0 + 0.5, r.y1 + 0.5); c.lineTo(r.x1, r.y1 + 0.5);
      if (frame === "box") { c.lineTo(r.x1 + 0.5, r.y0 + 0.5); c.lineTo(r.x0 + 0.5, r.y0 + 0.5); }
      c.stroke();
    }
    c.restore();
    return this;
  };
  function applyStroke(c, s, pal) {
    c.strokeStyle = s.color || pal.ink;
    c.lineWidth = s.width != null ? s.width : 1.8;
    c.setLineDash(s.dash || []);
    c.globalAlpha = s.alpha != null ? s.alpha : 1;
  }
  /* a curve through (xs[i], ys[i]); gaps where a value is not finite */
  Plot.prototype.line = function (xs, ys, s) {
    s = s || {};
    var c = this.ctx, pen = false, n = Math.min(xs.length, ys.length), lim = 1e6;
    if (s.clip !== false) this.clip();
    c.save(); applyStroke(c, s, this.pal); c.beginPath();
    for (var i = 0; i < n; i++) {
      var X = this.X(xs[i]), Y = this.Y(ys[i]);
      if (!isFinite(X) || !isFinite(Y)) { pen = false; continue; }
      if (Y > lim) Y = lim; else if (Y < -lim) Y = -lim;
      if (pen) c.lineTo(X, Y); else { c.moveTo(X, Y); pen = true; }
    }
    c.stroke(); c.restore();
    if (s.clip !== false) this.unclip();
    return this;
  };
  /* plot y = f(x) across the visible x range */
  Plot.prototype.fn = function (f, s) {
    s = s || {};
    var n = s.n || Math.max(200, Math.round(this.r.x1 - this.r.x0)), a = s.x0 != null ? s.x0 : this.x.min, b = s.x1 != null ? s.x1 : this.x.max;
    var xs = new Float64Array(n + 1), ys = new Float64Array(n + 1);
    for (var i = 0; i <= n; i++) {
      xs[i] = this.x.log ? a * Math.pow(b / a, i / n) : a + (b - a) * i / n;
      var v = f(xs[i]); ys[i] = typeof v === "number" ? v : NaN;
    }
    return this.line(xs, ys, s);
  };
  /* fill between two curves, or between a curve and a constant */
  Plot.prototype.band = function (xs, lo, hi, s) {
    s = s || {};
    var c = this.ctx, n = xs.length, i;
    var L = typeof lo === "number" ? function () { return lo; } : function (k) { return lo[k]; };
    var H = typeof hi === "number" ? function () { return hi; } : function (k) { return hi[k]; };
    this.clip(); c.save();
    c.fillStyle = s.color || K.alpha(this.pal.ink, 0.08);
    c.globalAlpha = s.alpha != null ? s.alpha : 1;
    c.beginPath();
    for (i = 0; i < n; i++) { var X = this.X(xs[i]), Y = this.Y(H(i)); if (i) c.lineTo(X, Y); else c.moveTo(X, Y); }
    for (i = n - 1; i >= 0; i--) c.lineTo(this.X(xs[i]), this.Y(L(i)));
    c.closePath(); c.fill(); c.restore(); this.unclip();
    return this;
  };
  Plot.prototype.points = function (xs, ys, s) {
    s = s || {};
    var c = this.ctx, r = s.r != null ? s.r : 2.6, pal = this.pal;
    if (s.clip !== false) this.clip();
    c.save(); c.globalAlpha = s.alpha != null ? s.alpha : 1;
    c.fillStyle = s.color || pal.ink;
    for (var i = 0; i < Math.min(xs.length, ys.length); i++) {
      var X = this.X(xs[i]), Y = this.Y(ys[i]);
      if (!isFinite(X) || !isFinite(Y)) continue;
      c.beginPath(); c.arc(X, Y, r, 0, 2 * PI);
      if (s.ring) { c.lineWidth = s.ringWidth || 1.5; c.strokeStyle = s.color || pal.ink; c.fillStyle = s.fill || pal.plate; c.fill(); c.stroke(); }
      else { if (s.halo) { c.lineWidth = 2; c.strokeStyle = pal.plate; c.stroke(); } c.fill(); }
    }
    c.restore();
    if (s.clip !== false) this.unclip();
    return this;
  };
  /* vertical stems from base to each value, with a dot at the top (spectra) */
  Plot.prototype.stems = function (xs, ys, s) {
    s = s || {};
    var c = this.ctx, base = s.base != null ? s.base : (this.y.log ? this.y.min : 0), pal = this.pal;
    this.clip(); c.save();
    c.strokeStyle = s.color || pal.ink; c.lineWidth = s.width || 1.2; c.globalAlpha = s.alpha != null ? s.alpha : 1;
    c.beginPath();
    for (var i = 0; i < xs.length; i++) {
      var X = this.X(xs[i]), Y = this.Y(ys[i]);
      if (!isFinite(X) || !isFinite(Y)) continue;
      c.moveTo(X, this.Y(base)); c.lineTo(X, Y);
    }
    c.stroke(); c.restore(); this.unclip();
    if (s.dots !== false) this.points(xs, ys, { r: s.r || 2.4, color: s.color, alpha: s.alpha });
    return this;
  };
  Plot.prototype.hline = function (y, s) {
    s = s || {}; var c = this.ctx, Y = this.Y(y), r = this.r;
    if (!isFinite(Y) || Y < r.y0 - 1 || Y > r.y1 + 1) return this;
    c.save(); applyStroke(c, Object.assign({ width: 1, color: this.pal.axis }, s), this.pal);
    c.beginPath(); c.moveTo(r.x0, Y); c.lineTo(r.x1, Y); c.stroke(); c.restore();
    return this;
  };
  Plot.prototype.vline = function (x, s) {
    s = s || {}; var c = this.ctx, X = this.X(x), r = this.r;
    if (!isFinite(X) || X < r.x0 - 1 || X > r.x1 + 1) return this;
    c.save(); applyStroke(c, Object.assign({ width: 1, color: this.pal.axis }, s), this.pal);
    c.beginPath(); c.moveTo(X, r.y0); c.lineTo(X, r.y1); c.stroke(); c.restore();
    return this;
  };
  /* text at a data point: s.align, s.baseline, s.color, s.size, s.dx, s.dy, s.halo */
  Plot.prototype.text = function (x, y, str, s) {
    s = s || {};
    return K.text(this.ctx, str, this.X(x) + (s.dx || 0), this.Y(y) + (s.dy || 0),
      { align: s.align, baseline: s.baseline, color: s.color || this.pal.muted, size: s.size, halo: s.halo });
  };
  /* a label just past the end of a curve, nudged to stay inside the plot */
  Plot.prototype.endLabel = function (x, y, str, s) {
    s = s || {};
    var X = this.X(x) + 6, Y = this.Y(y), r = this.r, w = K.textWidth(this.ctx, str, s.size || 12);
    if (X + w > this.W - 2) X = this.W - 2 - w;
    Y = Math.max(r.y0 + 6, Math.min(r.y1 - 6, Y));
    return K.text(this.ctx, str, X, Y, { color: s.color || this.pal.muted, size: s.size || 12, halo: s.halo !== false });
  };

  /* -------------------------------------------------------------------
     The graphics card paints heat maps and contours where it can
     ------------------------------------------------------------------- */
  /* WebGL 2 of the browser itself: no library and nothing fetched. The
     samples go to the card as a texture, as fractions of the color range,
     and every pixel of the figure takes the bilinear interpolant of the four
     samples around it and only then its color: no colors mixed after the
     fact, no steps of 1/256, and contours that are the level sets of that
     same interpolant, smoothed by their distance in pixels. Plot.field and
     Plot.contours try this first and fall back to the canvas: no WebGL 2,
     ?gl=0, a lost context, o.gl === false, or a slow (software) card that
     is asked for one picture after another. */
  var GLF = (function () {
    var disabled = hasDOM && typeof location !== "undefined" && /[?&]gl=0(&|$)/.test(location.search);
    var cvs = null, gl = null, dead = false, progF = null, progC = null, quad = null, texF = null, texM = null, lutOf = null, buf = null;
    var slow = false, times = 0, recent = 0, last = -1e9, MAXL = 24, probe = null, MAXT = 0;
    var HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n";
    var COMMON = [
      "uniform sampler2D uF;",
      "uniform vec2 uN;",                /* samples across and up */
      "uniform vec4 uWin;",              /* sample index at pixel (0, 0), and its step per pixel */
      "out vec4 o;",
      "vec2 fF(ivec2 p) { return texelFetch(uF, clamp(p, ivec2(0), ivec2(uN) - 1), 0).rg; }",
      /* x: the interpolant of the finite samples around g; y: is the nearest sample finite;
         z: are all four; w: the nearest sample */
      "vec4 samp(vec2 g) {",
      "  vec2 gc = clamp(g, vec2(0.0), uN - 1.0), b = min(floor(gc), max(uN - 2.0, vec2(0.0))), t = gc - b; ivec2 ib = ivec2(b);",
      "  vec2 a = fF(ib), bb = fF(ib + ivec2(1, 0)), c = fF(ib + ivec2(0, 1)), d = fF(ib + ivec2(1, 1));",
      "  vec4 w = vec4((1.0 - t.x) * (1.0 - t.y) * a.y, t.x * (1.0 - t.y) * bb.y, (1.0 - t.x) * t.y * c.y, t.x * t.y * d.y);",
      "  float W = w.x + w.y + w.z + w.w; vec2 nr = fF(ivec2(floor(gc + 0.5)));",
      "  return vec4(W > 0.0 ? (w.x * a.x + w.y * bb.x + w.z * c.x + w.w * d.x) / W : nr.x, nr.y, min(min(a.y, bb.y), min(c.y, d.y)), nr.x);",
      "}"].join("\n") + "\n";
    var VS = HEAD + "in vec2 aP;\nvoid main() { gl_Position = vec4(aP, 0.0, 1.0); }\n";
    var FS_FIELD = HEAD + COMMON + [
      "uniform sampler2D uMap;",
      "uniform float uSmooth;",
      "void main() {",
      "  vec2 g = uWin.xy + gl_FragCoord.xy * uWin.zw; vec4 s = samp(g);",
      /* each sample owns half a step to either side; the picture ends there, over one pixel */
      "  vec2 e = min(g + 0.5, uN - 0.5 - g) / abs(uWin.zw);",
      "  float al = s.y * clamp(min(e.x, e.y) + 0.5, 0.0, 1.0), t = uSmooth > 0.5 ? s.x : s.w;",
      "  o = vec4(texture(uMap, vec2(clamp(t, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).rgb * al, al);",
      "}"].join("\n") + "\n";
    var FS_LINES = HEAD + COMMON + [
      "uniform float uLev[" + MAXL + "];",
      "uniform int uNL;",
      "uniform float uHalf;",            /* half the width of a line, in pixels of the screen */
      "uniform vec4 uCol;",
      "void main() {",
      "  vec2 g = uWin.xy + gl_FragCoord.xy * uWin.zw; vec4 s = samp(g); float t = s.x;",
      "  float d = 1e9; for (int i = 0; i < " + MAXL + "; i++) { if (i >= uNL) break; d = min(d, abs(t - uLev[i])); }",
      "  float gr = length(vec2(dFdx(t), dFdy(t)));",
      /* no line where the values are level over a whole patch, where a sample is missing, or outside the samples */
      "  float cov = (1.0 - smoothstep(uHalf - 0.5, uHalf + 0.5, d / max(gr, 1e-30))) * smoothstep(2e-6, 2e-5, gr) * step(0.5, s.z);",
      "  vec2 e = min(g, uN - 1.0 - g) / abs(uWin.zw); cov *= clamp(min(e.x, e.y) + 0.5, 0.0, 1.0);",
      "  float al = uCol.a * cov;",
      "  o = vec4(uCol.rgb * al, al);",
      "}"].join("\n") + "\n";
    function compile(fs) {
      var p = gl.createProgram();
      [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]].forEach(function (d) {
        var sh = gl.createShader(d[0]);
        gl.shaderSource(sh, d[1]); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader");
        gl.attachShader(p, sh);
      });
      gl.bindAttribLocation(p, 0, "aP");
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
      var U = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(p, i).name; U[nm.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, nm); }
      return { p: p, U: U };
    }
    function texture(filter) {
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    function init() {
      if (gl || dead || disabled || !hasDOM) return !!gl;
      try {
        if (!cvs) {
          cvs = document.createElement("canvas");
          cvs.addEventListener("webglcontextlost", function (e) { e.preventDefault(); gl = null; });
          cvs.addEventListener("webglcontextrestored", function () { dead = false; });
        }
        gl = cvs.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: "low-power" });
        if (!gl) throw new Error("no WebGL 2");
        progF = compile(FS_FIELD); progC = compile(FS_LINES);
        /* a software renderer draws a still well but is too slow for one picture after another */
        var dbg = gl.getExtension("WEBGL_debug_renderer_info"), who = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "";
        slow = /swiftshader|llvmpipe|software|basic render/i.test(who);
        MAXT = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        quad = gl.createVertexArray(); gl.bindVertexArray(quad);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        texF = texture(gl.NEAREST); texM = texture(gl.LINEAR); lutOf = null;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      } catch (err) { gl = null; dead = true; }
      return !!gl;
    }
    /* any color the canvas understands, as r, g, b, a in 0…1 */
    function rgba(css) {
      if (!probe) { probe = document.createElement("canvas"); probe.width = probe.height = 1; }
      var c = probe.getContext("2d", { willReadFrequently: true });
      c.clearRect(0, 0, 1, 1); c.fillStyle = "#000"; c.fillStyle = css; c.fillRect(0, 0, 1, 1);
      var d = c.getImageData(0, 0, 1, 1).data, a = d[3] / 255;
      return a > 0 ? [d[0] / 255, d[1] / 255, d[2] / 255, a] : [0, 0, 0, 0];
    }
    /* one picture: P the plot, which program, data on nx by ny samples that sit
       at the pixels Xa…Xb across and Ya…Yb up (first and last sample), lo and span
       of the fractions, and set(U) for what only this program needs */
    function paint(P, which, data, nx, ny, Xa, Xb, Ya, Yb, lo, span, alpha, set) {
      var t0 = performance.now();
      if (!init() || nx < 2 || ny < 2 || nx > MAXT || ny > MAXT || !(Xb !== Xa) || !(Yb !== Ya)) return false;
      /* a slow card gets a few pictures in a row (a map and its contours), not a stream of them */
      if (t0 - last > 300) recent = 0;
      if (slow && recent >= 4) { last = t0; return false; }
      recent++;
      try {
        var prog = which === "field" ? progF : progC;
        var d = P.dpr, r = P.r, W = P.cv.width, H = P.cv.height;
        var x = Math.max(0, Math.floor(r.x0 * d)), y = Math.max(0, Math.floor(r.y0 * d));
        var w = Math.min(W, Math.ceil(r.x1 * d)) - x, h = Math.min(H, Math.ceil(r.y1 * d)) - y;
        if (w < 1 || h < 1) return false;
        /* the hidden picture only grows, so figures of different sizes do not keep resizing it */
        if (cvs.width < w || cvs.height < h) { cvs.width = Math.max(cvs.width, w); cvs.height = Math.max(cvs.height, h); }
        var n = nx * ny, inv = 1 / span, k, v;
        if (!buf || buf.length < 2 * n) buf = new Float32Array(2 * n);
        for (k = 0; k < n; k++) {
          v = data[k];
          if (v !== v || v === Infinity || v === -Infinity) { buf[2 * k] = 0; buf[2 * k + 1] = 0; }
          else { buf[2 * k] = (v - lo) * inv; buf[2 * k + 1] = 1; }
        }
        gl.viewport(0, 0, w, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(prog.p);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texF);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, nx, ny, 0, gl.RG, gl.FLOAT, buf, 0);
        gl.uniform1i(prog.U.uF, 0); gl.uniform2f(prog.U.uN, nx, ny);
        /* pixel (fx, fy) of the hidden picture is the point (x + fx, y + h − fy)/dpr of the figure */
        var kx = (nx - 1) / (Xb - Xa), ky = (ny - 1) / (Yb - Ya);
        gl.uniform4f(prog.U.uWin, (x / d - Xa) * kx, ((y + h) / d - Ya) * ky, kx / d, -ky / d);
        set(prog.U, d);
        gl.bindVertexArray(quad); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.bindVertexArray(null);
        gl.flush();
        var c = P.ctx;
        P.clip(); c.save();
        c.globalAlpha = alpha; c.imageSmoothingEnabled = false;
        c.drawImage(cvs, 0, cvs.height - h, w, h, x / d, y / d, w / d, h / d);
        c.restore(); P.unclip();
        last = performance.now();
        if (last - t0 > 45) { if (++times >= 3) slow = true; } else times = 0;
        return !gl.isContextLost();
      } catch (err) { if (typeof console !== "undefined" && /[?&]gl=debug(&|$)/.test(location.search)) console.error(err); return false; }
    }
    return {
      field: function (P, data, nx, ny, o, lut, lo, span, Xa, Xb, Ya, Yb) {
        return paint(P, "field", data, nx, ny, Xa, Xb, Ya, Yb, lo, span, o.alpha != null ? o.alpha : 1, function (U) {
          gl.activeTexture(gl.TEXTURE1);
          if (lutOf !== lut) {
            var px = new Uint8Array(256 * 4);
            for (var i = 0; i < 256; i++) { px[4 * i] = lut[3 * i]; px[4 * i + 1] = lut[3 * i + 1]; px[4 * i + 2] = lut[3 * i + 2]; px[4 * i + 3] = 255; }
            gl.bindTexture(gl.TEXTURE_2D, texM);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
            lutOf = lut;
          }
          gl.bindTexture(gl.TEXTURE_2D, texM); gl.uniform1i(U.uMap, 1);
          gl.uniform1f(U.uSmooth, o.smooth !== false ? 1 : 0);
        });
      },
      lines: function (P, data, nx, ny, levels, o, Xa, Xb, Ya, Yb) {
        if (levels.length > MAXL || !levels.length) return false;
        var lo = Infinity, hi = -Infinity, n = nx * ny, k, v;
        for (k = 0; k < n; k++) { v = data[k]; if (v === v && v !== Infinity && v !== -Infinity) { if (v < lo) lo = v; if (v > hi) hi = v; } }
        if (!(hi > lo)) return false;
        var col = rgba(o.color || P.pal.ink), span = hi - lo;
        return paint(P, "lines", data, nx, ny, Xa, Xb, Ya, Yb, lo, span, o.alpha != null ? o.alpha : 0.55, function (U, d) {
          var lev = new Float32Array(MAXL);
          for (var i = 0; i < levels.length; i++) lev[i] = (levels[i] - lo) / span;
          gl.uniform1fv(U.uLev, lev); gl.uniform1i(U.uNL, levels.length);
          gl.uniform1f(U.uHalf, 0.5 * (o.width || 1) * d);
          gl.uniform4f(U.uCol, col[0], col[1], col[2], col[3]);
        });
      }
    };
  })();

  /* a heat map. data[j*nx + i] is the value at x_i, y_j with j = 0 at y0
     (the bottom). o: x0, x1, y0, y1 (data extent; default the axes), map,
     lo, hi, nodes (true: samples sit on the edges of the extent), smooth,
     alpha, gl (false: always the canvas). Values that are not finite are
     drawn transparent. */
  Plot.prototype.field = function (data, nx, ny, o) {
    o = o || {};
    var cm = typeof o.map === "object" ? o.map : K.cmap(o.map || "heat"), lut = cm.lut;
    var lo = o.lo != null ? o.lo : 0, hi = o.hi != null ? o.hi : 1, span = hi - lo || 1;
    if (o.gl !== false && hasDOM) {
      /* where the first and the last sample sit on the figure, across and up */
      var gx0 = this.X(o.x0 != null ? o.x0 : this.x.min), gx1 = this.X(o.x1 != null ? o.x1 : this.x.max);
      var gy0 = this.Y(o.y0 != null ? o.y0 : this.y.min), gy1 = this.Y(o.y1 != null ? o.y1 : this.y.max);
      if (o.nodes === false) {
        var ex = 0.5 * (gx1 - gx0) / nx, ey = 0.5 * (gy1 - gy0) / ny;
        gx0 += ex; gx1 -= ex; gy0 += ey; gy1 -= ey;
      }
      if (GLF.field(this, data, nx, ny, o, lut, lo, span, gx0, gx1, gy0, gy1)) return this;
    }
    var off = this._off || (this._off = document.createElement("canvas"));
    if (off.width !== nx || off.height !== ny) { off.width = nx; off.height = ny; }
    var octx = off.getContext("2d"), img = octx.createImageData(nx, ny), px = img.data;
    var ya = o.y0 != null ? o.y0 : this.y.min, yb = o.y1 != null ? o.y1 : this.y.max;
    var flip = this.Y(ya) < this.Y(yb); /* y0 drawn above y1: keep rows in order */
    for (var j = 0; j < ny; j++) {
      var row = (flip ? j : ny - 1 - j) * nx;
      for (var i = 0; i < nx; i++) {
        var v = data[j * nx + i], q = 4 * (row + i);
        if (v !== v || v === Infinity || v === -Infinity) { px[q + 3] = 0; continue; }
        var t = (v - lo) / span, k = 3 * Math.round((t < 0 ? 0 : t > 1 ? 1 : t) * 255);
        px[q] = lut[k]; px[q + 1] = lut[k + 1]; px[q + 2] = lut[k + 2]; px[q + 3] = 255;
      }
    }
    octx.putImageData(img, 0, 0);
    var x0 = o.x0 != null ? o.x0 : this.x.min, x1 = o.x1 != null ? o.x1 : this.x.max;
    var y0 = o.y0 != null ? o.y0 : this.y.min, y1 = o.y1 != null ? o.y1 : this.y.max;
    if (o.nodes !== false) {
      var hx = nx > 1 ? (x1 - x0) / (nx - 1) : 0, hy = ny > 1 ? (y1 - y0) / (ny - 1) : 0;
      x0 -= hx / 2; x1 += hx / 2; y0 -= hy / 2; y1 += hy / 2;
    }
    var c = this.ctx;
    this.clip(); c.save();
    c.globalAlpha = o.alpha != null ? o.alpha : 1;
    c.imageSmoothingEnabled = o.smooth !== false;
    if (c.imageSmoothingEnabled) c.imageSmoothingQuality = "high";
    var X0 = this.X(x0), X1 = this.X(x1), Y0 = this.Y(y0), Y1 = this.Y(y1);
    c.drawImage(off, Math.min(X0, X1), Math.min(Y0, Y1), Math.abs(X1 - X0), Math.abs(Y1 - Y0));
    c.restore(); this.unclip();
    return this;
  };
  /* contour lines of the same grid (marching squares) at the given levels.
     A cell's corners are a = (i, j), b = (i+1, j), e = (i+1, j+1), d = (i, j+1);
     its code has bit 1, 2, 4, 8 set when a, b, e, d lie above the level, and
     its edges are 0 = ab, 1 = be, 2 = de, 3 = ad. MS lists the edges a line
     joins. In the saddles 5 and 10 two opposite corners lie above: when the
     cell's mean is above too, the high corners join and the two low corners
     are cut off; otherwise the two high corners are. */
  var MS = [null, [3, 0], [0, 1], [3, 1], [1, 2], null, [0, 2], [3, 2], [2, 3], [0, 2], null, [1, 2], [1, 3], [0, 1], [0, 3]];
  Plot.prototype.contours = function (data, nx, ny, levels, o) {
    o = o || {};
    var x0 = o.x0 != null ? o.x0 : this.x.min, x1 = o.x1 != null ? o.x1 : this.x.max;
    var y0 = o.y0 != null ? o.y0 : this.y.min, y1 = o.y1 != null ? o.y1 : this.y.max;
    var hx = (x1 - x0) / (nx - 1), hy = (y1 - y0) / (ny - 1), c = this.ctx, self = this;
    var a, b, d, e, X, Y, lev;
    /* one plain color and solid lines: the graphics card can draw them */
    if (o.gl !== false && hasDOM && typeof o.color !== "function" && !(o.dash && o.dash.length) &&
        GLF.lines(this, data, nx, ny, Array.isArray(levels) ? levels : [levels], o, this.X(x0), this.X(x1), this.Y(y0), this.Y(y1))) return this;
    function px(k) { return k === 0 ? X + hx * (lev - a) / (b - a) : k === 1 ? X + hx : k === 2 ? X + hx * (lev - d) / (e - d) : X; }
    function py(k) { return k === 0 ? Y : k === 1 ? Y + hy * (lev - b) / (e - b) : k === 2 ? Y + hy : Y + hy * (lev - a) / (d - a); }
    function seg(k, m) { c.moveTo(self.X(px(k)), self.Y(py(k))); c.lineTo(self.X(px(m)), self.Y(py(m))); }
    this.clip(); c.save();
    c.lineWidth = o.width || 1; c.setLineDash(o.dash || []); c.globalAlpha = o.alpha != null ? o.alpha : 0.55;
    (Array.isArray(levels) ? levels : [levels]).forEach(function (lv, li) {
      lev = lv;
      c.strokeStyle = typeof o.color === "function" ? o.color(lev, li) : o.color || self.pal.ink;
      c.beginPath();
      for (var j = 0; j < ny - 1; j++) {
        Y = y0 + j * hy;
        for (var i = 0; i < nx - 1; i++) {
          a = data[j * nx + i]; b = data[j * nx + i + 1]; d = data[(j + 1) * nx + i]; e = data[(j + 1) * nx + i + 1];
          if (!(isFinite(a) && isFinite(b) && isFinite(d) && isFinite(e))) continue;
          var code = (a > lev ? 1 : 0) | (b > lev ? 2 : 0) | (e > lev ? 4 : 0) | (d > lev ? 8 : 0);
          if (code === 0 || code === 15) continue;
          X = x0 + i * hx;
          if (code === 5 || code === 10) {
            if ((code === 5) === ((a + b + d + e) / 4 > lev)) { seg(0, 1); seg(2, 3); } else { seg(3, 0); seg(1, 2); }
          } else seg(MS[code][0], MS[code][1]);
        }
      }
      c.stroke();
    });
    c.restore(); this.unclip();
    return this;
  };
  /* -------------------------------------------------------------------
     A grid of values as a surface, seen from the side
     ------------------------------------------------------------------- */
  /* The graphics card draws it where it can: a sheet with the samples at
     its corners, the bilinear interpolant of the four samples around every
     pixel for the color and the level curves, smoothed slopes (centered
     differences, interpolated) for the light only, and ribbons of constant
     width on the screen for the edge and for one marked row. */
  var GLS = (function () {
    var disabled = hasDOM && typeof location !== "undefined" && /[?&]gl=0(&|$)/.test(location.search);
    var cvs = null, gl = null, dead = false, progS = null, progR = null, mesh = null, meshKey = "", meshN = 0, texF = null, texM = null, idF = null, lutOf = null, buf = null;
    var slow = false, times = 0, MAXL = 24, MAXT = 0, lastPlot = null;
    var HEAD = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n";
    var COMMON = [
      "uniform sampler2D uF;",
      "uniform vec2 uNM, uInvH;",        /* cells across and up, and one over their sides */
      "vec4 fF(ivec2 p) { return texelFetch(uF, clamp(p, ivec2(0), textureSize(uF, 0) - 1), 0); }",
      /* value as a fraction of the color range, slopes per cell, and whether the samples are there */
      "vec4 field(vec2 w) {",
      "  vec2 g = clamp(w * uInvH, vec2(0.0), uNM), b = min(floor(g), uNM - 1.0), t = g - b; ivec2 ib = ivec2(b);",
      "  return mix(mix(fF(ib), fF(ib + ivec2(1, 0)), t.x), mix(fF(ib + ivec2(0, 1)), fF(ib + ivec2(1, 1)), t.x), t.y);",
      "}",
      "uniform vec4 uRot, uScr, uCen, uView;", /* turn and tilt; center on the page, scale, height; center of the base; the part of the page drawn */
      "uniform vec2 uAB;",
      "uniform float uDepth;",
      "vec3 screen(vec2 w) {",
      "  float z = uScr.w * (clamp(field(w).x, 0.0, 1.0) - 0.5);",
      "  vec2 d = w - uCen.xy; float a = d.x * uRot.x + d.y * uRot.y, b = -d.x * uRot.y + d.y * uRot.x;",
      "  return vec3(uScr.x + uScr.z * a, uScr.y - uScr.z * (b * uRot.z + z * uRot.w), -(z * uRot.z - b * uRot.w) * uDepth);",
      "}",
      "vec4 clipOf(vec2 p, float z) { return vec4((p.x - uView.x) * uView.z - 1.0, 1.0 - (p.y - uView.y) * uView.w, z, 1.0); }"].join("\n") + "\n";
    var VS_S = HEAD + COMMON + "in vec2 aP;\nout vec2 vW;\nvoid main() { vec2 w = aP * uAB; vW = w; vec3 s = screen(w); gl_Position = clipOf(s.xy, s.z); }\n";
    var FS_S = HEAD + COMMON + [
      "in vec2 vW;",
      "uniform sampler2D uMap;",
      "uniform float uPx, uHalf;",
      "uniform float uLev[" + MAXL + "];",
      "uniform int uNL;",
      "uniform vec4 uLine;",
      "out vec4 o;",
      "void main() {",
      "  vec4 f = field(vW); if (f.w < 0.999) discard;",
      "  vec2 g = f.yz * uInvH * uScr.w;",
      "  vec3 n = normalize(vec3(-(g.x * uRot.x + g.y * uRot.y), g.x * uRot.y - g.y * uRot.x, 1.0));",
      "  vec3 eye = vec3(0.0, -uRot.w, uRot.z), lt = normalize(vec3(-0.42, -0.36, 0.83));",
      "  if (dot(n, eye) < 0.0) n = -n;",
      "  float sh = 1.0 + 0.5 * (dot(n, lt) - 0.83);",
      "  vec3 c = texture(uMap, vec2(clamp(f.x, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).rgb;",
      "  c = sh < 1.0 ? c * max(sh, 0.55) : mix(c, vec3(1.0), min(sh - 1.0, 0.22));",
      "  c += 0.04 * pow(max(dot(n, normalize(lt + eye)), 0.0), 30.0);",
      "  float d = 1e9; for (int i = 0; i < " + MAXL + "; i++) { if (i >= uNL) break; d = min(d, abs(f.x - uLev[i])); }",
      "  float gr = length(vec2(dFdx(f.x), dFdy(f.x)));",
      "  float cov = (1.0 - smoothstep(uHalf - 0.5, uHalf + 0.5, d / max(gr, 1e-30))) * smoothstep(1.5e-6, 1.5e-5, gr * uPx);",
      "  o = vec4(mix(c, uLine.rgb, uLine.a * cov), 1.0);",
      "}"].join("\n") + "\n";
    var VS_R = HEAD + COMMON + [
      "in vec2 aP;",
      "in vec3 aQ;",                     /* the other end of the piece; ±1 at this end and ±2 at the far end, by the side */
      "uniform float uWide, uV, uBias;",
      "out float vS;",
      "void main() {",
      "  vec2 up = vec2(0.0, uV); vec3 s = screen((aP + up) * uAB), e = screen((aQ.xy + up) * uAB); vec2 d = e.xy - s.xy; float len = length(d);",
      "  d = len > 1e-5 ? d / len : vec2(1.0, 0.0);",
      "  float side = sign(aQ.z) * (uWide + 0.75), back = abs(aQ.z) > 1.5 ? -1.0 : 1.0;",
      "  vS = side; gl_Position = clipOf(s.xy + vec2(-d.y, d.x) * side * back, s.z - uBias);",
      "}"].join("\n") + "\n";
    var FS_R = HEAD + "in float vS;\nuniform float uWide, uPx;\nuniform vec4 uCol;\nout vec4 o;\nvoid main() { float al = uCol.a * clamp((uWide - abs(vS)) * uPx + 0.5, 0.0, 1.0); if (al <= 0.0) discard; o = vec4(uCol.rgb * al, al); }\n";
    function compile(vs, fs) {
      var p = gl.createProgram();
      [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(function (d) {
        var sh = gl.createShader(d[0]);
        gl.shaderSource(sh, d[1]); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || "shader");
        gl.attachShader(p, sh);
      });
      gl.bindAttribLocation(p, 0, "aP"); gl.bindAttribLocation(p, 1, "aQ");
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || "link");
      var U = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < n; i++) { var nm = gl.getActiveUniform(p, i).name; U[nm.replace(/\[0\]$/, "")] = gl.getUniformLocation(p, nm); }
      return { p: p, U: U };
    }
    function texture(filter) {
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    function again() { if (lastPlot && lastPlot.render) lastPlot.render(); }
    function init() {
      if (gl || dead || disabled || !hasDOM) return !!gl;
      try {
        if (!cvs) {
          cvs = document.createElement("canvas");
          cvs.addEventListener("webglcontextlost", function (e) { e.preventDefault(); gl = null; again(); });
          cvs.addEventListener("webglcontextrestored", function () { dead = false; again(); });
        }
        gl = cvs.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, stencil: false, preserveDrawingBuffer: false, powerPreference: "low-power" });
        if (!gl) throw new Error("no WebGL 2");
        progS = compile(VS_S, FS_S); progR = compile(VS_R, FS_R);
        var dbg = gl.getExtension("WEBGL_debug_renderer_info"), who = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : "";
        slow = /swiftshader|llvmpipe|software|basic render/i.test(who);
        MAXT = gl.getParameter(gl.MAX_TEXTURE_SIZE);
        mesh = null; meshKey = "";
        texF = texture(gl.NEAREST); texM = texture(gl.LINEAR); idF = null; lutOf = null;
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      } catch (err) { gl = null; dead = true; }
      return !!gl;
    }
    function ribbon(list) {
      var E = new Float32Array(30 * list.length), m = 0;
      list.forEach(function (q) {
        var x0 = q[0], y0 = q[1], x1 = q[2], y1 = q[3];
        var c6 = [[x0, y0, x1, y1, -1], [x0, y0, x1, y1, 1], [x1, y1, x0, y0, -2], [x0, y0, x1, y1, 1], [x1, y1, x0, y0, 2], [x1, y1, x0, y0, -2]];
        for (var t = 0; t < 6; t++) for (var u = 0; u < 5; u++) E[m++] = c6[t][u];
      });
      var va = gl.createVertexArray(), vb = gl.createBuffer();
      gl.bindVertexArray(va);
      gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, E, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 20, 8);
      return { va: va, vb: vb, n: 6 * list.length };
    }
    /* the sheet: every cell cut into pieces, so that the samples are corners of the mesh */
    function sheet(N, M) {
      var s = Math.max(1, Math.min(6, Math.round(192 / Math.max(N, M)))), nu = N * s, nv = M * s, key = nu + "x" + nv;
      if (meshKey === key && mesh) return;
      var n1 = nu + 1, Pp = new Float32Array(2 * n1 * (nv + 1)), I = new Uint32Array(6 * nu * nv), i, j, q = 0;
      for (j = 0; j <= nv; j++) for (i = 0; i <= nu; i++) { Pp[q++] = i / nu; Pp[q++] = j / nv; }
      for (q = 0, j = 0; j < nv; j++) for (i = 0; i < nu; i++) {
        var a = j * n1 + i, b = a + 1, c = a + n1, d = c + 1;
        if ((i + j) & 1) { I[q++] = a; I[q++] = b; I[q++] = c; I[q++] = b; I[q++] = d; I[q++] = c; }
        else { I[q++] = a; I[q++] = b; I[q++] = d; I[q++] = a; I[q++] = d; I[q++] = c; }
      }
      if (mesh) { [mesh.vb, mesh.ib, mesh.edge.vb, mesh.row.vb].forEach(function (x) { gl.deleteBuffer(x); }); [mesh.va, mesh.edge.va, mesh.row.va].forEach(function (x) { gl.deleteVertexArray(x); }); }
      var sides = [], across = [];
      for (i = 0; i < nu; i++) { sides.push([i / nu, 0, (i + 1) / nu, 0], [i / nu, 1, (i + 1) / nu, 1]); across.push([i / nu, 0, (i + 1) / nu, 0]); }
      for (j = 0; j < nv; j++) sides.push([0, j / nv, 0, (j + 1) / nv], [1, j / nv, 1, (j + 1) / nv]);
      mesh = { va: gl.createVertexArray(), vb: gl.createBuffer(), ib: gl.createBuffer() };
      gl.bindVertexArray(mesh.va);
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vb); gl.bufferData(gl.ARRAY_BUFFER, Pp, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, I, gl.STATIC_DRAW);
      mesh.edge = ribbon(sides); mesh.row = ribbon(across);
      gl.bindVertexArray(null);
      meshN = 6 * nu * nv; meshKey = key;
    }
    function upload(data, nx, ny, lo, span) {
      var n = nx * ny, inv = 1 / span, i, j, k, v;
      if (!buf || buf.length !== 4 * n) buf = new Float32Array(4 * n);
      for (k = 0; k < n; k++) {
        v = data[k];
        if (v !== v || v === Infinity || v === -Infinity) { buf[4 * k] = 0.5; buf[4 * k + 3] = 0; }
        else { v = (v - lo) * inv; buf[4 * k] = v < -1 ? -1 : v > 2 ? 2 : v; buf[4 * k + 3] = 1; }
      }
      function cl(q) { var w = buf[4 * q]; return w < 0 ? 0 : w > 1 ? 1 : w; }
      for (j = 0; j < ny; j++) for (i = 0; i < nx; i++) {
        k = j * nx + i;
        var il = i > 0 ? k - 1 : k, ir = i < nx - 1 ? k + 1 : k, jl = j > 0 ? k - nx : k, jr = j < ny - 1 ? k + nx : k;
        buf[4 * k + 1] = (cl(ir) - cl(il)) / (ir - il);
        buf[4 * k + 2] = (cl(jr) - cl(jl)) * nx / (jr - jl);
      }
      gl.bindTexture(gl.TEXTURE_2D, texF);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, nx, ny, 0, gl.RGBA, gl.FLOAT, buf);
    }
    return {
      /* moving: the picture is being played or turned */
      ok: function (moving) { return init() && !(moving && slow); },
      /* g: the geometry worked out by Plot.surface; o: its options */
      draw: function (P, data, nx, ny, o, g) {
        if (!init() || nx < 2 || ny < 2 || nx > MAXT || ny > MAXT) return false;
        try {
          var t0 = performance.now(), d = P.dpr, r = P.r, W = P.cv.width, H = P.cv.height;
          var x = Math.max(0, Math.floor(r.x0 * d)), y = Math.max(0, Math.floor(r.y0 * d));
          var w = Math.min(W, Math.ceil(r.x1 * d)) - x, h = Math.min(H, Math.ceil(r.y1 * d)) - y;
          if (w < 1 || h < 1) return false;
          lastPlot = P;
          if (cvs.width < w || cvs.height < h) { cvs.width = Math.max(cvs.width, w); cvs.height = Math.max(cvs.height, h); }
          gl.viewport(0, 0, w, h); gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h);
          gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.depthMask(true);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          var id = o.id != null ? o.id + "|" + nx + "x" + ny + "|" + g.lo + "|" + g.span : null, lut = g.lut, i;
          gl.activeTexture(gl.TEXTURE0);
          if (id === null || id !== idF) { upload(data, nx, ny, g.lo, g.span); idF = id; }
          gl.activeTexture(gl.TEXTURE1);
          if (lutOf !== lut) {
            var px = new Uint8Array(256 * 4);
            for (i = 0; i < 256; i++) { px[4 * i] = lut[3 * i]; px[4 * i + 1] = lut[3 * i + 1]; px[4 * i + 2] = lut[3 * i + 2]; px[4 * i + 3] = 255; }
            gl.bindTexture(gl.TEXTURE_2D, texM);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
            lutOf = lut;
          }
          sheet(nx - 1, ny - 1);
          var place = function (U) {
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texF); gl.uniform1i(U.uF, 0);
            gl.uniform2f(U.uNM, nx - 1, ny - 1); gl.uniform2f(U.uInvH, (nx - 1) / g.a, (ny - 1) / g.b);
            gl.uniform2f(U.uAB, g.a, g.b);
            gl.uniform4f(U.uRot, g.ca, g.sa, g.se, g.ce);
            gl.uniform4f(U.uScr, g.X0, g.Y0, g.sc, 2 * g.zmax);
            gl.uniform4f(U.uCen, 0.5 * g.a, 0.5 * g.b, 0, 0);
            gl.uniform4f(U.uView, x / d, y / d, 2 * d / w, 2 * d / h);
            gl.uniform1f(U.uDepth, 0.9 / (g.R + g.zmax)); gl.uniform1f(U.uPx, d);
          };
          var S = progS.U, levels = o.levels || [], nl = Math.min(MAXL, levels.length), lev = new Float32Array(MAXL), lc = K.rgba(o.lineColor || P.pal.ink);
          gl.useProgram(progS.p); place(S);
          gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, texM); gl.uniform1i(S.uMap, 1);
          for (i = 0; i < nl; i++) lev[i] = (levels[i] - g.lo) / g.span;
          gl.uniform1fv(S.uLev, lev); gl.uniform1i(S.uNL, nl);
          gl.uniform1f(S.uHalf, 0.5 * (o.lineWidth || 0.9) * d);
          gl.uniform4f(S.uLine, lc[0], lc[1], lc[2], lc[3] * (o.lineAlpha != null ? o.lineAlpha : 0.3));
          gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
          gl.bindVertexArray(mesh.va); gl.drawElements(gl.TRIANGLES, meshN, gl.UNSIGNED_INT, 0);
          /* the ribbons over it: hidden where the sheet rises in front, blended at their own two sides */
          var Rb = progR.U, ink = K.rgba(P.pal.ink), halo = K.rgba(P.pal.plate || "#ffffff");
          gl.useProgram(progR.p); place(Rb);
          gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
          var strip = function (m, wide, col, al, v, bias) {
            gl.uniform1f(Rb.uWide, wide); gl.uniform1f(Rb.uV, v); gl.uniform1f(Rb.uBias, bias);
            gl.uniform4f(Rb.uCol, col[0], col[1], col[2], al);
            gl.bindVertexArray(m.va); gl.drawArrays(gl.TRIANGLES, 0, m.n);
          };
          strip(mesh.edge, 0.65, ink, 1, 0, 0.004);
          if (o.row != null) {
            var v = Math.max(0, Math.min(1, o.row / (ny - 1)));
            strip(mesh.row, 2.1, halo, 0.85, v, 0.005);
            strip(mesh.row, 0.8, ink, 1, v, 0.006);
          }
          gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
          gl.flush();
          var c = P.ctx;
          c.save(); c.imageSmoothingEnabled = false;
          c.drawImage(cvs, 0, cvs.height - h, w, h, x / d, y / d, w / d, h / d);
          c.restore();
          if (performance.now() - t0 > 45) { if (++times >= 3) slow = true; } else times = 0;
          return !gl.isContextLost();
        } catch (err) { if (typeof console !== "undefined" && /[?&]gl=debug(&|$)/.test(location.search)) console.error(err); return false; }
      }
    };
  })();
  /* any color the canvas understands, as r, g, b, a in 0…1 */
  var probe = null;
  K.rgba = function (css) {
    if (!hasDOM) return [0, 0, 0, 1];
    if (!probe) { probe = document.createElement("canvas"); probe.width = probe.height = 1; }
    var c = probe.getContext("2d", { willReadFrequently: true });
    c.clearRect(0, 0, 1, 1); c.fillStyle = "#000"; c.fillStyle = css; c.fillRect(0, 0, 1, 1);
    var d = c.getImageData(0, 0, 1, 1).data, a = d[3] / 255;
    return a > 0 ? [d[0] / a / 255, d[1] / a / 255, d[2] / a / 255, a].map(function (v) { return Math.min(1, v); }) : [0, 0, 0, 0];
  };
  /* data[j*nx + i] as a surface over a base of sides o.a by o.b (defaults 1.6
     by 1), the color range o.lo…o.hi taking the full height. o: map, lo, hi,
     view {az, el}, levels, lineColor, lineAlpha, lineWidth, row (a row marked
     by a curve across the sheet), labels (two, for the directions at the
     lower left), id (a string that changes when data does: saves sending
     the samples to the card again), moving (being played or turned: a slow
     card leaves those pictures to the canvas), gl (false: the canvas).
     Without the card the sheet is painted cell by cell from the back to the
     front, which hides what lies behind a rise without sorting. */
  Plot.prototype.surface = function (data, nx, ny, o) {
    o = o || {};
    var c = this.ctx, r = this.r, pal = this.pal, view = o.view || { az: -0.6, el: 0.58 };
    var cm = typeof o.map === "object" ? o.map : K.cmap(o.map || "heat"), lut = cm.lut;
    var lo = o.lo != null ? o.lo : 0, hi = o.hi != null ? o.hi : 1, span = hi - lo || 1;
    var a = o.a || 1.6, b = o.b || 1, cx = 0.5 * a, cy = 0.5 * b, R = 0.5 * Math.hypot(a, b), zmax = o.height || 0.16 * Math.max(a, b);
    var ca = Math.cos(view.az), sa = Math.sin(view.az), se = Math.sin(view.el), ce = Math.cos(view.el);
    /* the scale fits the circle around the base, so turning never clips the sheet or changes its size */
    var sc = Math.min((r.x1 - r.x0) / (2 * R), (r.y1 - r.y0) / (2 * (R * se + zmax * ce)));
    var X0 = 0.5 * (r.x0 + r.x1), Y0 = 0.5 * (r.y0 + r.y1);
    var g = { a: a, b: b, R: R, zmax: zmax, ca: ca, sa: sa, se: se, ce: ce, sc: sc, X0: X0, Y0: Y0, lo: lo, span: span, lut: lut };
    var levels = o.levels || [], nl = levels.length, lw = o.lineWidth || 0.9;
    var lcol = K.alpha(o.lineColor || pal.ink, o.lineAlpha != null ? o.lineAlpha : 0.3);
    if (!(o.gl !== false && hasDOM && GLS.ok(!!o.moving) && GLS.draw(this, data, nx, ny, o, g))) {
      var N = nx - 1, M = ny - 1, hx = a / N, hy = b / M, zs = 2 * zmax / span, mid = 0.5 * (lo + hi);
      var stride = Math.max(1, Math.ceil(Math.max(N, M) / (o.moving ? 64 : 96))), row = o.row != null ? Math.round(o.row) : -1;
      var lu = -0.42, lv = -0.36, lz = 0.83, px = new Float64Array(4), py = new Float64Array(4), pf = new Float64Array(4), bad = false;
      var put = function (n, i, j) {
        var f = data[j * nx + i], x = i * hx - cx, y = j * hy - cy, u = x * ca + y * sa, w = -x * sa + y * ca;
        if (f !== f || f === Infinity || f === -Infinity) { bad = true; f = mid; }
        var fz = f < lo ? lo : f > hi ? hi : f;
        px[n] = X0 + sc * u; py[n] = Y0 - sc * (w * se + zs * (fz - mid) * ce); pf[n] = fz;
      };
      var is = [], js = [], q;
      for (q = 0; q < N; q += stride) is.push(q);
      for (q = 0; q < M; q += stride) { js.push(q); if (row > q && row < q + stride && row < M) js.push(row); }
      if (-sa > 0) is.reverse();
      if (ca > 0) js.reverse();
      var after = function (list, k, end) { var nxt = Infinity; for (var t = 0; t < list.length; t++) if (list[t] > list[k] && list[t] < nxt) nxt = list[t]; return Math.min(end, nxt); };
      c.save(); this.clip();
      c.lineJoin = "round"; c.lineCap = "round";
      for (var jj = 0; jj < js.length; jj++) {
        var j0 = js[jj], j1 = after(js, jj, M);
        for (var ii = 0; ii < is.length; ii++) {
          var i0 = is[ii], i1 = Math.min(N, i0 + stride);
          bad = false;
          put(0, i0, j0); put(1, i1, j0); put(2, i1, j1); put(3, i0, j1);
          if (bad) continue;
          var mean = 0.25 * (pf[0] + pf[1] + pf[2] + pf[3]);
          var gx = zs * ((pf[1] + pf[2]) - (pf[0] + pf[3])) / (2 * (i1 - i0) * hx), gy = zs * ((pf[2] + pf[3]) - (pf[0] + pf[1])) / (2 * (j1 - j0) * hy);
          var gu = gx * ca + gy * sa, gv = -gx * sa + gy * ca, shade = 1 + 0.5 * ((-gu * lu - gv * lv + lz) / Math.sqrt(gx * gx + gy * gy + 1) - lz);
          var tt = (mean - lo) / span, kk = 3 * Math.round((tt < 0 ? 0 : tt > 1 ? 1 : tt) * 255);
          var cr = lut[kk], cg = lut[kk + 1], cb = lut[kk + 2];
          if (shade < 1) { shade = shade < 0.55 ? 0.55 : shade; cr *= shade; cg *= shade; cb *= shade; }
          else { shade = shade > 1.22 ? 0.22 : shade - 1; cr += (255 - cr) * shade; cg += (255 - cg) * shade; cb += (255 - cb) * shade; }
          var col = "rgb(" + (cr | 0) + "," + (cg | 0) + "," + (cb | 0) + ")";
          c.beginPath(); c.moveTo(px[0], py[0]); c.lineTo(px[1], py[1]); c.lineTo(px[2], py[2]); c.lineTo(px[3], py[3]); c.closePath();
          c.fillStyle = col; c.fill(); c.lineWidth = 0.8; c.strokeStyle = col; c.stroke();
          if (nl) {
            var fmin = Math.min(pf[0], pf[1], pf[2], pf[3]), fmax = Math.max(pf[0], pf[1], pf[2], pf[3]);
            for (var li = 0; li < nl; li++) {
              var lev = levels[li];
              if (lev <= fmin || lev >= fmax) continue;
              var m = 0, ex0 = 0, ey0 = 0, ex1 = 0, ey1 = 0;
              for (var e = 0; e < 4; e++) {
                var e2 = (e + 1) & 3, fa = pf[e] - lev, fb = pf[e2] - lev;
                if (fa * fb < 0 || (fa === 0 && fb !== 0)) {
                  var t = fa / (fa - fb), ex = px[e] + t * (px[e2] - px[e]), ey = py[e] + t * (py[e2] - py[e]);
                  if (m === 0) { ex0 = ex; ey0 = ey; } else if (m === 1) { ex1 = ex; ey1 = ey; }
                  m++;
                }
              }
              if (m === 2) { c.beginPath(); c.moveTo(ex0, ey0); c.lineTo(ex1, ey1); c.lineWidth = lw; c.strokeStyle = lcol; c.stroke(); }
            }
          }
          /* the marked row, stroked with the cells on both sides of it */
          if (j0 === row || j1 === row) {
            var p = j0 === row ? 0 : 3, q2 = j0 === row ? 1 : 2;
            c.beginPath(); c.moveTo(px[p], py[p]); c.lineTo(px[q2], py[q2]);
            c.lineWidth = 3.5; c.strokeStyle = K.alpha(pal.plate || "#ffffff", 0.85); c.stroke();
            c.lineWidth = 1.5; c.strokeStyle = pal.ink; c.stroke();
          }
          if (i0 === 0 || j0 === 0 || i1 === N || j1 === M) {
            c.beginPath();
            if (j0 === 0) { c.moveTo(px[0], py[0]); c.lineTo(px[1], py[1]); }
            if (i1 === N) { c.moveTo(px[1], py[1]); c.lineTo(px[2], py[2]); }
            if (j1 === M) { c.moveTo(px[2], py[2]); c.lineTo(px[3], py[3]); }
            if (i0 === 0) { c.moveTo(px[3], py[3]); c.lineTo(px[0], py[0]); }
            c.lineWidth = 1.3; c.strokeStyle = pal.ink; c.stroke();
          }
        }
      }
      this.unclip(); c.restore();
    }
    /* which way the two directions of the base point, at the lower left */
    if (o.labels) {
      var ox = r.x0 + 30, oy = r.y1 - 24, len = 22;
      c.save();
      c.lineWidth = 1.2; c.strokeStyle = pal.faint;
      c.beginPath();
      c.moveTo(ox, oy); c.lineTo(ox + len * ca, oy + len * sa * se);
      c.moveTo(ox, oy); c.lineTo(ox + len * sa, oy - len * ca * se);
      c.stroke();
      c.restore();
      K.text(c, o.labels[0], ox + (len + 9) * ca, oy + (len + 9) * sa * se, { size: 12, color: pal.faint, align: "center" });
      K.text(c, o.labels[1], ox + (len + 9) * sa, oy - (len + 9) * ca * se, { size: 12, color: pal.faint, align: "center" });
    }
    return this;
  };
  /* turning a surface: drag, or the arrow keys once the figure has focus.
     view: {az, el}, shared with Plot.surface; on(): is the surface showing.
     Returns { set(showing), pointer(ev): call it from onPointer, moving() }. */
  K.turner = function (plot, view, on) {
    var at = null, cv = plot.cv;
    function turn(daz, del) { view.az += daz; view.el = K.clamp(view.el + del, 0.18, 1.5); plot.render(); }
    cv.addEventListener("keydown", function (e) {
      if (!on()) return;
      var step = { ArrowLeft: [0.12, 0], ArrowRight: [-0.12, 0], ArrowUp: [0, -0.08], ArrowDown: [0, 0.08] }[e.key];
      if (!step) return;
      e.preventDefault(); turn(step[0], step[1]);
    });
    return {
      set: function (showing) {
        at = null; cv.style.cursor = showing ? "grab" : "";
        if (showing) cv.setAttribute("tabindex", "0"); else cv.removeAttribute("tabindex");
      },
      moving: function () { return !!at; },
      pointer: function (ev) {
        if (ev.type === "down") { at = [ev.px, ev.py]; try { cv.setPointerCapture(ev.e.pointerId); } catch (err) {} }
        else if (ev.type === "move" && at && ev.buttons) { var d0 = ev.px - at[0], d1 = ev.py - at[1]; at = [ev.px, ev.py]; turn(-d0 * 0.01, d1 * 0.008); }
        else if (ev.type !== "move") { var was = at; at = null; if (was) plot.render(); }
      }
    };
  };

  /* a slim color bar in the right margin (make room with cbar:true) */
  Plot.prototype.colorbar = function (o) {
    o = o || {};
    var c = this.ctx, r = this.r, pal = this.pal, cm = typeof o.map === "object" ? o.map : K.cmap(o.map || "heat");
    var lo = o.lo != null ? o.lo : 0, hi = o.hi != null ? o.hi : 1;
    var bw = 8, x = r.x1 + 16, top = r.y0 + (o.inset || 0), bot = r.y1 - (o.inset || 0), h = bot - top;
    var g = c.createLinearGradient(0, bot, 0, top);
    for (var i = 0; i <= 16; i++) g.addColorStop(i / 16, cm.css(i / 16));
    c.save();
    c.fillStyle = g; roundRect(c, x, top, bw, h, 3); c.fill();
    c.font = "500 11px " + pal.font; c.fillStyle = pal.faint; c.textAlign = "left"; c.textBaseline = "middle";
    /* labels are written to the precision of the actual tick spacing */
    var lt = o.ticks ? null : linTicks(lo, hi, Math.max(2, Math.round(h / 40))), tk = o.ticks || lt.v, step = lt ? lt.step : Infinity;
    if (!lt) for (var j = 1; j < tk.length; j++) { var dv = Math.abs(tk[j] - tk[j - 1]); if (dv > 0) step = Math.min(step, dv); }
    if (!(step > 0) || !isFinite(step)) step = Math.abs(hi - lo) / 5;
    var fmt = o.fmt || function (v) { return tickText(v, step, false); };
    tk.forEach(function (v) {
      var Y = bot - (v - lo) / (hi - lo) * h;
      if (Y < top - 1 || Y > bot + 1) return;
      c.fillText(fmt(v), x + bw + 5, Y);
    });
    if (o.label) K.text(c, o.label, x - 2, top - 13, { size: 12, color: pal.muted });
    c.restore();
    return this;
  };
  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  K.roundRect = roundRect;
  /* paint(P, ctx) into an offscreen layer that is kept while key, the size and
     the theme stay the same, then copy the layer onto the figure. Heat maps
     and contours go here, so an animated cursor redraws only itself. */
  Plot.prototype.cached = function (key, paint) {
    if (!hasDOM) return this;
    var c = this._layer || (this._layer = { cv: document.createElement("canvas"), key: null });
    var full = key + "|" + this.cv.width + "x" + this.cv.height + "|" + (this.pal.dark ? "d" : "l") + "|" +
      [this.x.min, this.x.max, this.y.min, this.y.max, this.r.x0, this.r.y0, this.r.x1, this.r.y1].join(",");
    if (c.key !== full) {
      if (c.cv.width !== this.cv.width || c.cv.height !== this.cv.height) { c.cv.width = this.cv.width; c.cv.height = this.cv.height; }
      var main = this.ctx, octx = c.cv.getContext("2d");
      octx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      octx.clearRect(0, 0, this.W, this.H);
      octx.lineCap = "round"; octx.lineJoin = "round";
      this.ctx = octx;
      try { paint(this, octx); } finally { this.ctx = main; }
      c.key = full;
    }
    var ctx = this.ctx;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c.cv, 0, 0); ctx.restore();
    return this;
  };
  Plot.prototype.toData = function (px, py) { return [this.invX(px), this.invY(py)]; };
  Plot.prototype._pointer = function () {
    var self = this, cv = this.cv, o = this.o;
    if (o.drag) cv.classList.add("k-drag");
    function ev(type, e) {
      var rect = cv.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
      o.onPointer({ type: type, px: px, py: py, x: self.invX(px), y: self.invY(py), inside: self.inside(px, py), buttons: e.buttons, e: e }, self);
    }
    cv.addEventListener("pointerdown", function (e) { if (o.drag) { try { cv.setPointerCapture(e.pointerId); } catch (err) {} } ev("down", e); });
    cv.addEventListener("pointermove", function (e) { ev("move", e); });
    cv.addEventListener("pointerup", function (e) { ev("up", e); });
    cv.addEventListener("pointercancel", function (e) { ev("up", e); });
    cv.addEventListener("pointerleave", function (e) { ev("leave", e); });
  };

  /* a tooltip over a figure: tip.show(px, py, html) with px, py relative to the canvas */
  K.tip = function (fig, canvas) {
    fig = K.$(fig); canvas = K.$(canvas) || fig.querySelector("canvas");
    var el = document.createElement("div");
    el.className = "k-tip"; el.setAttribute("aria-hidden", "true");
    fig.appendChild(el);
    return {
      show: function (px, py, html) {
        el.innerHTML = html;
        var fx = canvas.offsetLeft + px, fy = canvas.offsetTop + py, w = el.offsetWidth;
        fx = Math.max(w / 2 + 4, Math.min(fig.clientWidth - w / 2 - 4, fx));
        el.style.left = fx + "px"; el.style.top = fy + "px"; el.classList.add("on");
      },
      hide: function () { el.classList.remove("on"); }
    };
  };

  /* =====================================================================
     Animation
     ===================================================================== */
  /* K.loop(tick): tick(dt in seconds) runs each frame while playing; return
     false from it to stop. api.onchange(running) is called on play/pause. */
  K.loop = function (tick) {
    var running = false, last = 0, id = 0;
    var api = {
      get running() { return running; },
      play: function () { if (running) return; running = true; last = 0; id = requestAnimationFrame(frame); if (api.onchange) api.onchange(true); },
      pause: function () { if (!running) return; running = false; cancelAnimationFrame(id); if (api.onchange) api.onchange(false); },
      toggle: function () { if (running) api.pause(); else api.play(); },
      onchange: null
    };
    function frame(ts) {
      if (!running) return;
      var dt = last ? Math.min(0.1, (ts - last) / 1000) : 1 / 60;
      last = ts;
      var go;
      try { go = tick(dt); } catch (e) { console.error(e); go = false; }
      if (go === false) { api.pause(); return; }
      id = requestAnimationFrame(frame);
    }
    if (hasDOM) document.addEventListener("visibilitychange", function () { if (document.hidden) api.pause(); });
    return api;
  };

  /* =====================================================================
     Controls
     ===================================================================== */
  var ui = K.ui = {};
  var ICON = {
    play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
    step: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 5l9 7-9 7z" fill="currentColor"/><path d="M18.5 5v14"/></svg>',
    reset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1"/><path d="M3.5 4v4.5H8"/></svg>'
  };
  K.icon = ICON;

  /* a slider inside .k-field; its <output> shows the value.
     o: fmt(v), onInput(v), onChange(v), log (the input's min/max are values;
     the slider moves on a log scale), marks: [{v, label}] */
  ui.range = function (input, o) {
    input = K.$(input); o = o || {};
    var field = input.closest(".k-field"), out = field && field.querySelector("output");
    var fmt = o.fmt || function (v) { return String(v); };
    var vmin = +input.min, vmax = +input.max;
    /* The browser snaps a range input's value to its step grid, which is whole
       steps from min unless a step is given (min 0.05 turns value 0.4 into
       0.05). So start from the value as written. A slider with no step of its
       own and a fractional min, max or value takes any value; one written in
       whole numbers keeps whole steps. */
    var attr = input.getAttribute("value"), v0 = attr !== null && attr !== "" && isFinite(+attr) ? +attr : +input.value;
    if (o.log) {
      input.min = 0; input.max = 1000; input.step = 1;
      input.value = Math.round(1000 * Math.log(v0 / vmin) / Math.log(vmax / vmin));
    } else {
      if (!input.hasAttribute("step") && [vmin, vmax, v0].some(function (v) { return v !== Math.round(v); })) input.step = "any";
      input.value = v0;
    }
    function val() { return o.log ? vmin * Math.pow(vmax / vmin, input.value / 1000) : +input.value; }
    function pos(v) { return o.log ? 100 * Math.log(v / vmin) / Math.log(vmax / vmin) : 100 * (v - vmin) / (vmax - vmin); }
    function paint() {
      var p = 100 * (input.value - input.min) / (input.max - input.min || 1);
      input.style.setProperty("--p", p + "%");
      if (out) out.textContent = fmt(val());
    }
    if (o.marks && o.marks.length) {
      var wrapEl = document.createElement("div");
      wrapEl.className = "k-rangewrap" + (o.marks.some(function (m) { return m.label; }) ? " has-lbl" : "");
      input.parentNode.insertBefore(wrapEl, input); wrapEl.appendChild(input);
      o.marks.forEach(function (m) {
        var t = document.createElement("span"); t.className = "k-tick";
        var left = "calc(7.5px + (100% - 15px) * " + (pos(m.v) / 100) + ")";
        t.style.left = left; wrapEl.appendChild(t);
        if (m.label) { var l = document.createElement("span"); l.className = "k-ticklbl"; l.style.left = left; l.textContent = m.label; wrapEl.appendChild(l); }
      });
    }
    input.addEventListener("input", function () { paint(); if (o.onInput) o.onInput(val()); });
    input.addEventListener("change", function () { if (o.onChange) o.onChange(val()); });
    paint();
    return {
      el: input,
      get value() { return val(); },
      set value(v) { input.value = o.log ? Math.round(1000 * Math.log(v / vmin) / Math.log(vmax / vmin)) : v; paint(); },
      refresh: paint,
      set disabled(b) { input.disabled = b; }
    };
  };

  /* a typed function inside .k-fn: <div class="k-fn"><div class="k-fn-row">
       <label for=id>\(u_0(x) =\)</label><input id=id></div>
       <div class="k-fn-tex"></div><div class="k-fn-err" role="alert"></div></div>
     o: vars, params, lhs (TeX for the preview), onChange(f, compiled),
     check(f) returning an error message or "" (default: finite somewhere on
     samples), samples: arrays of argument lists */
  ui.fn = function (input, o) {
    input = K.$(input); o = o || {};
    var wrapEl = input.closest(".k-fn"), texEl = wrapEl && wrapEl.querySelector(".k-fn-tex"), errEl = wrapEl && wrapEl.querySelector(".k-fn-err");
    var cur = null, vars = o.vars || ["x"];
    input.setAttribute("spellcheck", "false"); input.setAttribute("autocomplete", "off");
    input.setAttribute("autocapitalize", "off"); input.setAttribute("autocorrect", "off");
    if (errEl && !errEl.id) errEl.id = (input.id || "fn") + "-err";
    if (errEl) input.setAttribute("aria-describedby", errEl.id);
    function defaultCheck(f) {
      var samples = o.samples || [[0.1], [0.37], [0.5], [0.81]].map(function (a) { return a.concat(vars.slice(1).map(function () { return 0.3; })); });
      var ok = samples.some(function (args) { var v = f.apply(null, args); return typeof v === "number" && isFinite(v); });
      return ok ? "" : "The formula gives no finite value here";
    }
    function compile(fire) {
      var r = K.expr.compile(input.value, { vars: vars, params: o.params });
      if (r.ok) {
        var msg = (o.check || defaultCheck)(r.f);
        if (msg) r = { ok: false, error: msg };
      }
      if (!r.ok) {
        if (wrapEl) wrapEl.classList.add("is-bad");
        if (errEl) errEl.textContent = r.error;
        input.setAttribute("aria-invalid", "true");
        return false;
      }
      if (wrapEl) wrapEl.classList.remove("is-bad");
      if (errEl) errEl.textContent = "";
      input.removeAttribute("aria-invalid");
      cur = r;
      var plain = r.tree && (r.tree.k === "num" || (r.tree.k === "neg" && r.tree.a.k === "num"));
      if (wrapEl) wrapEl.classList.toggle("is-plain", !!plain && o.preview !== true);
      if (texEl && o.preview !== false) {
        if (plain && o.preview !== true) texEl.textContent = "";
        else { texEl.textContent = "\\(" + (o.lhs ? o.lhs + " = " : "") + r.tex + "\\)"; K.typeset(texEl); }
      }
      if (fire !== false && o.onChange) o.onChange(r.f, r);
      return true;
    }
    var later = K.debounce(function () { compile(true); }, 260);
    input.addEventListener("input", later);
    input.addEventListener("change", function () { compile(true); });
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); compile(true); } });
    compile(false);
    return {
      el: input,
      get f() { return cur ? cur.f : null; },
      get tex() { return cur ? cur.tex : ""; },
      get ok() { return !!cur && !(wrapEl && wrapEl.classList.contains("is-bad")); },
      get src() { return input.value; },
      get compiled() { return cur; },
      uses: function (name) { return K.expr.uses(cur, name); },
      get zero() { return K.expr.isZero(cur); },
      set: function (src, fire) { input.value = src; return compile(fire); },
      recompile: function (fire) { return compile(fire); }
    };
  };

  /* segmented control: <div class="k-seg" aria-label=...><button data-value=a>A</button>...</div> */
  ui.seg = function (el, onChange) {
    el = K.$(el);
    var btns = K.$$("button", el), value = null;
    el.setAttribute("role", "radiogroup");
    function set(v, fire) {
      value = String(v);
      btns.forEach(function (b) {
        var on = b.getAttribute("data-value") === value;
        b.setAttribute("aria-checked", on ? "true" : "false"); b.tabIndex = on ? 0 : -1;
      });
      if (fire && onChange) onChange(value);
    }
    /* a button can be switched off with disabled or aria-disabled="true" */
    function off(b) { return b.disabled || b.getAttribute("aria-disabled") === "true"; }
    btns.forEach(function (b, i) {
      b.type = "button"; b.setAttribute("role", "radio");
      b.addEventListener("click", function () { if (!off(b) && b.getAttribute("data-value") !== value) set(b.getAttribute("data-value"), true); });
      b.addEventListener("keydown", function (e) {
        var d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        for (var k = 1; k < btns.length; k++) {
          var nb = btns[(i + d * k + btns.length * k) % btns.length];
          if (!off(nb)) { nb.focus(); set(nb.getAttribute("data-value"), true); return; }
        }
      });
    });
    var init = btns.filter(function (b) { return b.getAttribute("aria-checked") === "true"; })[0] || btns[0];
    set(init.getAttribute("data-value"), false);
    return { el: el, get value() { return value; }, set: function (v, fire) { set(v, fire); },
      /* switch the button for value v off (true) or on (false) */
      disable: function (v, yes) { btns.forEach(function (b) { if (b.getAttribute("data-value") === String(v)) b.disabled = yes !== false; }); } };
  };

  /* preset chips: <div class="k-chips"><button class="k-chip" data-...>Name</button>...</div>;
     onPick(button.dataset, button). The picked chip shows as pressed until clear(). */
  ui.chips = function (el, onPick) {
    el = K.$(el);
    var btns = K.$$("button", el);
    el.setAttribute("role", "group");
    function press(b) { btns.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); }); }
    btns.forEach(function (b) {
      b.type = "button"; if (!b.hasAttribute("aria-pressed")) b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", function () { press(b); if (onPick) onPick(b.dataset, b); });
    });
    return { el: el, clear: function () { press(null); }, press: function (i) { press(btns[i]); }, buttons: btns };
  };

  /* a number field that accepts expressions such as 1.25e-5 or 2*pi.
     o: min, max, params, onChange(v) */
  ui.num = function (input, o) {
    input = K.$(input); o = o || {};
    var box = input.closest(".k-num"), last = K.expr.value(input.value, o.params);
    input.setAttribute("spellcheck", "false"); input.setAttribute("autocomplete", "off");
    function read() {
      var v = K.expr.value(input.value, o.params);
      var bad = !isFinite(v) || (o.min != null && v < o.min) || (o.max != null && v > o.max) || (!!o.positive && !(v > 0));
      if (box) box.classList.toggle("is-bad", bad);
      input.setAttribute("aria-invalid", bad ? "true" : "false");
      if (bad) return;
      last = v;
      if (o.onChange) o.onChange(v);
    }
    input.addEventListener("change", read);
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); read(); } });
    /* the setter takes a number or an expression such as "10/eps", like typing it */
    return { el: input, get value() { return last; }, set value(v) { input.value = String(v); var x = K.expr.value(input.value, o.params); if (isFinite(x)) last = x; if (box) box.classList.remove("is-bad"); } };
  };

  /* a switch: <label class="k-switch">Text <input type="checkbox"></label> */
  ui.toggle = function (input, onChange) {
    input = K.$(input);
    input.setAttribute("role", "switch");
    input.addEventListener("change", function () { if (onChange) onChange(input.checked); });
    return { el: input, get value() { return input.checked; }, set value(b) { input.checked = !!b; } };
  };

  /* play / step / reset buttons: <div class="k-transport"><button data-act="play">...</div> */
  ui.transport = function (el, o) {
    el = K.$(el); o = o || {};
    var play = el.querySelector('[data-act="play"]'), step = el.querySelector('[data-act="step"]'), reset = el.querySelector('[data-act="reset"]');
    function paint(running) {
      if (!play) return;
      play.innerHTML = running ? ICON.pause : ICON.play;
      play.setAttribute("aria-label", running ? "Pause" : "Play");
      play.setAttribute("aria-pressed", running ? "true" : "false");
    }
    if (step && !step.innerHTML.trim()) step.innerHTML = ICON.step;
    if (reset && !reset.innerHTML.trim()) reset.innerHTML = ICON.reset;
    if (play) play.addEventListener("click", function () { if (o.loop) o.loop.toggle(); else if (o.onPlay) o.onPlay(); });
    if (step) step.addEventListener("click", function () { if (o.loop && o.loop.running) o.loop.pause(); if (o.onStep) o.onStep(); });
    if (reset) reset.addEventListener("click", function () { if (o.onReset) o.onReset(); });
    if (o.loop) o.loop.onchange = function (r) { paint(r); if (o.onChange) o.onChange(r); };
    paint(false);
    return { paint: paint };
  };

  /* legend entries: [{label, color, kind: "line"|"dash"|"dot"|"thin"|"pt"|"sw"}] */
  ui.legend = function (el, items) {
    el = K.$(el);
    el.innerHTML = items.map(function (it) {
      var cls = it.kind && it.kind !== "line" ? ' class="' + it.kind + '"' : "";
      return '<li class="k-key"><i' + cls + ' style="color:' + it.color + '"></i><span>' + it.label + "</span></li>";
    }).join("");
    if (/\\\(/.test(el.innerHTML)) K.typeset(el);
  };

  /* a check line: <li class="k-check"><span class="k-dot"></span><span class="what">..</span>
     <span class="num"></span><span class="sub"></span></li> */
  ui.check = function (el, state, numText, subText) {
    el = K.$(el);
    if (!el) return;
    el.setAttribute("data-state", state || "");
    var n = el.querySelector(".num"), s = el.querySelector(".sub");
    if (n && numText != null) n.textContent = numText;
    if (s && subText != null) s.textContent = subText;
  };
  /* the state for a relative difference: ok below tol, warn below 10 tol, bad above */
  ui.agree = function (rel, tol) {
    tol = tol || 1e-2;
    if (!isFinite(rel)) return "bad";
    return rel <= tol ? "ok" : rel <= 10 * tol ? "warn" : "bad";
  };

  /* screen readers: a polite announcement */
  K.announce = function (msg) {
    if (!hasDOM) return;
    var el = document.getElementById("k-live");
    if (!el) {
      el = document.createElement("div"); el.id = "k-live"; el.className = "sr-only";
      el.setAttribute("aria-live", "polite"); el.setAttribute("aria-atomic", "true");
      document.body.appendChild(el);
    }
    el.textContent = "";
    setTimeout(function () { el.textContent = msg; }, 60);
  };

  /* typeset elements with MathJax once it has loaded; calls are queued */
  var mjChain = null;
  K.typeset = function (els) {
    if (!hasDOM) return Promise.resolve();
    els = Array.isArray(els) ? els : [els];
    function run() {
      var M = G.MathJax;
      if (!M || !M.typesetPromise) return Promise.resolve();
      try { if (M.typesetClear) M.typesetClear(els); } catch (e) {}
      return M.typesetPromise(els).catch(function () {});
    }
    if (!mjChain) {
      mjChain = new Promise(function (res) {
        var n = 0;
        (function wait() {
          var M = G.MathJax;
          if (M && M.startup && M.startup.promise) { M.startup.promise.then(res, res); return; }
          if (++n > 300) { res(); return; }
          setTimeout(wait, 50);
        })();
      });
    }
    mjChain = mjChain.then(run, run);
    return mjChain;
  };

  /* =====================================================================
     Page furniture: citation tabs, feedback, usage events
     ===================================================================== */
  var FEEDBACK_KEY = "1b02c5d6-09a9-4536-93f4-a01e0459e743";
  function initCite() {
    K.$$(".cite-box").forEach(function (box) {
      var tabs = K.$$(".cite-tab", box), panes = K.$$(".cite-pane", box);
      function activate(tab) {
        var target = tab.getAttribute("aria-controls");
        tabs.forEach(function (t) { var on = t === tab; t.setAttribute("aria-selected", on ? "true" : "false"); t.tabIndex = on ? 0 : -1; });
        panes.forEach(function (p) { if (p.id === target) p.removeAttribute("hidden"); else p.setAttribute("hidden", ""); });
      }
      tabs.forEach(function (tab, i) {
        tab.addEventListener("click", function () { activate(tab); });
        tab.addEventListener("keydown", function (e) {
          var d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          if (!d) return;
          e.preventDefault(); var t = tabs[(i + d + tabs.length) % tabs.length]; t.focus(); activate(t);
        });
      });
      var copy = box.querySelector("[data-cite-copy]");
      if (copy) copy.addEventListener("click", function () {
        var pane = box.querySelector(".cite-pane:not([hidden])"), text = pane ? pane.textContent.trim() : "";
        function ok() { var o = copy.textContent; copy.textContent = "Copied"; setTimeout(function () { copy.textContent = o; }, 1500); }
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, function () {});
      });
    });
  }
  function openFeedback() {
    var dlg = document.getElementById("k-fb");
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.id = "k-fb"; dlg.className = "k-dialog"; dlg.setAttribute("aria-labelledby", "k-fb-h");
      dlg.innerHTML = '<form method="dialog" novalidate><h2 id="k-fb-h">Feedback</h2>' +
        "<p>A bug, a wrong number, or an idea for this tool? It goes straight to the author.</p>" +
        '<label for="k-fb-text">Your message</label><textarea id="k-fb-text" required></textarea>' +
        '<label for="k-fb-mail">Email (optional, for a reply)</label><input id="k-fb-mail" type="email" autocomplete="email">' +
        '<input class="k-hp" name="botcheck" tabindex="-1" autocomplete="off" aria-hidden="true">' +
        '<p class="msg" role="status" aria-live="polite"></p>' +
        '<div class="row"><button type="button" class="k-btn" data-x>Cancel</button><button type="submit" class="k-btn primary">Send</button></div></form>';
      document.body.appendChild(dlg);
      var form = dlg.querySelector("form"), msg = dlg.querySelector(".msg"), send = dlg.querySelector('[type="submit"]');
      dlg.querySelector("[data-x]").addEventListener("click", function () { dlg.close(); });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var text = dlg.querySelector("#k-fb-text").value.trim();
        if (!text) { msg.className = "msg err"; msg.textContent = "Please write a message first."; return; }
        send.disabled = true; send.textContent = "Sending…";
        var page = (document.title || location.pathname).trim();
        fetch("https://api.web3forms.com/submit", {
          method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ access_key: FEEDBACK_KEY, subject: "[Feedback] " + page, from_name: "Math Tools feedback",
            page: page, url: location.href, feedback: text, email: dlg.querySelector("#k-fb-mail").value.trim(),
            botcheck: form.botcheck.value })
        }).then(function (r) { return r.json().catch(function () { return { success: r.ok }; }); })
          .then(function (d) {
            if (d && d.success) { msg.className = "msg ok"; msg.textContent = "Thank you. Your message was sent."; form.reset(); setTimeout(function () { dlg.close(); }, 1400); }
            else { msg.className = "msg err"; msg.textContent = (d && d.message) || "That did not go through. Please try again later."; }
          })
          .catch(function () { msg.className = "msg err"; msg.textContent = "Network error. Please try again."; })
          .then(function () { send.disabled = false; send.textContent = "Send"; });
      });
    }
    dlg.querySelector(".msg").textContent = "";
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
    setTimeout(function () { dlg.querySelector("textarea").focus(); }, 30);
  }
  K.feedback = openFeedback;
  function initTracking() {
    function track(name, params) { try { if (typeof G.gtag === "function") G.gtag("event", name, params || {}); } catch (e) {} }
    function labelFor(el) {
      var t = el.getAttribute("aria-label") || el.id || (el.value && el.type !== "text" ? el.value : "") ||
        (el.textContent || "").replace(/\s+/g, " ").trim() || el.name || el.type || "unknown";
      return String(t).slice(0, 64);
    }
    document.addEventListener("click", function (e) {
      var el = e.target && e.target.closest && e.target.closest('button,[role="button"],a.k-btn,[data-track]');
      if (el) track("ui_click", { event_category: "interaction", event_label: labelFor(el) });
    }, true);
    document.addEventListener("change", function (e) {
      var el = e.target;
      if (el && el.matches && el.matches("select")) track("select_change", { event_category: "interaction", event_label: el.id || labelFor(el), option: String(el.value).slice(0, 64) });
    }, true);
  }
  /* The lite embed view (?embed=lite): the plots and the examples only. The checks card and the hints are
     hidden by toolkit.css; here the examples move above the plots and every other control group folds
     into one closed "Settings" disclosure under them. Nothing is removed, so the tool works as before. */
  function initLite() {
    var panel = document.querySelector(".k-panel"), stage = document.querySelector(".k-stage");
    if (!panel || !stage) return;
    document.documentElement.classList.add("lite");
    var groups = K.$$(".k-group", panel).filter(function (g) { return g.parentNode === panel; });
    var ex = groups.filter(function (g) { return g.querySelector(".k-chips"); })[0];
    if (ex) {
      ex.classList.add("k-litebar");
      stage.insertBefore(ex, stage.firstChild);
    }
    var rest = groups.filter(function (g) { return g !== ex; });
    if (!rest.length) return;
    var more = document.createElement("details"), sum = document.createElement("summary"), body = document.createElement("div");
    more.className = "k-more";
    sum.textContent = "Settings";
    body.className = "k-more-body";
    panel.insertBefore(more, rest[0]);
    more.appendChild(sum);
    more.appendChild(body);
    rest.forEach(function (g) { body.appendChild(g); });
  }
  function initPage() {
    if (new URLSearchParams(location.search).has("embed")) {
      var v = new URLSearchParams(location.search).get("embed");
      if (v !== "0" && v !== "false") document.documentElement.classList.add("embed");
    }
    if (document.documentElement.classList.contains("embed")) {
      /* the bar is hidden in the embed view: keep its light/dark switch, under the tool */
      var sw = document.querySelector(".bar .theme"), tool = document.querySelector(".k-tool");
      if (sw && tool) {
        var row = document.createElement("div");
        row.className = "k-embedfoot";
        row.appendChild(sw);
        tool.parentNode.insertBefore(row, tool.nextSibling);
      }
    }
    if (document.documentElement.classList.contains("embed") && new URLSearchParams(location.search).get("embed") === "lite") initLite();
    initCite();
    K.$$("[data-feedback]").forEach(function (b) { b.addEventListener("click", function (e) { e.preventDefault(); openFeedback(); }); });
    initTracking();
  }
  if (hasDOM) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initPage);
    else initPage();
  }
})(typeof window !== "undefined" ? window : globalThis);

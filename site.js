/* Shared behaviour for the site pages: light/dark switch, the hairline under
   the top bar once the page scrolls, and the small line drawings in the header
   band and on the cards. Each drawing is computed from its formula. */
(function () {
  "use strict";
  var root = document.documentElement;

  /* ---------- light / dark ---------- */
  var mq = window.matchMedia ? matchMedia("(prefers-color-scheme: dark)") : null;
  function isDark() {
    var t = root.getAttribute("data-theme");
    return t ? t === "dark" : !!(mq && mq.matches);
  }
  function syncTheme() {
    var dark = isDark();
    root.classList.toggle("is-dark", dark);
    var b = document.querySelector(".theme");
    if (b) b.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  }
  syncTheme();
  if (mq && mq.addEventListener) mq.addEventListener("change", syncTheme);
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".theme");
    if (!b) return;
    var next = isDark() ? "light" : "dark";
    root.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (err) {}
    syncTheme();
  });

  /* ---------- hairline under the bar after scrolling ---------- */
  var bar = document.querySelector(".bar");
  function onScroll() { if (bar) bar.classList.toggle("scrolled", window.scrollY > 4); }
  onScroll();
  window.addEventListener("scroll", onScroll, { passive: true });

  /* ---------- drawings ---------- */
  var W = 200, H = 120;
  function r1(n) { return Math.round(n * 10) / 10; }
  function path(pts, w) {
    return '<path d="M' + pts.map(function (p) { return r1(p[0]) + "," + r1(p[1]); }).join("L") + '"' +
      (w ? ' stroke-width="' + w + '"' : "") + "/>";
  }
  function frame(body, w, h, aspect) {
    return '<svg viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="' + aspect + '" aria-hidden="true" focusable="false">' +
      '<g fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">' + body + "</g></svg>";
  }
  /* plot y = f(x) for x in [a, b] onto the W x H box, y in [lo, hi] */
  function plot(f, a, b, lo, hi, w) {
    var pts = [], n = 120;
    for (var i = 0; i <= n; i++) {
      var x = a + (b - a) * i / n, y = f(x);
      pts.push([(x - a) / (b - a) * W, H - (y - lo) / (hi - lo) * H]);
    }
    return path(pts, w);
  }

  var ART = {
    /* solution curves of y' = y(1 - y): the logistic family */
    ode: function () {
      var b = "";
      [-3, -2, -1.2, -0.5, 0.2, 1, 2, 3.2].forEach(function (c) {
        b += plot(function (t) { return 1 / (1 + Math.exp(-(t - c))); }, -4, 6, -0.25, 1.25, c === 1 ? 2.2 : 0);
      });
      [1.6, 2.4, 4].forEach(function (y0) {
        b += plot(function (t) { var k = (y0 - 1) / y0; return 1 / (1 - k * Math.exp(-(t + 4))); }, -4, 6, -0.25, 1.25);
      });
      return frame(b, W, H, "xMaxYMax meet");
    },
    /* a spiral sink in the phase plane */
    spiral: function () {
      var b = "";
      for (var k = 0; k < 6; k++) {
        var pts = [], ph = k * Math.PI / 3;
        for (var t = 0; t <= 9; t += 0.06) {
          var r = 95 * Math.exp(-0.28 * t);
          pts.push([120 + r * Math.cos(t + ph) * 1.25, 62 + r * Math.sin(t + ph) * 0.8]);
        }
        b += path(pts, k === 0 ? 2 : 0);
      }
      return frame(b, W, H, "xMaxYMax meet");
    },
    /* the unit grid carried along by a shear and a stretch */
    grid: function () {
      var b = "", a = 1.15, s = 0.55, c = -0.2, d = 0.85;
      function T(x, y) { return [100 + 22 * (a * x + s * y), 62 - 22 * (c * x + d * y)]; }
      for (var i = -5; i <= 5; i++) {
        b += path([T(i, -5), T(i, 5)], i === 0 ? 2 : 0);
        b += path([T(-5, i), T(5, i)], i === 0 ? 2 : 0);
      }
      return frame(b, W, H, "xMaxYMax slice");
    },
    /* rectangles under a curve: the midpoint rule */
    quadrature: function () {
      var f = function (x) { return 0.55 + 0.32 * Math.sin(1.5 * x) + 0.06 * x; }, b = "", n = 12, a = 0, e = 6;
      for (var i = 0; i < n; i++) {
        var x0 = a + (e - a) * i / n, x1 = a + (e - a) * (i + 1) / n, y = f((x0 + x1) / 2);
        b += '<rect x="' + r1(x0 / e * W) + '" y="' + r1(H - y * H) + '" width="' + r1((x1 - x0) / e * W) + '" height="' + r1(y * H) + '"/>';
      }
      b += plot(f, a, e, 0, 1, 2.2);
      return frame(b, W, H, "xMaxYMax meet");
    },
    /* level curves of a quadratic, with a steepest-descent path */
    contours: function () {
      var b = "", cx = 120, cy = 66;
      for (var c = 0.15; c < 3.4; c += 0.3) {
        b += '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + r1(Math.sqrt(c) * 62) + '" ry="' + r1(Math.sqrt(c) * 30) + '" transform="rotate(-24 ' + cx + " " + cy + ')"/>';
      }
      return frame(b, W, H, "xMaxYMax meet");
    },
    /* a function and the area it accumulates */
    area: function () {
      var f = function (x) { return 0.5 + 0.34 * Math.cos(1.3 * x); }, b = "";
      for (var x = 0.25; x < 6; x += 0.25) {
        b += path([[x / 6 * W, H], [x / 6 * W, H - f(x) * H]]);
      }
      b += plot(f, 0, 6, 0, 1, 2.2);
      return frame(b, W, H, "xMaxYMax meet");
    },
    /* a block of heat smoothing out: u = [erf((x+1)/2√t) − erf((x−1)/2√t)]/2 at several times */
    heat: function () {
      function erf(x) { /* Abramowitz and Stegun 7.1.26: plenty for a drawing */
        var s = x < 0 ? -1 : 1, t = 1 / (1 + 0.3275911 * Math.abs(x));
        return s * (1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x));
      }
      var b = "";
      [0.002, 0.03, 0.1, 0.25, 0.55, 1.1, 2.2].forEach(function (t, i) {
        var s = 2 * Math.sqrt(t);
        b += plot(function (x) { return (erf((x + 1) / s) - erf((x - 1) / s)) / 2; }, -3.2, 3.2, -0.08, 1.15, i === 2 ? 2.2 : 0);
      });
      return frame(b, W, H, "xMaxYMax meet");
    },
    /* compound growth at several rates */
    growth: function () {
      var b = "";
      [0.04, 0.07, 0.1, 0.13, 0.16, 0.2, 0.25, 0.31].forEach(function (r, i) {
        b += plot(function (t) { return Math.pow(1 + r, t); }, 0, 12, 0.6, 6, i === 3 ? 2.2 : 0);
      });
      return frame(b, W, H, "xMaxYMax meet");
    },
    /* damped oscillations: under-, critically and over-damped */
    damped: function () {
      var b = "";
      [0.12, 0.2, 0.3, 0.45, 0.7].forEach(function (z, i) {
        var wd = Math.sqrt(1 - z * z);
        b += plot(function (t) { return Math.exp(-z * t) * Math.cos(wd * t); }, 0, 18, -1.1, 1.1, i === 1 ? 2.2 : 0);
      });
      b += plot(function (t) { return Math.exp(-0.2 * t); }, 0, 18, -1.1, 1.1);
      b += plot(function (t) { return -Math.exp(-0.2 * t); }, 0, 18, -1.1, 1.1);
      return frame(b, W, H, "xMaxYMax meet");
    }
  };
  document.querySelectorAll(".art[data-art]").forEach(function (el) {
    var draw = ART[el.getAttribute("data-art")];
    if (draw) el.innerHTML = draw();
  });

  /* header band: plane waves of several wavenumbers, superposed */
  document.querySelectorAll(".motif").forEach(function (el) {
    var w = 1600, h = 96, b = "", waves = [
      [0.021, 0.0, 30], [0.027, 1.1, 24], [0.034, 2.3, 19], [0.043, 0.6, 15],
      [0.055, 3.0, 11], [0.07, 1.9, 8], [0.089, 4.1, 6], [0.113, 0.3, 4]
    ];
    waves.forEach(function (v) {
      var pts = [];
      for (var x = 0; x <= w; x += 4) pts.push([x, h - 4 - v[2] * (1 + Math.sin(v[0] * x + v[1]))]);
      b += path(pts);
    });
    var sum = [];
    for (var x = 0; x <= w; x += 4) {
      var s = 0;
      for (var j = 0; j < 4; j++) s += Math.sin(waves[j][0] * x + waves[j][1]);
      sum.push([x, h - 44 - 10 * s]);
    }
    b += path(sum, 1.6);
    el.innerHTML = frame(b, w, h, "xMidYMax slice");
  });
})();

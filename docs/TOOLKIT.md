# The tool toolkit

This guide is for anyone building or changing a tool page on the site design:
the layout, the figures, the controls, the numerical routines, and the
Trefftz benchmark solvers. `heat.html` is the reference page. When this guide
and `heat.html` disagree, `heat.html` is right; when in doubt, copy what it
does.

## Contents

1. [Files](#files)
2. [The page skeleton](#the-page-skeleton)
3. [How a tool looks](#how-a-tool-looks)
4. [How a tool behaves](#how-a-tool-behaves)
5. [Checks](#checks)
6. [Writing](#writing)
7. [API: helpers, numbers, color](#api-helpers-numbers-color)
8. [API: formulas (`K.expr`)](#api-formulas-kexpr)
9. [API: numerical routines (`K.num`)](#api-numerical-routines-knum)
10. [API: figures (`K.Plot`)](#api-figures-kplot)
11. [API: controls (`K.ui`), animation, typesetting](#api-controls-kui-animation-typesetting)
12. [API: Trefftz benchmarks (`K.trefftz`)](#api-trefftz-benchmarks-ktrefftz)
13. [Testing](#testing)
14. [Rules](#rules)

---

## Files

| File | Role | Edit? |
|---|---|---|
| `site.css`, `site.js` | The site design: color tokens, fonts, top bar, theme switch, footer, citation box | No |
| `toolkit.css` | The tool layout: figure plates, control panel, sliders, formula fields, checks | Only centrally |
| `toolkit.js` | Global `K`: figures, color maps, the formula compiler, numerical routines, control wiring, page furniture (citation tabs, feedback dialog, usage events) | Only centrally |
| `trefftz.js` | `K.trefftz`: space-time Trefftz solvers for heat and waves, used as optional benchmarks | Only centrally |
| `trefftz2d.js` | `K.trefftz.wave2d`: a space-time Trefftz solver for waves in the plane, a method of `wave2d.html` and its benchmark | Only centrally |
| `heat.html` | The reference tool page | — |
| `vendor/mathjax@3.2.2/` | The local MathJax copy | No |

Nothing is loaded from a CDN except the analytics tag that every page carries.
A tool page is one HTML file with its own script at the end; it needs no build
step.

---

## The page skeleton

Copy the head and the frame from `heat.html` and change only the parts in
capitals below. Keep the order of the head exactly.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>TITLE</title>
<meta name="description" content="ONE OR TWO SENTENCES">
<meta name="keywords" content="KEYWORDS, interactive math tools">
<meta name="author" content="Shelvean Kapita">
<link rel="canonical" href="https://shelvean.github.io/math-tools/PAGE.html">
<!-- og:* and twitter:* as in heat.html, with the same title and description -->
<!-- the JSON-LD WebApplication block as in heat.html -->
<!-- the gtag block (G-LEQE004C92) as in heat.html -->
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#faf9f7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#151519" media="(prefers-color-scheme: dark)">
<!-- the theme and embed script, the two font preloads, the MathJax config
     and <script src="vendor/mathjax@3.2.2/es5/tex-chtml.js" defer>, all as in heat.html -->
<link rel="stylesheet" href="site.css?v=3">
<link rel="stylesheet" href="toolkit.css?v=1">
</head>
<body class="k-wide">
<a class="skip" href="#main">Skip to main content</a>
<!-- header.bar exactly as in heat.html (Tools carries aria-current="page") -->

<main class="wrap k-page" id="main">
  <header class="k-head">
    <p class="k-eyebrow"><a href="catalog.html">Tools</a><a href="pde.html">Partial Differential Equations</a></p>
    <h1>TITLE</h1>
    <p class="k-lede">WHAT THE READER CAN DO, IN ONE OR TWO SENTENCES.</p>
  </header>

  <div class="k-tool">
    <div class="k-stage">
      <!-- figures: figure.k-fig > .k-fighead (p.k-figtitle, optional .k-figsub,
           legend or .k-seg.small) + canvas (role="img", aria-label) + optional
           ul.k-legend, .k-transport, p.k-flag -->
      <!-- .k-row2 puts two figures side by side; it stacks under 640 px -->
      <section class="k-card" aria-labelledby="ck-title">
        <dl class="k-stats">...</dl>
        <h2 class="k-checks-title" id="ck-title">Checks</h2>
        <ul class="k-checks">...</ul>
      </section>
    </div>
    <aside class="k-panel" aria-label="Controls">
      <div class="k-group"><p class="k-gtitle">Examples</p><div class="k-chips" id="presets">...</div></div>
      <!-- further .k-group blocks: the problem, the method, the benchmark -->
    </aside>
  </div>

  <div class="k-notes">
    <section id="problem"><h2>The problem</h2>...</section>
    <!-- the method, the exact solution or benchmark, then: -->
    <section id="try"><h2>Things to try</h2><ul>...</ul></section>
  </div>

  <div class="k-after">
    <!-- the feedback line, the citation box (APA, MLA, BibTeX; year 2026),
         and p.k-related, all as in heat.html -->
  </div>
</main>

<!-- footer.site exactly as in heat.html -->
<script src="site.js?v=3"></script>
<script src="toolkit.js?v=1"></script>
<!-- <script src="trefftz.js?v=1"></script> only if the page uses K.trefftz -->
<script>
(function () {
  "use strict";
  /* the page's code */
})();
</script>
</body>
</html>
```

The citation box needs unique ids (`cite-tab-apa`, `cite-pane-apa` and so on
are fine because there is one box per page); its BibTeX key is
`kapita2026PAGE`. The related line ends with
`<a href="pde.html">All PDE tools</a>`.

The page needs no code for the theme switch, the citation tabs, the feedback
dialog (any element with `data-feedback`), or the embed view (`?embed=1` hides
everything but the tool, and moves the light/dark switch from the bar to a row
under it): `site.js` and `toolkit.js` wire them.

### The panel

Controls sit in `.k-group` blocks, each with a `p.k-gtitle`. The first group
is **Examples**: preset chips, the first one pressed. Inside a group:

```html
<!-- a formula -->
<div class="k-fn"><div class="k-fn-row"><label for="f-u0">\(u(x,0) =\)</label><input id="f-u0" value="sin(pi x)"></div>
  <div class="k-fn-tex"></div><div class="k-fn-err" role="alert"></div></div>
<!-- numbers that accept expressions such as 2*pi or 1.25e-5 -->
<div class="k-inline">
  <div class="k-num"><label for="n-L">Length L</label><input id="n-L" value="1" inputmode="decimal"></div>
</div>
<!-- a slider with its value -->
<div class="k-field"><label for="r-N">Cells N</label><output></output><input type="range" id="r-N" min="4" max="400" value="40"></div>
<!-- one of a few choices -->
<div class="k-seg" id="seg-scheme" aria-label="Time stepping"><button data-value="a" aria-checked="true">A</button><button data-value="b">B</button></div>
<!-- a switch -->
<label class="k-switch">Show the mesh <input type="checkbox" id="t-mesh"></label>
<!-- a sub-heading inside a group, and a hint -->
<p class="k-sub">Left end <small>x = 0</small></p>
<p class="k-hint">Formulas use \(x\), \(t\), pi, H(x) for a unit step, |x|, exp, sin and the other usual functions.</p>
```

`.k-seg.small` is the compact segmented control, used in figure heads and in
the end blocks. `.k-block` groups a few controls with a little space after.

---

## How a tool looks

The aim is a page that is beautiful because it is calm: a few figures that
each answer one question, drawn with care, and nothing else.

**Layout.** A tool has a stage and a panel. The stage holds two to four
figures and one card of numbers and checks; the panel holds the controls. One
large figure on top, then at most a row of two, is the usual shape. A figure
that adds no insight is clutter: leave it out. Under 900 px the panel moves
below the stage; under 640 px rows of figures stack.

**Color roles.** Take every color from `K.pal()`, so that both themes work.
`pal.series` is `[ink, terracotta, blue, amber, green, purple]`, written
`s[0]` to `s[5]`.

| What | How it is drawn |
|---|---|
| The exact solution or benchmark | a thick translucent band: `{ color: pal.ink, width: 6, alpha: pal.dark ? 0.24 : 0.17 }`, legend kind `"band"` |
| The numerical method being studied | `s[1]`, width 1.9, on top of the band; dots at the nodes when there are few (`P.points`, r 2.1 to 2.8) |
| A second method, or an approximation | `s[2]` solid, width 1.6 to 1.8 |
| A steady state, a limit, an asymptotic formula | `s[3]` dashed `[6, 4]`, width 1.4 |
| The starting data | `pal.faint`, width 1.3, dotted `[1.5, 3.5]` |
| Earlier times, fading in | `pal.ink`, width 1, alpha 0.12 (light) or 0.16 (dark) |
| A forbidden or unstable region | `K.alpha(pal.bad, pal.dark ? 0.12 : 0.07)` band, edged by `K.alpha(pal.bad, 0.45)` dashed lines |
| Guide lines (zero, a level) | `P.hline` or `P.vline` with `pal.axis`, width 1 |

Use green, purple and the warn and bad colors sparingly; a figure with more
than four colors is usually two figures.

**Fields.** A function of two variables is a heat map (`P.field`) with a few
contour lines (`P.contours`, `pal.ink`, alpha 0.26 light or 0.32 dark, width
0.8) and a color bar (`P.colorbar`, made room for with `cbar: true`). Pick
the color map by meaning:

| Map | Use |
|---|---|
| `heat` | temperatures and other quantities of one sign |
| `tide` | signed quantities: displacements, modes, errors. Set `lo = -hi` so that zero sits on the page color |
| `sea` | concentrations, densities, Green's functions |
| `ember` | the same in both themes, for a dark, rich field |
| `ink` | one hue, for a quiet background field |

Paint maps inside `P.cached(key, paint)` so that a moving cursor or an
animation repaints only what moves. Draw a mode shape or a domain on its exact
boundary curve, with the outside left transparent (values that are not
finite are not drawn).

**Text.** Figure titles are short, in sentence case, and may change with the
state: "Profile at t = 0.25". Group titles and the checks title are set in
capitals by the CSS, so they never hold mathematics or symbols. Canvas text
uses `K.text` (`$u_0(x)$` is set in italic serif, `_` and `^` lower and raise).
Every number on the page goes through `K.fmt` (a true minus sign, `×10⁻⁵`
rather than `e-5`).

**Legends** are `ul.k-legend` filled by `K.ui.legend`, either under the
figure or in its head. A legend lists only what is on the figure now.

**Canvases** carry `role="img"` and an `aria-label` that the draw function
keeps current ("Temperature profile at t = 0.25: the scheme against the
series."). Every control has a label. Status changes that matter (a scheme
blowing up) also go to `K.announce`.

---

## How a tool behaves

**Generality first.** The reader types the functions: starting data,
sources, coefficients, end values. Formulas may use the page's named
parameters (`L`, `kappa`, `c`, ...) through the `params` object of
`K.ui.fn`, read live. Numbers accept expressions (`K.ui.num`). Presets are
examples of the general tool, never special cases in the code.

**The flow of a page** (see the script of `heat.html`):

```js
var P = { L: 1, kappa: 1 };              /* names the formulas may use */
var st = { scheme: "explicit", N: 40 };  /* the state of the controls */
var pb = null, run = null, problemKey = 0;
function readProblem() { /* build pb from the controls */ }
function validate(pb) { /* sample the formulas; return a message or null */ }
function compute() {     /* pb = readProblem(); check it; solve; then renderAll() */ }
function problemChanged() { problemKey++; compute(); }  /* any change to the problem itself */
var schedule = K.raf(compute), scheduleProblem = K.raf(problemChanged);
```

- `problemKey` counts changes to the problem (a formula, a parameter, an end
  condition). Caches of reference solutions are keyed by it, so that moving
  a slider of the method does not redo the reference.
- `K.raf` coalesces many requests into one computation per frame. Sliders
  recompute live while they move, so keep one computation under about 30 ms;
  move heavier work (a benchmark that takes 100 ms or more) behind
  `K.debounce(fn, 250 to 400)` and show "…" in its check until it lands.
- Cap the work of one run (heat.html allows 3×10⁷ node updates) and say in a
  `.k-flag` when the cap shortened it. Never freeze the page for more than
  about a second.
- An invalid formula shows its message under the field (built in). A formula
  that compiles but has no finite value where it is needed stops the run with
  a `.k-flag` message naming the place.
- Animations use `K.loop` with `K.ui.transport` and a time slider
  (`input.k-range` inside `.k-transport`, with `span.k-time`). Play from the
  start when at the end; stop at the end.
- Picking a preset sets every control (`fn.set(src, false)`,
  `seg.set(v)`, `range.value = v`, `num.value = v`), then recomputes once.
  Typing in a formula clears the pressed chip.
- Figures redraw themselves when the theme changes; HTML legends are rebuilt
  in `K.onTheme`.
- Pointer read-outs use `onPointer` on the plot and `K.tip`. Dragging on a
  space-time map sets the time; dragging a source point moves it.

---

## Checks

The card under the figures holds the numbers that matter (`.k-stats`) and the
checks (`.k-checks`). A check compares a computed number with something
independent: a closed form, a second method, or a law that theory predicts
(an order of accuracy, a decay rate, a conservation law, an asymptotic
formula). A number from a program is only a number until it has been
compared with something else.

```html
<li class="k-check" id="ck-err"><span class="k-dot"></span><span class="what">Scheme against the series at this time</span><span class="num"></span><span class="sub"></span></li>
```

```js
K.ui.check("#ck-err", K.ui.agree(rel, 0.01), K.fmt(err, 2),
  "Largest error at the nodes, " + K.pct(rel) + " of the solution's range.");
```

- `what` says what is compared; `num` is the measured number; `sub` gives the
  theory value or the reason, in a sentence.
- The state is `ok`, `warn` or `bad` from `K.ui.agree(rel, tol)` (ok up to
  tol, warn up to 10 tol) or from thresholds that the theory justifies. A
  check that does not apply is `off`, with the reason in `sub` ("Needs a
  stable run.").
- A check is honest: never green without a comparison, never hidden when it
  fails. When a result disagrees with theory for a known reason (rough data
  slow the order down), say so in `sub`.
- Three to five checks is right. Each should teach something.

---

## Writing

- American spelling. Short, plain sentences; no marketing words, no
  exclamation marks. Name controls in bold as they appear (<b>Growth per
  step</b>).
- The lede says what the reader can do. Hints under a formula field list the
  names it may use.
- The notes under the tool explain the problem, the method, the exact
  solution or benchmark, and end with **Things to try**: four to six concrete
  experiments, each naming the controls to use and what to look for.
- Mathematics is typeset by MathJax: `\( ... \)` inline, `\[ ... \]` displayed.
  Raw TeX is hidden until MathJax has run in `.k-fn-row>label`, `.k-fn-tex`,
  `.k-hint`, `.k-check .what`, `.k-field>label`, `.k-notes` and anything with
  class `k-tex`; put `k-tex` on any other element that holds TeX at load. Text
  set at run time (titles, check lines) uses plain Unicode (`t = 0.25`,
  `λ₁`, `√ε`) or calls `K.typeset(el)` after setting it.
- Defaults and presets are your own examples, each chosen to show one
  behavior clearly. Do not copy textbook or exercise set-ups.

---

## API: helpers, numbers, color

| Name | What it does |
|---|---|
| `K.$(sel, root)`, `K.$$(sel, root)` | `querySelector`; `querySelectorAll` as an array |
| `K.clamp(v, a, b)` | `v` limited to `[a, b]` |
| `K.debounce(fn, ms)` | `fn` runs `ms` after the last call |
| `K.raf(fn)` | `fn` runs once on the next animation frame, however often it is asked for |
| `K.fmt(v, sig = 3, {trim, sciBelow = -4, sciAbove = 6})` | a number for reading: `sig` significant figures, a true minus, `×10ⁿ` outside the range; `trim` drops trailing zeros; `—` for NaN, `∞` for infinities |
| `K.fixed(v, d)`, `K.pct(v, d = 1)` | fixed decimals; a percentage of a fraction (a nonzero value too small for `d` decimals keeps one significant digit, e.g. `0.0004%`) |
| `K.sup(n)`, `K.minus(s)` | superscript digits; a true minus sign |
| `K.pal()` | the palette of the current theme: `ink muted faint rule bg wash plate grid axis accent link good warn bad focus`, `series` (6 colors), `dark`, `font`. Cached until the theme changes |
| `K.alpha(color, a)` | a color with opacity |
| `K.mix(c1, c2, t)` | a mix of two colors in OKLab |
| `K.isDark()` | the current theme |
| `K.onTheme(fn)` | `fn(dark)` after every theme change (plots redraw by themselves) |
| `K.redraw()` | redraw every plot |
| `K.cmap(name)` | `{ lut, rgb(t), css(t, alpha) }` for `t` in [0, 1]; `name` in `K.cmap.names`: `heat ember tide ink sea`. `K.cmap.define(name, lightStops, darkStops)` adds one |
| `K.ticks(a, b, target)` | about `target` nice tick values |

---

## API: formulas (`K.expr`)

`K.expr.compile(src, { vars: ["x", "t"], params: P })` returns
`{ ok, f, tex, tree, src }` or `{ ok: false, error, pos }`. `f` takes the
variables in order; parameters are read live from `P`, so changing `P.L`
changes `f` without recompiling (recompile to refresh the TeX preview).

The language: numbers (`1.25e-5`), `+ - * / ^` (also `**`), implied
multiplication (`2x`, `x(1-x)`, `pi x`, and runs of known names such as `xt`),
`|x|` for absolute values, comparisons `< <= > >= == !=`, `&&`, `||`, `!`,
`c ? a : b` and `if(c, a, b)`, brackets `[ ]` as parentheses, the constants
`pi` and `e`, Greek names (`alpha`, `kappa`, `eps`, ... and the Unicode
letters), and the functions

```
sin cos tan sec csc cot asin acos atan (arcsin arccos arctan) atan2
sinh cosh tanh asinh acosh atanh sech exp log ln log10 log2 sqrt cbrt abs
sign sgn floor ceil round min max hypot pow mod
H heaviside step (H(0) = 1/2)   J(n, x) besselj J0 J1   erf   sinc
```

Comparisons give 1 or 0, so `(x < 0.5)` is a step. Other helpers:
`K.expr.value(src, params)` (a constant expression, NaN if invalid),
`K.expr.tex(src, o)`, `K.expr.uses(compiled, name)` (does a formula use `t`?),
`K.expr.isZero(compiled)`, `K.expr.functions`.

---

## API: numerical routines (`K.num`)

All run under Node as well.

| Routine | What it does |
|---|---|
| `linspace(a, b, n)` | `n` equally spaced points, a `Float64Array` |
| `maxAbs(v)`, `minmax(v)`, `dot(a, b)` | as named (`maxAbs` returns NaN if any entry is NaN) |
| `trapz(y, dx)`, `trapzXY(x, y)`, `simpson(y, dx)` | quadrature of samples |
| `gauss(n)` | Gauss–Legendre `{x, w}` on [−1, 1], cached |
| `quad(f, a, b, {panels: 32, order: 8})` | composite Gauss–Legendre |
| `nodes(a, b, {panels: 64, order: 8, breaks})` | composite Gauss nodes and weights with panel edges at the breaks: integrates step functions to full precision |
| `jumps(f, a, b, {n: 2000})` | the places where `f` jumps, to full precision |
| `tri(a, b, c)` | a tridiagonal matrix factored once: `.solve(d, out)` |
| `thomas(a, b, c, d)`, `thomasPeriodic(a, b, c, d)` | one tridiagonal solve; periodic (Sherman–Morrison) |
| `band(n, kl, ku)` | a banded matrix: `set get add mul clone factor solve`; LU without pivoting, safe for symmetric positive definite and diagonally dominant matrices |
| `cg(A, b, {x0, tol: 1e-10, maxIter})` | conjugate gradients for `A(x)` symmetric positive definite: `{x, iterations, residual}` |
| `rk4step(f, t, y, h)` | one classical Runge–Kutta step for `y' = f(t, y)` |
| `rk45(f, t0, y0, t1, {rtol: 1e-8, atol: 1e-10, hmax, h0, maxSteps, onStep})` | adaptive Dormand–Prince: `{t, y, dy, ok, message}`; `onStep(t, y, dy)` returning false stops |
| `hermite(...)`, `sample(sol, ts)` | dense output of an `rk45` result at sorted times |
| `brent(f, a, b, tol)` | a root in a bracket |
| `roots(f, a, b, {n: 400, tol, max})` | all roots in [a, b] (sign changes refined by Brent; poles dropped) |
| `fft(re, im, inverse)` | radix-2 FFT in place, `X_k = Σ x_j e^{−2πijk/n}`; the inverse divides by n |
| `dft(re, im, inverse)` | the same sums for any length, returns new arrays |
| `besselJ(n, x)`, `besselJp(n, x)`, `besselZeros(n, count)` | Bessel functions of integer order to full precision, their derivative, their positive zeros |
| `erf(x)` | the error function |
| `eigSymTridiag(d, e)` | all eigenvalues of a symmetric tridiagonal matrix, increasing |
| `tridiagEigvec(d, e, lam, against)` | the unit eigenvector for one of them, by inverse iteration with a pivoted solve; for a cluster of close eigenvalues pass the vectors already found as `against` and each iterate is kept orthogonal to them |
| `fitLine(x, y)` | least squares `{slope, intercept, r2}`, for log-log slopes |

A generalized symmetric problem `K v = λ M v` with a diagonal (lumped) `M` is
`M^{−1/2} K M^{−1/2}`, which stays tridiagonal or banded. Small dense
problems (a few hundred unknowns) are best solved by a dense LU with partial
pivoting written in the page.

---

## API: figures (`K.Plot`)

```js
var plot = new K.Plot("#cv-prof", {
  x: { min: 0, max: 1, label: "$x$" },        /* also log, ticks: [...], fmt(v), hidden, grid: false, target */
  y: { label: "$u$" },
  height: function (w) { return K.clamp(w / 1.4, 220, 330); },   /* or height: 300, or aspect: 2 */
  minHeight, maxHeight, pad: { l, t, r, b }, frame: "grid" | "axes" | "box",
  cbar: true,          /* room on the right for a color bar */
  draw: function (P, ctx) { ... },
  onPointer: function (ev, P) { ... },   /* ev: {type: down|move|up|leave, px, py, x, y, inside, buttons} */
  drag: true           /* capture the pointer while dragging */
});
plot.render();         /* calls draw; plots also render on resize and theme change */
```

A draw function sets the ranges, begins, and paints from the back to the
front:

```js
function drawProfile(P, ctx) {
  P.setX(0, L).setY(lo, hi);
  P.begin(); P.grid(); P.axes();
  P.line(xs, exact, { color: P.pal.ink, width: 6, alpha: P.pal.dark ? 0.24 : 0.17 });
  P.line(xs, approx, { color: P.pal.series[1], width: 1.9 });
}
```

| Method | What it draws |
|---|---|
| `begin()` | sizes the canvas for the device, clears it, lays out the margins; returns `ctx` |
| `grid({noX, noY, zero})`, `axes({frame})` | faint grid lines (a firmer line at y = 0); tick labels and axis labels |
| `line(xs, ys, {color, width, dash, alpha, clip})` | a curve; gaps where a value is not finite |
| `fn(f, {n, x0, x1, ...})` | `y = f(x)` over the visible range |
| `band(xs, lo, hi, {color, alpha})` | fill between two curves or constants |
| `points(xs, ys, {r, color, ring, fill, halo})` | dots or rings |
| `stems(xs, ys, {base, color, width, r, dots})` | stems with dots (spectra) |
| `hline(y, s)`, `vline(x, s)` | full-width or full-height guide lines |
| `text(x, y, str, {align, baseline, color, size, dx, dy, halo})` | rich text at a data point |
| `endLabel(x, y, str, s)` | a label just past the end of a curve |
| `field(data, nx, ny, {x0, x1, y0, y1, map, lo, hi, nodes, smooth, alpha})` | a heat map; `data[j*nx + i]` at `x_i, y_j`, `j = 0` at the bottom |
| `contours(data, nx, ny, levels, {color, width, dash, alpha, x0, ...})` | contour lines of the same grid |
| `colorbar({map, lo, hi, label, ticks, fmt})` | a slim color bar in the right margin; labels are written to the precision of the tick spacing |
| `cached(key, paint)` | `paint(P, ctx)` into a layer kept while the key, size, ranges and theme stay the same |
| `clip()`, `unclip()` | clip to the plotting area |
| `X(v)`, `Y(v)`, `invX(px)`, `invY(py)`, `inside(px, py)` | data and pixel coordinates |
| `P.r` | the plotting area `{x0, y0, x1, y1}` in CSS pixels; `P.W`, `P.H` the canvas size |

`P.x` and `P.y` hold the axis settings (`label`, `log`, `ticks`, `fmt`) and
can be changed between draws. Other drawing on `ctx` is fine (the current
time marker in `heat.html` is plain canvas code).

`K.tip(fig, canvas)` returns `{show(px, py, html), hide()}`, a small tooltip
over the figure. `K.text(ctx, str, x, y, o)` and `K.textWidth(ctx, str, size)`
draw and measure rich text.

---

## API: controls (`K.ui`), animation, typesetting

| Call | Wires |
|---|---|
| `K.ui.fn(input, {vars, params, lhs, onChange(f, compiled), check(f), samples, preview})` | a formula field with its TeX preview and error line. Returns `{f, tex, ok, src, compiled, zero, uses(name), set(src, fire), recompile(fire)}` |
| `K.ui.range(input, {fmt, onInput, onChange, log, marks: [{v, label}]})` | a slider inside `.k-field`; `log: true` moves on a log scale between the input's min and max. Returns `{value, refresh(), disabled}` |
| `K.ui.num(input, {min, max, positive, params, onChange})` | a number field that accepts expressions; bad values are marked and ignored. Returns `{value}` |
| `K.ui.seg(el, onChange)` | a segmented control. Returns `{value, set(v, fire), disable(v, yes)}`; a disabled button is dimmed and skipped by the arrow keys |
| `K.ui.chips(el, onPick(dataset, button))` | preset chips. Returns `{clear(), press(i), buttons}` |
| `K.ui.toggle(input, onChange)` | a switch |
| `K.ui.transport(el, {loop, onPlay, onStep, onReset, onChange})` | play, step and reset buttons (icons filled in) |
| `K.ui.legend(el, [{label, color, kind}])` | legend items; kinds `line dash dot thin pt sw band`; labels may hold `\( \)` |
| `K.ui.check(el, state, num, sub)`, `K.ui.agree(rel, tol)` | a check line, and the state for a relative difference |
| `K.loop(tick)` | `tick(dt)` each frame while playing; return false to stop. `{running, play(), pause(), toggle(), onchange}`; pauses when the tab is hidden |
| `K.typeset(el or [els])` | typeset with MathJax once it has loaded (queued) |
| `K.announce(msg)` | a polite message for screen readers |
| `K.feedback()` | open the feedback dialog |

---

## API: Trefftz benchmarks (`K.trefftz`)

Load `trefftz.js?v=1` after `toolkit.js`. In a Trefftz method every basis
function solves the equation exactly, so the only errors come from matching
the data. The solvers are independent of the series and of the finite
differences, which makes them good judges. Offer them as an option
("Benchmark: Series | Trefftz", as in `heat.html`), keep the classical
reference as the default, and add a check that compares the two.

### `K.trefftz.heat(problem, options)`

`u_t = κ u_xx + q(x, t)` on `0 < x < L`, `0 < t ≤ T`.

```js
var sol = K.trefftz.heat({
  L: 1, kappa: 1, T: 0.4,
  u0: function (x) { ... },
  q: function (x, t) { ... } or null, qDyn: true,      /* qDyn false: q does not depend on t */
  ends: [{ a, b, gamma(t), dyn }, { a, b, gamma(t), dyn }], /* a u + b du/dn = gamma(t), derivative out of the bar */
  jumpsU0: [...], breaksX: [...], breaksT: [...]        /* optional: found when not given */
}, { p: 12, elements: 12 });
sol.row(xs, t, out); sol.at(x, t);
sol.info   /* {p, elements, slabs, times, dofs, singular: [...], ms, ...} */
```

Caloric polynomials (`x² + 2κt`, `x³ + 6κxt`, ...) on space-time elements,
joined by upwind fluxes in time and symmetric interior penalties in space:
stable for every time step. The singular parts of rough data (jumps, ends
that disagree with the start, jumps of the source) are taken out in closed
form with error functions. At degree 12: about 1e-12 relative on smooth data
and 1e-10 on rough data. Setup 0.1 to 0.6 s for the presets of `heat.html`,
so run it debounced (350 ms) and keep the series meanwhile; if it throws,
fall back to the series and say so in the hint.

### `K.trefftz.wave(problem, options)`

`u_tt = c² u_xx + f(x, t)` on `0 < x < L`, `0 < t ≤ T`.

```js
var sol = K.trefftz.wave({
  L: 1, c: 1, T: 4,
  u0: function (x) { ... }, v0: function (x) { ... } or null,   /* starting displacement and velocity */
  f: function (x, t) { ... } or null,                           /* force per unit mass */
  ends: [{ type: "fixed" | "free" | "absorbing", g: function (t) { ... } or null }, { ... }],
  breaksX: [...], breaksT: [...]                                 /* optional */
});
sol.row(xs, t, out); sol.at(x, t);
sol.info   /* {method: "characteristics", reflections: cT/L, jumpsV0, forceJumpsX, forceJumpsT, force: null or {cells, panels, levels, slab, resolved, evaluations(), ms}, ms} */
```

A fixed end has `u = g`, a free end `du/dn = g` (the derivative out of the
string), an absorbing end `u_t + c du/dn = g` (with `g = 0` every wave leaves
through it). The data part `F(x − ct) + G(x + ct)` is carried exactly along
the characteristics with every reflection; the force part is built on
space-time slabs that follow the characteristics, with Chebyshev interpolants
of degree 20 on cells of `L/8` to `L/32`. Measured against independent
quadrature of the domain of dependence: 1e-15 to 1e-13 relative, including
forces that switch on and off, moving loads and fast drives. Setup takes 1 to
10 ms without a force and 20 to 800 ms with one; a row of 200 points then
costs about 1 ms. The force must be resolved by polynomials of degree 24 on
cells of `L/32` away from its jumps, and its jumps must lie on lines
`x = const` or `t = const`; `info.force.resolved` is false when it was not.

### `K.trefftz.wave2d(problem, options)`

`u_tt = c² (u_xx + u_yy) + f(x, y, t)` on a shape in the plane, `0 < t ≤ T`.
It lives in its own file: load `trefftz2d.js?v=2` after `toolkit.js`.

```js
var job = K.trefftz.wave2d({
  sh: { kind: "rect" | "disk" | "polar" | "region",
        s: function (x, y) { ... },          /* > 0 inside the shape */
        box: [x0, x1, y0, y1],
        a, b,                                /* rect: [0, a] x [0, b]; disk: radius a */
        rf: function (theta) { ... },        /* polar: the radius */
        A, P },                              /* area and perimeter, for the plan (optional) */
  edge: "rigid" | "free" | "absorb" | "space",
  c: 1, T: 3,
  u0: function (x, y) { ... }, v0: function (x, y) { ... } or null,
  f: function (x, y, t) { ... } or null,     /* force per unit mass */
  px: [...], py: [...], times: [...]         /* the check points and times */
}, {
  corner: true,                              /* the edge turns inward somewhere */
  tol: 1e-5,                                 /* the error to aim for (at least 1e-4 with corner) */
  lower: true,                               /* solve again two degrees lower, for a check */
  frames: {                                  /* draw the run as it goes (optional) */
    d: 0.01, NF: 200,                        /* the spacing wanted; frames at the times T f / NF */
    box: [x0, x1, y0, y1],                   /* where to draw them (default the grid) */
    inside: function (x, y) { ... },         /* > 0 where the energy counts (default everywhere) */
    loss: true,                              /* share the outflow at an absorbing edge over the frames */
    onStart: function (g) { ... },           /* g: {nx, ny, dx, dy, ox, oy, known, fs, n} */
    onFrame: function (f, U, e) { ... }      /* f = 0 ... NF in order; e: {Ek, Ep, P, L} */
  }
});
function pump() { if (!job.advance(performance.now() + 24)) setTimeout(pump, 0); else use(job); }
job.progress()       /* 0 to 1 */
job.plan             /* {Q, h, est, ms} or {off: "why not"}, once planned */
job.tents, job.phases, job.step  /* the size of the run, once it is set up */
job.solved           /* true once the frames are all drawn and vals are final */
job.vals[k][p]       /* u at times[k] and point p, once solved */
job.lowerVals        /* the same, two degrees lower, once done (with lower or corner) */
job.at(x, y, ts)     /* u at a point over ascending times, from the kept tents; null outside them */
job.info             /* {Q, h, est, by: "data" | "energy" | "corner", lost, lower, lowerQ, ms, tents, shapes, fs, points, terms, msFrames, ...} */
```

Tent pitching: over a grid of triangles each node raises the time front
around it, 0.9 of the steepest a front may be, and in each tent the solution
is one polynomial of degree `Q` in `x`, `y`, `t` that solves the equation
(`(Q + 1)² − 1` of them, without the constant), joined to the tents below by
upwind fluxes. A force adds a particular solution of the same kind. Tents are
solved one by one, explicitly, and the scheme can only lose energy: stable for
every tent. A curved edge cuts the triangles near it, integrated by rules
exact for the polynomials; free space is a box `cT/2` wider on each side with
absorbing walls. The plan takes `Q = 9` on the rectangle and in free space and
7 on cut grids, and among spacings `D/n` with `n` from 10 to 160 in steps of
9%, the coarsest at which the data fit to `est ≤ tol` within `budget` (12000
ms), else the finest within it. With `corner` it aims no lower than 1e-4,
because the corner holds the error near 1e-3 or more however fine the grid. It
declines (`plan.off`) when even the finest affordable grid gives `est` over
3%, or the solve would take over 2.5 budgets.

`info.est` is the error Trefftz expects of itself: the largest of ten times
the misfit of the data (plus 0.06 times that of the force), 1.7 times the
fraction of the energy lost when there is no force (`info.lost`; the energy
leaving an absorbing edge is counted), and with a force and `corner`, the
difference from a solve two degrees lower (`info.lower`, times 6 at a free or
absorbing edge). `est` is 1 to 2 times the true error on the examples.
Measured against the sine, cosine and Bessel series: at `tol` 1e-5, 6e-6 on
the rectangle and 9e-6 on a drum; at 1e-7, 6e-8 on the rectangle (3 s) and
2.5e-7 on the drum (8 s). On an ellipse, against spectral elements, 3e-6 at
1e-5; at 1e-7 the budget stops it at 1.4e-6. At the reentrant corner of an
L-shaped room, where the solution is singular, `est` is 3e-3 (rigid) and 2e-2
(free), and says so.

Run it in slices from a timer: each slice keeps to its deadline but for the
assembly of one new tent shape (up to about 100 ms at degree 9 with a force).
A finished job keeps only the tents of `keepBox` (default the shape's box; at
most 64 MB, typically 3 to 20 MB) for `at()`; options `Q`, `h`, `budget` and
`keep: false` override the plan and the store. Under Node it runs the same.

**Frames.** With `frames` the solver draws the run itself. As each tent rises
past the times `T f / NF`, it evaluates the tent's polynomial, `u` and `u_t`,
at the points beneath it on a lattice `h / ceil(h / d)` apart (`g.fs` points
to a cell of the grid), and once the lowest front has passed a frame's time it
calls `onFrame(f, U, e)`; the frames the fronts straddle wait in a ring, and
frame 0 is the data, sent at once after `onStart`. The lattice has `g.nx` by
`g.ny` points from `(g.ox, g.oy)`, spacing `g.dx` and `g.dy`, row by row;
`g.known` marks the points that lie in the tents and, unless in free space, on
or inside the edge (`g.n` of them), and `U` is zero elsewhere: past the edge a
tent's polynomial answers to nothing, and where the shape cuts only a sliver
from a triangle it can be huge there, so extend the frames yourself. `U` is
reused, so copy what you keep. In `e`, `Ek = ½ Σ w u_t²` and
`Ep = ½ c² Σ w |∇u|²` are summed over the points, with `∇u` by differences of
fourth order (one-sided, of second order, at the edge) and `w` the part of
each point's cell where `inside > 0` (8 by 8 samples where the cell is cut;
the part in the cell of a point outside goes to its deepest neighbor inside);
`P = Σ w f u_t` is the power of the force, to integrate over the frames for
its work; `L` is the energy that has left through an absorbing edge, counted
at the Gauss points of the tents' sides, each sharing its outflow over the
frames by the time cell it stands for. Then `Ek + Ep − E(0) − W + L` stays
within about 1e-4 of the largest energy (the lattice's own error; up to 5e-4
near a curved edge), or shows what the tents lose at a reentrant corner
(1.4e-2 at the L-shaped room's, free). The frames cost about 1.5 ns for each
point, phase and entry of the tables (`info.terms`: 187, and 112 for the
force, at degree 7; 359 and 300 at degree 9), which the plan counts in;
`info.msFrames` is the time they took.

---

## Testing

**Numerics under Node.** The numerical part of the toolkit runs without a
browser:

```js
global.window = undefined;
require("/home/user/math-tools/toolkit.js");
require("/home/user/math-tools/trefftz.js");   /* if needed */
require("/home/user/math-tools/trefftz2d.js"); /* if needed */
/* K is now a global: K.num, K.expr, K.trefftz */
```

Test the page's own solvers the same way (copy the functions into a test
script): against closed forms, against a second method, and for the order of
accuracy. Write the measured accuracies down; the notes and the checks quote
them.

**The page in a browser.** Serve the repository on port 8765:

```bash
cd /home/user/math-tools && python3 -m http.server 8765
```

(it may already be running: `curl -s -o /dev/null -w "%{http_code}" http://localhost:8765/heat.html`).
Then run the page check, which loads the page with analytics blocked, prints
the stats, checks and flags in the default state and after each example chip,
saves screenshots, and reports console errors and horizontal overflow on a
phone:

```bash
node /tmp/claude-0/s/983822711463/scratchpad/tools/pagecheck.js PAGE.html OUTDIR
```

It writes `desk.png`, `dark.png` and `mob.png` (full page) and `chipN.png`
(after each chip). Look at every screenshot: balance, spacing, color in both
themes, labels that collide or clip, legends that match the curves, numbers
that make sense. Drive the controls with Playwright too (type a formula, move
a slider, switch every segmented control, play an animation, drag on a
figure) and watch the console. A page is done when it has no console errors,
no overflow at 412 px, every check is honest in every example, and it looks
calm and finished in light and dark.

---

## Rules

- A page is one file, `PAGE.html` in the repository root. Do not change
  `site.*`, `toolkit.*`, `trefftz*.js`, other pages, the sitemap, or the
  catalog; report anything in them that needs fixing.
- Do not run the repository's injector scripts (`add_*.py`, `swap_nav.py`,
  `fix_nav.py` and the like). They are not idempotent and rewrite many files.
- No CDNs, no libraries, no new files besides the page; the toolkit is
  enough.
- No git operations on the shared checkout (no add, commit, stash, checkout
  or reset).
- Defaults and presets are original examples.

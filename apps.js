/* apps.js - keeps a tool's figures inside the first screen.
   On a wide screen, a figure that starts in the first screen but runs past the bottom of it
   is narrowed (its shape kept) until it ends at the fold. Pages size their own figures in
   different ways, so three cases are handled: figures scaled by CSS, figures sized by the
   page's script from the width of their box, and Plotly boxes with a fixed height. */
(function () {
  "use strict";
  if (!window.addEventListener || document.documentElement.classList.contains("embed")) return;
  var MIN = 280, PAD = 14, timer = null, busy = false, lastW = 0, lastH = 0;

  function figures() {
    var tool = document.querySelector(".a-tool");
    if (!tool) return [];
    return Array.prototype.filter.call(tool.querySelectorAll("canvas, svg, .js-plotly-plot"), function (el) {
      if (el.closest(".js-plotly-plot") && !el.classList.contains("js-plotly-plot")) return false;
      if (el.previousElementSibling && el.previousElementSibling.tagName === "CANVAS" && getComputedStyle(el).position === "absolute") return false;
      /* a figure with a second layer or pixel-placed axis labels over it keeps its drawn size */
      var box = el.parentElement;
      if (el.tagName === "CANVAS" && box && (box.querySelectorAll("canvas").length > 1 || box.querySelector('[id*="label"]'))) return false;
      var r = el.getBoundingClientRect();
      return r.width >= 200 && r.height >= 150;
    });
  }
  function clear() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-fit]"), function (el) {
      var kind = el.getAttribute("data-fit");
      if (kind === "h") el.style.height = el.getAttribute("data-fit-h") || "";
      else { el.style.maxWidth = ""; el.style.marginLeft = ""; el.style.marginRight = ""; }
      el.removeAttribute("data-fit"); el.removeAttribute("data-fit-h");
    });
  }
  function fit() {
    if (busy) return;
    busy = true;
    clear();
    var changed = false, vh = window.innerHeight;
    if (window.innerWidth >= 1000 && vh >= 520) {
      figures().forEach(function (el) {
        var r = el.getBoundingClientRect(), top = r.top + window.pageYOffset;
        if (top > vh - MIN || top + r.height <= vh) return;        /* below the first screen, or already inside it */
        var room = Math.max(MIN, vh - top - PAD);
        if (r.height <= room) return;
        if (el.classList.contains("js-plotly-plot")) {
          el.setAttribute("data-fit", "h"); el.setAttribute("data-fit-h", el.style.height || "");
          el.style.height = room + "px";
          try { if (window.Plotly && Plotly.Plots) Plotly.Plots.resize(el); } catch (e) {}
          return;
        }
        var w = Math.floor(room * r.width / r.height);
        /* a figure the page sizes in pixels follows its box; one scaled by CSS is narrowed itself */
        var own = el.tagName === "CANVAS" && /px/.test(el.style.width || "");
        var box = own ? el.parentElement : el;
        if (own) { var cs = getComputedStyle(box); w += Math.ceil(box.offsetWidth - box.clientWidth + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight)) + 4; changed = true; }
        box.setAttribute("data-fit", "w");
        box.style.maxWidth = w + "px"; box.style.marginLeft = "auto"; box.style.marginRight = "auto";
      });
    }
    lastW = window.innerWidth; lastH = vh;
    if (changed) { try { window.dispatchEvent(new Event("resize")); } catch (e) {} }
    setTimeout(function () { busy = false; }, 60);
  }
  function later(ms) { clearTimeout(timer); timer = setTimeout(fit, ms); }
  /* a panel opened by a button below the first screen is brought into view */
  document.addEventListener("click", function (e) {
    var b = e.target && e.target.closest ? e.target.closest("button[aria-controls]") : null;
    if (!b || !b.closest(".a-tool")) return;
    var id = b.getAttribute("aria-controls");
    setTimeout(function () {
      var panel = document.getElementById(id);
      if (!panel || b.getAttribute("aria-expanded") !== "true") return;
      var r = panel.getBoundingClientRect();
      if (r.height > 0 && (r.top > window.innerHeight - 120 || r.top < 0)) {
        var calm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
        panel.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
      }
    }, 80);
  });
  window.addEventListener("load", function () { later(350); });
  window.addEventListener("resize", function () {
    if (busy || (window.innerWidth === lastW && window.innerHeight === lastH)) return;
    later(200);
  });
})();

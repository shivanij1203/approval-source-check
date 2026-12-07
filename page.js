(function () {
  "use strict";
  var more = document.getElementById("more"), details = document.getElementById("details");
  function setOpen(open) {
    more.setAttribute("aria-expanded", String(open));
    details.classList.toggle("pending", !open);
    details.classList.toggle("in", open);
  }
  more.addEventListener("click", function () { setOpen(more.getAttribute("aria-expanded") !== "true"); });
  Array.prototype.forEach.call(document.querySelectorAll('a[href^="#"]'), function (a) {
    var target = document.getElementById(a.getAttribute("href").slice(1));
    if (!target || !details.contains(target)) return;
    a.addEventListener("click", function (e) {
      e.preventDefault();
      setOpen(true);
      target.setAttribute("tabindex", "-1");
      target.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
      target.focus({ preventScroll: true });
    });
  });

  function reduced() { return matchMedia("(prefers-reduced-motion: reduce)").matches; }

  /* Seconds chart. Hover or focus a dot to read it. On touch the first tap reads it and a second tap opens the PR. */
  var readout = document.getElementById("readout"), current = null;
  function show(dot) {
    if (current) current.classList.remove("on");
    current = dot;
    dot.classList.add("on");
    readout.textContent = dot.getAttribute("data-say") + " Click, or tap it again, to open the PR.";
  }
  Array.prototype.forEach.call(document.querySelectorAll(".secplot .dot"), function (dot) {
    dot.addEventListener("mouseenter", function () { show(dot); });
    dot.addEventListener("focus", function () { show(dot); });
    dot.addEventListener("touchend", function (e) {
      if (current === dot) return;
      e.preventDefault();
      show(dot);
    });
  });

  /* One dot per change searched. The confirmed ones light up in purple the first time the grid scrolls into view. */
  var grid = document.getElementById("dot-grid");
  if (grid && grid.getContext) drawGrid(grid);

  function drawGrid(canvas) {
    var total = Number(canvas.getAttribute("data-total")), hit = Number(canvas.getAttribute("data-hit"));
    var GRAY = "#838c9f", ACCENT = "#b369f0", RING = "#011c3a", PAD = 10, STAGGER_MS = 55, GROW_MS = 520;
    var hits = [], lit = reduced() ? 1e9 : -1, layer = null, size = null;

    /* Where the confirmed ones sit is for show only. They are kept 4 cells apart so none overlap. */
    function pickHits(n, k, cols) {
      var seed = 17, out = [];
      function rand() { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }
      function near(a, b) { return Math.abs(a % cols - b % cols) < 4 && Math.abs(Math.floor(a / cols) - Math.floor(b / cols)) < 4; }
      while (out.length < k) {
        var i = Math.floor(rand() * n);
        if (!out.some(function (j) { return near(i, j); })) out.push(i);
      }
      return out;
    }

    function layout() {
      /* The cell grows with the width, so wide screens get a taller grid with dots that are easy to spot. */
      var w = canvas.clientWidth, target = w < 600 ? 300 : 420;
      var cell = Math.max(4, Math.min(12, Math.floor(Math.sqrt((w - 2 * PAD) * target / total))));
      var cols = Math.floor((w - 2 * PAD) / cell);
      if (cols < 1) return false;
      var rows = Math.ceil(total / cols);
      var h = rows * cell + 2 * PAD, ratio = window.devicePixelRatio || 1;
      canvas.style.height = h + "px";
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      size = { w: w, h: h, cell: cell, cols: cols, ratio: ratio, left: (w - cols * cell) / 2 };
      hits = pickHits(total, hit, cols);
      layer = document.createElement("canvas");
      layer.width = canvas.width;
      layer.height = canvas.height;
      var g = layer.getContext("2d");
      g.scale(ratio, ratio);
      g.fillStyle = GRAY;
      for (var i = 0; i < total; i++) {
        var c = centre(i);
        g.beginPath();
        g.arc(c.x, c.y, cell * 0.34, 0, 2 * Math.PI);
        g.fill();
      }
      return true;
    }

    function centre(i) {
      return { x: size.left + (i % size.cols + 0.5) * size.cell, y: PAD + (Math.floor(i / size.cols) + 0.5) * size.cell };
    }

    function paint(elapsed) {
      /* A canvas with no size yet, for example mid-layout, is left until the next resize draws it. */
      if (!layer || !layer.width || !layer.height || !canvas.width || !canvas.height) return;
      var ctx = canvas.getContext("2d");
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(layer, 0, 0);
      ctx.scale(size.ratio, size.ratio);
      var full = Math.max(5, size.cell * 0.7);
      hits.forEach(function (i, n) {
        var share = elapsed < 0 ? 0 : Math.min(Math.max((elapsed - n * STAGGER_MS) / GROW_MS, 0), 1);
        if (!share) return;
        var ease = 1 - Math.pow(1 - share, 3), c = centre(i), r = size.cell * 0.34 + (full - size.cell * 0.34) * ease;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r + 2.5, 0, 2 * Math.PI);
        ctx.fillStyle = "#fff";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, 2 * Math.PI);
        ctx.globalAlpha = 0.35 + 0.65 * ease;
        ctx.fillStyle = ACCENT;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = RING;
        ctx.stroke();
        ctx.globalAlpha = 1;
      });
    }

    if (canvas.clientWidth) { start(); return; }
    /* Inside the closed details the canvas has no width yet. Draw it once it gets one. */
    var sized = new ResizeObserver(function () {
      if (!canvas.clientWidth) return;
      sized.disconnect();
      start();
    });
    sized.observe(canvas);

    function start() {
      layout();
      paint(lit);
      var width = canvas.clientWidth;
      window.addEventListener("resize", function () {
        if (!canvas.clientWidth || canvas.clientWidth === width) return;
        width = canvas.clientWidth;
        layout();
        paint(lit);
      });
      if (lit > 0) return;
      if (!("IntersectionObserver" in window)) { lit = 1e9; paint(lit); return; }
      var seen = new IntersectionObserver(function (entries) {
        if (!entries.some(function (e) { return e.isIntersecting; })) return;
        seen.disconnect();
        var begin = performance.now(), end = (hits.length - 1) * STAGGER_MS + GROW_MS;
        (function tick(now) {
          lit = now - begin;
          paint(lit);
          if (lit < end) requestAnimationFrame(tick); else { lit = 1e9; canvas.setAttribute("data-lit", "true"); }
        })(begin);
      }, { threshold: 0.4 });
      seen.observe(canvas);
    }
  }
})();

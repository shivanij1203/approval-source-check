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

  /* The funnel's bars grow and its numbers count up the first time it scrolls into view. */
  var funnel = document.querySelector(".funnel");
  if (funnel && "IntersectionObserver" in window && !reduced()) {
    var nums = funnel.querySelectorAll(".fnum");
    funnel.classList.add("wait");
    Array.prototype.forEach.call(nums, function (n) { n.textContent = "0"; });
    var seen = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      seen.disconnect();
      funnel.classList.remove("wait");
      var start = performance.now(), ms = 1100;
      (function tick(now) {
        var share = Math.min((now - start) / ms, 1), ease = 1 - Math.pow(1 - share, 3);
        Array.prototype.forEach.call(nums, function (n) {
          n.textContent = Math.round(Number(n.getAttribute("data-to")) * ease).toLocaleString("en-US");
        });
        if (share < 1) requestAnimationFrame(tick);
      })(start);
    }, { threshold: 0.5 });
    seen.observe(funnel);
  }

  /* A dot shows its case on hover or focus. On touch, the first tap shows it and the second opens the PR. */
  var readout = document.getElementById("readout"), picked = null, touch = false, wasPicked = false;
  function pick(dot) {
    if (picked) picked.classList.remove("on");
    picked = dot;
    dot.classList.add("on");
    readout.textContent = dot.getAttribute("data-say") + (touch ? " Tap it again to open the PR." : "");
  }
  Array.prototype.forEach.call(document.querySelectorAll(".dot"), function (dot) {
    dot.addEventListener("pointerdown", function (e) { touch = e.pointerType !== "mouse"; wasPicked = picked === dot; });
    dot.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") { touch = false; pick(dot); } });
    dot.addEventListener("focus", function () { pick(dot); });
    dot.addEventListener("click", function (e) {
      if (touch && !wasPicked) { e.preventDefault(); pick(dot); }
      wasPicked = picked === dot;
    });
  });
})();

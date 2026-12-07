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
})();

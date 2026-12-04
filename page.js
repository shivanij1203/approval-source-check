(function () {
  "use strict";
  var more = document.getElementById("more"), details = document.getElementById("details");
  more.addEventListener("click", function () {
    var open = more.getAttribute("aria-expanded") === "true";
    more.setAttribute("aria-expanded", String(!open));
    details.classList.toggle("pending", open);
    details.classList.toggle("in", !open);
  });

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

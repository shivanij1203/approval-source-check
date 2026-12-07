/* The visual story. The hero ticket plays once on load, the seconds chart drops its dots in, and the
   method chart fills in on scroll. With reduced motion everything shows its final state. */
(function () {
  "use strict";
  var HERO_HOLD_MS = 1000;
  var HERO_STEP_MS = 1200;
  var COUNT_MS = 1500;

  function reduced() { return matchMedia("(prefers-reduced-motion: reduce)").matches; }
  function wait(ms) { return new Promise(function (done) { setTimeout(done, ms); }); }

  function count(node, ms) {
    var to = Number(node.getAttribute("data-to")), start = performance.now();
    node.textContent = "0";
    return new Promise(function (done) {
      (function tick(now) {
        var share = Math.min((now - start) / ms, 1);
        node.textContent = Math.round(to * (1 - Math.pow(1 - share, 3))).toLocaleString("en-US");
        if (share < 1) requestAnimationFrame(tick); else done();
      })(start);
    });
  }

  /* Holds the element at step 0, then moves it through steps 1, 2 and on. Each step returns when to go on.
     Starting again stops a play that is still running. */
  function player(el, hold, steps) {
    var run = 0;
    return function play() {
      var mine = ++run;
      el.setAttribute("data-step", "0");
      return steps.reduce(function (chain, step, i) {
        return chain.then(function () {
          if (mine !== run) return null;
          el.setAttribute("data-step", String(i + 1));
          return step();
        });
      }, wait(hold));
    };
  }

  function watch(el, then) {
    if (!el) return;
    var seen = new IntersectionObserver(function (entries) {
      if (!entries.some(function (e) { return e.isIntersecting; })) return;
      seen.disconnect();
      then();
    }, { threshold: 0.35 });
    seen.observe(el);
  }

  var motion = !reduced() && "IntersectionObserver" in window;

  var heroDone = Promise.resolve();
  var ticket = document.getElementById("ticket"), replay = document.getElementById("replay");
  if (ticket && motion) {
    var big = ticket.querySelector(".big");
    var playTicket = player(ticket, HERO_HOLD_MS, [
      function () { return wait(HERO_STEP_MS); },
      function () { return count(big, COUNT_MS).then(function () { return wait(500); }); },
      function () { return wait(HERO_STEP_MS); },
      function () { return wait(0); }
    ]);
    heroDone = playTicket();
    replay.addEventListener("click", playTicket);
  } else if (replay) {
    replay.hidden = true;
  }

  if (motion) {
    /* The seconds chart drops its dots in from left to right, once the hero has finished. */
    var secfig = document.getElementById("seconds-chart");
    if (secfig) {
      secfig.classList.add("wait");
      watch(secfig, function () { heroDone.then(function () { secfig.classList.remove("wait"); }); });
    }
    Array.prototype.forEach.call(document.querySelectorAll(".methods-chart"), function (chart) {
      chart.classList.add("wait");
      watch(chart, function () { chart.classList.remove("wait"); });
    });
  }
})();

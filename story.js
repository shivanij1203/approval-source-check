/* The visual story. The hero ticket plays once on load, the case cards play when they scroll into view and
   again on tap, and the method chart fills in on scroll. With reduced motion everything shows its final state. */
(function () {
  "use strict";
  var HERO_HOLD_MS = 1800;
  var HERO_STEP_MS = 1200;
  var COUNT_MS = 1500;
  var CARD_HOLD_MS = 300;
  var CARD_STAGGER_MS = 300;
  var CARD_LEAD = 4;
  var CARD_GROUP = 6;
  var CARD_GROUP_GAP_MS = 450;
  var CARD_STEP_MS = 500;
  var CARD_COUNT_MS = 1000;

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

  /* The first few cards flip one at a time so the pattern is clear, then the rest flip in groups. */
  function cardDelay(i) {
    if (i < CARD_LEAD) return i * CARD_STAGGER_MS;
    return CARD_LEAD * CARD_STAGGER_MS + Math.floor((i - CARD_LEAD) / CARD_GROUP + 1) * CARD_GROUP_GAP_MS;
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

  var cards = Array.prototype.slice.call(document.querySelectorAll(".case"));
  var plays = cards.map(function (card) {
    var secs = card.querySelector(".csecs");
    return player(card, CARD_HOLD_MS, [
      function () { return count(secs, CARD_COUNT_MS); },
      function () { return wait(CARD_STEP_MS); },
      function () { return wait(0); }
    ]);
  });
  if (motion) {
    cards.forEach(function (card, i) {
      card.setAttribute("data-step", "0");
      card.querySelector("button").addEventListener("click", plays[i]);
    });
    /* The cards wait for the hero to finish, so only one thing moves at a time. */
    watch(document.getElementById("cases"), function () {
      heroDone.then(function () {
        cards.forEach(function (card, i) { wait(cardDelay(i)).then(plays[i]); });
      });
    });
    var chart = document.querySelector(".methods-chart");
    if (chart) {
      chart.classList.add("wait");
      watch(chart, function () { chart.classList.remove("wait"); });
    }
  }
})();

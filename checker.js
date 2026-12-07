/* The page side of the live check. Renders roles only, never account names, and masks names in
   workflow lines before showing them. A result is kept for an hour, so a repeat costs no requests. */
(function () {
  "use strict";
  var API = "https://api.github.com";
  var NEEDED = 8;
  var KEEP_MS = 60 * 60 * 1000;
  var COUNT_MS = 1500;
  var STEP_MS = 500;
  var CHECK_PATH = "<svg class=\"mark\" viewBox=\"0 0 20 20\" aria-hidden=\"true\"><path d=\"M5.5 10.5l3 3 6-7\" fill=\"none\" stroke=\"#011c3a\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>";
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var GENERIC = ["bot", "app", "ci", "cd", "github", "actions", "auto", "approve", "approver", "dev", "the",
    "token", "admin", "team", "review", "reviewer", "merge", "release"];

  var result = document.getElementById("result");
  var form = document.getElementById("check-form");
  var input = document.getElementById("pr-url");

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fail(kind, extra) { var e = new Error(kind); e.kind = kind; e.extra = extra; return e; }

  function api(path) {
    return fetch(API + path, { headers: { Accept: "application/vnd.github+json" } }).then(function (r) {
      if (r.ok) return r.json();
      if ((r.status === 403 || r.status === 429) && r.headers.get("x-ratelimit-remaining") === "0") {
        throw fail("limit", Number(r.headers.get("x-ratelimit-reset")));
      }
      var e = fail(r.status === 404 ? "missing" : "github"); e.status = r.status; throw e;
    }, function () { throw fail("network"); });
  }

  function raw(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw fail("github");
      return r.text();
    }, function () { throw fail("network"); });
  }

  function rateLeft() {
    return fetch(API + "/rate_limit").then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.resources ? j.resources.core : null; })
      .catch(function () { return null; });
  }

  function parseRef(text) {
    var m = /^\s*(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/pull\/(\d+)/.exec(text || "");
    return m ? { owner: m[1], repo: m[2], number: Number(m[3]) } : null;
  }

  function when(stamp) {
    var d = new Date(stamp), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + ", " + d.getUTCFullYear() + ", " +
      p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + " UTC";
  }

  function about(seconds) {
    if (seconds < 3600) return "";
    if (seconds < 2 * 86400) return "about " + Math.round(seconds / 3600) + " hours";
    return "about " + Math.round(seconds / 86400) + " days";
  }

  function beforeText(e) {
    if (!e) return "";
    return {
      label: "The author added the " + esc(e.text) + " label",
      comment: e.edited ? "The author edited a comment" : "The author commented",
      review: "The author left a review",
      request: "The author asked for review",
      ready: "The author marked it ready for review",
      opened: "The author opened the PR"
    }[e.kind];
  }

  var VERDICT = {
    author: function (v) { return "The author&rsquo;s " + { label: "label", comment: "comment", review: "review" }[v.before.kind] + " set off this approval."; },
    person: function () { return "Another account approved. None of this project&rsquo;s workflows made the approval."; },
    workflow: function () { return "A workflow made this approval. Someone other than the author started it."; },
    bot: function () { return "A bot approved. No person&rsquo;s decision is in the evidence."; }
  };

  /* Masks the author's and approvers' account names, parts of them, and any @handle. */
  function masker(ref, author, approvers) {
    var keep = (ref.owner + " " + ref.repo).toLowerCase().split(/[^a-z0-9]+/).concat(GENERIC);
    var parts = [];
    [author].concat(approvers).forEach(function (name) {
      String(name || "").replace(/\[bot\]$/, "").toLowerCase().split(/[^a-z]+/).forEach(function (p) {
        if (p.length >= 3 && keep.indexOf(p) < 0 && parts.indexOf(p) < 0) parts.push(p);
      });
    });
    function word(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
    return function (s) {
      s = s.replace(/(login\s*==\s*)(['"])[^'"]*\2/gi, "$1$2[account]$2");
      if (author) s = s.replace(new RegExp(word(author), "gi"), "[author]");
      approvers.forEach(function (a) { s = s.replace(new RegExp(word(a), "gi"), "[approving account]"); });
      s = s.replace(/(^|[^\w/.@-])@[A-Za-z0-9][A-Za-z0-9-]*(\[bot\])?/g, "$1@[account]");
      parts.forEach(function (p) { s = s.replace(new RegExp("(^|[^A-Za-z0-9])" + word(p) + "(?![a-z0-9])", "gi"), "$1[name]"); });
      return s;
    };
  }

  function findLine(lines, re, from, to) {
    for (var i = from || 0; i < (to === undefined ? lines.length : to); i++) if (re.test(lines[i])) return i;
    return -1;
  }

  /* Line numbers (0-based) of the trigger and the approving step, as two ranges. */
  function excerpt(text, step, kind) {
    var lines = text.split("\n"), picked = [];
    var on = findLine(lines, /^["']?(on|true)["']?\s*:/);
    var trig = [];
    if (on >= 0) {
      var end = findLine(lines, /^\S/, on + 1);
      var key = { label: /^\s+(pull_request|pull_request_target)\s*:/, comment: /^\s+issue_comment\s*:/,
        review: /^\s+pull_request_review\s*:/ }[kind];
      var k = key ? findLine(lines, key, on + 1, end < 0 ? lines.length : end) : -1;
      trig.push(on);
      if (k >= 0) {
        trig.push(k);
        var types = findLine(lines, /types\s*:/, k + 1, Math.min(k + 4, lines.length));
        if (types >= 0) trig.push(types);
      }
      if (kind === "label") {
        var cond = findLine(lines, /label\.name\s*==/);
        if (cond >= 0) trig.push(cond);
      }
    }
    var name = step.step.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    var start = findLine(lines, new RegExp("name:\\s*[\"']?" + name + "[\"']?\\s*$"));
    if (start < 0) start = findLine(lines, new RegExp("uses:\\s*[\"']?" + name));
    var stepLines = [];
    if (start >= 0) {
      while (start > 0 && !/^\s*-\s/.test(lines[start])) start--;
      var dash = lines[start].indexOf("-"), stop = lines.length;
      for (var i = start + 1; i < lines.length; i++) {
        if (lines[i].trim() && /^\s*/.exec(lines[i])[0].length <= dash) { stop = i; break; }
      }
      stepLines.push(start);
      var uses = findLine(lines, /^\s*-?\s*uses\s*:/, start, stop);
      if (uses >= 0) stepLines.push(uses);
      var tok = findLine(lines, new RegExp("secrets\\." + step.secret + "\\b"), start, stop);
      if (tok >= 0) stepLines.push(tok);
      var appr = findLine(lines, /['"]APPROVE['"]|--approve\b|\s-a\b/, start, stop);
      if (appr >= 0) stepLines.push(appr);
    }
    function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }).sort(function (a, b) { return a - b; }); }
    trig = uniq(trig); stepLines = uniq(stepLines);
    picked = uniq(trig.concat(stepLines));
    return { lines: lines, picked: picked, trig: trig, step: stepLines };
  }

  function blob(ref, sha, path, range) {
    return "https://github.com/" + ref.owner + "/" + ref.repo + "/blob/" + sha + "/" + path +
      (range.length ? "#L" + (range[0] + 1) + (range.length > 1 ? "-L" + (range[range.length - 1] + 1) : "") : "");
  }

  function howItHappened(v, mask) {
    var out = v.out, ref = out.ref;
    if (v.kind === "person" || v.kind === "bot") {
      var none = out.workflows.length
        ? "This project has a workflow that approves with a stored token, but none of its runs made this approval."
        : "No workflow in this project approves with a stored token.";
      return "<h2 class=\"how\">How it happened</h2><p>" + none + "</p>";
    }
    var wf = v.workflow, step = wf.steps[0];
    var kind = v.before && v.kind === "author" ? v.before.kind : "";
    var ex = excerpt(wf.text, step, kind);
    var rows = ex.picked.map(function (n, i) {
      var gap = i && n !== ex.picked[i - 1] + 1 ? "<div class=\"skip\" aria-hidden=\"true\"></div>" : "";
      return gap + "<div class=\"ln\"><span class=\"n\">" + (n + 1) + "</span><code>" + esc(mask(ex.lines[n])) + "</code></div>";
    }).join("");
    var path = esc(mask(wf.path));
    return "<h2 class=\"how\">How it happened</h2>" +
      "<p>The workflow " + path + " approves with a stored token. These are its lines at the merge commit.</p>" +
      "<div class=\"code\">" + rows + "</div>" +
      "<div class=\"links\">" +
      (ex.trig.length ? "<a class=\"go\" href=\"" + esc(blob(ref, out.sha, wf.path, ex.trig)) + "\">The trigger on GitHub</a>" : "") +
      (ex.step.length ? "<a class=\"go\" href=\"" + esc(blob(ref, out.sha, wf.path, ex.step)) + "\">The approve step on GitHub</a>" : "") +
      "<a class=\"go\" href=\"" + esc(v.run.url) + "\">The run that approved</a></div>";
  }

  function render(v) {
    var out = v.out, ref = out.ref;
    var prLink = "<a href=\"https://github.com/" + esc(ref.owner) + "/" + esc(ref.repo) + "/pull/" + ref.number + "\">PR #" +
      ref.number + " in " + esc(ref.owner) + "/" + esc(ref.repo) + "</a>";
    if (v.kind === "none") {
      return "<p class=\"which\">" + prLink + "</p><p class=\"verdict\">This PR has no approval from another account, so there is nothing to check.</p>";
    }
    var mask = masker(ref, out.pr.user && out.pr.user.login, out.approvals.map(function (a) { return a.login; }));
    var seconds = v.before ? Math.round((Date.parse(v.approval.at) - Date.parse(v.before.at)) / 1000) : null;
    var tl = "<ol class=\"tl\">" +
      (v.before ? "<li><span class=\"what\">" + beforeText(v.before) + "</span><span class=\"when\">" + when(v.before.at) + "</span></li>" : "") +
      (seconds !== null ? "<li class=\"gap\"><span class=\"secs\" aria-hidden=\"true\" data-to=\"" + seconds + "\">" +
        seconds.toLocaleString("en-US") + "</span><span class=\"vh\">" + seconds.toLocaleString("en-US") + "</span> " +
        (seconds === 1 ? "second" : "seconds") + (about(seconds) ? " <span class=\"about\">" + about(seconds) + "</span>" : "") + "</li>" : "") +
      "<li><span class=\"what\">The approving account approved</span><span class=\"when\">" + when(v.approval.at) + "</span></li>" +
      "<li class=\"ok\">" + CHECK_PATH + "<span class=\"what\">Standard check &ldquo;someone other than the author approved&rdquo; passes</span></li></ol>";
    return "<p class=\"which\">" + prLink + "</p>" + tl +
      "<p class=\"verdict\">" + VERDICT[v.kind](v) + "</p><div class=\"after\">" + howItHappened(v, mask) + "</div>";
  }

  function message(e) {
    if (e.kind === "limit") {
      var at = e.extra ? new Date(e.extra * 1000) : null;
      var time = at ? (at.getHours() < 10 ? "0" : "") + at.getHours() + ":" + (at.getMinutes() < 10 ? "0" : "") + at.getMinutes() : "";
      return "GitHub allows 60 requests an hour from one address without signing in, and they are used up." +
        (time ? " Try again after " + time + "." : " Try again in an hour.");
    }
    if (e.kind === "missing") return "That pull request is private or does not exist.";
    if (e.kind === "network") return "GitHub did not answer. Check your connection and try again.";
    if (e.kind === "link") return "That is not a pull request link. It should look like github.com/owner/repo/pull/123.";
    return "GitHub returned an error. Try again in a minute.";
  }

  function saved(key) {
    try {
      var s = JSON.parse(localStorage.getItem(key) || "null");
      return s && Date.now() - s.at < KEEP_MS ? s.html : null;
    } catch (e) { return null; }
  }

  function save(key, html) {
    try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), html: html })); } catch (e) { /* storage full or off */ }
  }

  /* Marks the result as shown and tells the page which PR it was, so the case view can point to it. */
  function finished() {
    result.setAttribute("data-played", "true");
    var link = result.querySelector(".which a");
    if (link) document.dispatchEvent(new CustomEvent("pr-checked", { detail: { url: link.href } }));
  }

  /* Shows the timeline rows one after another. Every gap counts up in about 1.5 seconds. */
  function play(mine) {
    var rows = result.querySelectorAll(".tl > li");
    if (!rows.length || matchMedia("(prefers-reduced-motion: reduce)").matches) { finished(); return; }
    result.setAttribute("data-played", "false");
    var steps = Array.prototype.slice.call(rows).concat(Array.prototype.slice.call(result.querySelectorAll(".verdict, .after")));
    steps.forEach(function (el) { el.classList.add("step", "wait"); });
    var secs = result.querySelector(".secs"), i = 0;
    function live() { return mine === current; }
    function next() {
      if (!live()) return;
      if (i >= steps.length) { finished(); return; }
      var el = steps[i++];
      el.classList.remove("wait");
      if (secs && el.contains(secs)) { count(secs, next); return; }
      setTimeout(next, el.classList.contains("verdict") ? STEP_MS / 2 : STEP_MS);
    }
    function count(node, done) {
      var to = Number(node.getAttribute("data-to")), start = performance.now();
      node.textContent = "0";
      function tick(now) {
        if (!live()) return;
        var share = Math.min((now - start) / COUNT_MS, 1);
        var shown = Math.round(to * (1 - Math.pow(1 - share, 3)));
        node.textContent = shown.toLocaleString("en-US");
        if (share < 1) requestAnimationFrame(tick); else { node.textContent = to.toLocaleString("en-US"); setTimeout(done, STEP_MS / 2); }
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(function () { setTimeout(next, 120); });
  }

  var current = 0;
  function run(text, scroll) {
    var ref = parseRef(text), mine = ++current;
    function show(html, busy) {
      if (mine !== current) return;
      result.innerHTML = html;
      result.setAttribute("aria-busy", busy ? "true" : "false");
      if (!busy) play(mine);
      if (scroll) result.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    if (!ref) { show("<p class=\"msg\">" + message({ kind: "link" }) + "</p>"); return Promise.resolve(); }
    var key = "approval-check-v2:" + ref.owner.toLowerCase() + "/" + ref.repo.toLowerCase() + "#" + ref.number;
    var hit = saved(key);
    if (hit) { show(hit); return Promise.resolve(); }
    show("<p class=\"msg\">Checking PR #" + ref.number + " in " + esc(ref.owner) + "/" + esc(ref.repo) + " on GitHub.</p>", true);
    return rateLeft().then(function (core) {
      if (core && core.remaining < NEEDED) throw fail("limit", core.reset);
      return window.ApprovalCheck.check(ref, api, raw);
    }).then(function (v) {
      var html = render(v);
      save(key, html);
      show(html);
    }).catch(function (e) {
      show("<p class=\"msg\">" + message(e.kind ? e : { kind: "github" }) + "</p>");
    });
  }

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    run(input.value, true);
  });
  Array.prototype.forEach.call(document.querySelectorAll("[data-pr]"), function (b) {
    b.addEventListener("click", function (e) {
      e.preventDefault();
      input.value = b.getAttribute("data-pr");
      run(input.value, true);
    });
  });
  if (result.getAttribute("data-pr")) run(result.getAttribute("data-pr"), false);
})();

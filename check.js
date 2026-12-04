/* The live check, ported from the repo's Python: workflows.py finds steps that approve with a
   stored token, matching.py ties an approval to the run and step that made it, and
   selftrigger.py asks whether the author's own event started that run. The fourth check,
   which accounts approve like a token, needs every approval in the repo and stays in the repo.
   Runs in the browser and in Node. Fetching is passed in, so both use the same steps. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./vendor/js-yaml.min.js"));
  else root.ApprovalCheck = factory(root.jsyaml);
})(this, function (yaml) {
  "use strict";

  var APPROVE_ACTION = /(auto-?approve|approve-pull-request|approve-pr\b|pr-approve)/i;
  var GH_CLI_APPROVE = /gh\s+pr\s+review\b[^\n]*(--approve|\s-a\b)/i;
  var API_APPROVE = /(\/reviews\b[\s\S]*APPROVE|createReview[\s\S]*['"]APPROVE['"])/;
  var SECRET_REF = /\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/;
  var TOKEN_INPUTS = ["github-token", "github_token", "token", "GITHUB_TOKEN", "repo-token"];
  var TOKEN_ENV = ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "TOKEN"];
  var EVENT_KIND = { issue_comment: "comment", pull_request_review_comment: "comment",
    pull_request_review: "review", pull_request: "label", pull_request_target: "label" };
  var BEFORE_RUN = 30 * 60 * 1000, AFTER_RUN = 5 * 1000, LATE = 30 * 1000;
  var RUN_SEARCH = 2 * 60 * 60 * 1000;

  function dict(v) { return v && typeof v === "object" && !Array.isArray(v) ? v : {}; }
  function t(stamp) { return Date.parse(stamp); }

  function approvalKind(step) {
    var uses = String(step.uses || ""), script = String(dict(step["with"]).script || ""), run = String(step.run || "");
    if (APPROVE_ACTION.test(uses)) return "action";
    if (uses.indexOf("github-script") >= 0 && API_APPROVE.test(script)) return "github-script";
    if (GH_CLI_APPROVE.test(run)) return "gh-cli";
    if (API_APPROVE.test(run)) return "api";
    return null;
  }

  function tokenFrom(mapping, keys) {
    for (var i = 0; i < keys.length; i++) if (mapping[keys[i]]) return String(mapping[keys[i]]);
    return null;
  }

  function tokenSource(step, kind, jobEnv, workflowEnv) {
    if (kind === "action" || kind === "github-script") {
      var found = tokenFrom(dict(step["with"]), TOKEN_INPUTS);
      if (found) return found;
    }
    var envs = [dict(step.env), jobEnv, workflowEnv];
    for (var i = 0; i < envs.length; i++) {
      var f = tokenFrom(envs[i], TOKEN_ENV);
      if (f) return f;
    }
    return "github.token (default)";
  }

  function parse(text) {
    try { return dict(yaml.load(text)); } catch (e) { return {}; }
  }

  /* Steps that approve with a stored secret other than the built-in token. */
  function personalTokenSteps(text) {
    var doc = parse(text), found = [], jobs = dict(doc.jobs), workflowEnv = dict(doc.env);
    Object.keys(jobs).forEach(function (jobName) {
      var job = dict(jobs[jobName]), steps = Array.isArray(job.steps) ? job.steps : [];
      steps.forEach(function (raw, i) {
        var step = dict(raw), kind = approvalKind(step);
        if (!kind) return;
        var m = SECRET_REF.exec(tokenSource(step, kind, dict(job.env), workflowEnv));
        if (m && m[1] !== "GITHUB_TOKEN") {
          found.push({ job: jobName, step: String(step.name || step.uses || "step " + (i + 1)),
            uses: String(step.uses || ""), how: kind, secret: m[1] });
        }
      });
    });
    return found;
  }

  /* 'comment', 'review' and 'label' for the triggers a person can fire on a pull request. */
  function personTriggers(text) {
    var doc = parse(text), raw = doc.on !== undefined ? doc.on : doc["true"], events = {};
    if (typeof raw === "string") events[raw] = null;
    else if (Array.isArray(raw)) raw.forEach(function (n) { events[n] = null; });
    else events = dict(raw);
    var found = [];
    Object.keys(events).forEach(function (name) {
      var types = dict(events[name]).types;
      types = typeof types === "string" ? [types] : types || [];
      if (name === "issue_comment" || name === "pull_request_review_comment") found.push("comment");
      else if (name === "pull_request_review") found.push("review");
      else if ((name === "pull_request" || name === "pull_request_target") && types.indexOf("labeled") >= 0) found.push("label");
    });
    return found.filter(function (k, i) { return found.indexOf(k) === i; });
  }

  function login(user) { return user && user.login ? user.login : null; }

  /* Approvals by someone other than the author, given before merge. */
  function approvalsBeforeMerge(pr, timeline) {
    var author = login(pr.user), merged = pr.merged_at ? t(pr.merged_at) : Infinity;
    return timeline.filter(function (e) {
      return e.event === "reviewed" && String(e.state).toLowerCase() === "approved" && login(e.user)
        && login(e.user) !== author && t(e.submitted_at) <= merged;
    }).map(function (e) {
      var who = login(e.user);
      return { login: who, at: e.submitted_at, isBot: (e.user.type === "Bot") || /\[bot\]$/.test(who) };
    });
  }

  /* The author's own events: label, comment (an edit counts again) and review, which can start a
     workflow, plus review requests and ready-for-review, shown for timing only. */
  function authorEvents(pr, timeline) {
    var author = login(pr.user), out = [];
    timeline.forEach(function (e) {
      var actor = login(e.actor) || login(e.user);
      if (!author || actor !== author) return;
      if (e.event === "labeled") out.push({ kind: "label", at: e.created_at, text: e.label ? e.label.name : "" });
      else if (e.event === "commented") {
        out.push({ kind: "comment", at: e.created_at });
        if (e.updated_at && e.updated_at !== e.created_at) out.push({ kind: "comment", at: e.updated_at, edited: true });
      } else if (e.event === "reviewed") out.push({ kind: "review", at: e.submitted_at });
      else if (e.event === "review_requested") out.push({ kind: "request", at: e.created_at });
      else if (e.event === "ready_for_review") out.push({ kind: "ready", at: e.created_at });
    });
    out.push({ kind: "opened", at: pr.created_at });
    return out.filter(function (e) { return e.at; });
  }

  function toRun(raw, path) {
    return { id: raw.id, path: path, event: raw.event, started: raw.run_started_at || raw.created_at,
      updated: raw.updated_at, headBranch: raw.head_branch, headSha: raw.head_sha, url: raw.html_url,
      prNumbers: (raw.pull_requests || []).map(function (p) { return p.number; }),
      actor: login(raw.triggering_actor) || login(raw.actor) };
  }

  function link(run, pr) {
    if (run.prNumbers.indexOf(pr.number) >= 0) return "pr";
    if (run.headSha && run.headSha === pr.head.sha) return "sha";
    if (run.prNumbers.length) return null;
    if (run.headBranch && run.headBranch === pr.head.ref) return "branch";
    return "time";
  }

  function holds(at, start, end) {
    return start && end && t(start) <= t(at) && t(at) <= t(end) + LATE;
  }

  function matchingRun(approval, pr, runs) {
    var timed = runs.filter(function (r) { return link(r, pr) && holds(approval.at, r.started, r.updated); });
    timed.sort(function (a, b) {
      var ka = link(a, pr) === "time", kb = link(b, pr) === "time";
      if (ka !== kb) return ka ? 1 : -1;
      return Math.abs(t(approval.at) - t(a.started)) - Math.abs(t(approval.at) - t(b.started));
    });
    return timed[0] || null;
  }

  function stepHolds(approval, jobs, stepNames) {
    return (jobs || []).some(function (job) {
      return (job.steps || []).some(function (s) {
        var name = s.name || "";
        var named = stepNames.some(function (n) { return n && (name.indexOf(n) >= 0 || n.indexOf(name) >= 0); })
          || name.toLowerCase().indexOf("approv") >= 0;
        return named && holds(approval.at, s.started_at, s.completed_at);
      });
    });
  }

  function triggeringEvent(author, run, events) {
    var kind = EVENT_KIND[run.event];
    if (!author || !kind || run.actor !== author) return null;
    var start = t(run.started), best = null;
    events.forEach(function (e) {
      if (e.kind === kind && t(e.at) >= start - BEFORE_RUN && t(e.at) <= start + AFTER_RUN && (!best || t(e.at) > t(best.at))) best = e;
    });
    return best;
  }

  function lastBefore(events, at) {
    var best = null;
    events.forEach(function (e) { if (t(e.at) <= t(at) && (!best || t(e.at) > t(best.at))) best = e; });
    return best;
  }

  function encodePath(path) { return path.split("/").map(encodeURIComponent).join("/"); }

  /* Check one pull request. api(path) returns parsed JSON from api.github.com; raw(url) returns text.
     Both throw on errors, which the caller turns into a plain message. */
  function check(ref, api, raw) {
    var base = "/repos/" + ref.owner + "/" + ref.repo, out = { ref: ref };
    return api(base + "/pulls/" + ref.number).then(function (pr) {
      out.pr = pr;
      out.sha = pr.merge_commit_sha && pr.merged_at ? pr.merge_commit_sha : pr.base.sha;
      return timelinePages(api, base + "/issues/" + ref.number + "/timeline", 1, []);
    }).then(function (timeline) {
      out.approvals = approvalsBeforeMerge(out.pr, timeline);
      out.events = authorEvents(out.pr, timeline);
      if (!out.approvals.length) return null;
      return api(base + "/contents/.github/workflows?ref=" + out.sha).catch(function (e) {
        if (e.status === 404) return [];
        throw e;
      });
    }).then(function (listing) {
      if (!listing) return null;
      var files = (Array.isArray(listing) ? listing : []).filter(function (f) { return /\.ya?ml$/.test(f.name) && f.download_url; });
      return Promise.all(files.map(function (f) {
        return raw(f.download_url).then(function (text) {
          return { name: f.name, path: f.path, text: text, steps: personalTokenSteps(text), triggers: personTriggers(text) };
        });
      }));
    }).then(function (workflows) {
      out.workflows = (workflows || []).filter(function (w) { return w.steps.length; });
      if (!out.workflows.length) return [];
      var ats = out.approvals.map(function (a) { return t(a.at); });
      var from = new Date(Math.min.apply(null, ats) - RUN_SEARCH).toISOString().slice(0, 19) + "Z";
      var to = new Date(Math.max.apply(null, ats)).toISOString().slice(0, 19) + "Z";
      return Promise.all(out.workflows.map(function (w) {
        return api(base + "/actions/workflows/" + encodeURIComponent(w.name) + "/runs?per_page=100&created=" + from + ".." + to)
          .then(function (r) { return (r.workflow_runs || []).map(function (x) { return toRun(x, w.path); }); })
          .catch(function (e) { if (e.status === 404) return []; throw e; });
      }));
    }).then(function (runLists) {
      out.runs = [].concat.apply([], runLists || []);
      if (!out.approvals.length) return out;
      out.matched = out.approvals.map(function (a) { return { approval: a, run: matchingRun(a, out.pr, out.runs) }; });
      var inRuns = out.matched.filter(function (m) { return m.run; });
      return Promise.all(inRuns.map(function (m) {
        return api(base + "/actions/runs/" + m.run.id + "/jobs?per_page=100").then(function (j) {
          var wf = out.workflows.filter(function (w) { return w.path === m.run.path; })[0];
          m.stepHeld = stepHolds(m.approval, j.jobs, wf.steps.map(function (s) { return s.step; }));
          m.trigger = m.stepHeld ? triggeringEvent(login(out.pr.user), m.run, out.events) : null;
          m.workflow = wf;
        });
      })).then(function () { return out; });
    }).then(function () { return decide(out); });
  }

  function timelinePages(api, path, page, acc) {
    return api(path + "?per_page=100&page=" + page).then(function (items) {
      acc = acc.concat(items || []);
      return items && items.length === 100 && page < 5 ? timelinePages(api, path, page + 1, acc) : acc;
    });
  }

  /* The verdict. Exception only when every approval before merge was made inside an approval step
     of a stored-token workflow whose run the author's own event started, as in the repo. */
  function decide(out) {
    if (!out.approvals.length) return { kind: "none", out: out };
    var all = out.matched, shown;
    if (all.every(function (m) { return m.run && m.stepHeld && m.trigger; })) {
      shown = all[all.length - 1];
      return { kind: "author", call: "Exception", approval: shown.approval, before: shown.trigger,
        run: shown.run, workflow: shown.workflow, out: out };
    }
    if (all.every(function (m) { return m.run && m.stepHeld; })) {
      shown = all[all.length - 1];
      return { kind: "workflow", call: "Missing evidence", approval: shown.approval,
        before: lastBefore(out.events, shown.approval.at), run: shown.run, workflow: shown.workflow, out: out };
    }
    var people = all.filter(function (m) { return !(m.run && m.stepHeld); });
    if (people.every(function (m) { return m.approval.isBot; })) {
      return { kind: "bot", call: "Missing evidence", approval: people[0].approval,
        before: lastBefore(out.events, people[0].approval.at), out: out };
    }
    shown = people.filter(function (m) { return !m.approval.isBot; })[0];
    return { kind: "person", call: "Pass", approval: shown.approval,
      before: lastBefore(out.events, shown.approval.at), out: out };
  }

  return { check: check, personalTokenSteps: personalTokenSteps, personTriggers: personTriggers, encodePath: encodePath };
});

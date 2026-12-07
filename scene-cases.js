/* Scene 2. One particle per case, 87 in all, from the case data the build wrote into the page.
   The time axis is log seconds from the author's action to the approval; cases with no timing sit in their own
   column at the end. Each lane is author-triggered, real reviews or config changes. A tab lifts the cases its method flags.
   Wide stages run time left to right with the lanes in depth. Narrow stages run time top to bottom with the lanes as
   columns, and a flagged case steps out to the right of its column. */
import { makeStage, makeTip, reduced, ease } from "./stage.js";

const LIFT_MS = 600, R = 0.075, GAP = 0.17;
const LANES = ["E", "R", "C"], LANE_HALF = 0.52;
const DECADE = 1.5, T0 = -5.6, NO_TIME = 4.15;    // 10**0 s at T0, 10**6 s at T0 + 6 decades
const T_MIN = T0 - 0.25, T_MAX = NO_TIME + 4 * GAP + 0.35;
const WIDE = { laneZ: { E: 2.1, R: 0, C: -2.1 }, lift: 0.38, gutter: 236, right: 52, tilt: 0.62, bottom: 44 };
const NARROW = { laneX: { E: -2.2, R: 0.1, C: 2.4 }, lift: 0.62, left: 56, top: 70 };
const TICKS = [[1, "1 s"], [10, "10 s"], [60, "1 min"], [3600, "1 h"], [86400, "1 day"], [864000, "10 days"]];
const COLOR = { rest: 0xb3bccb, E: 0xb369f0, R: 0xb4401f, C: 0x47495b, ring: 0x011c3a, line: 0xe2e7ee };
const AUTO_STEP_MS = 1800;

const tOf = (s) => T0 + Math.log10(Math.max(s, 1)) * DECADE;

/* Each case gets a place along the time axis (t) and across its lane (o). Timed cases keep their time and spread
   across the lane to avoid overlaps, nudging later in time only when the lane is full there. */
function placeCases(cases) {
  const spots = new Map();
  for (const lane of LANES) {
    const timed = cases.filter((c) => c.lane === lane && c.s !== null).sort((a, b) => a.s - b.s);
    const placed = [];
    for (const c of timed) {
      const t0 = tOf(c.s);
      let t = t0, o = 0, found = false;
      for (let shift = 0; shift < 12 && !found; shift++) {
        t = t0 + shift * GAP * 0.5;
        for (let k = 0; k < 13 && !found; k++) {
          o = Math.ceil(k / 2) * GAP * (k % 2 ? 1 : -1);
          if (Math.abs(o) > LANE_HALF) break;
          found = placed.every((q) => (q.t - t) ** 2 + (q.o - o) ** 2 >= GAP * GAP * 0.98);
        }
      }
      placed.push({ t, o });
      spots.set(c.id, { lane, t, o });
    }
    const untimed = cases.filter((c) => c.lane === lane && c.s === null);
    const across = Math.floor((2 * LANE_HALF) / GAP) + 1;
    untimed.forEach((c, i) => {
      spots.set(c.id, { lane, t: NO_TIME + Math.floor(i / across) * GAP, o: -LANE_HALF + (i % across) * GAP });
    });
  }
  return spots;
}

export function casesScene(THREE, host, data) {
  const cases = data.cases, n = cases.length;
  const tabs = Array.from(document.querySelectorAll(".tabs .tab"));
  const line = document.getElementById("tab-line");
  const tip = makeTip(host.querySelector(".tip"), host);
  const ticksBox = host.querySelector(".ticks");
  const laneEls = Array.from(host.querySelectorAll(".lane"));
  const spots = placeCases(cases);

  /* Whether a method flags a case: an author-triggered case when it says exception, any other case when it does not pass. */
  const flags = (c, m) => (c.lane === "E" ? c.calls[m] === "Exception" : c.calls[m] !== "Pass");
  const counts = data.methods.map((_, m) => [
    cases.filter((c) => c.lane === "E" && flags(c, m)).length,
    cases.filter((c) => c.lane === "R" && flags(c, m)).length,
  ]);
  if (counts.some((c, m) => c[0] !== data.counts[m][0] || c[1] !== data.counts[m][1])) {
    throw new Error("scene 2 counts differ from the build's counts");
  }
  const nE = cases.filter((c) => c.lane === "E").length, nR = cases.filter((c) => c.lane === "R").length;

  const state = cases.map(() => ({ k: 0, from: 0, to: 0, col: new THREE.Color(COLOR.rest), fromCol: new THREE.Color(), toCol: new THREE.Color(COLOR.rest) }));
  let tab = 0, anim = null, hover = -1, pinned = -1, autoplay = null, seen = false, wide = true, mesh = null;

  const stage = makeStage(THREE, host, { fov: 16, maxYaw: 0.32, maxPitch: 0.12, layout, tick, afterRender: place, onVisible, onInteract: stopAuto });
  const { root } = stage;
  const pos = new THREE.Vector3();

  /* Where a case sits now. k runs from 0 (in its lane) to 1 (lifted out of it). */
  function at(t, o, lane, k, out) {
    if (wide) return out.set(t, k * WIDE.lift, WIDE.laneZ[lane] + o);
    return out.set(NARROW.laneX[lane] + o + k * NARROW.lift, -t, 0);
  }
  const where = (i) => { const sp = spots.get(cases[i].id); return at(sp.t, sp.o, sp.lane, state[i].k, pos); };

  /* Lane floors, tick lines across the lanes and the line before the no-timing column, for each orientation. */
  function guides(isWide) {
    const segs = [], a = new THREE.Vector3(), b = new THREE.Vector3(), keep = wide;
    wide = isWide;
    const drop = isWide ? R : 0;
    const push = (t1, o1, lane1, t2, o2, lane2) => { at(t1, o1, lane1, 0, a); at(t2, o2, lane2, 0, b); segs.push(a.x, a.y - drop, a.z, b.x, b.y - drop, b.z); };
    for (const lane of LANES) push(T_MIN, 0, lane, NO_TIME - 0.45, 0, lane);
    const edge = isWide ? 0.3 : 0.25;
    const front = isWide ? LANE_HALF + edge : -LANE_HALF - edge, back = isWide ? -LANE_HALF - edge : LANE_HALF + NARROW.lift + edge;
    for (const t of TICKS.map(([s]) => tOf(s)).concat([NO_TIME - 0.45])) push(t, front, "E", t, back, "C");
    wide = keep;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(segs, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: COLOR.line }));
  }
  const wideGuides = guides(true), narrowGuides = guides(false);
  root.add(wideGuides, narrowGuides);

  mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(R, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }), n);
  root.add(mesh);
  const ring = new THREE.Mesh(new THREE.RingGeometry(R * 1.45, R * 1.8, 32), new THREE.MeshBasicMaterial({ color: COLOR.ring }));
  ring.visible = false;
  root.add(ring);

  const m4 = new THREE.Matrix4();
  function write() {
    for (let i = 0; i < n; i++) {
      mesh.setMatrixAt(i, m4.makeTranslation(where(i)));
      mesh.setColorAt(i, state[i].col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    const show = pinned >= 0 ? pinned : hover;
    ring.visible = show >= 0;
    if (show >= 0) { ring.position.copy(where(show)); ring.quaternion.copy(stage.camera.quaternion); }
  }

  /* Wide: frame the time axis with a gutter on the left for the lane names, seen from in front and above.
     Narrow: frame the time axis top to bottom, with room on the left for the ticks and above for the lane names. */
  function layout(size, camera) {
    wide = size.w >= 900;
    host.classList.toggle("narrow", !wide);
    wideGuides.visible = wide;
    narrowGuides.visible = !wide;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    if (wide) {
      const right = WIDE.right, upp = (T_MAX - T_MIN) / Math.max(size.w - WIDE.gutter - right, 100);
      const halfH = Math.max((size.h * upp) / 2, 2.1), dist = halfH / tan;
      const cx = (T_MIN + T_MAX) / 2 - ((WIDE.gutter - right) / 2) * upp;
      const cy = 0.25 - (WIDE.bottom * upp) / Math.cos(WIDE.tilt);   // keep the tick row clear of the bar below
      camera.position.set(cx, cy + Math.sin(WIDE.tilt) * dist, Math.cos(WIDE.tilt) * dist);
      camera.lookAt(cx, cy, 0);
    } else {
      const xMin = NARROW.laneX.E - LANE_HALF - 0.2, xMax = NARROW.laneX.C + LANE_HALF + NARROW.lift + 0.2;
      const upp = Math.max((xMax - xMin) / Math.max(size.w - NARROW.left - 8, 100), (T_MAX - T_MIN) / Math.max(size.h - NARROW.top - 16, 100));
      const dist = ((size.h * upp) / 2) / tan;
      const cx = (xMin + xMax) / 2 - ((NARROW.left - 8) / 2) * upp;
      const cy = -(T_MIN + T_MAX) / 2 + ((NARROW.top - 16) / 2) * upp;
      camera.position.set(cx, cy, dist);
      camera.lookAt(cx, cy, 0);
    }
    write();
  }

  function select(m, animate) {
    tab = m;
    tabs.forEach((t, i) => { t.setAttribute("aria-selected", String(i === m)); t.tabIndex = i === m ? 0 : -1; });
    line.textContent = `Caught ${counts[m][0]} of ${nE}. Flagged ${counts[m][1]} of ${nR} real reviews.`;
    host.dataset.tab = String(m);
    host.dataset.lifted = String(cases.filter((c) => flags(c, m)).length);
    cases.forEach((c, i) => {
      const s = state[i], up = flags(c, m);
      s.from = s.k; s.to = up ? 1 : 0;
      s.fromCol.copy(s.col); s.toCol.setHex(up ? COLOR[c.lane] : COLOR.rest);
    });
    if (animate && !reduced()) anim = { start: performance.now() };
    else { state.forEach((s) => { s.k = s.to; s.col.copy(s.toCol); }); anim = null; }
    write();
    stage.invalidate();
  }

  function tick(now) {
    if (!anim) return false;
    const k = ease((now - anim.start) / LIFT_MS);
    state.forEach((s) => { s.k = s.from + (s.to - s.from) * k; s.col.copy(s.fromCol).lerp(s.toCol, k); });
    if (k >= 1) anim = null;
    write();
    return anim !== null;
  }

  /* The HTML labels follow the scene. */
  const tickEls = TICKS.map(([, label]) => { const el = document.createElement("span"); el.className = "tk"; el.textContent = label; ticksBox.append(el); return el; });
  const noTime = document.createElement("span"); noTime.className = "tk"; noTime.textContent = "no timing"; ticksBox.append(noTime);
  const v = new THREE.Vector3();
  /* Place a label with its anchor (ax, ay as fractions of its own size, plus dx, dy px) at p, kept inside the stage. */
  const put = (el, p, ax, ay, dx = 0, dy = 0) => {
    const w = el.offsetWidth, h = el.offsetHeight;
    const x = Math.min(Math.max(p.x + ax * w + dx, 0), stage.size.w - w), y = p.y + ay * h + dy;
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };
  function place() {
    if (wide) {
      TICKS.forEach(([s], i) => put(tickEls[i], stage.project(at(tOf(s), LANE_HALF + 0.3, "E", 0, v).setY(-R)), -0.5, 0, 0, 6));
      put(noTime, stage.project(at(NO_TIME + 1.5 * GAP, LANE_HALF + 0.3, "E", 0, v).setY(-R)), -0.5, 0, 0, 6);
      laneEls.forEach((el) => put(el, stage.project(at(T_MIN - 0.15, 0, el.dataset.lane, 0, v).setY(-R)), -1, -0.5));
    } else {
      TICKS.forEach(([s], i) => put(tickEls[i], stage.project(at(tOf(s), -LANE_HALF - 0.25, "E", 0, v)), -1, -0.5, -6));
      put(noTime, stage.project(at(NO_TIME + 1.5 * GAP, -LANE_HALF - 0.25, "E", 0, v)), -1, -0.5, -6);
      laneEls.forEach((el) => put(el, stage.project(at(T_MIN, NARROW.lift / 2, el.dataset.lane, 0, v)), -0.5, -1, 0, -6));
    }
    const show = pinned >= 0 ? pinned : hover;
    if (show >= 0 && !tip.el.hidden) { const p = stage.project(where(show)); tip.move(p.x, p.y); }
  }

  /* Picking: the nearest particle on screen within a finger's reach. */
  function nearest(x, y, reach) {
    let best = -1, bestD = reach;
    for (let i = 0; i < n; i++) {
      const p = stage.project(where(i)), d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }
  const word = (call) => (call === "Pass" ? "pass" : call === "Exception" ? "exception" : "missing evidence");
  function tipHtml(i) {
    const c = cases[i];
    const rows = data.methods.map((name, m) => `<tr${m === tab ? ' class="cur"' : ""}><th scope="row">${name}</th><td>${word(c.calls[m])}</td></tr>`).join("");
    return `<p class="tip-head">${c.repo} #${c.n}</p><p class="tip-sub">${c.s === null ? "No timing" : `${c.s.toLocaleString("en-US")} seconds`}</p>` +
      `<table class="tip-calls">${rows}</table><a href="${c.url}" target="_blank" rel="noopener">Open the PR</a>`;
  }
  function showTip(i) {
    const p = stage.project(where(i));
    tip.show(tipHtml(i), p.x, p.y);
    host.dataset.tipCase = cases[i].id;
  }
  function local(e) { const r = stage.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function clear() { pinned = -1; hover = -1; tip.hide(); write(); stage.invalidate(); }

  let lastType = "mouse";
  stage.canvas.addEventListener("pointerdown", (e) => { lastType = e.pointerType || "mouse"; });
  stage.canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || pinned >= 0) return;
    const i = nearest(...local(e), 14);
    if (i === hover) return;
    hover = i;
    stage.canvas.classList.toggle("pointing", i >= 0);
    if (i >= 0) showTip(i); else tip.hide(200);
    write(); stage.invalidate();
  });
  stage.canvas.addEventListener("pointerleave", () => { if (pinned < 0) { hover = -1; tip.hide(200); write(); stage.invalidate(); } });
  stage.canvas.addEventListener("click", (e) => {
    if (stage.justDragged) return;
    const mouse = lastType === "mouse";
    const i = nearest(...local(e), mouse ? 14 : 22);
    if (i < 0) { clear(); return; }
    if (mouse || pinned === i) { window.open(cases[i].url, "_blank", "noopener"); return; }
    pinned = i; showTip(i); write(); stage.invalidate();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !tip.el.hidden) clear(); });

  tabs.forEach((t, m) => {
    t.addEventListener("click", () => { stopAuto(); select(m, true); });
    t.addEventListener("keydown", (e) => {
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = (m + step + tabs.length) % tabs.length;
      tabs[next].focus(); stopAuto(); select(next, true);
    });
  });
  document.getElementById("cases-reset").addEventListener("click", () => { stopAuto(); stage.resetView(); });

  /* The first time the scene is half on screen, it steps through the tabs once, then leaves them to the visitor. */
  function onVisible(on, entry) {
    if (!on || seen || reduced() || !entry || entry.intersectionRatio < 0.5) return;
    seen = true;
    let m = 0;
    autoplay = setInterval(() => {
      m += 1;
      select(m, true);
      if (m >= tabs.length - 1) stopAuto();
    }, AUTO_STEP_MS);
  }
  function stopAuto() { if (autoplay) { clearInterval(autoplay); autoplay = null; } seen = true; }

  /* The checker names a PR. If it is one of the 87, ring it, show its detail and bring the scene into view. */
  document.addEventListener("pr-checked", (e) => {
    const i = cases.findIndex((c) => c.url === e.detail.url);
    if (i < 0) return;
    stopAuto();
    pinned = i; hover = -1;
    write(); stage.invalidate();
    host.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
    setTimeout(() => { showTip(i); stage.invalidate(); }, reduced() ? 0 : 600);
  });

  /* For the page check: where a case's particle is on screen, relative to the stage. */
  host.locate = (id) => { const i = cases.findIndex((c) => c.id === id); return i < 0 ? null : stage.project(where(i)); };
  host.dataset.particles = String(mesh.count);
  host.dataset.counts = JSON.stringify(counts);
  host.dataset.ids = String(new Set(cases.map((c) => c.id)).size);
  select(reduced() ? tabs.length - 1 : 0, false);
  return stage;
}

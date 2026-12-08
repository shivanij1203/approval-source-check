/* Scene 2. One tile per case, 87 in all, from the case data the build wrote into the page.
   The time axis is log seconds from the author's action to the approval; cases with no timing sit in their own
   column at the end. Each lane is author-triggered, real reviews or config changes. A tab flips over the tiles its
   method flags, showing their colour. Wide stages run time left to right with the lanes stacked; narrow stages run
   time top to bottom with the lanes side by side. */
import { makeStage, makeTip, reduced, ease } from "./stage.js";

const FLIP_MS = 600, TILE = 0.135, DEPTH = 0.04, POP = 0.14, GAP = 0.17;
const LANES = ["E", "R", "C"], LANE_HALF = 0.52, BAND = 0.64;
const DECADE = 1.5, T0 = -5.6, NO_TIME = 4.15;    // 10**0 s at T0, 10**6 s at T0 + 6 decades
const T_MIN = T0 - 0.3, T_MAX = NO_TIME + 4 * GAP + 0.3;
const WIDE = { laneY: { E: 1.5, R: 0, C: -1.5 }, gutter: 200, right: 16, top: 8, bottom: 36, tilt: 0.1 };
const NARROW = { laneX: { E: -2.25, R: 0, C: 2.25 }, left: 56, top: 64, bottom: 12 };
const TICKS = [[1, "1 s"], [10, "10 s"], [60, "1 min"], [3600, "1 h"], [86400, "1 day"], [864000, "10 days"]];
const COLOR = { rest: 0xc3cad6, E: 0xb369f0, R: 0xb4401f, missing: 0x838c9f, exception: 0x011c3a, ring: 0x011c3a, band: 0xf4f6f9, line: 0xdde3ea };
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
      spots.set(c.id, { lane, t: NO_TIME + Math.floor(i / across) * GAP, o: LANE_HALF - (i % across) * GAP });
    });
  }
  return spots;
}

/* A tile: a thin box whose faces are full colour and whose edges are a little darker, so a flip reads as a turn. */
function tileGeometry(THREE) {
  const g = new THREE.BoxGeometry(TILE, TILE, DEPTH);
  const shade = [];
  for (let face = 0; face < 6; face++) {
    const v = face >= 4 ? 1 : 0.62;            // faces 4 and 5 look toward and away from the viewer
    for (let k = 0; k < 4; k++) shade.push(v, v, v);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(shade, 3));
  return g;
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
  /* The colour a flagged tile shows: purple for a caught author-triggered case, red-brown for a flagged real review,
     and for a config change the method's own call, grey for missing evidence and dark navy for an exception. */
  const colorOf = (c, m) => (!flags(c, m) ? COLOR.rest : c.lane === "E" ? COLOR.E : c.lane === "R" ? COLOR.R
    : c.calls[m] === "Exception" ? COLOR.exception : COLOR.missing);

  /* Each lane's name gets a live count under it. */
  const laneCount = {};
  laneEls.forEach((el) => {
    const span = document.createElement("span");
    span.className = "lane-n";
    el.append(span);
    laneCount[el.dataset.lane] = span;
  });

  const state = cases.map(() => ({ k: 0, from: 0, to: 0, col: new THREE.Color(COLOR.rest), fromCol: new THREE.Color(COLOR.rest), toCol: new THREE.Color(COLOR.rest) }));
  let tab = 0, anim = null, hover = -1, pinned = -1, autoplay = null, seen = false, wide = true;

  const stage = makeStage(THREE, host, { fov: 16, maxYaw: 0.3, maxPitch: 0.12, layout, tick, afterRender: place, onVisible, onInteract: stopAuto });
  const { root } = stage;
  const pos = new THREE.Vector3();

  /* Where a case sits. k runs from 0 (face down, grey) to 1 (turned over, in colour, a little forward). */
  function at(t, o, lane, k, out) {
    if (wide) return out.set(t, WIDE.laneY[lane] + o, k * POP);
    return out.set(NARROW.laneX[lane] + o, -t, k * POP);
  }
  const where = (i) => { const sp = spots.get(cases[i].id); return at(sp.t, sp.o, sp.lane, state[i].k, pos); };

  /* The lane bands, the tick lines across them and the line before the no-timing column, for each orientation. */
  function backdrop(isWide) {
    const group = new THREE.Group(), keep = wide;
    wide = isWide;
    const a = new THREE.Vector3(), b = new THREE.Vector3();
    const bandMat = new THREE.MeshBasicMaterial({ color: COLOR.band });
    for (const lane of LANES) {
      at(T_MIN, 0, lane, 0, a); at(T_MAX, 0, lane, 0, b);
      const len = Math.abs(isWide ? b.x - a.x : b.y - a.y);
      const plane = new THREE.Mesh(isWide ? new THREE.PlaneGeometry(len, 2 * BAND) : new THREE.PlaneGeometry(2 * BAND, len), bandMat);
      plane.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, -DEPTH);
      group.add(plane);
    }
    const segs = [];
    const across = (t) => {
      for (const lane of LANES) { at(t, -BAND, lane, 0, a); at(t, BAND, lane, 0, b); segs.push(a.x, a.y, -DEPTH / 2, b.x, b.y, -DEPTH / 2); }
    };
    TICKS.forEach(([s]) => across(tOf(s)));
    across(NO_TIME - 0.45);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(segs, 3));
    group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: COLOR.line })));
    wide = keep;
    return group;
  }
  const wideBack = backdrop(true), narrowBack = backdrop(false);
  root.add(wideBack, narrowBack);

  const mesh = new THREE.InstancedMesh(tileGeometry(THREE), new THREE.MeshBasicMaterial({ vertexColors: true }), n);
  root.add(mesh);
  const ring = new THREE.Mesh(new THREE.RingGeometry(TILE * 0.95, TILE * 1.18, 32), new THREE.MeshBasicMaterial({ color: COLOR.ring }));
  ring.visible = false;
  root.add(ring);

  const dummy = new THREE.Object3D();
  function write() {
    for (let i = 0; i < n; i++) {
      dummy.position.copy(where(i));
      const turn = state[i].k * Math.PI;
      dummy.rotation.set(wide ? turn : 0, wide ? 0 : turn, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, state[i].col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    const show = pinned >= 0 ? pinned : hover;
    ring.visible = show >= 0;
    if (show >= 0) ring.position.copy(where(show)).setZ(where(show).z + DEPTH);
  }

  /* On a narrow stage the lane names sit above the lanes, so the top margin grows with the tallest name:
     the config lane's count of calls can wrap to more lines than the others. */
  let lastSize = null, lastCamera = null, usedTop = NARROW.top;
  const narrowTop = () => Math.max(NARROW.top, ...laneEls.map((el) => el.offsetHeight + 15));

  /* Fit the whole chart in the stage, leaving room for the lane names and the ticks, seen almost head on. */
  function layout(size, camera) {
    lastSize = size; lastCamera = camera;
    wide = size.w >= 900;
    host.classList.toggle("narrow", !wide);
    wideBack.visible = wide;
    narrowBack.visible = !wide;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    let cx, cy, dist, tilt;
    if (wide) {
      const spanX = T_MAX - T_MIN, spanY = WIDE.laneY.E - WIDE.laneY.C + 2 * BAND;
      const upp = Math.max(spanX / Math.max(size.w - WIDE.gutter - WIDE.right, 100), spanY / Math.max(size.h - WIDE.top - WIDE.bottom, 100));
      dist = (size.h * upp) / 2 / tan;
      cx = (T_MIN + T_MAX) / 2 - ((WIDE.gutter - WIDE.right) / 2) * upp;
      cy = (WIDE.laneY.E + WIDE.laneY.C) / 2 - ((WIDE.bottom - WIDE.top) / 2) * upp;
      tilt = WIDE.tilt;
    } else {
      const xMin = NARROW.laneX.E - BAND, xMax = NARROW.laneX.C + BAND, top = usedTop = narrowTop();
      const upp = Math.max((xMax - xMin) / Math.max(size.w - NARROW.left - 8, 100), (T_MAX - T_MIN) / Math.max(size.h - top - NARROW.bottom, 100));
      dist = (size.h * upp) / 2 / tan;
      cx = (xMin + xMax) / 2 - ((NARROW.left - 8) / 2) * upp;
      cy = -(T_MIN + T_MAX) / 2 + ((top - NARROW.bottom) / 2) * upp;
      tilt = 0;
    }
    camera.position.set(cx, cy + Math.sin(tilt) * dist, Math.cos(tilt) * dist);
    camera.lookAt(cx, cy, 0);
    write();
  }

  /* The config lane reports the method's calls on its cases, from results.csv through the case data: only the calls
     the method made, in a fixed order, each number kept on a line with its word. */
  const CALLS = ["Pass", "Missing evidence", "Exception"];
  function configCount(m) {
    const config = cases.filter((c) => c.lane === "C");
    return CALLS.map((call) => [config.filter((c) => c.calls[m] === call).length, call.toLowerCase()])
      .filter(([n]) => n > 0).map(([n, call]) => `${n}\u00a0${call}`).join(", ");
  }

  function select(m, animate) {
    tab = m;
    tabs.forEach((t, i) => { t.setAttribute("aria-selected", String(i === m)); t.tabIndex = i === m ? 0 : -1; });
    line.textContent = `Caught ${counts[m][0]} of ${nE}. Flagged ${counts[m][1]} of ${nR} real reviews.`;
    for (const lane of LANES) {
      const k = cases.filter((c) => c.lane === lane && flags(c, m)).length;
      laneCount[lane].textContent = lane === "E" ? `${k} caught` : lane === "R" ? `${k} flagged` : configCount(m);
    }
    if (lastSize && !wide && narrowTop() !== usedTop) { layout(lastSize, lastCamera); lastCamera.updateProjectionMatrix(); }
    host.dataset.tab = String(m);
    host.dataset.lifted = String(cases.filter((c) => flags(c, m)).length);
    cases.forEach((c, i) => {
      const s = state[i], up = flags(c, m);
      s.from = s.k; s.to = up ? 1 : 0;
      s.fromCol.copy(s.col); s.toCol.setHex(colorOf(c, m));
    });
    if (animate && !reduced()) anim = { start: performance.now() };
    else { state.forEach((s) => { s.k = s.to; s.col.copy(s.toCol); }); anim = null; }
    write();
    stage.invalidate();
  }

  /* A flip: the tile turns over, and its colour changes when it is edge on. */
  function tick(now) {
    if (!anim) return false;
    const p = ease((now - anim.start) / FLIP_MS);
    state.forEach((s) => {
      s.k = s.from + (s.to - s.from) * p;
      s.col.copy(p < 0.5 && (s.from !== s.to || !s.fromCol.equals(s.toCol)) ? s.fromCol : s.toCol);
    });
    if (p >= 1) anim = null;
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
      TICKS.forEach(([s], i) => put(tickEls[i], stage.project(at(tOf(s), -BAND, "C", 0, v)), -0.5, 0, 0, 6));
      put(noTime, stage.project(at(NO_TIME + 1.5 * GAP, -BAND, "C", 0, v)), -0.5, 0, 0, 6);
      laneEls.forEach((el) => put(el, stage.project(at(T_MIN, 0, el.dataset.lane, 0, v)), -1, -0.5, -12));
    } else {
      TICKS.forEach(([s], i) => put(tickEls[i], stage.project(at(tOf(s), -BAND, "E", 0, v)), -1, -0.5, -6));
      put(noTime, stage.project(at(NO_TIME + 1.5 * GAP, -BAND, "E", 0, v)), -1, -0.5, -6);
      laneEls.forEach((el) => put(el, stage.project(at(T_MIN, 0, el.dataset.lane, 0, v)), -0.5, -1, 0, -6));
    }
    const show = pinned >= 0 ? pinned : hover;
    if (show >= 0 && !tip.el.hidden) { const p = stage.project(where(show)); tip.move(p.x, p.y); }
  }

  /* Picking: the nearest tile on screen within a finger's reach. */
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
    const why = c.disputed ? `<p class="tip-sub">Disputed. ${c.disputed[0].toUpperCase()}${c.disputed.slice(1)}.</p>` : "";
    return `<p class="tip-head">${c.repo} #${c.n}</p><p class="tip-sub">${c.s === null ? "No timing" : `${c.s.toLocaleString("en-US")} seconds`}</p>${why}` +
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

  /* For the page check: where a case's tile is on screen, relative to the stage. */
  host.locate = (id) => { const i = cases.findIndex((c) => c.id === id); return i < 0 ? null : stage.project(where(i)); };
  host.dataset.particles = String(mesh.count);
  host.dataset.counts = JSON.stringify(counts);
  host.dataset.ids = String(new Set(cases.map((c) => c.id)).size);
  select(reduced() ? tabs.length - 1 : 0, false);
  return stage;
}

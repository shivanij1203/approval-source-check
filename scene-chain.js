/* Scene 1. PR #106 as its pull request page, in depth. A clock runs from the author's label at its real pace,
   sped up: each event appears at its own time. The workflow run is not on the pull request page, so it sits on a
   layer behind it, and a wire carries the author's label through that run to the approval. Then the standard check
   passes, and a false-pass stamp lands on it. The times and wording come from PR #106's data in the page.
   It is a drawing in this page's own style, not a copy of GitHub's page; its header links to the real PR. */
import { makeStage, makeTip, reduced, ease } from "./stage.js";
import { layoutItems, paintItem, BADGE, RUN_INSET } from "./pr-cards.js";

const MS_PER_SEC = 260;          // one second of PR #106's clock
const FADE_MS = 320, STAMP_MS = 220, RISE = 30;
const NAVY = 0x011c3a, RAIL = 0xd6dce4;
const PAD = { top: 40, bottom: 48, side: 20 };

const pad2 = (n) => String(n).padStart(2, "0");
function clockAt(start, plus) {
  const [h, m, s] = start.split(":").map(Number), t = h * 3600 + m * 60 + s + plus;
  return `${pad2(Math.floor(t / 3600) % 24)}:${pad2(Math.floor(t / 60) % 60)}:${pad2(t % 60)} UTC`;
}

export function chainScene(THREE, host, gl) {
  const d = JSON.parse(document.getElementById("pr-data").textContent);
  const steps = Array.from(host.querySelectorAll(".cnode"));
  const tip = makeTip(host.querySelector(".tip"), host);
  const replay = host.querySelector("#chain-replay");
  const clock = host.querySelector("#chain-clock");
  const stampText = host.querySelector(".cfalse").textContent.trim();
  const measure = document.createElement("canvas").getContext("2d");

  /* When things happen, in ms from the label. The run and the token have no time in the data, so they only
     come in order, inside the gap; the check and the stamp come after the clock stops at the merge. */
  const gapMs = d.approvedAfter * MS_PER_SEC, mergeMs = d.mergedAfter * MS_PER_SEC;
  const T = { wireIn: [0.05 * gapMs, 0.3 * gapMs], run: 0.3 * gapMs, token: 0.5 * gapMs, wireOut: [0.6 * gapMs, gapMs],
              approval: gapMs, merged: mergeMs, checks: mergeMs + 500, stamp: mergeMs + 1100 };
  const END = T.stamp + STAMP_MS;
  let elapsed = reduced() ? END : -1, playing = null, started = false, openedAt = 0;

  const stage = makeStage(THREE, host, { gl, fov: 22, near: 10, far: 20000, maxYaw: 0.35, maxPitch: 0.12,
                                         base: { yaw: -0.16, pitch: 0.07 }, layout, tick, afterRender: place, onVisible });
  const content = new THREE.Group();
  stage.root.add(content);

  let built = null, width = 0;
  const pulse = new THREE.Mesh(new THREE.SphereGeometry(4, 16, 12), new THREE.MeshBasicMaterial({ color: NAVY }));

  /* Build the items at width W: one textured plane each, the rail between the badges and the two wires. */
  function build(W, ratio) {
    if (built) {
      built.meshes.forEach((m) => { m.material.map.dispose(); m.material.dispose(); m.geometry.dispose(); });
      built.lines.forEach((l) => { l.geometry.dispose(); l.material.dispose(); });
      content.clear();
    }
    const { items, height, width: cw } = layoutItems(measure, d, stampText, W);
    const at = (x, y, z) => new THREE.Vector3(x - cw / 2, height / 2 - y, z);
    const meshes = items.map((it) => {
      const map = new THREE.CanvasTexture(paintItem(it, ratio));
      map.colorSpace = THREE.SRGBColorSpace;
      map.generateMipmaps = false;
      map.minFilter = THREE.LinearFilter;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(it.w, it.h), new THREE.MeshBasicMaterial({ map, transparent: true }));
      m.userData = { item: it, home: at(it.x + it.w / 2, it.y + it.h / 2, it.z) };
      m.position.copy(m.userData.home);
      content.add(m);
      return m;
    });
    const byKey = Object.fromEntries(items.map((it, i) => [it.key, { it, mesh: meshes[i] }]));
    const badgeAt = (key) => at(BADGE.x, byKey[key].it.y + byKey[key].it.badgeY, -0.5);

    // The rail: the part before the label is there from the start; the rest grows with the clock.
    const lineOf = (pts, color) => new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color }));
    const railBefore = lineOf([badgeAt("opened"), badgeAt("label")], RAIL);
    const railAfter = lineOf([badgeAt("label"), badgeAt("approval"), badgeAt("merged")], RAIL);

    // The wires: from the label's badge back into the run, and from the run forward to the approval's badge.
    const run = byKey.run.it, rowMid = (r) => run.y + r.y + r.h / 2;
    const wire = (pts) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      return { curve, line: lineOf(curve.getPoints(60), NAVY) };
    };
    const lab = badgeAt("label"), app = badgeAt("approval");
    const wireIn = wire([lab.clone().setX(lab.x + 9), at(BADGE.x + 26, rowMid(run.rows[0]), run.z * 0.5), at(RUN_INSET, rowMid(run.rows[0]), run.z)]);
    const wireOut = wire([at(RUN_INSET, rowMid(run.rows[1]), run.z), at(BADGE.x + 26, (rowMid(run.rows[1]) + byKey.approval.it.y) / 2, run.z * 0.5), app.clone().setX(app.x + 9).setY(app.y + 4)]);
    const lines = [railBefore, railAfter, wireIn.line, wireOut.line];
    content.add(...lines, pulse);
    built = { items, meshes, railAfter, wireIn, wireOut, lines, cw, height };
    apply();
  }

  /* Layout: the content is W wide, scaled down only when the stage is too short for it. */
  function layout(size, camera) {
    const W = Math.round(Math.min(520, Math.max(260, size.w - 2 * PAD.side - 16)));
    if (W !== width) { width = W; build(W, Math.min(window.devicePixelRatio || 1, 2)); }
    const s = Math.min(1, (size.h - PAD.top - PAD.bottom) / built.height, (size.w - 2 * PAD.side) / built.cw);
    const tan = Math.tan((camera.fov * Math.PI) / 360), dist = size.h / s / 2 / tan;
    camera.position.set(0, (PAD.bottom - PAD.top) / 2 / s, dist);
    camera.lookAt(camera.position.x, camera.position.y, 0);
  }

  const between = (t, [a, b]) => Math.min(Math.max((t - a) / (b - a), 0), 1);
  const shownAt = { label: 0, run: T.run, approval: T.approval, merged: T.merged, checks: T.checks, stamp: T.stamp };
  function apply() {
    if (!built) return;
    const t = elapsed;
    built.meshes.forEach((m) => {
      const { item, home } = m.userData;
      const when = shownAt[item.key];
      if (when === undefined) return;   // the header and what came before the label are there from the start
      const k = t < 0 ? 0 : ease((t - when) / (item.key === "stamp" ? STAMP_MS : FADE_MS));
      m.visible = k > 0;
      m.material.opacity = k;
      if (item.key === "stamp") m.scale.setScalar(1.6 - 0.6 * k);
      else m.position.set(home.x, home.y, home.z - RISE * (1 - k));
    });
    // The rail grows from the label to the approval, then to the merge, as the clock reaches each.
    built.railAfter.geometry.setDrawRange(0, t < T.approval ? 0 : t < T.merged ? 2 : 3);
    const wk = [between(t, T.wireIn), between(t, T.wireOut)];
    [built.wireIn, built.wireOut].forEach((w, i) => w.line.geometry.setDrawRange(0, Math.round(wk[i] * 61)));
    const live = wk[0] > 0 && wk[0] < 1 ? built.wireIn.curve.getPoint(wk[0]) : wk[1] > 0 && wk[1] < 1 ? built.wireOut.curve.getPoint(wk[1]) : null;
    pulse.visible = !!live;
    if (live) pulse.position.copy(live);
    // The clock shows PR #106's time, and stops at the merge.
    const secs = t < 0 ? 0 : Math.min(Math.floor(t / MS_PER_SEC), d.mergedAfter);
    clock.textContent = clockAt(d.labelAt, secs);
    // The step list follows, for screen readers and for the static version.
    const litAt = [0, T.run, T.token, T.approval, T.checks];
    steps.forEach((li, i) => li.classList.toggle("lit", t >= litAt[i]));
    steps[steps.length - 1].classList.toggle("done", t >= T.stamp);
  }

  function tick(now) {
    if (!playing) return false;
    elapsed = now - playing.start;
    if (elapsed >= END) { elapsed = END; playing = null; }
    apply();
    return playing !== null;
  }

  /* Each step's button covers its part of the scene, so it can be hovered, tapped and focused. */
  const corner = new THREE.Vector3();
  function rectOf(item, row) {
    const y0 = item.y + (row ? row.y : 0), h = row ? row.h : item.h;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const [x, y] of [[item.x, y0], [item.x + item.w, y0], [item.x, y0 + h], [item.x + item.w, y0 + h]]) {
      const p = stage.project(corner.set(x - built.cw / 2, built.height / 2 - y, item.z));
      x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y);
    }
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  }
  const prLink = host.querySelector("#chain-pr-link");
  function place() {
    if (!built) return;
    const head = rectOf(built.items.find((it) => it.key === "head"));
    prLink.style.transform = `translate(${Math.round(head.x)}px, ${Math.round(head.y)}px)`;
    prLink.style.width = `${Math.round(head.w)}px`;
    prLink.style.height = `${Math.round(head.h)}px`;
    steps.forEach((li, i) => {
      const item = built.items.find((it) => it.node === i || (it.rows || []).some((r) => r.node === i));
      const r = rectOf(item, (item.rows || []).find((row) => row.node === i));
      li.style.transform = `translate(${Math.round(r.x)}px, ${Math.round(r.y)}px)`;
      const btn = li.querySelector(".cbtn");
      btn.style.width = `${Math.round(r.w)}px`;
      btn.style.height = `${Math.round(Math.max(r.h, 44))}px`;
    });
  }

  function play() {
    tip.hide();
    if (reduced()) { elapsed = END; apply(); stage.invalidate(); return; }
    elapsed = 0;
    apply();
    playing = { start: performance.now() };
    stage.invalidate();
  }

  /* Each step's button shows its detail and link. Hover and focus show it; a tap toggles it. */
  steps.forEach((li) => {
    const btn = li.querySelector(".cbtn"), detail = li.querySelector(".cdetail");
    const open = () => {
      openedAt = performance.now();
      const r = btn.getBoundingClientRect(), h = host.getBoundingClientRect();
      tip.show(detail.innerHTML, r.left - h.left + r.width / 2, r.bottom - h.top - 8);
      host.dataset.tip = li.dataset.node;
    };
    btn.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") open(); });
    btn.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") tip.hide(200); });
    btn.addEventListener("focus", open);
    btn.addEventListener("click", () => {
      /* A tap focuses the button first, which already opened it; only a later tap closes it. */
      const fresh = performance.now() - openedAt < 400;
      if (!tip.el.hidden && host.dataset.tip === li.dataset.node && !fresh) tip.hide(); else open();
    });
  });
  document.addEventListener("pointerdown", (e) => { if (!host.contains(e.target)) tip.hide(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") tip.hide(); });

  if (reduced()) replay.hidden = true;
  else { replay.hidden = false; replay.addEventListener("click", play); }
  /* The clock runs once, the first time the stage is on screen. */
  function onVisible(on) {
    if (!on || started) return;
    started = true;
    play();
  }
  /* If the web font arrives after the first paint, paint the text again in it. */
  if (document.fonts && !document.fonts.check('600 14px "Instrument Sans"')) {
    document.fonts.ready.then(() => { if (width) { build(width, Math.min(window.devicePixelRatio || 1, 2)); stage.invalidate(); } });
  }
  return stage;
}

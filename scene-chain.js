/* Scene 1. PR #106's timeline, flat and on the pixel grid, in this page's own style; its header links to the real PR.
   A clock runs from the author's label at its real pace, sped up: each event appears at its own time. One straight
   rail joins the events. The workflow run is not on the pull request page, so its card sits right of the rail, and
   right-angle connectors carry the label down into it and back out to the approval. Last, a plain table shows what
   the standard check recorded against what the evidence shows. The times and wording come from PR #106's data. */
import { makeStage, makeTip, reduced, ease } from "./stage.js";
import { layoutItems, paintItem } from "./pr-cards.js";

const MS_PER_SEC = 260;          // one second of PR #106's clock
const FADE_MS = 320, SLIDE = 8;
const LINE = { color: 0xc9d1dc, width: 1.5, radius: 4 };
const PAD = { top: 40, bottom: 48, side: 20 };
const DOUBLE_SIDE = 2;           // THREE.DoubleSide, so a connector still shows while the scene is turned

const pad2 = (n) => String(n).padStart(2, "0");
function clockAt(start, plus) {
  const [h, m, s] = start.split(":").map(Number), t = h * 3600 + m * 60 + s + plus;
  return `${pad2(Math.floor(t / 3600) % 24)}:${pad2(Math.floor(t / 60) % 60)}:${pad2(t % 60)} UTC`;
}

/* A right-angle path as a flat ribbon LINE.width wide, with LINE.radius corners, in pixel coordinates.
   Returned with the length drawn up to each piece, so it can be drawn along its path. */
function ribbonPoints(corners) {
  const pts = [corners[0]];
  const step = (from, to) => {
    const len = Math.hypot(to[0] - from[0], to[1] - from[1]), n = Math.max(1, Math.ceil(len / 2));
    for (let i = 1; i <= n; i++) pts.push([from[0] + (to[0] - from[0]) * i / n, from[1] + (to[1] - from[1]) * i / n]);
  };
  let at = corners[0];
  for (let i = 1; i < corners.length; i++) {
    const p = corners[i], next = corners[i + 1];
    const dir = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const din = dir(at, p), dout = next ? dir(p, next) : din;
    const turns = Math.abs(din[0] * dout[1] - din[1] * dout[0]) > 0.5;
    if (!turns) continue;   // a straight run through a point, such as the rail through each dot
    const r = LINE.radius, start = [p[0] - din[0] * r, p[1] - din[1] * r];
    step(at, start);
    const c = [start[0] + dout[0] * r, start[1] + dout[1] * r];
    for (let k = 1; k <= 8; k++) {
      const th = (k / 8) * Math.PI / 2;
      pts.push([c[0] - dout[0] * r * Math.cos(th) + din[0] * r * Math.sin(th), c[1] - dout[1] * r * Math.cos(th) + din[1] * r * Math.sin(th)]);
    }
    at = [p[0] + dout[0] * r, p[1] + dout[1] * r];
  }
  step(at, corners[corners.length - 1]);
  return pts;
}

export function chainScene(THREE, host, gl) {
  const d = JSON.parse(document.getElementById("pr-data").textContent);
  const steps = Array.from(host.querySelectorAll(".cnode"));
  const tip = makeTip(host.querySelector(".tip"), host);
  const replay = host.querySelector("#chain-replay");
  const clock = host.querySelector("#chain-clock");
  const measure = document.createElement("canvas").getContext("2d");

  /* When things happen, in ms from the label. The run and the token have no time in the data, so they only come in
     order, inside the gap. The check's first row comes once the approval is in; the evidence row comes when the clock
     stops at the merge, and the verdict line after it. */
  const gapMs = d.approvedAfter * MS_PER_SEC, mergeMs = d.mergedAfter * MS_PER_SEC;
  const T = { wireIn: [0.05 * gapMs, 0.3 * gapMs], run: 0.3 * gapMs, token: 0.5 * gapMs, wireOut: [0.6 * gapMs, gapMs],
              approval: gapMs, row1: gapMs + 0.4 * (mergeMs - gapMs), merged: mergeMs, row2: mergeMs, verdict: mergeMs + 700 };
  const END = T.verdict + FADE_MS;
  let elapsed = reduced() ? END : -1, playing = null, started = false, openedAt = 0;

  const stage = makeStage(THREE, host, { gl, fov: 22, near: 10, far: 20000, maxYaw: 0.25, maxPitch: 0.1,
                                         layout, tick, afterRender: place, onVisible });
  const content = new THREE.Group();
  stage.root.add(content);
  const lineMaterial = new THREE.MeshBasicMaterial({ color: LINE.color, side: DOUBLE_SIDE });

  let built = null, width = 0;

  /* Build the items at width W: one textured plane each, plus the rail and the two connectors. */
  function build(W, ratio) {
    if (built) {
      built.meshes.forEach((m) => { m.material.map.dispose(); m.material.dispose(); m.geometry.dispose(); });
      Object.values(built.lines).forEach((l) => l.mesh.geometry.dispose());
      content.clear();
    }
    const { items, paths, height, width: cw } = layoutItems(measure, d, W);
    const at = (x, y, z) => new THREE.Vector3(x - cw / 2, height / 2 - y, z);
    const meshes = items.map((it) => {
      const map = new THREE.CanvasTexture(paintItem(it, ratio));
      map.colorSpace = THREE.SRGBColorSpace;
      map.generateMipmaps = false;
      map.minFilter = THREE.LinearFilter;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(it.w, it.h), new THREE.MeshBasicMaterial({ map, transparent: true }));
      m.userData = { item: it, home: at(it.x + it.w / 2, it.y + it.h / 2, 0) };
      m.position.copy(m.userData.home);
      m.renderOrder = it.layer || 0;
      content.add(m);
      return m;
    });
    /* A line LINE.width wide covers whole device pixels when its centre sits half a device pixel off the grid
       for an odd width in device pixels, and on it for an even one. */
    const off = Math.round(LINE.width * ratio) % 2 ? 0.5 / ratio : 0;
    const ribbon = (corners) => {
      const pts = ribbonPoints(corners).map(([x, y]) => [x + off, y + off]);
      const pos = [], cum = [];
      let total = 0;
      for (let i = 1; i < pts.length; i++) {
        const [x1, y1] = pts[i - 1], [x2, y2] = pts[i], len = Math.hypot(x2 - x1, y2 - y1) || 1;
        const nx = (-(y2 - y1) / len) * LINE.width / 2, ny = ((x2 - x1) / len) * LINE.width / 2;
        const ex = ((x2 - x1) / len) * 0.3, ey = ((y2 - y1) / len) * 0.3;   // a hair of overlap, so the bends close
        const a = at(x1 - nx, y1 - ny, -0.5), b = at(x1 + nx, y1 + ny, -0.5), c = at(x2 + ex - nx, y2 + ey - ny, -0.5), e = at(x2 + ex + nx, y2 + ey + ny, -0.5);
        pos.push(...a.toArray(), ...b.toArray(), ...c.toArray(), ...b.toArray(), ...e.toArray(), ...c.toArray());
        total += Math.hypot(x2 - x1, y2 - y1);
        cum.push(total);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      const mesh = new THREE.Mesh(geometry, lineMaterial);
      content.add(mesh);
      return { mesh, cum, total, upTo: (L) => geometry.setDrawRange(0, 6 * cum.filter((c) => c <= L + 0.01).length) };
    };
    const lines = { rail: ribbon(paths.rail), wireIn: ribbon(paths.wireIn), wireOut: ribbon(paths.wireOut) };
    // How far along the rail each dot sits: the rail is straight, so it is the drop from the first dot.
    const railAt = Object.fromEntries(["label", "approval", "merged"].map((k, i) => [k, paths.rail[i + 1][1] - paths.rail[0][1]]));
    built = { items, meshes, lines, railAt, cw, height };
    apply();
  }

  /* Layout: the content is W wide, drawn one scene unit to one CSS pixel with its top left corner on a whole pixel.
     It is scaled down only when the stage is too short for it. */
  function layout(size, camera) {
    const W = Math.round(Math.min(520, Math.max(240, size.w - 2 * PAD.side)));
    if (W !== width) { width = W; build(W, Math.min(window.devicePixelRatio || 1, 2)); }
    const s = Math.min(1, (size.h - PAD.top - PAD.bottom) / built.height, (size.w - 2 * PAD.side) / built.cw);
    const left = Math.round((size.w - built.cw * s) / 2), top = Math.round((size.h - built.height * s) / 2 + (PAD.top - PAD.bottom) / 2);
    const tan = Math.tan((camera.fov * Math.PI) / 360), dist = size.h / s / 2 / tan;
    const cx = (size.w / 2 - left) / s - built.cw / 2, cy = built.height / 2 - (size.h / 2 - top) / s;
    camera.position.set(cx, cy, dist);
    camera.lookAt(cx, cy, 0);
    host.dataset.scale = s.toFixed(3);
    /* The stage takes the height the timeline needs, so it is drawn at full size and its text stays crisp.
       The page reserves a close height for each width, so this moves little. */
    const need = `${built.height + PAD.top + PAD.bottom}px`;
    if (host.style.height !== need) host.style.height = need;
  }

  const between = (t, [a, b]) => Math.min(Math.max((t - a) / (b - a), 0), 1);
  const shownAt = { label: 0, run: T.run, approval: T.approval, checks: T.row1, merged: T.merged, row2: T.row2, verdict: T.verdict };
  function apply() {
    if (!built) return;
    const t = elapsed;
    built.meshes.forEach((m) => {
      const { item, home } = m.userData;
      const when = shownAt[item.key];
      if (when === undefined) return;   // the header and what came before the label are there from the start
      const k = t < 0 ? 0 : ease((t - when) / FADE_MS);
      m.visible = k > 0;
      m.material.opacity = k;
      m.position.set(home.x, home.y - SLIDE * (1 - k), home.z);
    });
    // The rail draws on from the label as the clock runs: it reaches the approval and then the merge at their times.
    const r = built.railAt;
    const railLen = t < 0 ? r.label
      : t < T.approval ? r.label + (r.approval - r.label) * (t / T.approval)
      : r.approval + (r.merged - r.approval) * between(t, [T.approval, T.merged]);
    built.lines.rail.upTo(railLen);
    // Each connector draws along its path inside its own window of the clock.
    built.lines.wireIn.upTo(built.lines.wireIn.total * between(t, T.wireIn));
    built.lines.wireOut.upTo(built.lines.wireOut.total * between(t, T.wireOut));
    // The clock shows PR #106's time, and stops at the merge.
    const secs = t < 0 ? 0 : Math.min(Math.floor(t / MS_PER_SEC), d.mergedAfter);
    clock.textContent = clockAt(d.labelAt, secs);
    // The step list follows, for screen readers and for the static version.
    const litAt = [0, T.run, T.token, T.approval, T.row1];
    steps.forEach((li, i) => li.classList.toggle("lit", t >= litAt[i]));
    steps[steps.length - 1].classList.toggle("done", t >= T.verdict);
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
      const p = stage.project(corner.set(x - built.cw / 2, built.height / 2 - y, 0));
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
    stage.resetView();   // back to flat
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

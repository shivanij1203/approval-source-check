/* Scene 1. PR #106's five steps on a gently curved rail. A pulse travels the rail once, lighting each step,
   then the last step is marked a false pass. The steps, times and links come from the list in the page. */
import { makeStage, makeTip, reduced, ease } from "./stage.js";

const PULSE_MS = 3000;
const NAVY = 0x011c3a, GRAY = 0xc0c8d5;

export function chainScene(THREE, host, gl) {
  const items = Array.from(host.querySelectorAll(".cnode"));
  const tip = makeTip(host.querySelector(".tip"), host);
  const replay = host.querySelector("#chain-replay");
  const count = items.length;
  let progress = reduced() ? 1 : 0, playing = null, started = false, openedAt = 0;

  const stage = makeStage(THREE, host, { gl, fov: 34, maxYaw: 0.45, maxPitch: 0.15, layout, tick, afterRender: place, onVisible });

  /* Top to bottom, with a slight bend sideways and in depth so turning it shows the curve. */
  const points = items.map((_, i) => {
    const t = i / (count - 1);
    return new THREE.Vector3(0.35 * Math.sin(t * Math.PI), 1.95 - 3.7 * t, 0.9 * Math.sin(t * Math.PI));
  });
  const curve = new THREE.CatmullRomCurve3(points);
  const SAMPLES = 120;
  const railPoints = Array.from({ length: SAMPLES + 1 }, (_, k) => curve.getPoint(k / SAMPLES));
  const chain = new THREE.Group();
  stage.root.add(chain);

  const railGeo = new THREE.BufferGeometry().setFromPoints(railPoints);
  chain.add(new THREE.Line(railGeo, new THREE.LineBasicMaterial({ color: GRAY })));
  const litGeo = new THREE.BufferGeometry().setFromPoints(railPoints);
  const lit = new THREE.Line(litGeo, new THREE.LineBasicMaterial({ color: NAVY }));
  chain.add(lit);

  const nodeGeo = new THREE.SphereGeometry(0.13, 24, 16);
  const nodes = points.map((p) => {
    const m = new THREE.Mesh(nodeGeo, new THREE.MeshBasicMaterial({ color: GRAY }));
    m.position.copy(p);
    chain.add(m);
    return m;
  });
  const pulse = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 12), new THREE.MeshBasicMaterial({ color: NAVY }));
  chain.add(pulse);

  function layout(size, camera) {
    const dist = 8;
    camera.position.set(0, 0, dist);
    camera.lookAt(0, 0, 0);
    const halfH = Math.tan((camera.fov * Math.PI) / 360) * dist, halfW = halfH * camera.aspect;
    /* The rail sits in the left part of the stage, so the labels have room on its right. */
    stage.root.position.x = -halfW + Math.max(0.7, halfW * 0.28);
  }

  function apply() {
    const shown = Math.round(progress * SAMPLES) + 1;
    litGeo.setDrawRange(0, Math.max(shown, 0));
    nodes.forEach((n, i) => {
      const on = progress >= i / (count - 1) - 1e-6;
      n.material.color.setHex(on ? NAVY : GRAY);
      items[i].classList.toggle("lit", on);
    });
    pulse.visible = progress > 0 && progress < 1;
    pulse.position.copy(curve.getPoint(progress));
    items[count - 1].classList.toggle("done", progress >= 1);
  }

  function tick(now) {
    if (!playing) return false;
    progress = ease((now - playing.start) / PULSE_MS);
    if (progress >= 1) { progress = 1; playing = null; }
    apply();
    return playing !== null;
  }

  function place() {
    items.forEach((li, i) => {
      const p = stage.project(nodes[i].position);
      li.style.transform = `translate(${Math.round(p.x + 18)}px, ${Math.round(p.y)}px) translateY(-50%)`;
    });
  }

  function play() {
    tip.hide();
    if (reduced()) { progress = 1; apply(); stage.invalidate(); return; }
    progress = 0;
    apply();
    playing = { start: performance.now() };
    stage.invalidate();
  }

  /* Each step's button shows its detail and link. Hover and focus show it; a tap toggles it. */
  items.forEach((li) => {
    const btn = li.querySelector(".cbtn"), detail = li.querySelector(".cdetail");
    const open = () => {
      openedAt = performance.now();
      const r = btn.getBoundingClientRect(), h = host.getBoundingClientRect();
      tip.show(detail.innerHTML, r.left - h.left + Math.min(r.width, 160) / 2, r.bottom - h.top - 8);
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
  /* The pulse runs once, the first time the stage is on screen. */
  function onVisible(on) {
    if (!on || started) return;
    started = true;
    play();
  }
  apply();
  return stage;
}

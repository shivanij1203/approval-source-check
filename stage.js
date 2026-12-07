/* One WebGL stage: a renderer, a camera and a group the visitor can turn a little by dragging.
   It renders only when something changed and only while it is on screen. There is no idle loop. */

export const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
export const ease = (t) => 1 - Math.pow(1 - Math.min(Math.max(t, 0), 1), 3);

export function makeStage(THREE, host, opts) {
  /* opts.gl can hand over a canvas and context made earlier, so the page never makes one it throws away. */
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "low-power", ...(opts.gl || {}) });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0xffffff, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  host.prepend(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(opts.fov || 35, 1, opts.near || 0.1, opts.far || 100);
  const root = new THREE.Group();
  scene.add(root);

  const size = { w: 1, h: 1 };
  let queued = false, visible = false, dirty = true;
  const turn = { yaw: 0, pitch: 0, maxYaw: opts.maxYaw || 0.3, maxPitch: opts.maxPitch || 0.1 };
  const base = { yaw: 0, pitch: 0, ...(opts.base || {}) };  // the resting angle; dragging turns around it
  const tmp = new THREE.Vector3();

  function frame(now) {
    queued = false;
    const more = opts.tick ? opts.tick(now) : false;
    if (visible) {
      root.rotation.set(base.pitch + turn.pitch, base.yaw + turn.yaw, 0);
      root.updateMatrixWorld();
      renderer.render(scene, camera);
      dirty = false;
      if (opts.afterRender) opts.afterRender();
    } else {
      dirty = true;
    }
    if (more && visible) invalidate();
  }
  function invalidate() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(frame);
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h || (w === size.w && h === size.h)) return;
    size.w = w; size.h = h;
    renderer.setSize(w, h, false);
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    camera.aspect = w / h;
    if (opts.layout) opts.layout(size, camera);
    camera.updateProjectionMatrix();
    invalidate();
  }
  new ResizeObserver(resize).observe(host);
  queueMicrotask(resize);  // after the caller has its stage

  new IntersectionObserver((entries) => {
    visible = entries.some((e) => e.isIntersecting);
    if (visible && dirty) invalidate();
    if (opts.onVisible) opts.onVisible(visible, entries[0]);
  }, { threshold: [0, 0.5] }).observe(host);

  /* Drag turns the scene within a small angle. Touch only turns sideways, so vertical swipes still scroll. */
  let drag = null;
  canvas.addEventListener("pointerdown", (e) => {
    drag = { x: e.clientX, y: e.clientY, yaw: turn.yaw, pitch: turn.pitch, moved: false, touch: e.pointerType !== "mouse" };
    if (opts.onInteract) opts.onInteract();
  });
  window.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved && drag.touch && Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
    drag.moved = true;
    canvas.classList.add("dragging");
    turn.yaw = Math.max(-turn.maxYaw, Math.min(turn.maxYaw, drag.yaw + dx * 0.004));
    if (!drag.touch) turn.pitch = Math.max(-turn.maxPitch, Math.min(turn.maxPitch, drag.pitch + dy * 0.003));
    invalidate();
  });
  window.addEventListener("pointerup", () => {
    if (drag && drag.moved) { canvas.classList.remove("dragging"); stage.justDragged = true; setTimeout(() => { stage.justDragged = false; }, 0); }
    drag = null;
  });

  function project(v) {
    tmp.copy(v).applyMatrix4(root.matrixWorld).project(camera);
    return { x: (tmp.x + 1) / 2 * size.w, y: (1 - tmp.y) / 2 * size.h, z: tmp.z };
  }

  function resetView() {
    if (reduced()) { turn.yaw = 0; turn.pitch = 0; invalidate(); return; }
    const from = { yaw: turn.yaw, pitch: turn.pitch }, start = performance.now();
    (function step(now) {
      const k = ease((now - start) / 300);
      turn.yaw = from.yaw * (1 - k); turn.pitch = from.pitch * (1 - k);
      invalidate();
      if (k < 1) requestAnimationFrame(step);
    })(start);
  }

  const stage = { THREE, renderer, scene, camera, root, size, canvas, invalidate, project, resetView, justDragged: false,
                  isVisible: () => visible };
  return stage;
}

/* A tooltip that stays while the pointer is over it, so its link can be clicked. */
export function makeTip(tip, host) {
  let hideTimer = 0;
  tip.addEventListener("pointerenter", () => clearTimeout(hideTimer));
  tip.addEventListener("pointerleave", () => hide(150));
  function move(x, y) {
    const w = tip.offsetWidth, h = tip.offsetHeight, W = host.clientWidth, H = host.clientHeight;
    const left = Math.max(8, Math.min(W - w - 8, x - w / 2));
    const top = y + 14 + h > H - 8 ? Math.max(8, y - h - 14) : y + 14;
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }
  function show(html, x, y) {
    clearTimeout(hideTimer);
    tip.innerHTML = html;
    tip.hidden = false;
    move(x, y);
  }
  function hide(delay) {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { tip.hidden = true; }, delay || 0);
  }
  return { show, hide, move, el: tip };
}

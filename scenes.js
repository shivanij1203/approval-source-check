/* Loads three.js only when this browser has WebGL, then builds the two scenes.
   If no context can be made, or anything fails, the page drops the webgl class and the static chart, table and step list show instead. */
const root = document.documentElement;

function fallBack(err) {
  root.classList.remove("webgl");
  document.querySelectorAll(".stage canvas").forEach((c) => c.remove());
  if (err) console.warn("The 3D views are off, the static versions show instead.", err);
}

/* The first stage's context, made with the settings three.js would use. Without one, the static versions stay. */
function firstContext() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("webgl2", { antialias: true, alpha: false, depth: true, stencil: false, powerPreference: "low-power" });
  return context ? { canvas, context } : null;
}

async function start() {
  if (!root.classList.contains("webgl")) return;
  const gl = firstContext();
  if (!gl) { fallBack(); return; }
  try {
    const THREE = await import("./vendor/three.custom.min.js");
    const { chainScene } = await import("./scene-chain.js");
    const { casesScene } = await import("./scene-cases.js");
    const data = JSON.parse(document.getElementById("case-data").textContent);
    chainScene(THREE, document.getElementById("chain-stage"), gl);
    casesScene(THREE, document.getElementById("cases-stage"), data);
    root.classList.add("webgl-ready");
  } catch (err) {
    fallBack(err);
  }
}

start();

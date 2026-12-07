// Usage, from a folder with three@0.187.0 and esbuild@0.25 installed from npm:
//   node build-three.mjs three.custom.min.js
// Bundle the three.js subset in three-subset.js, from three's source files, with only the shader chunks MeshBasicMaterial and LineBasicMaterial include.
// Every other chunk and shader program becomes an empty string. Three resolves #include at compile time and
// throws on a chunk it cannot find, so a missing needed chunk fails loudly, never silently.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import path from "node:path";

const SHADERS = path.resolve("node_modules/three/src/renderers/shaders");
const KEEP_PROGRAMS = new Set(["meshbasic"]);
const glsl = (file) => readFileSync(file, "utf8");
const needed = new Set();
(function walk(src) {
  for (const [, name] of src.matchAll(/#include <(\w+)>/g)) {
    if (needed.has(name)) continue;
    needed.add(name);
    walk(glsl(path.join(SHADERS, "ShaderChunk", `${name}.glsl.js`)));
  }
})([...KEEP_PROGRAMS].map((p) => glsl(path.join(SHADERS, "ShaderLib", `${p}.glsl.js`)))
  // WebGLProgram also puts some chunks into every program's prefix by name, not by #include.
  .concat([...glsl(path.join(SHADERS, "../webgl/WebGLProgram.js")).matchAll(/ShaderChunk\[ ?'(\w+)' ?\]/g)].map(([, c]) => `#include <${c}>`))
  .join("\n"));

const trim = {
  name: "trim-shaders",
  setup(b) {
    b.onLoad({ filter: /shaders[\\/]ShaderChunk[\\/]\w+\.glsl\.js$/ }, (a) => {
      const name = path.basename(a.path, ".glsl.js");
      return needed.has(name) ? undefined : { contents: 'export default "";', loader: "js" };
    });
    b.onLoad({ filter: /shaders[\\/]ShaderLib[\\/]\w+\.glsl\.js$/ }, (a) => {
      const name = path.basename(a.path, ".glsl.js");
      return KEEP_PROGRAMS.has(name) ? undefined : { contents: 'export const vertex = ""; export const fragment = "";', loader: "js" };
    });
  },
};
await build({ entryPoints: ["three-subset.js"], bundle: true, format: "esm", minify: true, legalComments: "inline",
              banner: { js: "/**\n * @license\n * Copyright 2010-2026 Three.js Authors\n * SPDX-License-Identifier: MIT\n * three.js r187, a subset, see vendor/three-subset.js\n */" },
              outfile: process.argv[2] || "three.custom.min.js", plugins: [trim],
              alias: { three: path.resolve("node_modules/three/src/Three.js") } });
console.log("kept chunks:", needed.size, [...needed].join(" "));

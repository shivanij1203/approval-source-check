/* The parts of three.js r187 the page uses. vendor/three.custom.min.js is this file bundled and minified once,
   from three's source files, by vendor/build-three.mjs (esbuild 0.25, three@0.187.0 from npm). That script keeps
   only the shader chunks the basic material includes; the page draws nothing else. The page loads only the output;
   there is no build step. */
export { WebGLRenderer, Scene, PerspectiveCamera, Color, Group, Mesh, InstancedMesh, SphereGeometry, RingGeometry, PlaneGeometry, BoxGeometry, CanvasTexture, LinearFilter, BufferGeometry, Float32BufferAttribute, Line, LineSegments, LineBasicMaterial, MeshBasicMaterial, Vector3, Matrix4, Object3D, CatmullRomCurve3, SRGBColorSpace } from "three";

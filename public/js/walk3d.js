/* Earthen Courtyard: real-time walkthrough (illustrative, not to scale).
   Layout taken from the venue's own photos: yellow arched door in a white street wall,
   a long stone-slab path with white kerbs and lamp bollards, turf lawns with terracotta
   water bowls, mature trees with strands of fairy lights, and a tiled-roof cottage with
   a white picket verandah at the far end.
   Assets: Poly Haven HDRIs (CC0), ez-tree (MIT) with Poly Haven / TextureCan bark (CC0),
   three.js example textures (MIT), procedurally generated stone/plaster/tile maps. */
import * as THREE from "three";
import { HDRLoader } from "../vendor/three-addons/HDRLoader.js";
import { RoundedBoxGeometry } from "../vendor/three-addons/RoundedBoxGeometry.js";
import {
  EffectComposer, RenderPass, EffectPass, BloomEffect, SMAAEffect, SMAAPreset,
  VignetteEffect, ToneMappingEffect, ToneMappingMode, DepthOfFieldEffect,
} from "postprocessing";
import { N8AOPostPass } from "n8ao";

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

/* ------------------------------------------------------------------ */
/* Story stops: camera rail + hotspots (facts verified, see README)    */
/* ------------------------------------------------------------------ */
import { STOPS } from "./walk3d-stops.js?v=2";
export { STOPS };

// camera rail (position, look-at). Checked against every collider with a clearance margin.
const RAIL = [
  { p: [0.0, 1.62, 27.5], l: [0.0, 1.7, 19.0] },  // street, facing the yellow door
  { p: [0.0, 1.62, 22.4], l: [0.0, 1.5, 12.0] },
  { p: [0.0, 1.66, 17.2], l: [0.2, 1.1, 4.0] },   // through the door
  { p: [0.0, 1.68, 8.8], l: [0.0, 1.0, -4.0] }, // down the path
  { p: [3.8, 2.0, 4.8], l: [6.4, 0.4, 0.4] },     // step onto the lawn, bowls
  { p: [1.1, 2.15, 3.4], l: [-7.4, 3.6, -7.0] }, // turn to the light tree
  { p: [0.2, 1.85, -8.4], l: [0.0, 2.1, -18.0] }, // approach the cottage
  { p: [3.6, 5.2, -13.2], l: [-1.0, 0.6, 6.0] },  // rise and look back over the garden
];

/* ------------------------------------------------------------------ */
export async function mount(root, opts = {}) {
  const tier = opts.tier || "high";       // "high" | "medium" | "low"
  const hi = tier === "high", lo = tier === "low";
  const canvas = root.querySelector(".walk__canvas");
  const loaderEl = root.querySelector(".walk__loader");
  const setProgress = (v) => { if (loaderEl) loaderEl.style.setProperty("--p", String(clamp(v))); const n = loaderEl && loaderEl.querySelector("[data-pct]"); if (n) n.textContent = Math.round(clamp(v) * 100); };

  const disposables = new Set();
  const track = (o) => { disposables.add(o); return o; };

  /* renderer */
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false, depth: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, hi ? 1.75 : tier === "medium" ? 1.3 : 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping; // tone mapping is done in the post chain (ACES)
  renderer.shadowMap.enabled = !lo;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.08, 240);
  camera.position.set(...RAIL[0].p);

  /* loading */
  const manager = new THREE.LoadingManager();
  let loadFrac = 0;
  manager.onProgress = (_u, done, total) => { loadFrac = done / total; setProgress(loadFrac * 0.7); };
  const tl = new THREE.TextureLoader(manager);
  const res = lo ? "512" : "1k";
  const tex = (name, srgb, repeat) => {
    const t = track(tl.load(`assets/tex/${name}.webp`));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.repeat.set(repeat[0], repeat[1]);
    t.anisotropy = hi ? 8 : 4;
    return t;
  };
  const hdr = new HDRLoader(manager);
  const loadHDR = (n) => new Promise((ok, bad) => hdr.load(`assets/hdri/${n}_${lo ? "512" : "1k"}.hdr`, ok, undefined, bad));

  const [hdrSunset, hdrNight] = await Promise.all([loadHDR("sunset"), loadHDR("night")]);
  track(hdrSunset); track(hdrNight);

  /* ---------------- sky: blend of two Poly Haven HDRIs -------------- */
  const skyMat = track(new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { tA: { value: hdrSunset }, tB: { value: hdrNight }, mixT: { value: 0 }, gainA: { value: 1.0 }, gainB: { value: 1.6 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform sampler2D tA; uniform sampler2D tB; uniform float mixT, gainA, gainB; varying vec3 vDir;
      vec2 eq(vec3 d){ return vec2(atan(d.z, d.x) * 0.15915494 + 0.5, asin(clamp(d.y,-1.0,1.0)) * 0.31830989 + 0.5); }
      void main(){ vec3 d = normalize(vDir); vec2 uv = eq(d);
        vec3 a = texture2D(tA, uv).rgb * gainA; vec3 b = texture2D(tB, uv).rgb * gainB;
        gl_FragColor = vec4(mix(a, b, mixT), 1.0); }`,
  }));
  const skyGeo = track(new THREE.SphereGeometry(100, 48, 24));
  const skyScene = new THREE.Scene();
  skyScene.add(new THREE.Mesh(skyGeo, skyMat));
  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null, envT = -1;
  function updateEnv(t) {
    if (Math.abs(t - envT) < (lo ? 0.1 : 0.045)) return;
    envT = t;
    skyMat.uniforms.mixT.value = t;
    const rt = pmrem.fromScene(skyScene, 0, 0.1, 200, { size: lo ? 128 : 256 });
    scene.environment = rt.texture;
    scene.background = rt.texture;
    if (envRT) envRT.dispose();
    envRT = rt;
  }
  scene.backgroundBlurriness = 0.12;
  scene.backgroundIntensity = 1.0;
  scene.fog = new THREE.FogExp2(0x8a6a52, 0.012);

  /* ---------------- lights ---------------- */
  const hemi = new THREE.HemisphereLight(0xffd9b0, 0x223018, 0.35); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffb06a, 3.2);
  sun.position.set(-22, 10, -20);
  sun.target.position.set(0, 0, 2);
  scene.add(sun, sun.target);
  if (!lo) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(hi ? 2048 : 1024, hi ? 2048 : 1024);
    Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 1, far: 80 });
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03; sun.shadow.radius = 4;
  }
  const moon = new THREE.DirectionalLight(0x9db4ff, 0); moon.position.set(14, 22, 10); scene.add(moon);
  const warmLights = [];
  [[0, 3.1, 13], [0, 3.1, 5], [-5.5, 3.4, -5.5], [0, 3.0, -4], [0, 3.2, -13.5]].forEach(([x, y, z], i) => {
    if (lo && i % 2) return;
    const L = new THREE.PointLight(0xffb45e, 0, 11, 1.8); L.position.set(x, y, z); scene.add(L); warmLights.push(L);
  });

  /* ---------------- materials ---------------- */
  const M = {
    turf: track(new THREE.MeshStandardMaterial({ map: tex(`grass_color_${res}`, true, [18, 26]), normalMap: lo ? null : tex("grass_normal_1k", false, [18, 26]), normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.92, color: 0xdfffd0 })),
    stone: track(new THREE.MeshStandardMaterial({ map: tex(`stone_color_${res}`, true, [0.6, 0.6]), normalMap: tex("stone_normal_1k", false, [0.6, 0.6]), roughnessMap: tex("stone_rough_1k", false, [0.6, 0.6]), roughness: 1, color: 0xf2e6d6 })),
    kerb: track(new THREE.MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.85, normalMap: tex("plaster_normal_512", false, [6, 0.4]), normalScale: new THREE.Vector2(0.5, 0.5) })),
    plaster: track(new THREE.MeshStandardMaterial({ color: 0xf3f1ea, roughness: 0.9, normalMap: tex("plaster_normal_512", false, [6, 2]), normalScale: new THREE.Vector2(0.7, 0.7) })),
    yellowWood: track(new THREE.MeshStandardMaterial({ map: tex("yellowwood_color_1k", true, [3, 1]), normalMap: tex("yellowwood_normal_1k", false, [3, 1]), roughness: 0.62 })),
    doorWood: track(new THREE.MeshStandardMaterial({ map: tex("yellowwood_color_1k", true, [0.8, 1]), normalMap: tex("yellowwood_normal_1k", false, [0.8, 1]), roughness: 0.5 })),
    roof: track(new THREE.MeshStandardMaterial({ map: tex("rooftile_color_1k", true, [2.5, 1.6]), normalMap: tex("rooftile_normal_1k", false, [2.5, 1.6]), roughness: 0.75 })),
    terracotta: track(new THREE.MeshStandardMaterial({ color: 0xb4542d, roughness: 0.78, normalMap: tex("plaster_normal_512", false, [3, 1]), normalScale: new THREE.Vector2(0.3, 0.3) })),
    water: track(new THREE.MeshPhysicalMaterial({ color: 0x1c2a1a, roughness: 0.04, metalness: 0, normalMap: tex("water_normal_1k", false, [1, 1]), normalScale: new THREE.Vector2(0.35, 0.35), envMapIntensity: 1.4 })),
    pad: track(new THREE.MeshStandardMaterial({ color: 0x3f6d26, roughness: 0.55, side: THREE.DoubleSide })),
    bollard: track(new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.45, metalness: 0.6 })),
    opal: track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, emissive: 0xffe2b0, emissiveIntensity: 0 })),
    bulb: track(new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffc46b, emissiveIntensity: 0, roughness: 0.2 })),
    wire: track(new THREE.MeshBasicMaterial({ color: 0x141414 })),
    fence: track(new THREE.MeshStandardMaterial({ color: 0xf7f5ee, roughness: 0.55 })),
    glassWarm: track(new THREE.MeshStandardMaterial({ color: 0x20262a, roughness: 0.1, metalness: 0.2, emissive: 0xffb866, emissiveIntensity: 0 })),
    asphalt: track(new THREE.MeshStandardMaterial({ color: 0x2e2c29, roughness: 0.96, normalMap: tex("stone_normal_1k", false, [30, 10]), normalScale: new THREE.Vector2(0.8, 0.8) })),
    sign: null,
  };
  M.yellowWood.color.set(0xffffff);

  /* ---------------- ground ---------------- */
  const groundGeo = track(new THREE.PlaneGeometry(24, 42));
  const lawn = new THREE.Mesh(groundGeo, M.turf); lawn.rotation.x = -Math.PI / 2; lawn.position.set(0, 0, -1); lawn.receiveShadow = true; scene.add(lawn);
  const streetGeo = track(new THREE.PlaneGeometry(90, 30));
  const street = new THREE.Mesh(streetGeo, M.asphalt); street.rotation.x = -Math.PI / 2; street.position.set(0, -0.01, 35); street.receiveShadow = true; scene.add(street);
  const sideGeo = track(new THREE.BoxGeometry(40, 0.14, 3.2));
  const swMat = track(M.stone.clone()); swMat.map = tex(`stone_color_${res}`, true, [14, 1.2]); swMat.normalMap = tex("stone_normal_1k", false, [14, 1.2]); swMat.color.set(0xd9cfc2);
  const sidewalk = new THREE.Mesh(sideGeo, swMat); sidewalk.position.set(0, 0.06, 21.7); sidewalk.receiveShadow = true; scene.add(sidewalk);
  const outerGeo = track(new THREE.PlaneGeometry(160, 160));
  const outer = new THREE.Mesh(outerGeo, track(new THREE.MeshStandardMaterial({ color: 0x24301c, roughness: 1 })));
  outer.rotation.x = -Math.PI / 2; outer.position.y = -0.03; scene.add(outer);

  const colliders = []; // AABBs the camera must stay clear of
  const addCollider = (obj, pad = 0) => { obj.updateWorldMatrix(true, true); const b = new THREE.Box3().setFromObject(obj); b.expandByScalar(pad); colliders.push(b); return b; };

  /* ---------------- walls ---------------- */
  const wallH = 2.25;
  const wall = (w, d, x, z, mat = M.plaster, h = wallH) => {
    const g = track(new THREE.BoxGeometry(w, h, d));
    const m = new THREE.Mesh(g, mat); m.position.set(x, h / 2, z); m.castShadow = m.receiveShadow = true; scene.add(m);
    const cap = new THREE.Mesh(track(new THREE.BoxGeometry(w + 0.06, 0.06, d + 0.06)), M.kerb); cap.position.set(x, h + 0.03, z); scene.add(cap);
    addCollider(m, 0.05);
    return m;
  };
  wall(0.3, 42, -11.85, -1);                 // left, white
  wall(0.3, 24, 11.85, 8);                   // right front half, white
  wall(0.26, 18, 11.85, -13, M.yellowWood);  // right back half, yellow timber
  wall(24, 0.3, 0, -21.85);                  // back
  wall(10.7, 0.3, -6.65, 20.0);              // front left of door
  wall(10.7, 0.3, 6.65, 20.0);               // front right of door
  // small yellow timber service gate on the left wall, as in the night photos
  const sgate = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 2.0, 2.6)), M.yellowWood); sgate.position.set(-11.65, 1.0, -9.5); scene.add(sgate);

  /* the yellow arched door */
  const door = new THREE.Group(); door.position.set(0, 0, 20.0); scene.add(door);
  const DW = 1.6, DH = 2.0, R = DW / 2;
  const frameShape = new THREE.Shape();
  frameShape.moveTo(-R - 0.12, 0); frameShape.lineTo(-R - 0.12, DH); frameShape.absarc(0, DH, R + 0.12, Math.PI, 0, true); frameShape.lineTo(R + 0.12, 0); frameShape.lineTo(R, 0); frameShape.lineTo(R, DH); frameShape.absarc(0, DH, R, 0, Math.PI, false); frameShape.lineTo(-R, 0);
  const frameGeo = track(new THREE.ExtrudeGeometry(frameShape, { depth: 0.22, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2, curveSegments: 32 }));
  frameGeo.translate(0, 0, -0.11);
  const doorFrame = new THREE.Mesh(frameGeo, M.doorWood); doorFrame.castShadow = true; door.add(doorFrame);
  // two panels (hinged); arched fanlight with scroll ironwork
  const leafGeo = track(new RoundedBoxGeometry(DW / 2 - 0.01, DH - 0.02, 0.06, 2, 0.01));
  const leaves = [-1, 1].map((s) => {
    const pivot = new THREE.Group(); pivot.position.set(s * R, 0.01, -0.03); door.add(pivot);
    const leaf = new THREE.Mesh(leafGeo, M.doorWood); leaf.position.set(-s * (DW / 4), (DH - 0.02) / 2, 0); leaf.castShadow = true; pivot.add(leaf);
    return { pivot, s };
  });
  const fan = new THREE.Group(); fan.position.set(0, DH, 0); door.add(fan);
  const ironMat = track(new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.9, roughness: 0.35 }));
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * (0.15 + i * 0.175);
    const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * R * 0.45, Math.sin(a) * R * 0.75, 0), new THREE.Vector3(Math.cos(a) * R * 0.95, Math.sin(a) * R * 0.95, 0));
    fan.add(new THREE.Mesh(track(new THREE.TubeGeometry(curve, 16, 0.014, 6)), ironMat));
  }
  fan.add(new THREE.Mesh(track(new THREE.TorusGeometry(R * 0.3, 0.014, 6, 24, Math.PI)), ironMat));
  // arch masonry above the wall line
  const archBack = new THREE.Shape(); archBack.moveTo(-R - 0.32, wallH); archBack.lineTo(-R - 0.32, DH); archBack.absarc(0, DH, R + 0.32, Math.PI, 0, true); archBack.lineTo(R + 0.32, wallH);
  archBack.lineTo(R + 0.12, wallH); archBack.absarc(0, DH, R + 0.12, 0, Math.PI, false); archBack.lineTo(-R - 0.32, wallH);
  const ab = new THREE.Mesh(track(new THREE.ExtrudeGeometry(archBack, { depth: 0.3, bevelEnabled: false, curveSegments: 32 })), M.plaster); ab.position.set(0, 0, 19.85); scene.add(ab);
  [-1, 1].forEach((s) => { const pier = new THREE.Mesh(track(new THREE.BoxGeometry(0.2, wallH, 0.3)), M.plaster); pier.position.set(s * (R + 0.22), wallH / 2, 20.0); scene.add(pier); });

  /* wall signage (canvas text, yellow script like the real sign) */
  const signCanvas = document.createElement("canvas"); signCanvas.width = 1024; signCanvas.height = 320;
  const sg = signCanvas.getContext("2d");
  sg.clearRect(0, 0, 1024, 320);
  sg.fillStyle = "#e8b917"; sg.textAlign = "center";
  sg.font = "italic 600 132px 'Bodoni Moda', Georgia, serif"; sg.fillText("Earthen Courtyard", 512, 168);
  sg.font = "600 42px 'Figtree', Arial, sans-serif"; sg.fillText("PARTY VENUE  |  DIY STUDIO", 512, 262);
  const signTex = track(new THREE.CanvasTexture(signCanvas)); signTex.colorSpace = THREE.SRGBColorSpace; signTex.anisotropy = 8;
  M.sign = track(new THREE.MeshStandardMaterial({ map: signTex, transparent: true, roughness: 0.4, metalness: 0.4, emissive: 0xe8b917, emissiveMap: signTex, emissiveIntensity: 0 }));
  const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(3.9, 1.22)), M.sign); sign.position.set(3.6, 1.42, 20.17); sign.rotation.y = Math.PI; scene.add(sign);
  sign.rotation.y = 0; sign.position.z = 20.16;

  /* ---------------- the stone path with white kerbs ---------------- */
  const PATH_Z0 = 19.4, PATH_Z1 = -15.2, KERB_X = 1.02;
  const kerbGeo = track(new THREE.BoxGeometry(0.2, 0.26, PATH_Z0 - PATH_Z1));
  [-1, 1].forEach((s) => { const k = new THREE.Mesh(kerbGeo, M.kerb); k.position.set(s * KERB_X, 0.13, (PATH_Z0 + PATH_Z1) / 2); k.castShadow = k.receiveShadow = true; scene.add(k); });
  const slabGeo = track(new RoundedBoxGeometry(1.25, 0.08, 0.62, 2, 0.02));
  const nSlab = Math.floor((PATH_Z0 - PATH_Z1) / 0.78);
  const slabs = new THREE.InstancedMesh(slabGeo, M.stone, nSlab + 12);
  const dm = new THREE.Object3D(); let si = 0;
  const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  for (let i = 0; i < nSlab; i++) {
    const z = PATH_Z0 - 0.4 - i * 0.78;
    dm.position.set((rnd() - 0.5) * 0.05, 0.04, z); dm.rotation.set(0, (rnd() - 0.5) * 0.04, 0);
    dm.scale.set(0.95 + rnd() * 0.08, 1, 0.9 + rnd() * 0.15); dm.updateMatrix(); slabs.setMatrixAt(si++, dm.matrix);
  }
  // side branch of stepping stones to the right lawn
  for (let i = 0; i < 9; i++) {
    dm.position.set(1.9 + i * 0.9, 0.04, 6.2 + (rnd() - 0.5) * 0.1); dm.rotation.set(0, Math.PI / 2 + (rnd() - 0.5) * 0.08, 0);
    dm.scale.set(0.8, 1, 0.95); dm.updateMatrix(); slabs.setMatrixAt(si++, dm.matrix);
  }
  slabs.count = si; slabs.receiveShadow = true; scene.add(slabs);

  /* ---------------- bollards + light pools ---------------- */
  const glowCanvas = document.createElement("canvas"); glowCanvas.width = glowCanvas.height = 128;
  const gg = glowCanvas.getContext("2d"); const grd = gg.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,214,150,0.9)"); grd.addColorStop(0.4, "rgba(255,190,120,0.35)"); grd.addColorStop(1, "rgba(255,170,90,0)");
  gg.fillStyle = grd; gg.fillRect(0, 0, 128, 128);
  const glowTex = track(new THREE.CanvasTexture(glowCanvas)); glowTex.colorSpace = THREE.SRGBColorSpace;
  const poolMat = track(new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2 }));
  const poolGeo = track(new THREE.PlaneGeometry(2.6, 2.6));
  const bollardBodyGeo = track(new RoundedBoxGeometry(0.13, 0.5, 0.13, 2, 0.01));
  const bollardTopGeo = track(new RoundedBoxGeometry(0.13, 0.16, 0.13, 2, 0.01));
  const bpos = [];
  for (let z = 17.5; z > -14.5; z -= 3.1) { bpos.push([-1.38, z]); bpos.push([1.38, z - 1.55]); }
  bpos.push([1.9, 7.1], [5.2, 7.1], [8.3, 7.1]);
  const bBody = new THREE.InstancedMesh(bollardBodyGeo, M.bollard, bpos.length);
  const bTop = new THREE.InstancedMesh(bollardTopGeo, M.opal, bpos.length);
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, bpos.length);
  bpos.forEach(([x, z], i) => {
    dm.rotation.set(0, 0, 0); dm.scale.set(1, 1, 1);
    dm.position.set(x, 0.25, z); dm.updateMatrix(); bBody.setMatrixAt(i, dm.matrix);
    dm.position.set(x, 0.58, z); dm.updateMatrix(); bTop.setMatrixAt(i, dm.matrix);
    dm.position.set(x, 0.012, z); dm.rotation.set(-Math.PI / 2, 0, 0); dm.updateMatrix(); pools.setMatrixAt(i, dm.matrix);
  });
  bBody.castShadow = true; scene.add(bBody, bTop, pools);

  /* ---------------- terracotta water bowls with lily pads ---------------- */
  const prof = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; prof.push(new THREE.Vector2(0.25 + Math.sin(t * Math.PI * 0.5) * 0.55, t * 0.42)); }
  prof.push(new THREE.Vector2(0.82, 0.44), new THREE.Vector2(0.76, 0.44), new THREE.Vector2(0.74, 0.36));
  const bowlGeo = track(new THREE.LatheGeometry(prof, 48));
  const waterGeo = track(new THREE.CircleGeometry(0.74, 40));
  const padGeo = track(new THREE.CircleGeometry(0.11, 18, 0.35, Math.PI * 2 - 0.35));
  const bowls = [[2.4, 3.6], [-2.6, -2.2], [5.4, 9.4], [-6.2, 8.4], [4.6, -8.4], [6.4, 0.4]];
  const waters = [];
  bowls.forEach(([x, z], i) => {
    const g = new THREE.Group(); g.position.set(x, 0, z); scene.add(g);
    const b = new THREE.Mesh(bowlGeo, M.terracotta); b.castShadow = b.receiveShadow = true; g.add(b);
    const w = new THREE.Mesh(waterGeo, M.water); w.rotation.x = -Math.PI / 2; w.position.y = 0.37; g.add(w); waters.push(w);
    for (let k = 0; k < 5; k++) { const p = new THREE.Mesh(padGeo, M.pad); p.rotation.set(-Math.PI / 2, 0, rnd() * 6.28); const a = rnd() * 6.28, r = rnd() * 0.5; p.position.set(Math.cos(a) * r, 0.375, Math.sin(a) * r); p.scale.setScalar(0.7 + rnd() * 0.7); g.add(p); }
    addCollider(g, 0.2);
  });

  /* ---------------- cottage with tiled roof and picket verandah ---------------- */
  const cot = new THREE.Group(); cot.position.set(0, 0, -19.6); scene.add(cot);
  const plinth = new THREE.Mesh(track(new THREE.BoxGeometry(10.4, 0.62, 6.2)), M.kerb); plinth.position.set(0, 0.31, 0.6); plinth.castShadow = plinth.receiveShadow = true; cot.add(plinth);
  const body = new THREE.Mesh(track(new THREE.BoxGeometry(9.2, 2.9, 3.6)), M.plaster); body.position.set(0, 0.62 + 1.45, -0.6); body.castShadow = body.receiveShadow = true; cot.add(body);
  addCollider(plinth, 0.2); addCollider(body, 0.3);
  // gable roof
  const roofGeo = track(new THREE.PlaneGeometry(10.8, 3.6));
  [-1, 1].forEach((s) => {
    const r = new THREE.Mesh(roofGeo, M.roof); r.position.set(0, 4.35, -0.6 + s * 1.45); r.rotation.x = -s * (Math.PI / 2 - 0.62); r.castShadow = true; r.receiveShadow = true; cot.add(r);
  });
  const ridge = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.11, 10.8, 10)), M.terracotta); ridge.rotation.z = Math.PI / 2; ridge.position.set(0, 5.32, -0.6); cot.add(ridge);
  [-1, 1].forEach((s) => {
    const gs = new THREE.Shape(); gs.moveTo(-2.0, 0); gs.lineTo(2.0, 0); gs.lineTo(0, 1.8); gs.lineTo(-2.0, 0);
    const gable = new THREE.Mesh(track(new THREE.ShapeGeometry(gs)), M.plaster); gable.position.set(s * 4.6, 3.52, -0.6); gable.rotation.y = s * Math.PI / 2; cot.add(gable);
  });
  // verandah roof (lean-to) on white posts
  const vRoof = new THREE.Mesh(track(new THREE.PlaneGeometry(9.6, 2.4)), M.roof); vRoof.position.set(0, 3.35, 2.25); vRoof.rotation.x = -Math.PI / 2 + 0.28; vRoof.castShadow = true; cot.add(vRoof);
  const postGeo = track(new THREE.BoxGeometry(0.14, 2.75, 0.14));
  [-4.5, -2.25, 2.25, 4.5].forEach((x) => { const p = new THREE.Mesh(postGeo, M.fence); p.position.set(x, 0.62 + 1.37, 3.3); p.castShadow = true; cot.add(p); });
  // windows + door with yellow frames and warm glass
  const winFrameGeo = track(new THREE.BoxGeometry(1.25, 1.3, 0.1)), winGlassGeo = track(new THREE.PlaneGeometry(1.05, 1.1));
  [-3.1, 3.1].forEach((x) => { const f = new THREE.Mesh(winFrameGeo, M.doorWood); f.position.set(x, 2.25, 1.2); cot.add(f); const g = new THREE.Mesh(winGlassGeo, M.glassWarm); g.position.set(x, 2.25, 1.26); cot.add(g); });
  const dFrame = new THREE.Mesh(track(new THREE.BoxGeometry(1.3, 2.25, 0.1)), M.doorWood); dFrame.position.set(0, 0.62 + 1.12, 1.2); cot.add(dFrame);
  const dGlass = new THREE.Mesh(track(new THREE.PlaneGeometry(1.1, 2.05)), M.glassWarm); dGlass.position.set(0, 0.62 + 1.1, 1.26); cot.add(dGlass);
  // picket fence along the verandah edge
  const picketGeo = track(new RoundedBoxGeometry(0.075, 0.9, 0.03, 1, 0.01));
  const pickets = new THREE.InstancedMesh(picketGeo, M.fence, 120); let pc = 0;
  for (let x = -4.6; x <= 4.6; x += 0.17) { if (Math.abs(x) < 0.85) continue; dm.position.set(x, 0.62 + 0.45, 3.55); dm.rotation.set(0, 0, 0); dm.scale.set(1, 1, 1); dm.updateMatrix(); pickets.setMatrixAt(pc++, dm.matrix); }
  pickets.count = pc; pickets.castShadow = true; cot.add(pickets);
  const railGeo = track(new THREE.BoxGeometry(9.3, 0.05, 0.04));
  [0.62 + 0.25, 0.62 + 0.7].forEach((y) => { const r = new THREE.Mesh(railGeo, M.fence); r.position.set(0, y, 3.52); cot.add(r); });
  // steps
  for (let i = 0; i < 3; i++) { const st = new THREE.Mesh(track(new RoundedBoxGeometry(1.7, 0.2, 0.42, 2, 0.02)), M.stone); st.position.set(0, 0.1 + i * 0.2, 4.35 - i * 0.38); st.receiveShadow = st.castShadow = true; cot.add(st); }

  /* ---------------- string lights ---------------- */
  const bulbGeo = track(new THREE.SphereGeometry(lo ? 0.045 : 0.05, 10, 8));
  const bulbs = []; // positions
  const wires = new THREE.Group(); scene.add(wires);
  const catenary = (a, b, sag, n, drop = 0.18) => {
    const pts = [];
    for (let i = 0; i <= n; i++) { const t = i / n; const p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= Math.sin(t * Math.PI) * sag; pts.push(p); }
    const curve = new THREE.CatmullRomCurve3(pts);
    wires.add(new THREE.Mesh(track(new THREE.TubeGeometry(curve, n * 2, 0.007, 4)), M.wire));
    for (let i = 1; i < n; i++) { const p = curve.getPoint(i / n); bulbs.push([p.x, p.y - drop, p.z, 1]); }
  };
  // Edison strings crossing the path between poles
  const poleGeo = track(new THREE.CylinderGeometry(0.045, 0.06, 3.9, 8));
  const poleMat = M.bollard;
  [[-2.4, 14], [2.4, 14], [-2.4, 8], [2.4, 8], [-2.4, 2], [2.4, 2], [-2.4, -4], [2.4, -4], [-2.4, -10], [2.4, -10]].forEach(([x, z]) => {
    const p = new THREE.Mesh(poleGeo, poleMat); p.position.set(x, 1.95, z); p.castShadow = true; scene.add(p); addCollider(p, 0.25);
  });
  [14, 8, 2, -4, -10].forEach((z) => catenary(new THREE.Vector3(-2.4, 3.85, z), new THREE.Vector3(2.4, 3.85, z), 0.55, lo ? 6 : 9));
  [[14, 8], [8, 2], [2, -4], [-4, -10]].forEach(([z0, z1]) => { catenary(new THREE.Vector3(-2.4, 3.85, z0), new THREE.Vector3(-2.4, 3.85, z1), 0.4, lo ? 5 : 8); catenary(new THREE.Vector3(2.4, 3.85, z0), new THREE.Vector3(2.4, 3.85, z1), 0.4, lo ? 5 : 8); });
  // cottage eave string
  catenary(new THREE.Vector3(-4.6, 3.05, -16.15), new THREE.Vector3(4.6, 3.05, -16.15), 0.12, lo ? 10 : 18, 0.06);

  /* ---------------- trees (ez-tree, real bark + alpha leaves, wind) ---------------- */
  setProgress(0.72);
  const { Tree } = await import("../assets/trees/ez-tree.js");
  const treeDefs = lo
    ? [["Oak Medium", 1.15], ["Pine Small", 1.0], ["Ash Small", 1.0], ["Bush 1", 1.0]]
    : [["Oak Large", 0.62], ["Oak Medium", 1.0], ["Pine Small", 1.0], ["Ash Medium", 0.8], ["Bush 1", 1.0], ["Bush 2", 1.0]];
  const protos = {};
  for (let i = 0; i < treeDefs.length; i++) {
    const [name] = treeDefs[i];
    const t = new Tree(); t.options.seed = 1200 + i * 37; t.loadPreset(name);
    t.traverse((o) => { if (o.isMesh) { o.castShadow = !lo; o.receiveShadow = true; track(o.geometry); track(o.material); } });
    protos[name] = t;
    setProgress(0.72 + 0.22 * ((i + 1) / treeDefs.length));
    await new Promise((r) => setTimeout(r, 0)); // keep the loader animating
  }
  const big = lo ? "Oak Medium" : "Oak Large";
  /* Pruning: after the gate nothing may hang in the camera's way or in front of the cottage stage.
     Leaf cards and branch faces inside those zones are cut away, so the only leaves you pass through are at the door. */
  const railPts = new THREE.CatmullRomCurve3(RAIL.map((r) => new THREE.Vector3(...r.p)), false, "centripetal", 0.5).getSpacedPoints(260).filter((q) => q.z < 11.5);
  const CLEAR_R = 3.2, CLEAR_R2 = CLEAR_R * CLEAR_R;
  const inStage = (v) => v.x > -7 && v.x < 7 && v.z > -24 && v.z < -9.5 && v.y < 9;      // the cottage verandah and the view onto it
  const overPath = (v) => v.x > -2.4 && v.x < 2.4 && v.z > -24 && v.z < 11.5 && v.y < 7.5; // the stone path itself
  const nearRail = (v) => { for (let k = 0; k < railPts.length; k++) { const q = railPts[k]; const dx = v.x - q.x, dy = (v.y - q.y) * 0.8, dz = v.z - q.z; if (dx * dx + dy * dy + dz * dz < CLEAR_R2) return true; } return false; };
  const blocked = (v) => inStage(v) || overPath(v) || nearRail(v);
  const _v = new THREE.Vector3(), _c = new THREE.Vector3();
  function prune(tree) {
    tree.updateMatrixWorld(true);
    tree.traverse((m) => {
      if (!m.isMesh || !m.geometry || !m.geometry.index) return;
      const g = m.geometry, pos = g.attributes.position, idx = g.index.array, isLeaf = m.material && m.material.name === "leaves";
      const step = isLeaf ? 6 : 3; // a leaf card is two triangles
      const keep = []; let cut = 0;
      for (let i = 0; i < idx.length; i += step) {
        _c.set(0, 0, 0);
        for (let k = 0; k < 3; k++) { _v.fromBufferAttribute(pos, idx[i + k]).applyMatrix4(m.matrixWorld); _c.add(_v); }
        _c.multiplyScalar(1 / 3);
        if (blocked(_c)) { cut++; continue; }
        for (let k = 0; k < step; k++) keep.push(idx[i + k]);
      }
      if (!cut) return;
      const ng = g.clone(); ng.setIndex(keep); ng.computeBoundingSphere(); track(ng); m.geometry = ng;
    });
  }
  const place = (name, x, z, s = 1, ry = 0) => {
    const p = protos[name]; if (!p) return null;
    const def = treeDefs.find((d) => d[0] === name); const base = def ? def[1] : 1;
    const c = p.clone(true); c.position.set(x, 0, z); c.scale.setScalar(base * s); c.rotation.y = ry;
    prune(c);
    scene.add(c);
    // trunk collider (a narrow column, the canopy sits well above head height)
    const r0 = name.startsWith("Oak") ? 0.9 : name.startsWith("Bush") ? 0.8 : 0.45; colliders.push(new THREE.Box3(new THREE.Vector3(x - r0 * s, 0, z - r0 * s), new THREE.Vector3(x + r0 * s, 4.5, z + r0 * s)));
    return c;
  };
  // canopies after the gate sit clear of the camera line, so the only leaves you pass through are at the door
  const lightTree = place(big, -7.6, -6.6, 1.0, 0.4);  // the big tree hung with light strands
  place(big, 11.6, 0.6, 0.85, 2.1);
  place("Oak Medium", -8.6, 13.5, 0.9, 1.2);
  place("Oak Medium", 8.6, -12.5, 0.95, 4.0);
  const pine = "Pine Small";
  [[-3.4, 15.8], [3.5, 12.6], [-4.8, 4.2], [5.2, -5.6], [-4.8, -12.2], [8.8, 15.5], [-9.4, -16.5]].forEach(([x, z], i) => place(pine, x, z, 0.46 + (i % 3) * 0.06, i * 1.3));
  if (!lo) {
    place("Ash Medium", 9.2, 9.6, 0.75, 0.6);
    [[-10.6, 4], [-10.5, -2], [10.6, -6], [10.5, 12], [-10.6, 17.5], [6.0, -18.6], [-6.0, -18.8], [10.6, 18.0]].forEach(([x, z], i) => place(i % 2 ? "Bush 2" : "Bush 1", x, z, 0.9 + (i % 3) * 0.12, i));
  } else {
    [[-10.6, 4], [10.6, -6], [-6.0, -18.8]].forEach(([x, z], i) => place("Bush 1", x, z, 1, i));
  }
  // vertical strands of light falling from the big tree's canopy (photo: "rain" curtain)
  const strands = lo ? 14 : 26;
  for (let i = 0; i < strands; i++) {
    const a = (i / strands) * Math.PI * 2 + rnd() * 0.2, r = 1.6 + rnd() * 2.2;
    const cx0 = lightTree ? lightTree.position.x : -6.2, cz0 = lightTree ? lightTree.position.z : -6.0;
    const x = cx0 + Math.cos(a) * r, z = cz0 + Math.sin(a) * r, top = 6.4 + rnd() * 0.8, len = 2.0 + rnd() * 1.6;
    const pts = [new THREE.Vector3(x, top, z), new THREE.Vector3(x, top - len, z)];
    wires.add(new THREE.Mesh(track(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 2, 0.004, 3)), M.wire));
    const n = lo ? 5 : 9;
    for (let k = 1; k <= n; k++) bulbs.push([x, top - (k / n) * len, z, k === n ? 2.2 : 0.7]);
  }
  const bulbMesh = new THREE.InstancedMesh(bulbGeo, M.bulb, bulbs.length);
  bulbs.forEach(([x, y, z, s], i) => { dm.position.set(x, y, z); dm.rotation.set(0, 0, 0); dm.scale.setScalar(s); dm.updateMatrix(); bulbMesh.setMatrixAt(i, dm.matrix); });
  scene.add(bulbMesh);

  setProgress(0.97);

  /* ---------------- post processing ---------------- */
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));
  let ao = null;
  if (!lo) {
    ao = new N8AOPostPass(scene, camera, 1, 1);
    ao.configuration.aoRadius = 1.6; ao.configuration.distanceFalloff = 0.8; ao.configuration.intensity = 2.6;
    ao.configuration.halfRes = !hi; ao.configuration.gammaCorrection = false;
    ao.setQualityMode(hi ? "Medium" : "Performance");
    composer.addPass(ao);
  }
  const lookTarget = new THREE.Vector3();
  let dof = null;
  if (hi) {
    dof = new DepthOfFieldEffect(camera, { worldFocusDistance: 6, worldFocusRange: 5, bokehScale: 0, resolutionScale: 0.5 });
    dof.target = lookTarget;
    composer.addPass(new EffectPass(camera, dof));
  }
  const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 0.85, luminanceSmoothing: 0.25, intensity: 0.8, radius: 0.68, levels: lo ? 5 : 8 });
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC });
  const vignette = new VignetteEffect({ offset: 0.32, darkness: 0.5 });
  composer.addPass(new EffectPass(camera, bloom, tone, vignette));
  if (!lo) composer.addPass(new EffectPass(camera, new SMAAEffect({ preset: hi ? SMAAPreset.HIGH : SMAAPreset.MEDIUM })));

  /* ---------------- camera rail ---------------- */
  const posCurve = new THREE.CatmullRomCurve3(RAIL.map((r) => new THREE.Vector3(...r.p)), false, "centripetal", 0.5);
  const lookCurve = new THREE.CatmullRomCurve3(RAIL.map((r) => new THREE.Vector3(...r.l)), false, "centripetal", 0.5);

  // clearance check: every sample along the rail must stay outside all colliders
  function railClearance(samples = 600) {
    let min = Infinity, worst = null; const v = new THREE.Vector3();
    for (let i = 0; i <= samples; i++) {
      posCurve.getPoint(i / samples, v);
      for (const b of colliders) {
        const d = b.distanceToPoint(v);
        if (d < min) { min = d; worst = { t: i / samples, at: v.toArray().map((n) => +n.toFixed(2)), box: [b.min.toArray().map((n) => +n.toFixed(2)), b.max.toArray().map((n) => +n.toFixed(2))] }; }
      }
    }
    return { min: +min.toFixed(3), worst };
  }
  const clearance = railClearance();

  /* resize */
  function resize() {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = camera.aspect < 0.75 ? 68 : camera.aspect < 1.2 ? 58 : 50;
    camera.updateProjectionMatrix();
  }
  resize();
  const ro = new ResizeObserver(resize); ro.observe(canvas);

  /* state */
  let target = 0, prog = 0, lastMove = performance.now(), visible = true, running = true, raf = 0;
  let mouseX = 0, mouseY = 0, mx = 0, my = 0;
  const onPointer = (e) => { mouseX = e.clientX / window.innerWidth - 0.5; mouseY = e.clientY / window.innerHeight - 0.5; };
  window.addEventListener("pointermove", onPointer, { passive: true });
  const tmpV = new THREE.Vector3();
  const clock = new THREE.Timer(); clock.connect && clock.connect(document);

  // frame-time watchdog: downgrade if we cannot keep up
  let slowFrames = 0, scaleDown = 1;

  function applyTime(p) {
    const night = smooth(0.18, 0.82, p);
    updateEnv(night);
    scene.environmentIntensity = lerp(0.95, 0.55, night);
    scene.backgroundIntensity = lerp(0.85, 0.7, night);
    skyMat.uniforms.gainB.value = 1.6;
    sun.intensity = lerp(3.2, 0.0, smooth(0.0, 0.6, night));
    sun.position.y = lerp(10, 2, night);
    moon.intensity = lerp(0, 0.35, night);
    hemi.intensity = lerp(0.35, 0.08, night);
    const lit = smooth(0.25, 0.7, night);
    M.bulb.emissiveIntensity = lerp(0.15, 9, lit);
    M.opal.emissiveIntensity = lerp(0.0, 6, lit);
    poolMat.opacity = lerp(0, 0.65, lit);
    M.glassWarm.emissiveIntensity = lerp(0.05, 2.2, lit);
    M.sign.emissiveIntensity = lerp(0, 0.6, lit);
    warmLights.forEach((L, i) => (L.intensity = lerp(0, lo ? 9 : 6, smooth(0.2 + i * 0.05, 0.75, night))));
    bloom.luminanceMaterial.threshold = lerp(0.9, 0.55, lit);
    bloom.intensity = lerp(0.5, 1.05, lit);
    scene.fog.color.setRGB(lerp(0.54, 0.05, night), lerp(0.42, 0.065, night), lerp(0.32, 0.08, night));
    scene.fog.density = lerp(0.010, 0.018, night);
    return night;
  }

  function poseAt(p, t, ox = 0, oy = 0) {
    posCurve.getPoint(p, camera.position);
    lookCurve.getPoint(p, lookTarget);
    camera.position.x += ox * 0.35; camera.position.y -= oy * 0.18;
    camera.lookAt(lookTarget);
    const open = smooth(0.04, 0.2, p); // the yellow door swings open as we approach
    leaves.forEach(({ pivot, s }) => (pivot.rotation.y = s * open * 1.65));
    const night = applyTime(p);
    for (const k in protos) protos[k].update(t); // wind in the leaves
    M.water.normalMap.offset.set(t * 0.01, t * 0.007);
    return night;
  }

  function frame() {
    raf = requestAnimationFrame(frame);
    if (!visible || !running) return;
    clock.update(); const dt = Math.min(0.05, clock.getDelta());
    const t = clock.getElapsed();
    if (Math.abs(target - prog) > 0.3) prog = target; else prog += (target - prog) * (1 - Math.exp(-dt * 5));
    const p = clamp(prog, 0, 0.9999);
    const moving = Math.abs(target - prog) > 0.0005;
    if (moving) lastMove = performance.now();

    mx += (mouseX - mx) * 0.05; my += (mouseY - my) * 0.05;
    const night = poseAt(p, t, mx, my);
    // DOF only while resting
    if (dof) {
      const resting = performance.now() - lastMove > 650;
      const want = resting ? 2.4 : 0;
      dof.bokehScale += (want - dof.bokehScale) * 0.08;
      dof.cocMaterial.worldFocusRange = lerp(5, 8, night);
    }

    composer.render(dt);

    // hotspots
    if (opts.onHotspots) {
      const w = canvas.clientWidth, h = canvas.clientHeight; const out = [];
      STOPS.forEach((s, i) => {
        tmpV.set(...s.anchor);
        const dist = tmpV.distanceTo(camera.position);
        tmpV.project(camera);
        const vis = tmpV.z < 1 && Math.abs(tmpV.x) < 0.92 && Math.abs(tmpV.y) < 0.86 && dist < 24;
        out.push({ i, vis, x: ((tmpV.x + 1) / 2) * w, y: ((1 - tmpV.y) / 2) * h, dist });
      });
      opts.onHotspots(out, p, night);
    }

    // performance watchdog: lower pixel ratio if frames stay slow
    if (dt > 0.034) slowFrames++; else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames > 90 && scaleDown > 0.6) {
      scaleDown -= 0.15; slowFrames = 0;
      renderer.setPixelRatio(Math.max(0.75, renderer.getPixelRatio() * 0.85)); resize();
    }
  }
  setProgress(1);
  raf = requestAnimationFrame(frame);

  // expose for QA
  window.__walk = { clearance, colliders: colliders.length, tier, get fps() { return 0; } };

  return {
    setProgress(v) { target = clamp(v); },
    setVisible(v) { visible = v; if (v) clock.update(); },
    /** deterministic single frame, used to pre-render the phone flythrough video */
    renderAt(p, t) { running = false; target = prog = p; poseAt(clamp(p, 0, 0.9999), t); composer.render(1 / 30); },
    clearance,
    stops: STOPS,
    dispose() {
      running = false; cancelAnimationFrame(raf);
      ro.disconnect(); window.removeEventListener("pointermove", onPointer);
      scene.traverse((o) => { if (o.isMesh || o.isInstancedMesh) { o.geometry && o.geometry.dispose(); } });
      disposables.forEach((d) => { try { d.dispose(); } catch (e) {} });
      if (envRT) envRT.dispose();
      pmrem.dispose(); composer.dispose(); renderer.dispose();
      try { renderer.forceContextLoss(); } catch (e) {}
    },
  };
}
